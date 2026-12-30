import { int, paramsValid, type Stage, type State } from "../domain.ts";
import { examples, routes } from "../lab.ts";
import {
  normalizeHttpError,
  normalizeInvalidResponse,
  normalizeTransportError,
} from "./errors.ts";
import { createServerClock } from "./time.ts";
import type {
  ApprovePoCommand,
  CommandResult,
  FetchLike,
  QueryResult,
  ReadWorkspaceQuery,
  ReviseDraftCommand,
  ServerClock,
  StateVersion,
  WorkspaceApiAdapter,
  WorkspaceCommand,
  WorkspaceSnapshot,
} from "./types.ts";

const IDEMPOTENCY_KEY_PATTERN = /^[a-z0-9-]{8,70}$/i;
const DEFAULT_QUERY_TIMEOUT_MS = 10_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 17_000;

export type LocalDemoAdapterOptions = {
  endpoint?: string;
  transport?: FetchLike;
  clock?: ServerClock;
  now?: () => number;
  generateKey?: () => string;
  queryTimeoutMs?: number;
  commandTimeoutMs?: number;
};

function defaultTransport(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  return globalThis.fetch(input, init);
}

const STAGES: readonly Stage[] = [
  "shop",
  "payment",
  "expired",
  "paid",
  "delivered",
  "claim",
  "declined",
  "plan",
  "blocked",
  "ordered",
  "received",
];

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && int(value, 0, max);
}

function validCart(value: unknown) {
  return (
    record(value) &&
    count(value.coffee, 10) &&
    count(value.sugar, 15) &&
    value.coffee + value.sugar > 0
  );
}

function isValidState(s: unknown): s is State {
  if (!record(s) || !record(s.params)) return false;
  const { params, previous, lab } = s;
  return (
    isValidVersion(s) &&
    STAGES.some((stage) => stage === s.stage) &&
    typeof params.budget === "number" &&
    typeof params.lead === "number" &&
    typeof params.freight === "number" &&
    (params.priority === "target" || params.priority === "hemat") &&
    paramsValid({
      budget: params.budget,
      lead: params.lead,
      freight: params.freight,
      priority: params.priority,
    }) &&
    validCart(s.order) &&
    (s.chatCart === null || validCart(s.chatCart)) &&
    count(s.expires) &&
    (s.stage !== "payment" || s.expires > 0) &&
    typeof s.handoff === "boolean" &&
    typeof s.reason === "string" &&
    count(s.received, 10) &&
    count(s.duplicate) &&
    count(s.draft) &&
    Array.isArray(s.logs) &&
    s.logs.every(
      (entry: unknown) =>
        record(entry) &&
        typeof entry.title === "string" &&
        typeof entry.detail === "string" &&
        Number.isSafeInteger(entry.at) &&
        typeof entry.role === "string" &&
        ["TOOL", "POLICY", "WORKER", "HUMAN", "SIMULATOR", "MODEL"].includes(
          entry.role,
        ),
    ) &&
    Array.isArray(s.messages) &&
    s.messages.every(
      (message: unknown) =>
        record(message) &&
        typeof message.text === "string" &&
        ["agent", "guest", "staff"].some((from) => from === message.from),
    ) &&
    (previous === null ||
      (record(previous) &&
        typeof previous.id === "string" &&
        typeof previous.vendor === "string" &&
        count(previous.qty, 10) &&
        count(previous.days, 7) &&
        count(previous.cost))) &&
    (lab === undefined ||
      (record(lab) &&
        count(lab.index, examples.length - 1) &&
        count(lab.value, examples[lab.index][3]) &&
        typeof lab.flag === "boolean" &&
        typeof lab.route === "string" &&
        Object.hasOwn(routes, lab.route) &&
        typeof lab.fact === "string" &&
        typeof lab.detail === "string" &&
        typeof lab.mode === "string"))
  );
}

function isValidVersion(v: unknown): boolean {
  return (
    record(v) &&
    typeof v.generation === "string" &&
    v.generation.trim().length > 0 &&
    typeof v.revision === "number" &&
    Number.isSafeInteger(v.revision) &&
    v.revision >= 1
  );
}

function parseSnapshot(
  raw: unknown,
  headers?: Headers,
): WorkspaceSnapshot | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const body = raw as Record<string, unknown>;
  if (!isValidState(body.state)) return undefined;
  if (!count(body.serverTime, 8_640_000_000_000_000)) return undefined;
  if (body.model !== null && typeof body.model !== "string") return undefined;

  const requestId = headers?.get("x-request-id")?.trim() || undefined;
  return {
    state: body.state,
    version: {
      generation: body.state.generation,
      revision: body.state.revision,
    },
    serverTime: body.serverTime,
    model: body.model,
    ...(requestId ? { requestId } : {}),
  };
}

function createTimedSignal(timeoutMs: number, externalSignal?: AbortSignal) {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const cleanup = () => {
    if (timer !== null) clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  };

  return {
    signal: controller.signal,
    hasTimedOut: () => timedOut,
    cleanup,
  };
}

async function readJsonSafe(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

/**
 * Adaptor lokal untuk simulator SQLite `/api/demo`.
 * Memisahkan antarmuka dari transport HTTP serta menyamakan kontrak dengan target API `/v1/*`.
 */
export function createLocalDemoAdapter(
  options: LocalDemoAdapterOptions = {},
): WorkspaceApiAdapter {
  const endpoint = options.endpoint ?? "/api/demo";
  const transport = options.transport ?? defaultTransport;
  const clock = options.clock ?? createServerClock();
  const now = options.now ?? (() => Date.now());
  const generateKey = options.generateKey ?? (() => crypto.randomUUID());
  const defaultQueryTimeoutMs =
    options.queryTimeoutMs ?? DEFAULT_QUERY_TIMEOUT_MS;
  const defaultCommandTimeoutMs =
    options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;

  // GET dan POST berbagi urutan. Respons yang mendahului permintaan baru
  // tidak boleh menggeser hitung mundur, sekalipun tiba paling akhir.
  let sequence = 0;
  let lastVersion: StateVersion | undefined;
  const readSnapshot = (raw: unknown, response: Response, ticket: number) => {
    const snapshot = parseSnapshot(raw, response.headers);
    if (!snapshot) return undefined;
    const { version, serverTime } = snapshot;
    if (
      lastVersion?.generation === version.generation &&
      version.revision < lastVersion.revision
    )
      return undefined;
    if (
      ticket === sequence &&
      (response.ok || response.status === 409 || response.status === 422)
    ) {
      lastVersion = version;
      clock.sync(serverTime, now());
    }
    return snapshot;
  };

  const query = {
    async readState(params: ReadWorkspaceQuery = {}): Promise<QueryResult> {
      const url = endpoint + (params.startFromShop ? "?start=1" : "");
      const timeoutMs = params.timeoutMs ?? defaultQueryTimeoutMs;
      const timed = createTimedSignal(timeoutMs, params.signal);
      const ticket = ++sequence;

      try {
        const response = await transport(url, {
          method: "GET",
          cache: "no-store",
          signal: timed.signal,
        });
        const raw = await readJsonSafe(response);
        timed.signal.throwIfAborted();
        const snapshot = readSnapshot(raw, response, ticket);

        if (!response.ok) {
          return {
            ok: false,
            error: normalizeHttpError({
              status: response.status,
              headers: response.headers,
              body: raw,
              operation: "query",
              latest: snapshot,
              now: now(),
            }),
          };
        }

        if (!snapshot) {
          return {
            ok: false,
            error: normalizeInvalidResponse({
              status: response.status,
              headers: response.headers,
              operation: "query",
            }),
          };
        }

        return { ok: true, ...snapshot };
      } catch (error) {
        return {
          ok: false,
          error: normalizeTransportError({
            error,
            timedOut: timed.hasTimedOut(),
            operation: "query",
          }),
        };
      } finally {
        timed.cleanup();
      }
    },
  };

  const execute = async (cmd: WorkspaceCommand): Promise<CommandResult> => {
    const ticket = ++sequence;
    const key = cmd.idempotencyKey ?? generateKey();
    if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
      return {
        ok: false,
        error: {
          code: "BAD_REQUEST",
          status: null,
          message: "Kunci idempotensi tidak valid.",
          retryable: false,
          uncertain: false,
          requiresReload: false,
        },
      };
    }

    if (!isValidVersion(cmd.expectedVersion)) {
      return {
        ok: false,
        error: {
          code: "BAD_REQUEST",
          status: null,
          message: "Versi data tidak valid. Muat ulang terlebih dahulu.",
          retryable: false,
          uncertain: false,
          requiresReload: true,
        },
      };
    }

    const timeoutMs = cmd.timeoutMs ?? defaultCommandTimeoutMs;
    const timed = createTimedSignal(timeoutMs, cmd.signal);

    try {
      const response = await transport(endpoint, {
        method: "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        body: JSON.stringify({
          action: cmd.action,
          useModel: cmd.useModel ?? false,
          generation: cmd.expectedVersion.generation,
          revision: cmd.expectedVersion.revision,
        }),
        signal: timed.signal,
      });

      const raw = await readJsonSafe(response);
      timed.signal.throwIfAborted();
      const snapshot = readSnapshot(raw, response, ticket);

      if (!response.ok) {
        return {
          ok: false,
          error: normalizeHttpError({
            status: response.status,
            headers: response.headers,
            body: raw,
            operation: "command",
            idempotencyKey: key,
            latest: snapshot,
            now: now(),
          }),
        };
      }

      if (!snapshot) {
        return {
          ok: false,
          error: normalizeInvalidResponse({
            status: response.status,
            headers: response.headers,
            operation: "command",
            idempotencyKey: key,
          }),
        };
      }

      return {
        ok: true,
        ...snapshot,
        idempotencyKey: key,
      };
    } catch (error) {
      return {
        ok: false,
        error: normalizeTransportError({
          error,
          timedOut: timed.hasTimedOut(),
          operation: "command",
          idempotencyKey: key,
        }),
      };
    } finally {
      timed.cleanup();
    }
  };

  const command = {
    execute,
    reviseDraft(cmd: ReviseDraftCommand): Promise<CommandResult> {
      const { params, ...rest } = cmd;
      return execute({
        ...rest,
        action: { type: "plan", params },
      });
    },
    approvePo(cmd: ApprovePoCommand): Promise<CommandResult> {
      return execute({
        ...cmd,
        action: { type: "approve" },
      });
    },
  };

  return {
    kind: "local-demo",
    query,
    command,
    clock,
  };
}
