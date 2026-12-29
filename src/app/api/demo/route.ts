import { NextRequest, NextResponse } from "next/server";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  seed,
  transition,
  expire,
  type State,
  type Action,
} from "@/lib/domain";
import { createHash } from "node:crypto";
import { localOnly, validInput, readBounded } from "@/lib/guard";
import {
  routeWithModel,
  planWithModel,
  cartWithModel,
  type Step,
} from "@/lib/planner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const cookie = "pj_demo";
const groq = process.env.PJ_ENABLE_MODEL === "1" && !!process.env.GROQ_API_KEY;
const model = process.env.GROQ_MODEL || "openai/gpt-oss-20b";
const meta = { model: groq ? model : null };
function open() {
  const dir = join(process.cwd(), ".partnerjual");
  mkdirSync(dir, { recursive: true });
  const { DatabaseSync } = process.getBuiltinModule(
    "node:sqlite",
  ) as typeof import("node:sqlite");
  const db = new DatabaseSync(join(dir, "sandbox-02.db"));
  db.exec(
    "PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS limits(name TEXT PRIMARY KEY,start INTEGER,n INTEGER); CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,data TEXT,until INTEGER); CREATE TABLE IF NOT EXISTS keys(sid TEXT,k TEXT,body TEXT,PRIMARY KEY(sid,k));",
  );
  return db;
}
type DB = ReturnType<typeof open>;
function limited(db: DB, name: string, cap: number) {
  const now = Date.now();
  db.prepare("DELETE FROM limits WHERE start<=?").run(now - 60000);
  const hit = db
    .prepare(
      "INSERT INTO limits VALUES(?,?,1) ON CONFLICT(name) DO UPDATE SET n=n+1 RETURNING n",
    )
    .get(name, now)!;
  return Number(hit.n) > cap;
}
function load(db: DB, id: string) {
  const item = db
    .prepare("SELECT data FROM sessions WHERE id=? AND until>?")
    .get(id, Date.now());
  if (!item) return null;
  const s = JSON.parse(item.data as string) as State;
  // Sesi lama menyimpan label pembeli di jejak contoh, terpisah dari pesan.
  for (const entry of s.logs) {
    if (entry.role === "SIMULATOR" && entry.title === "Pembayaran dicocokkan")
      entry.detail = entry.detail.replace(/ · VIP$/, "");
  }
  if (expire(s)) save(db, id, s);
  return s;
}
function save(db: DB, id: string, s: State) {
  db.prepare("UPDATE sessions SET data=? WHERE id=?").run(
    JSON.stringify(s),
    id,
  );
}
function tx<T>(work: (db: DB) => T) {
  const db = open();
  try {
    db.exec("BEGIN IMMEDIATE");
    db.prepare("DELETE FROM sessions WHERE until<=?").run(Date.now());
    db.exec("DELETE FROM keys WHERE sid NOT IN(SELECT id FROM sessions)");
    const out = work(db);
    db.exec("COMMIT");
    return out;
  } finally {
    db.close();
  }
}
const answer = (state: State | null, error = "", status = 200) =>
  NextResponse.json(
    { state, serverTime: Date.now(), error, ...meta },
    { status, headers: { "Cache-Control": "no-store" } },
  );
export function GET(req: NextRequest) {
  if (!localOnly(req.headers.get("host"), req.headers.get("origin"), false))
    return answer(null, "Hanya untuk latihan lokal.", 403);
  return tx((db) => {
    const old = req.cookies.get(cookie)?.value;
    const s = old && load(db, old);
    if (s) return answer(s);
    if (
      limited(db, "new", 20) ||
      Number(db.prepare("SELECT count(*) as c FROM sessions").get()!.c) >= 200
    )
      return answer(null, "Terlalu banyak sesi lokal.", 429);
    const id = crypto.randomUUID(),
      state = seed(
        req.nextUrl.searchParams.get("start") === "1" ? "start" : "revision",
      );
    db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(
      id,
      JSON.stringify(state),
      Date.now() + 86400000,
    );
    const r = answer(state);
    r.cookies.set(cookie, id, {
      sameSite: "strict",
      httpOnly: true,
      secure: req.nextUrl.protocol === "https:",
      path: "/",
      maxAge: 86400,
    });
    return r;
  });
}
export async function POST(req: NextRequest) {
  const id = req.cookies.get(cookie)?.value,
    key = req.headers.get("Idempotency-Key");
  const origin = req.headers.get("origin");
  if (
    !id ||
    !key ||
    !/^[a-z0-9-]{8,70}$/i.test(key) ||
    req.headers.get("content-type")?.split(";")[0].trim() !==
      "application/json" ||
    !localOnly(req.headers.get("host"), origin, true) ||
    origin !== req.nextUrl.protocol + "//" + req.headers.get("host")
  )
    return answer(null, "Sesi tidak valid. Muat ulang.", 403);
  const raw = await readBounded(req.body).catch(() => null);
  if (raw === null) return answer(null, "Data terlalu besar.", 413);
  let input: {
    revision: number;
    generation: string;
    action: Action;
    useModel?: boolean;
  };
  try {
    input = JSON.parse(raw);
  } catch {
    return answer(null, "Format salah.", 400);
  }
  if (!validInput(input))
    return answer(null, "Periksa parameter tindakan.", 400);
  const digest = createHash("sha256").update(raw).digest("hex");
  const { action } = input;
  function handle(db: DB, preflight: boolean, steps: Step[] = []) {
    const state = load(db, id!);
    if (!state) return answer(null, "Sesi telah berakhir. Muat ulang.", 401);
    const prev = db
      .prepare("SELECT body FROM keys WHERE sid=? AND k=?")
      .get(id!, key!);
    if (prev)
      return prev.body === digest
        ? answer(state)
        : answer(state, "ID permintaan sudah digunakan.", 409);
    if (
      input.revision !== state.revision ||
      input.generation !== state.generation
    )
      return answer(
        state,
        "Data berubah. Tinjau lagi sebelum melanjutkan.",
        409,
      );
    if (preflight || !input.useModel) {
      if (
        limited(db, "post:" + id, 90) ||
        (preflight && limited(db, "model", 3))
      )
        return answer(
          null,
          "Batas latihan tercapai. Coba satu menit lagi.",
          429,
        );
      if (
        Number(
          db.prepare("SELECT count(*) AS c FROM keys WHERE sid=?").get(id!)!.c,
        ) >= 500 &&
        action.type !== "reset"
      )
        return answer(null, "Mulai ulang sesi latihan.", 429);
    }
    if (preflight) {
      try {
        transition(state, action);
      } catch {
        return answer(state, "Aksi belum valid.", 422);
      }
      return;
    }
    let next: State;
    try {
      next = transition(state, action);
    } catch (err) {
      return answer(
        state,
        err instanceof Error ? err.message : "Aksi ditolak.",
        422,
      );
    }
    if (steps.length) {
      if (action.type === "lab" && next.lab)
        next.lab.mode = "Pilihan model diverifikasi";
      const count = next.logs.findIndex(
        (x) => x.title === "Syarat pengadaan berubah",
      );
      const events = steps.map((step) => ({
        role: "MODEL" as const,
        title: step.call,
        detail: model + " · " + step.trace,
        at: Date.now(),
      }));
      for (const event of events.reverse()) {
        const index = next.logs.findIndex(
          (x) => x.role === "TOOL" && x.detail.startsWith(event.title + " ·"),
        );
        if (index >= 0) next.logs.splice(index + 1, 0, event);
        else next.logs.splice(Math.max(1, count + 1), 0, event);
      }
      next.logs = next.logs.slice(0, 80);
    }
    save(db, id!, next);
    if (action.type === "reset")
      db.prepare("DELETE FROM keys WHERE sid=?").run(id!);
    db.prepare("INSERT INTO keys VALUES(?,?,?)").run(id!, key!, digest);
    return answer(next);
  }
  let steps: Step[] = [];
  if (
    (action.type === "plan" ||
      action.type === "correct" ||
      action.type === "lab") &&
    input.useModel
  ) {
    if (!groq) return answer(null, "Model belum dikonfigurasi.", 400);
    const deny = tx((db) => handle(db, true));
    if (deny) return deny;
    try {
      if (action.type === "lab") {
        steps = await routeWithModel(
          action.trial,
          process.env.GROQ_API_KEY!,
          model,
        );
      } else if (action.type === "correct") {
        const state = tx((db) => load(db, id!))!;
        const expected = transition(state, action).chatCart!;
        steps = await cartWithModel(
          state.chatCart!,
          action.text,
          expected,
          process.env.GROQ_API_KEY!,
          model,
        );
      } else {
        const { budget, freight, lead, priority } = action.params;
        steps = await planWithModel(
          { budget, freight, lead, priority },
          process.env.GROQ_API_KEY!,
          model,
        );
      }
    } catch {
      return answer(
        null,
        "Model gagal atau usulannya tidak valid. Perubahan belum disimpan. Gunakan contoh baku atau coba aturan lokal.",
        503,
      );
    }
  }
  await new Promise((r) => setTimeout(r, 380));
  return tx((db) => handle(db, false, steps)!);
}
