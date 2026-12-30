import type {
  ApiError,
  ApiErrorCode,
  ApiOperation,
  WorkspaceSnapshot,
} from "./types.ts";

const UNCERTAIN_COMMAND_MESSAGE =
  "Hasil belum diketahui. Muat ulang sebelum mencoba lagi.";

function safeMessage(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  const raw =
    typeof record.error === "string"
      ? record.error
      : typeof record.message === "string"
        ? record.message
        : "";
  const trimmed = raw.trim();
  return trimmed.length > 300 ? trimmed.slice(0, 300) : trimmed;
}

function safeBodyCode(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const raw = (body as Record<string, unknown>).code;
  return typeof raw === "string" ? raw.trim().toUpperCase() : "";
}

function extractRequestId(headers?: Headers, body?: unknown): string | undefined {
  const fromHeader = headers?.get("x-request-id")?.trim();
  if (fromHeader) return fromHeader;
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    const raw =
      typeof record.request_id === "string"
        ? record.request_id
        : typeof record.requestId === "string"
          ? record.requestId
          : "";
    if (raw.trim()) return raw.trim();
  }
  return undefined;
}

function extractDetails(
  body?: unknown,
): Readonly<Record<string, string>> | undefined {
  if (!body || typeof body !== "object") return undefined;
  const raw = (body as Record<string, unknown>).details;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    ([, v]) => typeof v === "string" && v.trim().length > 0,
  ) as [string, string][];
  if (!entries.length) return undefined;
  return Object.fromEntries(entries);
}

/** Membaca header Retry-After dalam bentuk detik bulat atau tanggal HTTP. */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  now = Date.now(),
): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isSafeInteger(seconds) ? seconds * 1000 : undefined;
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isFinite(timestamp)) {
    return Math.max(0, timestamp - now);
  }
  return undefined;
}

function classifyConflict(
  bodyCode: string,
  message: string,
): "VERSION_CONFLICT" | "IDEMPOTENCY_CONFLICT" {
  if (
    bodyCode === "IDEMPOTENCY_CONFLICT" ||
    /id permintaan|idempotency/i.test(message)
  ) {
    return "IDEMPOTENCY_CONFLICT";
  }
  return "VERSION_CONFLICT";
}

export type NormalizeHttpErrorInput = {
  status: number;
  headers?: Headers;
  body?: unknown;
  operation: ApiOperation;
  idempotencyKey?: string;
  latest?: WorkspaceSnapshot;
  now?: number;
};

/** Menormalisasi galat HTTP ke kontrak ApiError yang konsisten untuk UI & pengujian. */
export function normalizeHttpError(input: NormalizeHttpErrorInput): ApiError {
  const {
    status,
    headers,
    body,
    operation,
    idempotencyKey,
    latest,
    now = Date.now(),
  } = input;
  const serverMsg = safeMessage(body);
  const bodyCode = safeBodyCode(body);
  const requestId = extractRequestId(headers, body);
  const retryAfterMs = parseRetryAfterMs(headers?.get("retry-after"), now);
  const details = extractDetails(body);
  const hasStructuredMessage = serverMsg.length > 0;

  let code: ApiErrorCode;
  let retryable = false;
  let uncertain = false;
  let requiresReload = false;
  let fallbackMessage: string;

  switch (status) {
    case 400:
      code = "BAD_REQUEST";
      fallbackMessage = "Periksa parameter tindakan.";
      break;
    case 401:
      code = "UNAUTHORIZED";
      uncertain = true;
      requiresReload = true;
      fallbackMessage = "Sesi telah berakhir. Muat ulang.";
      break;
    case 403:
      code = "FORBIDDEN";
      requiresReload = true;
      fallbackMessage = "Sesi tidak valid. Muat ulang.";
      break;
    case 404:
      code = "NOT_FOUND";
      fallbackMessage = "Data tidak ditemukan atau di luar hak akses.";
      break;
    case 409:
      code = classifyConflict(bodyCode, serverMsg);
      requiresReload = true;
      fallbackMessage =
        code === "IDEMPOTENCY_CONFLICT"
          ? "ID permintaan sudah digunakan."
          : "Data berubah. Tinjau lagi sebelum melanjutkan.";
      break;
    case 413:
      code = "PAYLOAD_TOO_LARGE";
      fallbackMessage = "Data terlalu besar.";
      break;
    case 422:
      code = "VALIDATION_ERROR";
      fallbackMessage = "Aksi tidak dapat diproses. Periksa kembali data.";
      break;
    case 429:
      code = "RATE_LIMITED";
      retryable = true;
      fallbackMessage = "Batas latihan tercapai. Coba satu menit lagi.";
      break;
    case 502:
    case 504:
      code = "SERVICE_UNAVAILABLE";
      retryable = true;
      uncertain = operation === "command";
      requiresReload = operation === "command";
      fallbackMessage =
        operation === "command"
          ? UNCERTAIN_COMMAND_MESSAGE
          : "Layanan sedang tidak tersedia. Periksa ulang status server.";
      break;
    case 503:
      code = "SERVICE_UNAVAILABLE";
      retryable = true;
      uncertain = operation === "command" && !hasStructuredMessage;
      requiresReload = operation === "command" && !hasStructuredMessage;
      fallbackMessage =
        operation === "command"
          ? UNCERTAIN_COMMAND_MESSAGE
          : "Layanan sedang tidak tersedia. Coba lagi.";
      break;
    default:
      code = status >= 500 ? "SERVER_ERROR" : "BAD_REQUEST";
      retryable = status >= 500;
      uncertain = status >= 500 && operation === "command" && !hasStructuredMessage;
      requiresReload =
        status >= 500 && operation === "command" && !hasStructuredMessage;
      fallbackMessage =
        operation === "command" && uncertain
          ? UNCERTAIN_COMMAND_MESSAGE
          : "Terjadi gangguan server. Periksa ulang status server.";
      break;
  }

  return {
    code,
    status,
    message: serverMsg || fallbackMessage,
    retryable,
    uncertain,
    requiresReload,
    ...(requestId ? { requestId } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
    ...(details ? { details } : {}),
    ...(latest ? { latest } : {}),
  };
}

export type NormalizeTransportErrorInput = {
  error: unknown;
  timedOut: boolean;
  operation: ApiOperation;
  idempotencyKey?: string;
};

/** Menormalisasi kegagalan jaringan atau timeout menjadi ApiError yang jujur terhadap ketidakpastian. */
export function normalizeTransportError(
  input: NormalizeTransportErrorInput,
): ApiError {
  const { error, timedOut, operation, idempotencyKey } = input;
  const isTimeout =
    timedOut ||
    (error instanceof Error && error.name === "TimeoutError");
  const code: ApiErrorCode = isTimeout ? "TIMEOUT" : "NETWORK_ERROR";

  if (operation === "command") {
    return {
      code,
      status: null,
      message: UNCERTAIN_COMMAND_MESSAGE,
      retryable: true,
      uncertain: true,
      requiresReload: true,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    };
  }

  return {
    code,
    status: null,
    message: isTimeout
      ? "Koneksi habis waktu. Periksa ulang status server."
      : "Koneksi gagal. Periksa ulang status server.",
    retryable: true,
    uncertain: false,
    requiresReload: false,
  };
}

/** Menormalisasi respons HTTP 2xx yang tidak sesuai bentuk kontrak JSON. */
export function normalizeInvalidResponse(input: {
  status: number;
  headers?: Headers;
  operation: ApiOperation;
  idempotencyKey?: string;
}): ApiError {
  const { status, headers, operation, idempotencyKey } = input;
  const requestId = extractRequestId(headers);
  const uncertain = operation === "command";
  return {
    code: "INVALID_RESPONSE",
    status,
    message: uncertain
      ? UNCERTAIN_COMMAND_MESSAGE
      : "Respons server tidak valid. Periksa ulang status server.",
    retryable: true,
    uncertain,
    requiresReload: uncertain,
    ...(requestId ? { requestId } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
  };
}
