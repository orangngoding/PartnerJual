import type { ServerClock, ServerClockSnapshot } from "./types.ts";

/** Menghitung waktu server saat ini dari offset hasil sinkronisasi. */
export function serverNowFromOffset(
  offsetMs: number,
  clientNow = Date.now(),
): number {
  const safeOffset = Number.isFinite(offsetMs) ? offsetMs : 0;
  return clientNow + safeOffset;
}

/** Menghitung sisa milidetik menuju tenggat absolut server (batas eksklusif sesuai domain). */
export function remainingMsFromOffset(
  expiresAt: number,
  offsetMs: number,
  clientNow = Date.now(),
): number {
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) return 0;
  return Math.max(0, expiresAt - serverNowFromOffset(offsetMs, clientNow));
}

/** Menghitung sisa detik bulat ke atas agar hitung mundur tidak melompat prematur ke 0. */
export function remainingSecondsFromOffset(
  expiresAt: number,
  offsetMs: number,
  clientNow = Date.now(),
): number {
  return Math.ceil(remainingMsFromOffset(expiresAt, offsetMs, clientNow) / 1000);
}

/** Sinkronisasi jam server tanpa bergantung pada keakuratan jam lokal perangkat. */
export function createServerClock(initialOffsetMs = 0): ServerClock {
  let offset = Number.isFinite(initialOffsetMs) ? initialOffsetMs : 0;
  let lastServerTime: number | null = null;
  let lastSyncedAt: number | null = null;

  return {
    sync(serverTime: number, clientNow = Date.now()): ServerClockSnapshot {
      if (Number.isFinite(serverTime) && Number.isFinite(clientNow)) {
        offset = serverTime - clientNow;
        lastServerTime = serverTime;
        lastSyncedAt = clientNow;
      }
      return {
        offsetMs: offset,
        lastServerTime,
        lastSyncedAt,
      };
    },
    now(clientNow = Date.now()): number {
      return serverNowFromOffset(offset, clientNow);
    },
    offsetMs(): number {
      return offset;
    },
    remainingMs(expiresAt: number, clientNow = Date.now()): number {
      return remainingMsFromOffset(expiresAt, offset, clientNow);
    },
    remainingSeconds(expiresAt: number, clientNow = Date.now()): number {
      return remainingSecondsFromOffset(expiresAt, offset, clientNow);
    },
    isExpired(expiresAt: number, clientNow = Date.now()): boolean {
      return remainingMsFromOffset(expiresAt, offset, clientNow) <= 0;
    },
    snapshot(): ServerClockSnapshot {
      return {
        offsetMs: offset,
        lastServerTime,
        lastSyncedAt,
      };
    },
  };
}
