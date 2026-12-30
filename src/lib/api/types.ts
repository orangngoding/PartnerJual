import type { Action, Params, State } from "../domain.ts";

/** Versi keadaan dan identitas sesi dari server (dipakai untuk kontrol konkurensi 409). */
export type StateVersion = {
  readonly generation: string;
  readonly revision: number;
};

/** Metadata runtime aman yang dikembalikan server (tanpa rahasia atau kunci). */
export type ServerMeta = {
  readonly serverTime: number;
  readonly model: string | null;
  readonly requestId?: string;
};

/** Snapshot proyeksi otoritatif dari server. */
export type WorkspaceSnapshot = ServerMeta & {
  readonly state: State;
  readonly version: StateVersion;
};

/** Parameter operasi baca (Query). */
export type ReadWorkspaceQuery = {
  /** True saat membuka etalase untuk inisialisasi skenario awal bila belum ada sesi. */
  readonly startFromShop?: boolean;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
};

/** Permintaan operasi tulis (Command) berversi dan idempoten. */
export type WorkspaceCommand = {
  readonly action: Action;
  readonly expectedVersion: StateVersion;
  readonly useModel?: boolean;
  /**
   * Kunci idempotensi untuk satu operasi logis.
   * Pengulangan permintaan identik memakai kunci yang sama agar tidak menggandakan efek.
   */
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
};

/** Kontrak perintah terfokus untuk revisi draf pengadaan. */
export type ReviseDraftCommand = Omit<WorkspaceCommand, "action"> & {
  readonly params: Params;
};

/** Kontrak perintah terfokus untuk persetujuan PO. */
export type ApprovePoCommand = Omit<WorkspaceCommand, "action">;

/** Klasifikasi kode kegagalan ternormalisasi lintas adaptor (lokal maupun HTTP v1). */
export type ApiErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VERSION_CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "VALIDATION_ERROR"
  | "RATE_LIMITED"
  | "SERVICE_UNAVAILABLE"
  | "SERVER_ERROR"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "INVALID_RESPONSE"
  | "REQUEST_IN_FLIGHT"
  | "UNCERTAIN_STATE";

/** Jenis operasi jaringan untuk menentukan apakah kegagalan meninggalkan hasil ambigu. */
export type ApiOperation = "query" | "command";

/** Bentuk kegagalan ternormalisasi (kontrak galat lintas adaptor). */
export type ApiError = {
  readonly code: ApiErrorCode;
  readonly status: number | null;
  readonly message: string;
  readonly retryable: boolean;
  /** True bila efek di server tidak dapat dipastikan dan wajib baca ulang sebelum aksi baru. */
  readonly uncertain: boolean;
  /** True bila dialog/konfirmasi lama harus ditutup dan data terbaru perlu ditinjau ulang. */
  readonly requiresReload: boolean;
  readonly requestId?: string;
  readonly retryAfterMs?: number;
  readonly idempotencyKey?: string;
  readonly details?: Readonly<Record<string, string>>;
  /** Snapshot terbaru dari server bila disertakan bersama respons galat (mis. 409 atau 422). */
  readonly latest?: WorkspaceSnapshot;
};

export type QueryResult =
  | ({ readonly ok: true } & WorkspaceSnapshot)
  | { readonly ok: false; readonly error: ApiError };

export type CommandSuccess = WorkspaceSnapshot & {
  readonly ok: true;
  readonly idempotencyKey: string;
};

export type CommandResult =
  | CommandSuccess
  | { readonly ok: false; readonly error: ApiError };

export type RefreshResult =
  | ({ readonly ok: true; readonly stale: false } & WorkspaceSnapshot)
  | { readonly ok: false; readonly stale: true }
  | { readonly ok: false; readonly stale: false; readonly error: ApiError };

/** Status sinkronisasi jam server. */
export type ServerClockSnapshot = {
  /** Selisih waktu server terhadap jam klien (serverTime - clientNow, ms). */
  readonly offsetMs: number;
  readonly lastServerTime: number | null;
  readonly lastSyncedAt: number | null;
};

export interface ServerClock {
  sync(serverTime: number, clientNow?: number): ServerClockSnapshot;
  now(clientNow?: number): number;
  offsetMs(): number;
  remainingMs(expiresAt: number, clientNow?: number): number;
  remainingSeconds(expiresAt: number, clientNow?: number): number;
  isExpired(expiresAt: number, clientNow?: number): boolean;
  snapshot(): ServerClockSnapshot;
}

/** Antarmuka Query terpisah (baca saja, tanpa mutasi). */
export interface WorkspaceQueryApi {
  readState(query?: ReadWorkspaceQuery): Promise<QueryResult>;
}

/** Antarmuka Command terpisah (mutasi berversi dan idempoten). */
export interface WorkspaceCommandApi {
  execute(command: WorkspaceCommand): Promise<CommandResult>;
  reviseDraft(command: ReviseDraftCommand): Promise<CommandResult>;
  approvePo(command: ApprovePoCommand): Promise<CommandResult>;
}

/** Kontrak adaptor penuh yang memisahkan antarmuka dari mekanisme transport/backend. */
export interface WorkspaceApiAdapter {
  readonly kind: "local-demo" | "http-v1";
  readonly query: WorkspaceQueryApi;
  readonly command: WorkspaceCommandApi;
  readonly clock: ServerClock;
}

/** Transport HTTP minimal yang dapat disuntikkan untuk pengujian kontrak. */
export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;
