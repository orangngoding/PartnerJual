import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { seed, transition, simulate } from "../src/lib/domain.ts";
import {
  createServerClock,
  remainingSecondsFromOffset,
  normalizeHttpError,
  normalizeTransportError,
  createLocalDemoAdapter,
  createWorkspaceSession,
} from "../src/lib/api/index.ts";

/**
 * In-memory simulator matching /api/demo concurrency, version, and idempotency rules.
 * Used to exercise the real local adapter & session client across timeout, replay,
 * version conflict, validation failure, and clock skew without mocking the adapter itself.
 */
function createFakeDemoServer(initialScenario = "revision", initialNow = 1_700_000_000_000) {
  let state = seed(initialScenario, initialNow);
  let now = initialNow;
  let model = null;
  const keys = new Map();
  const requests = [];
  let postHook = null;
  let getHook = null;

  const json = (payload, status = 200, headers = {}) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        ...headers,
      },
    });

  const transport = async (input, init = {}) => {
    const url = typeof input === "string" ? input : String(input);
    const method = (init.method || "GET").toUpperCase();
    const headers = new Headers(init.headers);
    const record = {
      url,
      method,
      cache: init.cache,
      idempotencyKey: headers.get("Idempotency-Key"),
      contentType: headers.get("Content-Type"),
      body: typeof init.body === "string" ? init.body : null,
      signal: init.signal,
    };
    requests.push(record);

    if (method === "GET") {
      if (getHook) {
        const overridden = await getHook(record, { state, now });
        if (overridden) return overridden;
      }
      return json({ state, serverTime: now, error: "", model }, 200);
    }

    const applyCommit = () => {
      const key = record.idempotencyKey;
      const raw = record.body ?? "";
      const parsed = JSON.parse(raw);
      const digest = createHash("sha256").update(raw).digest("hex");

      if (keys.has(key)) {
        return keys.get(key) === digest
          ? json({ state, serverTime: now, error: "", model }, 200)
          : json(
              {
                state,
                serverTime: now,
                error: "ID permintaan sudah digunakan.",
                model,
              },
              409,
            );
      }

      if (
        parsed.revision !== state.revision ||
        parsed.generation !== state.generation
      ) {
        return json(
          {
            state,
            serverTime: now,
            error: "Data berubah. Tinjau lagi sebelum melanjutkan.",
            model,
          },
          409,
        );
      }

      try {
        const next = transition(state, parsed.action, now);
        state = next;
        if (parsed.action.type === "reset") keys.clear();
        keys.set(key, digest);
        return json({ state, serverTime: now, error: "", model }, 200);
      } catch (err) {
        return json(
          {
            state,
            serverTime: now,
            error: err instanceof Error ? err.message : "Aksi ditolak.",
            model,
          },
          422,
        );
      }
    };

    if (postHook) {
      const overridden = await postHook(record, applyCommit, { state, now });
      if (overridden) return overridden;
    }

    return applyCommit();
  };

  return {
    transport,
    requests,
    getState: () => state,
    setState: (next) => {
      state = next;
    },
    advanceNow: (ms) => {
      now += ms;
    },
    setNow: (ts) => {
      now = ts;
    },
    setModel: (name) => {
      model = name;
    },
    onPost: (fn) => {
      postHook = fn;
    },
    onGet: (fn) => {
      getHook = fn;
    },
  };
}

function waitForAbort(signal) {
  return new Promise((_, reject) => {
    const abortError = () => {
      const err = new Error("Aborted");
      err.name = "AbortError";
      return err;
    };
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    signal?.addEventListener("abort", () => reject(abortError()), { once: true });
  });
}

test("ServerClock handles positive/negative skew and exclusive expiry boundary", () => {
  const clock = createServerClock();
  const clientNow = 1_700_000_000_000;

  // Server ahead by 90 seconds
  const snapAhead = clock.sync(clientNow + 90_000, clientNow);
  assert.equal(snapAhead.offsetMs, 90_000);
  assert.equal(clock.now(clientNow), clientNow + 90_000);
  const expiresAt = clientNow + 90_000 + 30_000; // 30s left on server
  assert.equal(clock.remainingSeconds(expiresAt, clientNow), 30);
  assert.equal(clock.isExpired(expiresAt, clientNow), false);

  // Exact expiry boundary is exclusive (expiresAt === serverNow -> expired)
  assert.equal(clock.remainingSeconds(expiresAt, clientNow + 29_999), 1);
  assert.equal(clock.isExpired(expiresAt, clientNow + 29_999), false);
  assert.equal(clock.remainingSeconds(expiresAt, clientNow + 30_000), 0);
  assert.equal(clock.isExpired(expiresAt, clientNow + 30_000), true);

  // Server behind client by 120 seconds (must not expire prematurely)
  clock.sync(clientNow - 120_000, clientNow);
  assert.equal(clock.offsetMs(), -120_000);
  const expiresBehind = clientNow - 120_000 + 60_000;
  assert.equal(clock.remainingSeconds(expiresBehind, clientNow), 60);
  assert.equal(
    remainingSecondsFromOffset(expiresBehind, clock.offsetMs(), clientNow),
    60,
  );
  assert.equal(clock.isExpired(expiresBehind, clientNow), false);

  // Invalid serverTime must not corrupt previously synced offset
  clock.sync(Number.NaN, clientNow);
  assert.equal(clock.offsetMs(), -120_000);
});

test("normalizeHttpError maps status codes, Retry-After, and conflict variants", () => {
  const cases = [
    {
      status: 400,
      body: { error: "Periksa parameter tindakan." },
      operation: "command",
      want: {
        code: "BAD_REQUEST",
        retryable: false,
        uncertain: false,
        requiresReload: false,
      },
    },
    {
      status: 401,
      body: { error: "Sesi telah berakhir. Muat ulang." },
      operation: "command",
      want: {
        code: "UNAUTHORIZED",
        retryable: false,
        uncertain: true,
        requiresReload: true,
      },
    },
    {
      status: 403,
      body: { error: "Sesi tidak valid. Muat ulang." },
      operation: "command",
      want: {
        code: "FORBIDDEN",
        retryable: false,
        uncertain: false,
        requiresReload: true,
      },
    },
    {
      status: 409,
      body: { error: "Data berubah. Tinjau lagi sebelum melanjutkan." },
      operation: "command",
      want: {
        code: "VERSION_CONFLICT",
        retryable: false,
        uncertain: false,
        requiresReload: true,
      },
    },
    {
      status: 409,
      body: { error: "ID permintaan sudah digunakan." },
      operation: "command",
      want: {
        code: "IDEMPOTENCY_CONFLICT",
        retryable: false,
        uncertain: false,
        requiresReload: true,
      },
    },
    {
      status: 413,
      body: { error: "Data terlalu besar." },
      operation: "command",
      want: {
        code: "PAYLOAD_TOO_LARGE",
        retryable: false,
        uncertain: false,
        requiresReload: false,
      },
    },
    {
      status: 422,
      body: { error: "Kurang Rp20.000. Keranjang tetap." },
      operation: "command",
      want: {
        code: "VALIDATION_ERROR",
        retryable: false,
        uncertain: false,
        requiresReload: false,
      },
    },
    {
      status: 429,
      body: { error: "Batas latihan tercapai. Coba satu menit lagi." },
      headers: { "Retry-After": "45", "X-Request-Id": "req-429" },
      operation: "command",
      want: {
        code: "RATE_LIMITED",
        retryable: true,
        uncertain: false,
        requiresReload: false,
        retryAfterMs: 45_000,
        requestId: "req-429",
      },
    },
    {
      status: 503,
      body: { error: "Model gagal atau usulannya tidak valid." },
      operation: "command",
      want: {
        code: "SERVICE_UNAVAILABLE",
        retryable: true,
        uncertain: false,
        requiresReload: false,
      },
    },
    {
      status: 502,
      body: null,
      operation: "command",
      want: {
        code: "SERVICE_UNAVAILABLE",
        retryable: true,
        uncertain: true,
        requiresReload: true,
      },
    },
    {
      status: 504,
      body: null,
      operation: "query",
      want: {
        code: "SERVICE_UNAVAILABLE",
        retryable: true,
        uncertain: false,
        requiresReload: false,
      },
    },
  ];

  for (const c of cases) {
    const err = normalizeHttpError({
      status: c.status,
      headers: new Headers(c.headers ?? {}),
      body: c.body,
      operation: c.operation,
      now: 1_700_000_000_000,
    });
    assert.equal(err.code, c.want.code, `status ${c.status} code`);
    assert.equal(err.status, c.status, `status ${c.status}`);
    assert.equal(err.retryable, c.want.retryable, `status ${c.status} retryable`);
    assert.equal(err.uncertain, c.want.uncertain, `status ${c.status} uncertain`);
    assert.equal(
      err.requiresReload,
      c.want.requiresReload,
      `status ${c.status} requiresReload`,
    );
    if (c.want.retryAfterMs !== undefined)
      assert.equal(err.retryAfterMs, c.want.retryAfterMs);
    if (c.want.requestId !== undefined)
      assert.equal(err.requestId, c.want.requestId);
    assert.ok(err.message.length > 0);
  }

  const timeoutErr = normalizeTransportError({
    error: new Error("timeout"),
    timedOut: true,
    operation: "command",
    idempotencyKey: "11111111-1111-4111-8111-111111111111",
  });
  assert.equal(timeoutErr.code, "TIMEOUT");
  assert.equal(timeoutErr.uncertain, true);
  assert.equal(timeoutErr.requiresReload, true);
  assert.equal(timeoutErr.retryable, true);
  assert.equal(
    timeoutErr.idempotencyKey,
    "11111111-1111-4111-8111-111111111111",
  );
  assert.match(timeoutErr.message, /Hasil belum diketahui/);
});

test("LocalDemoAdapter query reads authoritative state, respects startFromShop, and syncs server clock", async () => {
  const clientNow = 1_700_000_000_000;
  const server = createFakeDemoServer("revision", clientNow + 45_000);
  const adapter = createLocalDemoAdapter({
    transport: server.transport,
    now: () => clientNow,
  });

  const res = await adapter.query.readState({ startFromShop: true });
  assert.equal(res.ok, true);
  assert.equal(server.requests[0].url, "/api/demo?start=1");
  assert.equal(server.requests[0].method, "GET");
  assert.equal(server.requests[0].cache, "no-store");
  assert.equal(res.version.revision, 1);
  assert.equal(res.version.generation, res.state.generation);
  assert.equal(adapter.clock.offsetMs(), 45_000);
  // Preserves D06 B6 baseline calculations
  assert.equal(simulate(res.state.params).best?.id, "B6");
  assert.equal(simulate(res.state.params).best?.cost, 340000);
});

test("LocalDemoAdapter command supports draft revision, PO approval, replay with same key, and rejects key reuse with different payload", async () => {
  const server = createFakeDemoServer("revision");
  const adapter = createLocalDemoAdapter({ transport: server.transport });

  const initial = await adapter.query.readState();
  assert.equal(initial.ok, true);

  // 1. Revise draft via typed helper (D10: freight 10.000 -> 25.000 => B6 Rp355.000)
  const reviseKey = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const revised = await adapter.command.reviseDraft({
    expectedVersion: initial.version,
    idempotencyKey: reviseKey,
    params: { ...initial.state.params, freight: 25000 },
  });
  assert.equal(revised.ok, true);
  assert.equal(revised.version.revision, initial.version.revision + 1);
  assert.equal(revised.state.params.freight, 25000);
  assert.equal(simulate(revised.state.params).best?.cost, 355000);

  // Ensure wire payload contains only expected keys, never client-calculated prices/balances
  const sentBody = JSON.parse(server.requests[1].body);
  assert.deepEqual(Object.keys(sentBody).sort(), [
    "action",
    "generation",
    "revision",
    "useModel",
  ]);
  assert.equal(server.requests[1].idempotencyKey, reviseKey);

  // 2. Approve PO via typed helper
  const approveKey = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const approved = await adapter.command.approvePo({
    expectedVersion: revised.version,
    idempotencyKey: approveKey,
  });
  assert.equal(approved.ok, true);
  assert.equal(approved.state.stage, "ordered");
  assert.equal(approved.idempotencyKey, approveKey);
  assert.equal(
    approved.state.logs.filter((l) => l.title.includes("menerima PO")).length,
    1,
  );

  // 3. Replay identical approve command with the SAME key -> 200, no second PO
  const replay = await adapter.command.approvePo({
    expectedVersion: revised.version,
    idempotencyKey: approveKey,
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.state.revision, approved.state.revision);
  assert.equal(
    replay.state.logs.filter((l) => l.title.includes("menerima PO")).length,
    1,
  );

  // 4. Reuse SAME key with DIFFERENT payload -> 409 IDEMPOTENCY_CONFLICT
  const keyConflict = await adapter.command.execute({
    action: { type: "reject", reason: "Perubahan tidak sah" },
    expectedVersion: revised.version,
    idempotencyKey: approveKey,
  });
  assert.equal(keyConflict.ok, false);
  assert.equal(keyConflict.error.code, "IDEMPOTENCY_CONFLICT");
  assert.equal(keyConflict.error.status, 409);
  assert.equal(keyConflict.error.requiresReload, true);
  assert.equal(keyConflict.error.latest?.state.stage, "ordered");
});

test("LocalDemoAdapter handles timeout AFTER server commit without duplicating effect", async () => {
  const server = createFakeDemoServer("revision");
  const adapter = createLocalDemoAdapter({
    transport: server.transport,
    commandTimeoutMs: 40,
  });

  const initial = await adapter.query.readState();
  assert.equal(initial.ok, true);

  // Server commits the approval, then response hangs until client times out
  let committedOnce = false;
  server.onPost(async (record, applyCommit) => {
    if (!committedOnce) {
      committedOnce = true;
      applyCommit(); // Server commits before link drops
      return waitForAbort(record.signal);
    }
    return null;
  });

  const key = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const timedOut = await adapter.command.approvePo({
    expectedVersion: initial.version,
    idempotencyKey: key,
  });

  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.error.code, "TIMEOUT");
  assert.equal(timedOut.error.uncertain, true);
  assert.equal(timedOut.error.requiresReload, true);
  assert.equal(timedOut.error.idempotencyKey, key);
  assert.match(timedOut.error.message, /Hasil belum diketahui/);

  // Recovery path A: readState observes committed PO
  const readAfter = await adapter.query.readState();
  assert.equal(readAfter.ok, true);
  assert.equal(readAfter.state.stage, "ordered");
  assert.equal(readAfter.version.revision, initial.version.revision + 1);

  // Recovery path B: replaying with SAME idempotency key returns committed state without double PO
  const replay = await adapter.command.approvePo({
    expectedVersion: initial.version,
    idempotencyKey: key,
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.state.stage, "ordered");
  assert.equal(replay.version.revision, initial.version.revision + 1);
  assert.equal(
    replay.state.logs.filter((l) => l.title.includes("menerima PO")).length,
    1,
  );
});

test("LocalDemoAdapter rejects invalid idempotency key or stale version cleanly", async () => {
  const server = createFakeDemoServer("revision");
  const adapter = createLocalDemoAdapter({ transport: server.transport });
  const initial = await adapter.query.readState();
  assert.equal(initial.ok, true);

  // Malformed key fails locally without network roundtrip
  const beforeCalls = server.requests.length;
  const badKey = await adapter.command.approvePo({
    expectedVersion: initial.version,
    idempotencyKey: "bad",
  });
  assert.equal(badKey.ok, false);
  assert.equal(badKey.error.code, "BAD_REQUEST");
  assert.equal(server.requests.length, beforeCalls);

  // Concurrent mutation advances server revision (e.g. another tab set Rp300.000)
  const tab1 = await adapter.command.reviseDraft({
    expectedVersion: initial.version,
    params: { ...initial.state.params, budget: 300000 },
  });
  assert.equal(tab1.ok, true);
  assert.equal(tab1.state.stage, "blocked");

  // Stale tab attempts approval using old revision -> 409 VERSION_CONFLICT with latest state
  const tab2 = await adapter.command.approvePo({
    expectedVersion: initial.version,
  });
  assert.equal(tab2.ok, false);
  assert.equal(tab2.error.code, "VERSION_CONFLICT");
  assert.equal(tab2.error.status, 409);
  assert.equal(tab2.error.requiresReload, true);
  assert.equal(tab2.error.uncertain, false);
  assert.equal(tab2.error.latest?.state.stage, "blocked");
  assert.equal(tab2.error.latest?.version.revision, tab1.version.revision);
});

test("WorkspaceSession enforces single-flight pending lock and discards stale query responses", async () => {
  const server = createFakeDemoServer("revision");
  const adapter = createLocalDemoAdapter({ transport: server.transport });
  const session = createWorkspaceSession(adapter);

  const init = await session.refresh();
  assert.equal(init.ok, true);
  assert.equal(session.getSnapshot()?.version.revision, 1);

  // Start a slow refresh (returns revision 1 later)
  let releaseSlowGet;
  const slowGetGate = new Promise((r) => {
    releaseSlowGet = r;
  });
  let slowOnce = true;
  server.onGet(async (_req, ctx) => {
    if (slowOnce) {
      slowOnce = false;
      const staleSnapshot = structuredClone(ctx.state);
      await slowGetGate;
      return new Response(
        JSON.stringify({
          state: staleSnapshot,
          serverTime: ctx.now,
          error: "",
          model: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return null;
  });

  const staleRefreshPromise = session.refresh();

  // Hold POST so we can verify pending lock prevents concurrent commands and no optimistic UI happens
  let releasePost;
  const postGate = new Promise((r) => {
    releasePost = r;
  });
  let heldOnce = true;
  server.onPost(async (_req, applyCommit) => {
    if (heldOnce) {
      heldOnce = false;
      await postGate;
      return applyCommit();
    }
    return null;
  });

  const approvePromise = session.dispatch({ type: "approve" });
  assert.equal(session.isBusy(), true);
  // State must NOT change optimistically while pending
  assert.equal(session.getSnapshot()?.state.stage, "plan");

  // Concurrent dispatch while busy must be blocked without sending a second POST
  const blockedConcurrent = await session.dispatch({ type: "approve" });
  assert.equal(blockedConcurrent.ok, false);
  assert.equal(
    server.requests.filter((r) => r.method === "POST").length,
    1,
  );

  releasePost();
  const approved = await approvePromise;
  assert.equal(approved.ok, true);
  assert.equal(session.isBusy(), false);
  assert.equal(session.getSnapshot()?.state.stage, "ordered");
  assert.equal(session.getSnapshot()?.version.revision, 2);

  // Now release the slow GET that started before approve -> must be discarded!
  releaseSlowGet();
  const staleRes = await staleRefreshPromise;
  assert.equal(staleRes.stale, true);
  assert.equal(session.getSnapshot()?.state.stage, "ordered");
  assert.equal(session.getSnapshot()?.version.revision, 2);
});

test("WorkspaceSession gates uncertain timeout, reuses Idempotency-Key when uncommitted, and clears key when already committed", async () => {
  let keyCounter = 0;
  const generateKey = () =>
    `dddddddd-dddd-4ddd-8ddd-${String(++keyCounter).padStart(12, "0")}`;

  // Case A: timeout BEFORE server commit -> reload -> retry identical action REUSES key
  {
    const server = createFakeDemoServer("revision");
    const adapter = createLocalDemoAdapter({
      transport: server.transport,
      generateKey,
      commandTimeoutMs: 40,
    });
    const session = createWorkspaceSession(adapter);
    await session.refresh();

    let dropOnce = true;
    server.onPost(async (record) => {
      if (dropOnce) {
        dropOnce = false;
        return waitForAbort(record.signal);
      }
      return null;
    });

    const first = await session.dispatch({ type: "approve" });
    assert.equal(first.ok, false);
    assert.equal(first.error.code, "TIMEOUT");
    assert.equal(session.isUncertain(), true);
    const firstKey = first.error.idempotencyKey;
    assert.ok(firstKey);

    // Further commands blocked until reload
    const postCountBefore = server.requests.filter(
      (r) => r.method === "POST",
    ).length;
    const blocked = await session.dispatch({ type: "approve" });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error.message, /Muat ulang/);
    assert.equal(
      server.requests.filter((r) => r.method === "POST").length,
      postCountBefore,
    );

    // Reload sees revision still 1 (uncommitted) -> clears uncertain, keeps key for identical retry
    const reloaded = await session.refresh();
    assert.equal(reloaded.ok, true);
    assert.equal(session.isUncertain(), false);
    assert.equal(reloaded.state.stage, "plan");

    const retry = await session.dispatch({ type: "approve" });
    assert.equal(retry.ok, true);
    assert.equal(retry.idempotencyKey, firstKey);
    assert.equal(retry.state.stage, "ordered");
  }

  // Case B: timeout BEFORE commit -> reload -> user chooses DIFFERENT action -> FRESH key (no 409)
  {
    const server = createFakeDemoServer("revision");
    const adapter = createLocalDemoAdapter({
      transport: server.transport,
      generateKey,
      commandTimeoutMs: 40,
    });
    const session = createWorkspaceSession(adapter);
    await session.refresh();

    let dropOnce = true;
    server.onPost(async (record) => {
      if (dropOnce) {
        dropOnce = false;
        return waitForAbort(record.signal);
      }
      return null;
    });

    const first = await session.dispatch({ type: "approve" });
    assert.equal(first.ok, false);
    const firstKey = first.error.idempotencyKey;
    await session.refresh();

    const different = await session.dispatch({
      type: "reject",
      reason: "Tinjau ulang ongkir",
    });
    assert.equal(different.ok, true);
    assert.notEqual(different.idempotencyKey, firstKey);
    assert.equal(different.state.stage, "blocked");
  }

  // Case C: timeout AFTER commit -> reload sees revision 2 -> clears uncertain & pending key
  {
    const server = createFakeDemoServer("revision");
    const adapter = createLocalDemoAdapter({
      transport: server.transport,
      generateKey,
      commandTimeoutMs: 40,
    });
    const session = createWorkspaceSession(adapter);
    await session.refresh();

    let commitThenDrop = true;
    server.onPost(async (record, applyCommit) => {
      if (commitThenDrop) {
        commitThenDrop = false;
        applyCommit();
        return waitForAbort(record.signal);
      }
      return null;
    });

    const first = await session.dispatch({ type: "approve" });
    assert.equal(first.ok, false);
    assert.equal(session.isUncertain(), true);

    const reloaded = await session.refresh();
    assert.equal(reloaded.ok, true);
    assert.equal(session.isUncertain(), false);
    assert.equal(reloaded.state.stage, "ordered");
    assert.equal(
      reloaded.state.logs.filter((l) => l.title.includes("menerima PO")).length,
      1,
    );
  }
});

test("WorkspaceSession handles 422 validation errors and 401 session expiry properly", async () => {
  const server = createFakeDemoServer("revision");
  const adapter = createLocalDemoAdapter({ transport: server.transport });
  const session = createWorkspaceSession(adapter);
  await session.refresh();

  // 422: short reason rejected, session remains certain and ready for corrected input
  const badReject = await session.dispatch({ type: "reject", reason: "no" });
  assert.equal(badReject.ok, false);
  assert.equal(badReject.error.code, "VALIDATION_ERROR");
  assert.equal(badReject.error.requiresReload, false);
  assert.equal(session.isUncertain(), false);

  // Corrected input succeeds immediately
  const goodReject = await session.dispatch({
    type: "reject",
    reason: "Perlu cek ulang alamat gudang",
  });
  assert.equal(goodReject.ok, true);
  assert.equal(goodReject.state.stage, "blocked");

  // 401: marks uncertain until refresh succeeds
  server.onPost(async () =>
    new Response(
      JSON.stringify({
        state: null,
        serverTime: Date.now(),
        error: "Sesi telah berakhir. Muat ulang.",
        model: null,
      }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    ),
  );
  const expired = await session.dispatch({ type: "handoff" });
  assert.equal(expired.ok, false);
  assert.equal(expired.error.code, "UNAUTHORIZED");
  assert.equal(expired.error.requiresReload, true);
  assert.equal(session.isUncertain(), true);

  const recovered = await session.refresh();
  assert.equal(recovered.ok, true);
  assert.equal(session.isUncertain(), false);
});

test("LocalDemoAdapter handles generation reset conflict, query timeout/network failure, and malformed 200 payload", async () => {
  // 1. Generation conflict (same revision number 1, different generation after reset)
  const server = createFakeDemoServer("revision");
  const adapter = createLocalDemoAdapter({
    transport: server.transport,
    queryTimeoutMs: 40,
    commandTimeoutMs: 40,
  });
  const beforeReset = await adapter.query.readState();
  assert.equal(beforeReset.ok, true);

  const resetRes = await adapter.command.execute({
    action: { type: "reset", scenario: "start" },
    expectedVersion: beforeReset.version,
  });
  assert.equal(resetRes.ok, true);
  assert.notEqual(resetRes.version.generation, beforeReset.version.generation);
  assert.equal(resetRes.version.revision, 1);

  const staleGenAttempt = await adapter.command.approvePo({
    expectedVersion: beforeReset.version,
  });
  assert.equal(staleGenAttempt.ok, false);
  assert.equal(staleGenAttempt.error.code, "VERSION_CONFLICT");
  assert.equal(staleGenAttempt.error.status, 409);
  assert.equal(
    staleGenAttempt.error.latest?.version.generation,
    resetRes.version.generation,
  );

  // 2. Query timeout
  server.onGet((record) => waitForAbort(record.signal));
  const queryTimeout = await adapter.query.readState();
  assert.equal(queryTimeout.ok, false);
  assert.equal(queryTimeout.error.code, "TIMEOUT");
  assert.equal(queryTimeout.error.uncertain, false);
  assert.equal(queryTimeout.error.retryable, true);

  // 3. Query network error
  server.onGet(async () => {
    throw new TypeError("Failed to fetch");
  });
  const queryNet = await adapter.query.readState();
  assert.equal(queryNet.ok, false);
  assert.equal(queryNet.error.code, "NETWORK_ERROR");
  assert.equal(queryNet.error.uncertain, false);
  assert.equal(queryNet.error.retryable, true);
  assert.equal(
    queryNet.error.message,
    "Koneksi gagal. Periksa ulang status server.",
  );

  // 4. Malformed 200 JSON on command -> INVALID_RESPONSE & uncertain=true
  server.onPost(async () => new Response("<html>broken</html>", { status: 200 }));
  const malformedKey = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const badCmd = await adapter.command.approvePo({
    expectedVersion: resetRes.version,
    idempotencyKey: malformedKey,
  });
  assert.equal(badCmd.ok, false);
  assert.equal(badCmd.error.code, "INVALID_RESPONSE");
  assert.equal(badCmd.error.uncertain, true);
  assert.equal(badCmd.error.requiresReload, true);
  assert.equal(badCmd.error.idempotencyKey, malformedKey);
});

function snapshotResponse(state, serverTime, status = 200) {
  return Response.json({ state, serverTime, model: null }, { status });
}

test("Respons 200 yang rusak tidak mengganti data toko atau jam terakhir", async (t) => {
  const server = createFakeDemoServer();
  const session = createWorkspaceSession(
    createLocalDemoAdapter({ transport: server.transport, now: () => 2_000 }),
  );
  assert.ok((await session.refresh()).ok);
  const original = structuredClone(session.getSnapshot());
  const clock = session.clock.snapshot();
  const state = original.state;
  const invalid = {
    "data parsial dengan tahap sah": { ...original.version, stage: "plan" },
    "tahap asing": { ...state, stage: "unknown" },
    "parameter di luar batas": { ...state, params: { ...state.params, lead: 9 } },
    "keranjang chat tidak lengkap": { ...state, chatCart: {} },
    "pesanan hilang": { ...state, order: undefined },
    "catatan kosong": { ...state, logs: [null] },
    "pengirim asing": { ...state, messages: [{ from: "user", text: "uji" }] },
    "penerimaan negatif": { ...state, received: -1 },
    "draf sebelumnya tidak lengkap": { ...state, previous: { id: "A10" } },
    "latihan rusak": { ...state, lab: {} },
    "alih tangan bukan boolean": { ...state, handoff: 1 },
    "tagihan tanpa tenggat": { ...state, stage: "payment", expires: 0 },
  };
  for (const [name, bad] of Object.entries(invalid)) {
    await t.test(name, async () => {
      server.onGet(() => snapshotResponse(bad, 9_000));
      const result = await session.refresh();
      assert.equal(result.error.code, "INVALID_RESPONSE");
      assert.equal(result.error.latest, undefined);
      assert.deepEqual(session.getSnapshot(), original);
      assert.deepEqual(session.clock.snapshot(), clock);
    });
  }
});

test("Konflik rusak tidak memasok data baru, hasil perintah ambigu wajib dibaca ulang", async () => {
  const server = createFakeDemoServer();
  const session = createWorkspaceSession(createLocalDemoAdapter({ transport: server.transport }));
  assert.ok((await session.refresh()).ok);
  const original = structuredClone(session.getSnapshot());
  const clock = session.clock.snapshot();
  const bad = { ...original.state, messages: null };
  server.onPost(() => snapshotResponse(bad, 12_000, 409));
  const conflict = await session.dispatch({ type: "approve" });
  assert.equal(conflict.error.status, 409);
  assert.equal(conflict.error.latest, undefined);
  assert.deepEqual(session.getSnapshot(), original);
  assert.deepEqual(session.clock.snapshot(), clock);

  server.onPost(() => snapshotResponse(bad, 13_000));
  const failed = await session.dispatch({ type: "approve" });
  assert.equal(failed.error.code, "INVALID_RESPONSE");
  assert.ok(session.isUncertain());
  assert.deepEqual(session.getSnapshot(), original);
  assert.deepEqual(session.clock.snapshot(), clock);
  const before = server.requests.length;
  const blocked = await session.dispatch({ type: "approve" });
  assert.equal(blocked.error.code, "UNCERTAIN_STATE");
  assert.equal(server.requests.length, before);
  server.onPost(null);
  assert.ok((await session.refresh()).ok);
  assert.equal(session.isUncertain(), false);
  const retried = await session.dispatch({ type: "approve" });
  assert.ok(retried.ok);
  assert.equal(retried.idempotencyKey, failed.error.idempotencyKey);
  assert.equal(retried.state.stage, "ordered");
});

for (const operation of ["GET revisi sama", "persetujuan", "reset sesi"]) {
  test(`GET terlambat setelah ${operation} tidak mengubah jam dan hitung mundur`, async () => {
    const server = createFakeDemoServer("revision", 1_000);
    const session = createWorkspaceSession(
      createLocalDemoAdapter({ transport: server.transport, now: () => 2_000 }),
    );
    assert.ok((await session.refresh()).ok);
    const { promise, resolve } = Promise.withResolvers();
    server.onGet(() => promise);
    const old = snapshotResponse(structuredClone(server.getState()), 1_000);
    const pending = session.refresh();
    server.onGet(null);
    server.setNow(4_000);
    let latest;
    if (operation === "GET revisi sama") latest = await session.refresh();
    else if (operation === "persetujuan") latest = await session.dispatch({ type: "approve" });
    else latest = await session.dispatch({ type: "reset", scenario: "start" });
    assert.ok(latest.ok);
    assert.equal(session.clock.offsetMs(), 2_000);
    resolve(old);
    assert.equal((await pending).stale, true);
    assert.deepEqual(session.getSnapshot().version, latest.version);
    assert.equal(session.clock.snapshot().lastServerTime, 4_000);
    assert.equal(session.clock.remainingSeconds(8_000, 2_000), 4);
  });
}

test("Pembacaan berikutnya tidak menurunkan revisi sesi yang sama", async () => {
  const server = createFakeDemoServer();
  const session = createWorkspaceSession(createLocalDemoAdapter({ transport: server.transport }));
  const first = await session.refresh();
  const approved = await session.dispatch({ type: "approve" });
  assert.equal(approved.version.revision, first.version.revision + 1);
  const clock = session.clock.snapshot();
  server.onGet(() => snapshotResponse(first.state, first.serverTime + 10_000));
  const stale = await session.refresh();
  assert.equal(stale.error.code, "INVALID_RESPONSE");
  assert.equal(session.getSnapshot().state.stage, "ordered");
  assert.deepEqual(session.clock.snapshot(), clock);
});

test("Respons yang tetap tiba sesudah pembatalan tidak menyetel jam", async () => {
  const controller = new AbortController();
  const adapter = createLocalDemoAdapter({
    transport: async () => {
      controller.abort();
      return snapshotResponse(seed(), 5_000);
    },
  });
  const result = await adapter.query.readState({ signal: controller.signal });
  assert.equal(result.ok, false);
  assert.equal(adapter.clock.snapshot().lastServerTime, null);
});
