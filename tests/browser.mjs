// Run against a private local Next server with the optional model disabled.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const baseURL = process.env.BASE_URL || "http://127.0.0.1:3000";
const app = new URL(baseURL);
assert.ok(
  ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname),
  "Local demos only",
);
const b = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const errors = [];
try {
  const ctx = await b.newContext({
    baseURL,
    viewport: { width: 1440, height: 960 },
  });
  ctx.setDefaultTimeout(7000);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  const btn = (name, root = page) =>
    root.getByRole("button", { name, exact: typeof name === "string" });
  const click = async (name, root) => {
    console.log("→", name);
    await btn(name, root).click();
  };
  const panel = page.locator("dialog[open]");
  const state = async (context = ctx) => {
    const response = await context.request.get("/api/demo");
    assert.equal(response.status(), 200);
    const data = await response.json();
    assert.equal(data.model, null, "Nonaktifkan model untuk pengujian lokal.");
    return data.state;
  };
  const expectStage = async (stage) =>
    assert.equal((await state()).stage, stage);
  const noOverflow = async (p = page) =>
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      p.url() + " has horizontal overflow",
    );
  const critical = async (name, from, to, root = page) => {
    const button = btn(name, root);
    await button.waitFor();
    const before = await state();
    assert.equal(before.stage, from);
    let release;
    const blocker = new Promise((r) => {
      release = r;
    });
    const handler = async (route) => {
      await blocker;
      await route.continue();
    };
    await page.route("**/api/demo", handler, { times: 1 });
    const response = page.waitForResponse(
      (r) => r.url().endsWith("/api/demo") && r.request().method() === "POST",
    );
    await button.click();
    try {
      await root
        .getByRole("button", { name: /Memeriksa/ })
        .first()
        .waitFor();
      assert.ok(
        await root
          .getByRole("button", { name: /Memeriksa/ })
          .first()
          .isDisabled(),
      );
      assert.deepEqual(await state(), before);
    } finally {
      release();
    }
    const r = await response;
    assert.equal(r.status(), 200);
    await panel.waitFor({ state: "hidden" });
    const after = await state();
    assert.equal(after.stage, to);
    assert.equal(after.revision, before.revision + 1);
    return r.request();
  };
  await page.goto("/");
  await page.getByRole("heading", { name: "Pusat Kendali" }).waitFor();
  await btn("Setujui PO · Rp340.000").waitFor();
  const initial = await state();
  assert.equal(initial.stage, "plan");
  assert.equal(initial.previous.id, "A10");
  assert.equal(initial.params.budget, 400000);
  assert.ok(initial.logs.every((entry) => entry.role === "SIMULATOR"));
  await page.goto("/demo");
  await btn("Mulai sesi baru").waitFor();
  await click("Lihat beranda dua mode");
  await page.waitForURL("/beranda");
  await click("Mode pemilik");
  await page.getByText(/Mode pemilik belum aktif/).waitFor();
  assert.deepEqual(await state(), initial);
  await click("Coba mode demo");
  await page.waitForURL("/s/kopi-nusantara-demo");
  await page.getByText("Rp180.000", { exact: true }).waitFor();
  await expectStage("shop");
  assert.notEqual((await state()).generation, initial.generation);
  console.log("PASS · B6, panduan, beranda dan etalase latihan");
  await click("Pesan via WhatsApp");
  await click("Perbarui lewat chat");
  await page.getByText(/Keranjang sudah diperbarui/).waitFor();
  await click("Checkout");
  assert.ok(await btn("Lanjut pembayaran", panel).isDisabled());
  assert.equal(await panel.getByRole("checkbox").last().isChecked(), false);
  await panel.getByRole("checkbox").first().check();
  await panel.getByRole("checkbox").last().check();
  await click("Lanjut pembayaran", panel);
  await critical(/Konfirmasi bayar/, "payment", "paid");
  await click("Ulangi notifikasi");
  await page.getByText(/Notifikasi ganda diabaikan/).waitFor();
  await page.getByText("1 transaksi · 1 kredit CRM · Tersedia 6 Arabika").waitFor();
  await page.goto("/pelanggan");
  const customers = page.getByRole("table", { name: "Pelanggan" });
  await customers.waitFor();
  assert.deepEqual(await customers.getByRole("columnheader").allTextContents(), [
    "Pelanggan",
    "Belanja bersih",
    "Pesanan",
    "Rincian",
  ]);
  assert.deepEqual(await customers.getByRole("cell").allTextContents(), [
    "Dina Putri",
    "Rp320.000",
    "1",
    "Buka chat",
  ]);
  await page.goto("/pesanan");
  await click("Simulasikan paket diterima");
  await click("Contoh klaim");
  await click("Kirim pesan");
  await click("Periksa klaim K17");
  await click(/Setujui penggantian/);
  await critical("Setujui 1 pengganti", "claim", "plan", panel);
  await btn("Setujui PO · Rp500.000").waitFor();
  await click("Ubah batas");
  await click("Rp400.000", panel);
  await panel.locator("select").first().selectOption("4");
  await click("Simpan draf B6", panel);
  await panel.waitFor({ state: "hidden" });
  await page.reload();
  await click(/Setujui PO · Rp340/);
  const request = await critical(
    /Setujui PO · Rp340/,
    "plan",
    "ordered",
    panel,
  );
  const replay = await ctx.request.post("/api/demo", {
    data: request.postData(),
    headers: {
      Origin: app.origin,
      "idempotency-key": request.headers()["idempotency-key"],
      "Content-Type": "application/json",
    },
  });
  assert.equal(replay.status(), 200);
  assert.equal(
    (await state()).logs.filter((l) => l.title.includes("menerima PO")).length,
    1,
  );
  const orderedBeforeConflict = await state();
  const keyConflict = await ctx.request.post("/api/demo", {
    data: JSON.stringify({
      action: { type: "handoff" },
      useModel: false,
      generation: orderedBeforeConflict.generation,
      revision: orderedBeforeConflict.revision,
    }),
    headers: {
      Origin: app.origin,
      "idempotency-key": request.headers()["idempotency-key"],
      "Content-Type": "application/json",
    },
  });
  assert.equal(keyConflict.status(), 409);
  assert.match((await keyConflict.json()).error, /ID permintaan sudah digunakan/);
  assert.equal((await state()).revision, orderedBeforeConflict.revision);
  await click("Catat penerimaan");
  await click("Terima 6 bungkus", panel);
  await panel.waitFor({ state: "hidden" });
  await expectStage("received");
  assert.equal((await state()).received, 6);
  await page.getByText("11 bungkus", { exact: true }).waitFor();
  await page.getByText(/Kontribusi pesanan · Rp70/).waitFor();
  assert.equal(
    (await state()).logs.filter(
      (x) => x.title === "Konfirmasi pemasok simulasi",
    ).length,
    1,
  );
  console.log("PASS · Full scenario, server pending, replay, receipt");
  await click("Skenario demo");
  await click(/Ulangi skenario utama/, panel);
  await panel.waitFor({ state: "hidden" });
  const other = await ctx.newPage();
  other.on("pageerror", (e) => errors.push(e.message));
  await other.goto("/persetujuan");
  await btn(/Setujui PO/, other).click();
  await click("Ubah batas");
  await click("Rp300.000", panel);
  await click("Terapkan batas & tahan PO", panel);
  await panel.waitFor({ state: "hidden" });
  const blocked = await state();
  assert.equal(blocked.stage, "blocked");
  const response = other.waitForResponse(
    (r) => r.request().method() === "POST",
  );
  await btn(/Setujui PO/, other.locator("dialog")).click();
  assert.equal((await response).status(), 409);
  await other.getByText(/Data berubah/).waitFor();
  await other.locator("dialog[open]").waitFor({ state: "hidden" });
  await other.getByText(/Kekurangan Rp40.000/).waitFor();
  assert.equal(await btn(/Setujui PO/, other).count(), 0);
  assert.deepEqual(await state(), blocked);
  await other.close();
  await page.goto("/lab");
  await page.locator(".labgrid select").selectOption("8");
  await click("Uji aturan lokal");
  await page.getByText(/Layak 4 · karantina 1/).waitFor();
  await page.reload();
  await page.getByText(/Layak 4 · karantina 1/).waitFor();
  const labstate = await state();
  assert.equal(labstate.stage, "blocked");
  assert.equal(labstate.received, 0);
  assert.equal(labstate.lab.route, "review");
  assert.equal(
    labstate.logs.some((x) => x.role === "MODEL"),
    false,
  );
  const payload = {
    action: { type: "approve", extra: true },
    generation: labstate.generation,
    revision: labstate.revision,
  };
  const headers = {
    Origin: app.origin,
    "Idempotency-Key": crypto.randomUUID(),
  };
  assert.equal(
    (await ctx.request.post("/api/demo", { data: payload, headers })).status(),
    400,
  );
  assert.equal(
    (
      await ctx.request.post("/api/demo", {
        data: payload,
        headers: { "Idempotency-Key": crypto.randomUUID() },
      })
    ).status(),
    403,
  );
  assert.equal(
    (
      await ctx.request.post("/api/demo", {
        data: { text: "x".repeat(2500) },
        headers,
      })
    ).status(),
    413,
  );
  assert.equal(
    (
      await ctx.request.post("/api/demo", {
        data: {
          action: { type: "approve" },
          useModel: false,
          generation: labstate.generation,
          revision: labstate.revision,
        },
        headers: {
          Origin: app.origin,
          "Idempotency-Key": crypto.randomUUID(),
        },
      })
    ).status(),
    422,
  );
  assert.equal((await state()).revision, labstate.revision);
  console.log("PASS · case saved, rejected inputs unchanged");
  console.log("PASS · Two tabs, stale decision discarded");
  const small = await b.newPage({
    baseURL,
    viewport: { width: 360, height: 800 },
  });
  small.setDefaultTimeout(6000);
  small.on("pageerror", (e) => errors.push(e.message));
  await small.goto("/s/kopi-nusantara-demo");
  await btn("Checkout", small).waitFor();
  const mobile = await state(small.context());
  assert.equal(mobile.stage, "shop");
  assert.notEqual(mobile.generation, labstate.generation);
  await small.getByText("Rp180.000", { exact: true }).waitFor();
  await noOverflow(small);
  await click("Tambah Arabika", small);
  await small.reload();
  await small.getByText("Rp260.000", { exact: true }).waitFor();
  await click("Checkout", small);
  await small.locator("dialog[open]").waitFor();
  await noOverflow(small);
  await small.keyboard.press("Escape");
  await small.locator("dialog").waitFor({ state: "hidden" });
  await click("Dasbor", small);
  await click("Skenario", small);
  await click(/Mulai dari awal/, small.locator("dialog"));
  await btn("Checkout", small).waitFor();
  await click("Dasbor", small);
  await click("Demo", small);
  await click(/Ulangi skenario utama/, small.locator("dialog"));
  await btn(/Setujui PO/, small).waitFor();
  await noOverflow(small);
  await click("Setujui PO · Rp340.000", small);
  const confirmation = small.locator("dialog[open]");
  await confirmation.getByText("Rp60.000", { exact: true }).waitFor();
  await noOverflow(small);
  const submit = await btn("Setujui PO · Rp340.000", confirmation).boundingBox();
  const viewport = small.viewportSize();
  assert.ok(
    submit &&
      submit.x >= 0 &&
      submit.y >= 0 &&
      submit.x + submit.width <= viewport.width &&
      submit.y + submit.height <= viewport.height,
  );
  await click("Batal", confirmation);
  assert.equal((await state(small.context())).stage, "plan");
  assert.deepEqual(await state(), labstate);
  for (const path of [
    "/lab",
    "/persetujuan",
    "/produk",
    "/pesanan",
    "/pengadaan",
    "/pelanggan",
    "/inbox",
    "/jejak",
    "/demo",
  ]) {
    await small.goto(path);
    await small.locator("main h1").waitFor();
    await small.evaluate(() => document.fonts.ready);
    await noOverflow(small);
  }
  await small.goto("/beranda");
  await btn("Coba mode demo", small).waitFor();
  await noOverflow(small);
  await small.goto("/inbox");
  await click("Ambil alih", small);
  await click("Kembalikan", small);
  await btn("Ambil alih", small).waitFor();
  // Recovery E2E: timeout before commit (reuses Idempotency-Key) & timeout after commit (reload confirms)
  const recovery = await b.newContext({
    baseURL,
    viewport: { width: 1280, height: 800 },
  });
  recovery.setDefaultTimeout(7000);
  const rpage = await recovery.newPage();
  rpage.on("pageerror", (e) => errors.push(e.message));
  const rpanel = rpage.locator("dialog[open]");
  await rpage.goto("/");
  await btn("Setujui PO · Rp340.000", rpage).waitFor();
  const seenKeys = [];
  await rpage.route("**/api/demo", async (route) => {
    const req = route.request();
    if (req.method() === "POST") {
      seenKeys.push(req.headers()["idempotency-key"]);
      if (seenKeys.length === 1) {
        await route.abort("timedout");
        return;
      }
    }
    await route.continue();
  });
  await click("Setujui PO · Rp340.000", rpage);
  await click("Setujui PO · Rp340.000", rpanel);
  await rpanel.waitFor({ state: "hidden" });
  await rpage.getByText(/Hasil belum diketahui/).waitFor();
  assert.equal((await state(recovery)).stage, "plan");
  // Attempting another approval before reloading must be blocked locally with zero POST
  await click("Setujui PO · Rp340.000", rpage);
  await click("Setujui PO · Rp340.000", rpanel);
  await rpanel.getByText(/Muat ulang untuk memastikan status terakhir/).waitFor();
  assert.equal(seenKeys.length, 1);
  await click("Batal", rpanel);
  await rpanel.waitFor({ state: "hidden" });
  const reloadResponse1 = rpage.waitForResponse(
    (r) => r.url().endsWith("/api/demo") && r.request().method() === "GET",
  );
  await click("Muat ulang", rpage);
  assert.equal((await reloadResponse1).status(), 200);
  // Retrying identical action after reload must reuse the exact same Idempotency-Key
  await click("Setujui PO · Rp340.000", rpage);
  const retryResponse = rpage.waitForResponse(
    (r) => r.url().endsWith("/api/demo") && r.request().method() === "POST",
  );
  await click("Setujui PO · Rp340.000", rpanel);
  assert.equal((await retryResponse).status(), 200);
  await rpanel.waitFor({ state: "hidden" });
  assert.equal(seenKeys.length, 2);
  assert.equal(seenKeys[1], seenKeys[0]);
  assert.equal((await state(recovery)).stage, "ordered");
  await rpage.unroute("**/api/demo");
  // Sub-case B: server commits PO, then link times out before browser receives 200
  await click("Skenario demo", rpage);
  await click(/Ulangi skenario utama/, rpanel);
  await rpanel.waitFor({ state: "hidden" });
  await btn("Setujui PO · Rp340.000", rpage).waitFor();
  let committedOnServer = false;
  await rpage.route("**/api/demo", async (route) => {
    const req = route.request();
    if (req.method() === "POST" && !committedOnServer) {
      committedOnServer = true;
      const committed = await recovery.request.post("/api/demo", {
        data: req.postData(),
        headers: {
          Origin: app.origin,
          "idempotency-key": req.headers()["idempotency-key"],
          "Content-Type": "application/json",
        },
      });
      assert.equal(committed.status(), 200);
      await route.abort("timedout");
      return;
    }
    await route.continue();
  });
  await click("Setujui PO · Rp340.000", rpage);
  await click("Setujui PO · Rp340.000", rpanel);
  await rpanel.waitFor({ state: "hidden" });
  await rpage.getByText(/Hasil belum diketahui/).waitFor();
  const reloadResponse2 = rpage.waitForResponse(
    (r) => r.url().endsWith("/api/demo") && r.request().method() === "GET",
  );
  await click("Muat ulang", rpage);
  assert.equal((await reloadResponse2).status(), 200);
  await btn("Catat penerimaan", rpage).waitFor();
  const afterCommitRecovery = await state(recovery);
  assert.equal(afterCommitRecovery.stage, "ordered");
  assert.equal(
    afterCommitRecovery.logs.filter((l) => l.title.includes("menerima PO"))
      .length,
    1,
  );
  await recovery.close();
  console.log(
    "PASS · Timeout recovery (before/after commit), idempotency key reuse, 409 key conflict, 422",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS · 360px, order persistence, isolated session, modal, navigation and handoff",
  );
} finally {
  await b.close();
}
