import {
  evaluate,
  examples,
  routes,
  type Trial,
  type LabResult,
} from "./lab.ts";
// Pure demo domain. All money is integer IDR. No rendering or network I/O.
export type Cart = { coffee: number; sugar: number };
export type Role =
  | "TOOL"
  | "POLICY"
  | "WORKER"
  | "HUMAN"
  | "SIMULATOR"
  | "MODEL";
export type Entry = { role: Role; title: string; detail: string; at: number };
export type Stage =
  | "shop"
  | "payment"
  | "expired"
  | "paid"
  | "delivered"
  | "claim"
  | "declined"
  | "plan"
  | "blocked"
  | "ordered"
  | "received";
export type Params = {
  budget: number;
  lead: number;
  freight: number;
  priority: "target" | "hemat";
};
export const money = (n: number) => "Rp" + n.toLocaleString("id-ID");
export const amount = (c: Cart) => 80000 * c.coffee + 20000 * c.sugar;
export function simulate(p: Params) {
  const options = [
    ["-", 0, 0, 0],
    ["A", 5, 250000, p.lead],
    ["A", 10, 500000, p.lead],
    ...[4, 6, 8, 10].map((n) => ["B", n, 55000 * n + p.freight, 1]),
  ] as [string, number, number, number][];
  const rows = options.map(([vendor, qty, cost, days]) => {
    let stock = 5,
      miss = 0;
    const end = Array.from({ length: 5 }, (_, i) => {
      if (i === days) stock += qty;
      stock -= 2;
      miss += Math.max(0, -stock);
      return (stock = Math.max(0, stock));
    });
    return {
      id: vendor + qty,
      vendor,
      qty,
      cost,
      days,
      end,
      miss,
      valid: cost <= p.budget && !miss,
    };
  });
  const best =
    rows
      .filter((x) => x.valid)
      .sort(
        (a, b) =>
          (p.priority === "target" ? b.qty - a.qty : 0) ||
          a.cost - b.cost ||
          a.days - b.days,
      )[0] ?? null;
  return {
    rows,
    best,
    minimum: Math.min(...rows.filter((x) => !x.miss).map((x) => x.cost)),
  };
}
export type Scenario = "start" | "claim" | "original" | "revision";
export type State = {
  lab?: LabResult & { mode: string };
  chatCart: Cart | null;
  stage: Stage;
  revision: number;
  generation: string;
  params: Params;
  order: Cart;
  expires: number;
  handoff: boolean;
  logs: Entry[];
  messages: { from: "agent" | "guest" | "staff"; text: string }[];
  received: number;
  duplicate: number;
  reason: string;
  previous: {
    id: string;
    vendor: string;
    qty: number;
    days: number;
    cost: number;
  } | null;
  draft: number;
};
export type Action =
  | { type: "lab"; trial: Trial }
  | { type: "transfer"; cart: Cart }
  | { type: "correct"; text: string }
  | { type: "reset"; scenario: Scenario }
  | { type: "checkout"; cart: Cart; optin: boolean }
  | {
      type:
        | "pay"
        | "replay"
        | "deliver"
        | "claim"
        | "replace"
        | "handoff"
        | "approve"
        | "cancel";
    }
  | { type: "message"; text: string }
  | { type: "reject"; reason: string }
  | { type: "plan"; params: Params }
  | { type: "receive"; qty: number };
export function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
export const int = (x: number, min: number, max: number) =>
  Number.isSafeInteger(x) && x >= min && x <= max;
export function log(
  s: State,
  role: Role,
  title: string,
  detail: string,
  at = Date.now(),
) {
  s.logs.unshift({ role, title, detail, at });
  s.logs.length = Math.min(80, s.logs.length);
}
export function paramsValid(p: Params) {
  return (
    p &&
    int(p.budget, 0, 600000) &&
    int(p.lead, 1, 7) &&
    int(p.freight, 0, 200000) &&
    ["target", "hemat"].includes(p.priority)
  );
}
export function contribution(s: State) {
  if (
    ["shop", "payment", "expired", "paid"].includes(s.stage) ||
    s.order.sugar !== 0
  )
    return null;
  const gross = amount(s.order),
    cogs = s.order.coffee * 50000,
    service = summary(s).replaced ? 50000 : 0;
  return { gross, cogs, service, net: gross - cogs - service };
}
export function summary(s: State) {
  const paid = !["shop", "payment", "expired"].includes(s.stage);
  const replaced = ["plan", "blocked", "ordered", "received"].includes(s.stage);
  const committed = ["ordered", "received"].includes(s.stage);
  const reserve = s.stage === "payment";
  const gross = paid ? amount(s.order) : 0;
  const available =
    10 - (paid || reserve ? s.order.coffee : 0) - Number(replaced) + s.received;
  const reserved = reserve ? s.order.coffee : 0;
  const allocated = s.stage === "paid" ? s.order.coffee : 0;
  return {
    gross,
    paid,
    replaced,
    committed,
    available,
    reserved,
    allocated,
    physical: available + reserved + allocated,
    needs: ["claim", "plan"].includes(s.stage),
    sugar: 15 - (paid || reserve ? s.order.sugar : 0),
  };
}
export function seed(scenario: Scenario = "revision", now = Date.now()): State {
  const s: State = {
    chatCart: null,
    stage: "shop",
    revision: 1,
    generation: crypto.randomUUID(),
    params: { budget: 600000, lead: 2, freight: 10000, priority: "target" },
    order: { coffee: 4, sugar: 0 },
    expires: 0,
    handoff: false,
    received: 0,
    logs: [],
    messages: [],
    duplicate: 0,
    reason: "",
    previous: null,
    draft: 0,
  };
  log(
    s,
    "SIMULATOR",
    "Sesi latihan dimulai",
    "Kopi Nusantara · Data sintetis",
    now - 720000,
  );
  if (scenario === "start") return s;
  s.stage = "claim";
  s.messages = [
    {
      from: "agent",
      text: "Pembayaran INV-0042 diterima. 4 Arabika · Rp320.000.",
    },
    {
      from: "guest",
      text: "Satu bungkus sobek. Tolong ganti satu saja, tiga lainnya aman.",
    },
    {
      from: "agent",
      text: "Klaim K17 sudah tercatat. Pemilik akan memeriksa penggantian satu bungkus.",
    },
  ];
  log(
    s,
    "WORKER",
    "Pembayaran dicocokkan",
    "INV-0042 · Rp320.000",
    now - 700000,
  );
  log(
    s,
    "TOOL",
    "Klaim K17 diperiksa",
    "check_claim · 1 dari 4 Arabika",
    now - 620000,
  );
  if (scenario === "claim") return fixture(s);
  replaceOne(s, now - 420000);
  if (scenario === "original") return fixture(s);
  revise(s, { ...s.params, budget: 400000, lead: 4 }, now - 120000);
  return fixture(s);
}
function fixture(s: State) {
  for (const l of s.logs)
    if (l.role !== "SIMULATOR") {
      l.detail = "Contoh " + l.role + " · " + l.detail;
      l.role = "SIMULATOR";
    }
  return s;
}
function replaceOne(s: State, now: number) {
  ensure(
    s.stage === "claim" && s.order.coffee > 0,
    "Klaim ini tidak lagi menunggu.",
  );
  log(
    s,
    "HUMAN",
    "Penggantian disetujui",
    "K17 · 1 Arabika · biaya Rp50.000",
    now,
  );
  if (!s.handoff)
    s.messages.push({
      from: "agent",
      text: "Penggantian satu Arabika disetujui dan diserahkan dalam simulasi.",
    });
  if (s.order.coffee !== 4) {
    throw new Error(
      "Latihan penggantian ini memerlukan pesanan 4 Arabika. Pilih skenario klaim.",
    );
  }
  s.stage = "plan";
  s.draft = 1;
  log(
    s,
    "WORKER",
    "Stok menyentuh batas minimum",
    "5 bungkus tersedia · evaluasi pengadaan",
    now,
  );
  log(
    s,
    "TOOL",
    "Draf awal A10 disusun",
    "draft_po · 10 bungkus · Rp500.000",
    now,
  );
}
function revise(s: State, p: Params, now: number) {
  ensure(
    s.stage === "plan" || s.stage === "blocked",
    "Kebutuhan ini sudah ditutup.",
  );
  ensure(paramsValid(p), "Periksa batas modal, waktu pasok dan ongkir.");
  s.reason = "";
  s.draft++;
  const prev = s.stage === "plan" ? simulate(s.params).best : null;
  s.previous = prev;
  s.params = {
    budget: p.budget,
    lead: p.lead,
    freight: p.freight,
    priority: p.priority,
  };
  const r = simulate(p);
  s.stage = r.best ? "plan" : "blocked";
  log(
    s,
    "SIMULATOR",
    "Syarat pengadaan berubah",
    `A tiba setelah ${p.lead} hari · plafon ${money(p.budget)}`,
    now,
  );
  if (prev)
    log(
      s,
      "POLICY",
      "Draf " + prev.id + " dinonaktifkan",
      "Versi lama tidak bisa disetujui",
      now,
    );
  log(
    s,
    "TOOL",
    "Konteks pasokan diperiksa",
    "read_supply_context · 5 AR250 · 2 pemasok",
    now,
  );
  log(
    s,
    "TOOL",
    "7 opsi dibandingkan",
    "simulate_supply · kebutuhan 10 unit dalam 5 hari",
    now,
  );
  if (r.best)
    log(
      s,
      "TOOL",
      "Draf " + r.best.id + " disiapkan",
      `draft_po · ${r.best.qty} bungkus · ${money(r.best.cost)}`,
      now,
    );
  log(
    s,
    "POLICY",
    r.best ? "Menunggu persetujuan" : "Pembelian ditahan",
    r.best
      ? "Hanya pemilik yang dapat menyetujui PO."
      : "Minimal " + money(r.minimum) + " untuk memenuhi kebutuhan.",
    now,
  );
}
export function expire(s: State, now = Date.now()) {
  if (s.stage !== "payment" || s.expires > now) return false;
  s.stage = "expired";
  s.revision++;
  log(s, "WORKER", "Reservasi dilepas", "Waktu pembayaran habis", now);
  return true;
}
export function transition(state: State, a: Action, now = Date.now()): State {
  const s = structuredClone(state);
  const rule = (ok: boolean) =>
    ensure(ok, "Status sudah berubah. Periksa data terbaru.");
  switch (a.type) {
    case "lab": {
      const result = evaluate(a.trial);
      s.lab = { ...a.trial, ...result, mode: "Aturan lokal" };
      log(
        s,
        "POLICY",
        "Batas tindakan diperiksa",
        "Latihan terpisah · tidak ada transaksi",
        now,
      );
      log(
        s,
        "TOOL",
        routes[result.route],
        "case_" +
          result.route +
          " · " +
          examples[a.trial.index][0] +
          " · " +
          result.fact,
        now,
      );
      break;
    }
    case "reset":
      rule(["start", "claim", "original", "revision"].includes(a.scenario));
      return seed(a.scenario, now);
    case "transfer":
      rule(s.stage === "shop" || s.stage === "expired");
      ensure(
        a.cart &&
          int(a.cart.coffee, 0, 10) &&
          int(a.cart.sugar, 0, 15) &&
          amount(a.cart) > 0,
        "Jumlah tidak tersedia.",
      );
      s.chatCart = { coffee: a.cart.coffee, sugar: a.cart.sugar };
      log(
        s,
        "SIMULATOR",
        "Keranjang dipindahkan",
        money(amount(s.chatCart)) + " · tanpa data pribadi",
        now,
      );
      break;
    case "correct": {
      rule(!s.handoff);
      rule(s.stage === "shop" || s.stage === "expired");
      ensure(
        s.chatCart && typeof a.text === "string" && a.text.length <= 200,
        "Pindahkan keranjang terlebih dahulu.",
      );
      const t = a.text.toLowerCase().trim();
      ensure(
        /^jadi (?:\d{1,2}|satu|dua|tiga|empat) (?:arabika|kopi)(?: total)?(?:, (?:hapus gula|tanpa gula))?[.,]? (?:maksimal|batas) (?:rp\s*)?[\d.]+(?:\s*(?:ribu|rb))?\.?(?: jangan bayar dulu\.?)?$/.test(
          t,
        ),
        "Ikuti pola contoh. Keranjang belum berubah.",
      );
      ensure(
        /(jadi|total)/.test(t) &&
          /(arabika|kopi)/.test(t) &&
          !/tambah|jangan ubah|batal/.test(t),
        "Gunakan format “Jadi 4 Arabika total, hapus gula. Maksimal 325 ribu.”",
      );
      const qty = t.match(
        /(?:jadi|total|arabika|kopi)\s*(\d+|empat|tiga|dua|satu)\b/,
      )?.[1];
      const coffee = qty
        ? (({ empat: 4, tiga: 3, dua: 2, satu: 1 } as Record<string, number>)[
            qty
          ] ?? Number(qty))
        : 0;
      ensure(int(coffee, 1, 10), "Tuliskan jumlah Arabika dari 1 hingga 10.");
      const sugar = /hapus gula|tanpa gula|gula (hapus|ga jadi)/.test(t)
        ? 0
        : s.chatCart.sugar;
      const next = { coffee, sugar };
      const cap = t.match(
        /(?:maks(?:imal)?|batas)\s*(?:rp\s*)?([\d.]+)\s*(ribu|rb)?/,
      );
      ensure(
        !cap ||
          /^(?:[1-9]\d{0,6}|[1-9]\d{0,2}(?:\.\d{3}){1,2})$/.test(
            cap[1].replace(/\.$/, ""),
          ),
        "Format rupiah tidak valid.",
      );
      const max = cap
        ? Number(cap[1].replaceAll(".", "")) * (cap[2] ? 1000 : 1)
        : 0;
      ensure(
        cap && int(max, 1, 5000000),
        "Sebutkan batas total, misalnya maksimal 325 ribu.",
      );
      const fewer = Math.floor((max - sugar * 20000) / 80000);
      ensure(
        amount(next) <= max,
        "Kurang " +
          money(Math.max(0, amount(next) - max)) +
          ". Keranjang tetap." +
          (fewer > 0
            ? " Coba " +
              fewer +
              " Arabika, total " +
              money(fewer * 80000 + sugar * 20000) +
              "."
            : " Coba ubah batas."),
      );
      log(
        s,
        "TOOL",
        "Keranjang dibaca",
        "read_cart_context · " + money(amount(s.chatCart)),
        now,
      );
      s.chatCart = next;
      log(
        s,
        "TOOL",
        "Keranjang diperbarui",
        "apply_cart_patch · " + money(amount(next)) + " · tanpa tagihan",
        now,
      );
      break;
    }
    case "checkout":
      rule(["shop", "expired"].includes(s.stage));
      ensure(
        a.cart &&
          int(a.cart.coffee, 0, 10) &&
          int(a.cart.sugar, 0, 15) &&
          amount(a.cart) > 0,
        "Jumlah tidak tersedia.",
      );
      s.messages = [];
      s.order = { coffee: a.cart.coffee, sugar: a.cart.sugar };
      s.stage = "payment";
      s.expires = now + 900000;
      log(
        s,
        "HUMAN",
        "Pesanan dikonfirmasi",
        money(amount(s.order)) + " · reservasi 15 menit",
        now,
      );
      if (a.optin === true)
        s.messages.push({
          from: "guest",
          text: "Kirim struk ke percakapan uji ini.",
        });
      break;
    case "cancel":
      rule(s.stage === "payment");
      s.stage = "shop";
      s.expires = 0;
      s.messages = [];
      log(s, "WORKER", "Reservasi dibatalkan", "Stok dilepas", now);
      break;
    case "pay":
      rule(s.stage === "payment" && now < s.expires);
      s.stage = "paid";
      log(
        s,
        "SIMULATOR",
        "Pembayaran diterima",
        "INV-0042 · " + money(amount(s.order)),
        now,
      );
      log(
        s,
        "WORKER",
        "Stok dialokasikan",
        "Satu transaksi dan satu kredit CRM",
        now,
      );
      if (s.messages.length && !s.handoff)
        s.messages.push({
          from: "agent",
          text:
            "INV-0042 lunas · " +
            money(amount(s.order)) +
            " · " +
            [
              s.order.coffee ? s.order.coffee + " Arabika" : "",
              s.order.sugar ? s.order.sugar + " Gula Aren" : "",
            ]
              .filter(Boolean)
              .join(" + ") +
            ". Struk simulasi.",
        });
      break;
    case "replay":
      rule(summary(s).paid);
      s.duplicate++;
      log(
        s,
        "POLICY",
        "Notifikasi ganda diabaikan",
        "Satu kredit, tanpa transaksi kedua",
        now,
      );
      break;
    case "deliver":
      rule(s.stage === "paid");
      s.stage = "delivered";
      log(s, "SIMULATOR", "Paket diterima", "Serah terima dicatat", now);
      break;
    case "claim":
      rule(s.stage === "delivered" && !s.handoff);
      ensure(
        s.order.coffee === 4,
        "Skenario K17 menggunakan empat Arabika. Buka skenario klaim.",
      );
      s.stage = "claim";
      s.messages.push(
        {
          from: "guest",
          text: "Satu bungkus Arabika sobek. Tolong ganti satu saja.",
        },
        {
          from: "agent",
          text: "Klaim K17 sudah tercatat. Menunggu keputusan pemilik.",
        },
      );
      log(
        s,
        "TOOL",
        "Klaim K17 diperiksa",
        "check_claim · satu dari empat unit",
        now,
      );
      break;
    case "replace":
      replaceOne(s, now);
      break;
    case "plan":
      revise(s, a.params, now);
      break;
    case "approve": {
      rule(s.stage === "plan");
      const opt = simulate(s.params).best;
      ensure(
        opt && opt.valid && opt.cost <= s.params.budget && opt.cost <= 600000,
        "Draf tidak lagi memenuhi aturan.",
      );
      s.stage = "ordered";
      log(
        s,
        "HUMAN",
        "PO " + opt.id + " disetujui",
        money(opt.cost) + " · revisi " + s.draft,
        now,
      );
      log(
        s,
        "SIMULATOR",
        "Pemasok " + opt.vendor + " menerima PO di portal",
        "Satu publikasi simulasi · tanpa chat eksternal",
        now,
      );
      log(
        s,
        "SIMULATOR",
        "Konfirmasi pemasok simulasi",
        opt.id + " · dokumen diakui, barang belum datang",
        now,
      );
      break;
    }
    case "reject":
      rule(["claim", "plan"].includes(s.stage));
      ensure(
        typeof a.reason === "string" &&
          a.reason.trim().length >= 3 &&
          a.reason.length <= 180,
        "Tulis alasan 3–180 karakter.",
      );
      s.reason = a.reason.trim();
      s.stage = s.stage === "claim" ? "declined" : "blocked";
      log(s, "HUMAN", "Permintaan ditolak", s.reason, now);
      break;
    case "receive": {
      const opt = simulate(s.params).best;
      ensure(
        s.stage === "ordered" && opt && int(a.qty, 1, opt.qty - s.received),
        "Periksa sisa penerimaan.",
      );
      s.received += a.qty;
      if (s.received === opt.qty) s.stage = "received";
      log(
        s,
        "HUMAN",
        "Barang masuk dicatat",
        a.qty + " bungkus layak jual",
        now,
      );
      break;
    }
    case "handoff":
      s.handoff = !s.handoff;
      log(
        s,
        "HUMAN",
        s.handoff ? "Percakapan diambil alih" : "Kontrol dikembalikan",
        "Kotak masuk simulasi",
        now,
      );
      break;
    case "message": {
      ensure(
        typeof a.text === "string" &&
          a.text.trim().length > 0 &&
          a.text.length <= 400,
        "Pesan kosong atau terlalu panjang.",
      );
      if (
        !s.handoff &&
        s.stage === "delivered" &&
        /^satu bungkus (arabika )?sobek[.,]?\s*tolong ganti satu( saja)?(, tiga lainnya aman)?[.!]?$/i.test(
          a.text.trim(),
        ) &&
        s.order.coffee === 4
      ) {
        const next = transition(s, { type: "claim" }, now);
        next.messages.at(-2)!.text = a.text;
        return next;
      }
      s.messages.push({ from: s.handoff ? "staff" : "guest", text: a.text });
      if (!s.handoff)
        s.messages.push({
          from: "agent",
          text: /status|resi|pesanan/i.test(a.text)
            ? summary(s).paid
              ? s.stage === "paid"
                ? "Lunas. Pesanan belum dikirim."
                : "Pesanan INV-0042 sudah diterima."
              : "Belum ada pembayaran."
            : "Simulasi terbatas. Ketik “status pesanan” atau gunakan Ambil alih untuk membalas sebagai staf.",
        });
      s.messages = s.messages.slice(-40);
      break;
    }
    default:
      throw new Error("Tindakan tidak tersedia.");
  }
  s.revision++;
  return s;
}
