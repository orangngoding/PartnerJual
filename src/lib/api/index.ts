export type {
  ApiError,
  ApiErrorCode,
  ApiOperation,
  ApprovePoCommand,
  CommandResult,
  CommandSuccess,
  FetchLike,
  QueryResult,
  ReadWorkspaceQuery,
  RefreshResult,
  ReviseDraftCommand,
  ServerClock,
  ServerClockSnapshot,
  ServerMeta,
  StateVersion,
  WorkspaceApiAdapter,
  WorkspaceCommand,
  WorkspaceCommandApi,
  WorkspaceQueryApi,
  WorkspaceSnapshot,
} from "./types.ts";

export {
  createServerClock,
  remainingMsFromOffset,
  remainingSecondsFromOffset,
  serverNowFromOffset,
} from "./time.ts";

export {
  normalizeHttpError,
  normalizeInvalidResponse,
  normalizeTransportError,
  parseRetryAfterMs,
} from "./errors.ts";

export {
  createLocalDemoAdapter,
  type LocalDemoAdapterOptions,
} from "./local-adapter.ts";

export {
  createWorkspaceSession,
  localWorkspaceApi,
  type DispatchOptions,
  type WorkspaceSession,
} from "./client.ts";
