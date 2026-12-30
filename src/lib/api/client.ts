import type { Action } from "../domain.ts";
import { createLocalDemoAdapter } from "./local-adapter.ts";
import type {
  CommandResult,
  ReadWorkspaceQuery,
  RefreshResult,
  ServerClock,
  StateVersion,
  WorkspaceApiAdapter,
  WorkspaceSnapshot,
} from "./types.ts";

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalize).join(",") + "]";
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b),
  );
  return (
    "{" +
    entries.map(([k, v]) => JSON.stringify(k) + ":" + canonicalize(v)).join(",") +
    "}"
  );
}

function sameVersion(a: StateVersion, b: StateVersion): boolean {
  return a.generation === b.generation && a.revision === b.revision;
}

type PendingOperation = {
  key: string;
  fingerprint: string;
  expectedVersion: StateVersion;
};

export type DispatchOptions = {
  useModel?: boolean;
  idempotencyKey?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export interface WorkspaceSession {
  readonly adapter: WorkspaceApiAdapter;
  readonly clock: ServerClock;
  getSnapshot(): WorkspaceSnapshot | null;
  isBusy(): boolean;
  isUncertain(): boolean;
  refresh(query?: ReadWorkspaceQuery): Promise<RefreshResult>;
  dispatch(action: Action, options?: DispatchOptions): Promise<CommandResult>;
}

/**
 * Koordinator sesi antarmuka untuk menjaga:
 * - satu perintah aktif sekaligus (tanpa optimistic UI / klik ganda),
 * - pembuangan hasil query usang berbasis epoch,
 * - penahanan aksi baru saat hasil belum pasti hingga baca ulang berhasil,
 * - penggunaan ulang Idempotency-Key saat mengulang operasi identik yang belum terkomit.
 */
export function createWorkspaceSession(
  adapter: WorkspaceApiAdapter,
): WorkspaceSession {
  let snapshot: WorkspaceSnapshot | null = null;
  let inFlight = false;
  let uncertain = false;
  let epoch = 0;
  let pendingOp: PendingOperation | null = null;

  const accept = (next: WorkspaceSnapshot) => {
    snapshot = next;
    if (pendingOp && !sameVersion(pendingOp.expectedVersion, next.version)) {
      pendingOp = null;
    }
  };

  return {
    adapter,
    clock: adapter.clock,
    getSnapshot() {
      return snapshot;
    },
    isBusy() {
      return inFlight;
    },
    isUncertain() {
      return uncertain;
    },
    async refresh(query?: ReadWorkspaceQuery): Promise<RefreshResult> {
      if (inFlight) {
        return { ok: false, stale: true };
      }
      const ticket = ++epoch;
      const result = await adapter.query.readState(query);
      if (epoch !== ticket) {
        return { ok: false, stale: true };
      }
      if (!result.ok) {
        return { ok: false, stale: false, error: result.error };
      }
      accept(result);
      uncertain = false;
      return { ...result, stale: false };
    },
    async dispatch(
      action: Action,
      options: DispatchOptions = {},
    ): Promise<CommandResult> {
      if (inFlight) {
        return {
          ok: false,
          error: {
            code: "REQUEST_IN_FLIGHT",
            status: null,
            message: "Permintaan sebelumnya masih diproses.",
            retryable: false,
            uncertain: false,
            requiresReload: false,
          },
        };
      }

      if (!snapshot) {
        return {
          ok: false,
          error: {
            code: "BAD_REQUEST",
            status: null,
            message: "Data toko belum dimuat. Muat ulang terlebih dahulu.",
            retryable: true,
            uncertain: false,
            requiresReload: true,
          },
        };
      }

      if (uncertain) {
        return {
          ok: false,
          error: {
            code: "UNCERTAIN_STATE",
            status: null,
            message: "Muat ulang untuk memastikan status terakhir.",
            retryable: true,
            uncertain: true,
            requiresReload: true,
            ...(pendingOp ? { idempotencyKey: pendingOp.key } : {}),
          },
        };
      }

      const expectedVersion = snapshot.version;
      const useModel = options.useModel ?? false;
      const fingerprint = canonicalize({
        expectedVersion,
        action,
        useModel,
      });

      const reusedKey =
        options.idempotencyKey ??
        (pendingOp && pendingOp.fingerprint === fingerprint
          ? pendingOp.key
          : undefined);

      inFlight = true;
      epoch++;

      try {
        const result = await adapter.command.execute({
          action,
          expectedVersion,
          useModel,
          idempotencyKey: reusedKey,
          signal: options.signal,
          timeoutMs: options.timeoutMs,
        });

        if (result.ok) {
          pendingOp = null;
          accept(result);
          return result;
        }

        const { error } = result;
        if (error.latest) {
          accept(error.latest);
        }

        if (error.uncertain) {
          uncertain = true;
          if (error.code === "UNAUTHORIZED") {
            pendingOp = null;
          } else if (error.idempotencyKey) {
            pendingOp = {
              key: error.idempotencyKey,
              fingerprint,
              expectedVersion,
            };
          }
        } else {
          pendingOp = null;
        }

        return result;
      } finally {
        inFlight = false;
      }
    },
  };
}

/** Adaptor bawaan untuk pengembangan lokal (simulator SQLite `/api/demo`). */
export const localWorkspaceApi: WorkspaceApiAdapter = createLocalDemoAdapter();
