"use client";
import { useState } from "react";
import {
  ArrowRight,
  Check,
  Info,
  ShieldCheck,
  ArrowUpRight,
  SlidersHorizontal,
  PackageCheck,
  CircleCheck,
} from "lucide-react";
import {
  simulate,
  money,
  summary,
  paramsValid,
  type Params,
} from "@/lib/domain";
import { Panel, useApp, Pill, Pack, Modal, Commit, Empty } from "./shared";
import { Table, Card } from "./ui/primitives";
export function Projection({ params }: { params: Params }) {
  const { rows, best, minimum } = simulate(params);
  const a = rows[2],
    b = best ?? rows.find((r) => r.cost === minimum && !r.miss)!,
    compare = a.id !== b.id;
  const datasets = compare ? [a, b] : [rows[0], a];
  const [point, setPoint] = useState<number | null>(null);
  const w = 336,
    x = (i: number) => 22 + i * 74,
    y = (v: number) => 132 - v * 11;
  const path = (arr: number[]) =>
    arr.map((n, i) => (i ? "L" : "M") + x(i) + "," + y(n)).join(" ");
  return (
    <div className="projection">
      <div className="legend">
        {datasets.map((row, i) => (
          <span key={i}>
            <i className={i ? "solid" : "dashed"} />
            {row.qty ? "Pemasok " + row.vendor + " · " + row.qty : "Tanpa PO"}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${w} 165`}
        role="img"
        aria-label={
          "Saldo akhir hari ke-1 sampai 5. " +
          datasets.map((r) => r.id + ": " + r.end.join(", ")).join(". ")
        }
        onMouseLeave={() => setPoint(null)}
      >
        <defs>
          <linearGradient id="stock" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#31a37c" stopOpacity=".22" />
            <stop offset="100%" stopColor="#31a37c" stopOpacity=".015" />
          </linearGradient>
        </defs>
        {[0, 5, 10].map((n) => (
          <g key={n}>
            <text x="0" y={y(n) + 4}>
              {n}
            </text>
            <path
              d={`M22 ${y(n)}H329`}
              stroke="#dbe4df"
              strokeDasharray="3 3"
            />
          </g>
        ))}
        <path
          d={path(datasets[1].end) + "L318,132L22,132Z"}
          fill="url(#stock)"
        />
        {datasets.map((d, i) => (
          <g key={i}>
            <path
              d={path(d.end)}
              stroke={i ? "#08775e" : "#c27b35"}
              strokeWidth={i ? 2.8 : 2}
              strokeDasharray={i ? undefined : "5 5"}
              strokeLinejoin="round"
              fill="none"
            />
            {d.end.map((v, j) => (
              <circle
                key={j}
                cx={x(j)}
                cy={y(v)}
                r={point === j ? 5.5 : 3.8}
                fill={i ? "#08775e" : "#c27b35"}
                stroke="white"
                strokeWidth={1.6}
              />
            ))}
          </g>
        ))}
        {datasets[1].end.map((n, i) => (
          <g key={i}>
            <text x={x(i)} y={156} textAnchor="middle">
              H{i + 1}
            </text>
            <rect
              x={x(i) - 30}
              y="0"
              width="60"
              height="156"
              fill="transparent"
              onPointerEnter={() => setPoint(i)}
              onClick={() => setPoint(i)}
            />
          </g>
        ))}
      </svg>
      <div className="caption">
        {point === null ? (
          <>
            <Info />{" "}
            {best
              ? "Sisa hari ke-5: " + best.end[4] + " bungkus · semua terpenuhi"
              : "Belum ada opsi sesuai plafon"}
          </>
        ) : (
          <>
            <Info />H{point + 1} ·{" "}
            {datasets.map((d) => d.id + " = " + d.end[point]).join("  /  ")}{" "}
            bungkus
          </>
        )}
      </div>
    </div>
  );
}
export function OptionTable({ p }: { p: Params }) {
  const { rows, best } = simulate(p);
  return (
    <Table aria-label="Proyeksi stok lima hari">
      <thead>
        <tr>
          {[
            "Opsi",
            "Total",
            "H1",
            "H2",
            "H3",
            "H4",
            "H5",
            "Kurang",
            "Status",
          ].map((f) => (
            <th key={f}>{f}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className={r.id === best?.id ? "highlight" : ""}>
            <td>{r.qty ? r.id : "Tanpa PO"}</td>
            <td>{money(r.cost)}</td>
            {r.end.map((v, i) => (
              <td key={i}>{v}</td>
            ))}
            <td>{r.miss}</td>
            <td>
              {r.id === best?.id
                ? "Disarankan"
                : r.cost > p.budget
                  ? "Di atas batas"
                  : r.miss
                    ? "Kurang"
                    : "Layak"}
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
export function Decision() {
  const { s, go, open } = useApp(),
    { best: o, minimum, rows } = simulate(s.params);
  const { committed, available } = summary(s),
    claim = s.stage === "claim";
  const active = claim || s.stage === "plan";
  if (s.stage === "declined" || s.stage === "blocked") {
    return (
      <Empty
        title={s.reason ? "Permintaan ditolak" : "Tidak ada opsi yang layak"}
        info={
          s.reason ||
          "Butuh sedikitnya " +
            money(minimum) +
            ". Kekurangan " +
            money(minimum - s.params.budget) +
            ". PO ditahan."
        }
        action={() => open(s.stage === "declined" ? "setup" : "plan")}
        label={s.stage === "declined" ? "Pilih skenario" : "Ubah batas"}
      />
    );
  }
  if (!active && !committed) {
    return (
      <Empty
        title="Tidak ada keputusan tertunda"
        info="Buka etalase untuk memulai pesanan atau lanjutkan latihan."
        label={s.stage === "shop" ? "Buka etalase" : "Lanjutkan pesanan"}
        action={() =>
          go(s.stage === "shop" ? "/s/kopi-nusantara-demo" : "/pesanan")
        }
      />
    );
  }
  const old = s.previous;
  return (
    <Card className="decision">
      <div className="panelHead">
        <div className="flex items-center gap-2">
          <h2>
            {claim
              ? "Penggantian barang"
              : committed
                ? "Pesanan pemasok"
                : "Persetujuan PO"}
          </h2>
        </div>
        <Pill tone={active ? "yellow" : "green"}>
          {active
            ? "Menunggu keputusan"
            : s.stage === "ordered"
              ? "Dikonfirmasi"
              : "Diterima"}
        </Pill>
      </div>
      <div className="decisionBody">
        <div className="lineitem">
          <Pack />
          <span>
            <b>Kopi Arabika 250 g</b>
            <small>
              {claim
                ? "INV-0042 · Klaim K17"
                : "AR250 · " +
                  (committed ? "PO-001" : "Draf " + o.id + " · v" + s.draft)}
            </small>
          </span>
          <button
            className="link"
            onClick={() => open(claim ? "detail" : "all")}
          >
            {claim ? "Lihat bukti" : "Lihat 7 opsi"}
            <ArrowUpRight />
          </button>
        </div>
        {claim ? (
          <>
            <div className="highlightbox">
              “
              {s.messages.find(
                (m) => m.from === "guest" && /tolong ganti satu/i.test(m.text),
              )?.text ?? "Klaim K17 · satu Arabika"}
              ”
            </div>
            <div className="kv">
              <span>Bukti transaksi</span>
              <b>4 dibeli · 1 diklaim</b>
            </div>
            <div className="kv">
              <span>Biaya penggantian</span>
              <b>Rp50.000</b>
            </div>
            <div className="kv">
              <span>Stok setelah disetujui</span>
              <b>6 → 5 bungkus</b>
            </div>
          </>
        ) : committed ? (
          <>
            <div className="kv">
              Pemasok {o.vendor}
              <b>{money(o.cost)}</b>
            </div>
            <div className="kv">
              Diterima
              <b>
                {s.received} dari {o.qty} bungkus
              </b>
            </div>
            <div className="kv">
              Sisa plafon kasus<b>{money(s.params.budget - o.cost)}</b>
            </div>
            <div className="kv">
              Sisa anggaran toko<b>{money(600000 - o.cost)}</b>
            </div>
            <div className="kv">
              Stok tersedia<b>{available} bungkus</b>
            </div>
          </>
        ) : (
          <>
            {old ? (
              <div className="compare">
                <div className="former">
                  <header>
                    <span>Draf {old.id}</span>
                    <Pill>Usang</Pill>
                  </header>
                  <b>Pemasok {old.vendor}</b>
                  <small>
                    {old.qty} bungkus · {old.days}
                    {old.vendor === "A" && s.params.lead !== old.days
                      ? " → " + s.params.lead
                      : ""}{" "}
                    hari
                  </small>
                  <strong>{money(old.cost)}</strong>
                </div>
                <div className="next">
                  <header>
                    <span>Draf {o.id}</span>
                    <Pill tone="green">Aktif</Pill>
                  </header>
                  <b>Pemasok {o.vendor}</b>
                  <small>
                    {o.qty} bungkus · {o.days} hari
                  </small>
                  <strong>{money(o.cost)}</strong>
                </div>
                <span className="bridge">
                  <ArrowRight />
                </span>
              </div>
            ) : (
              <div className="kv">
                Pemasok {o.vendor} · {o.qty} bungkus · {o.days} hari
                <b>{money(o.cost)}</b>
              </div>
            )}
            <div className="rationale">
              <span>
                <ShieldCheck />
              </span>
              <div>
                <b>Rekomendasi agen pengadaan</b>
                <p>
                  {o.vendor === "B" &&
                  s.params.priority === "hemat" &&
                  rows[2].miss === 0
                    ? "B adalah opsi layak dengan biaya terendah. "
                    : rows[2].miss > 0
                      ? `A tidak dapat memenuhi ${rows[2].miss} unit tepat waktu. `
                      : o.id === "A10"
                        ? "A memenuhi target dengan biaya terendah. "
                        : ""}
                  {o.vendor} memenuhi kebutuhan 5 hari. Sisa plafon{" "}
                  <b>{money(s.params.budget - o.cost)}</b> setelah ongkir.
                </p>
              </div>
            </div>
            <div className="kv">
              <span>Plafon kasus</span>
              <b>{money(s.params.budget)}</b>
            </div>
          </>
        )}
      </div>
      <div className="actions">
        {active ? (
          <>
            <button className="btn reject" onClick={() => open("reject")}>
              Tolak
            </button>
            {!claim && (
              <button className="btn" onClick={() => open("plan")}>
                <SlidersHorizontal />
                Ubah batas
              </button>
            )}
            <button className="btn primary" onClick={() => open("approve")}>
              <Check />
              {claim
                ? "Setujui penggantian · 1 unit"
                : "Setujui PO · " + money(o.cost)}
            </button>
          </>
        ) : s.stage === "ordered" ? (
          <button className="btn primary" onClick={() => open("receive")}>
            <PackageCheck />
            Catat penerimaan
          </button>
        ) : (
          <button className="btn" onClick={() => go("/jejak")}>
            <CircleCheck />
            Lihat bukti akhir
          </button>
        )}
      </div>
    </Card>
  );
}
export function Planner() {
  const { s, send, model } = useApp();
  const [p, set] = useState<Params>(s.params),
    [ai, useAI] = useState(false);
  const r = simulate(p),
    o = r.best,
    valid = paramsValid(p);
  return (
    <Modal title="Rencanakan pengadaan" wide>
      <p className="note">
        Simulasikan kebutuhan 2 bungkus per hari selama 5 hari. Tidak ada PO
        yang dikirim dari sini.
      </p>
      <div className="planFields">
        <label>
          Plafon kasus (Rp)
          <input
            type="number"
            min="0"
            max="600000"
            step="10000"
            value={Number.isNaN(p.budget) ? "" : p.budget}
            onChange={(e) => set({ ...p, budget: e.target.valueAsNumber })}
          />
        </label>
        <label>
          Waktu pasok A
          <select
            value={p.lead}
            onChange={(e) => set({ ...p, lead: +e.target.value })}
          >
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                {n} hari
              </option>
            ))}
          </select>
        </label>
        <label>
          Ongkir B (Rp)
          <input
            type="number"
            min="0"
            step="5000"
            value={Number.isNaN(p.freight) ? "" : p.freight}
            onChange={(e) => set({ ...p, freight: e.target.valueAsNumber })}
          />
        </label>
        <label>
          Prioritas
          <select
            value={p.priority}
            onChange={(e) =>
              set({ ...p, priority: e.target.value as Params["priority"] })
            }
          >
            <option value="target">Dekati target 15</option>
            <option value="hemat">Biaya terendah</option>
          </select>
        </label>
      </div>
      <div className="filters">
        {[300000, 400000, 450000, 600000].map((b) => (
          <button
            key={b}
            aria-pressed={p.budget === b}
            onClick={() => set({ ...p, budget: b })}
          >
            {money(b)}
          </button>
        ))}
      </div>
      {!valid ? (
        <p className="err">
          Plafon Rp0–600.000, ongkir Rp0–200.000. Masukkan rupiah bulat.
        </p>
      ) : (
        <>
          <div role="status" className={o ? "highlightbox" : "err"}>
            {o
              ? `Usulan ${o.id} · ${o.qty} bungkus · ${money(o.cost)} termasuk ongkir. Sisa plafon ${money(p.budget - o.cost)}.`
              : `Tahan pembelian. Minimum ${money(r.minimum)}. Kurang ${money(r.minimum - p.budget)}.`}
          </div>
          <OptionTable p={p} />
        </>
      )}
      {model ? (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={ai}
            onChange={(e) => useAI(e.target.checked)}
          />
          Gunakan alat melalui {model} untuk revisi ini
        </label>
      ) : (
        <small>Simulasi lokal · tanpa model bahasa</small>
      )}
      <footer>
        <Commit
          label={o ? "Simpan draf " + o.id : "Terapkan batas & tahan PO"}
          disabled={!valid}
          onClick={() => send({ type: "plan", params: p }, undefined, ai)}
        />
      </footer>
    </Modal>
  );
}
export function Receive() {
  const { s, send } = useApp(),
    opt = simulate(s.params).best,
    left = opt.qty - s.received;
  const [n, set] = useState(left);
  return (
    <Modal title="Catat penerimaan">
      <label>
        Bungkus layak diterima
        <input
          value={n || ""}
          onChange={(e) => set(+e.target.value)}
          min={1}
          max={left}
          type="number"
        />
      </label>
      <p className="note">
        Sisa PO {left} bungkus · hanya barang layak yang menambah stok.
      </p>
      <footer>
        <Commit
          label={"Terima " + n + " bungkus"}
          disabled={!Number.isInteger(n) || n < 1 || n > left}
          onClick={() => send({ type: "receive", qty: n })}
        />
      </footer>
    </Modal>
  );
}
