"use client";
import { useState, useRef, useEffect } from "react";
import {
  Wallet,
  PackageOpen,
  Boxes,
  ClipboardCheck,
  ChevronRight,
  ArrowRight,
  ArrowUpRight,
  PackageCheck,
  Send,
  UserRoundCheck,
  Search,
  FileText,
  Truck,
} from "lucide-react";
import { summary, money, simulate } from "@/lib/domain";
import { useApp, Pack, Panel, Pill, Entry, Modal, Empty } from "./shared";
import { Card, Table } from "./ui/primitives";
import { Decision, Projection, OptionTable } from "./procurement";
import { Timeline } from "./evidence";

export function SectionCards() {
  const { s, go } = useApp(),
    a = summary(s);
  const metrics = [
    {
      label: "Penjualan bersih",
      val: money(a.gross),
      note: a.paid ? "1 transaksi lunas" : "Belum ada pembayaran",
      Icon: Wallet,
      to: "/pesanan",
    },
    {
      label: "Stok Arabika",
      val: a.available,
      unit: "bungkus",
      note: a.available <= 5 ? "Batas minimum tercapai" : "Batas minimum 5",
      Icon: PackageOpen,
      to: "/produk",
    },
    {
      label: "Persetujuan",
      val: a.needs ? 1 : 0,
      unit: "menunggu",
      note:
        s.stage === "plan"
          ? "Pengadaan barang"
          : s.stage === "claim"
            ? "Penggantian barang"
            : "Tidak ada tugas",
      Icon: ClipboardCheck,
      to: "/persetujuan",
    },
    {
      label: "Anggaran tersisa",
      val: money(600000 - (a.committed ? simulate(s.params).best.cost : 0)),
      note: "Dari Rp600.000",
      Icon: Boxes,
      to: "/pengadaan",
    },
  ];
  return (
    <div className="metricGrid">
      {metrics.map(({ label, val, unit, note, Icon, to }, i) => (
        <button key={to} className={"metric m" + i} onClick={() => go(to)}>
          <span className="metricTitle">
            <i>
              <Icon />
            </i>
            {label}
            <ChevronRight />
          </span>
          <strong>
            {val}
            {unit && <small>{unit}</small>}
          </strong>
          <span
            className={
              "metricNote " + (i === 1 && a.available <= 5 ? "warning" : "")
            }
          >
            {note}
          </span>
        </button>
      ))}
    </div>
  );
}
export function Inventory({ compact = false }: { compact?: boolean }) {
  const { s, go } = useApp(),
    a = summary(s),
    [q, setQ] = useState("");
  const products = [
    {
      name: "Kopi Arabika 250 g",
      code: "AR250",
      price: 80000,
      physical: a.physical,
      res: a.reserved,
      alloc: a.allocated,
      left: a.available,
      limit: 5,
    },
    {
      name: "Gula Aren 200 g",
      code: "GA200",
      price: 20000,
      physical:
        a.sugar +
        (s.stage === "payment" || s.stage === "paid" ? s.order.sugar : 0),
      res: s.stage === "payment" ? s.order.sugar : 0,
      alloc: s.stage === "paid" ? s.order.sugar : 0,
      left: a.sugar,
      limit: 2,
    },
  ];
  const show = products.filter((t) =>
    (t.name + " " + t.code).toLowerCase().includes(q.trim().toLowerCase()),
  );
  return (
    <Panel
      title={compact ? "Stok produk" : "Daftar produk"}
      more={
        <button
          className="link"
          onClick={() => go(compact ? "/produk" : "/s/kopi-nusantara-demo")}
        >
          {compact ? "Lihat produk" : "Buka etalase"}
          <ArrowUpRight />
        </button>
      }
    >
      {!compact && (
        <div className="searchline">
          <Search />
          <input
            aria-label="Cari produk"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Cari nama atau SKU"
          />
        </div>
      )}
      {show.length ? (
        <Table aria-label="Persediaan produk">
          <thead>
            <tr>
              <th>Produk</th>
              {!compact && <th>Harga</th>}
              <th>Fisik</th>
              <th>Ditahan</th>
              <th>Alokasi</th>
              <th>Tersedia</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {show.map((p) => (
              <tr key={p.code}>
                <td>
                  <div className="lineitem">
                    <Pack sugar={p.code === "GA200"} />
                    <span>
                      <b>{p.name}</b>
                      <small>{p.code}</small>
                    </span>
                  </div>
                </td>
                {!compact && <td>{money(p.price)}</td>}
                <td>{p.physical}</td>
                <td>{p.res}</td>
                <td>{p.alloc}</td>
                <td>
                  <b>{p.left}</b>
                </td>
                <td>
                  <Pill tone={p.left <= p.limit ? "yellow" : "green"}>
                    {!p.left ? "Habis" : p.left <= p.limit ? "Menipis" : "Aman"}
                  </Pill>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <div className="empty">
          <p>Produk tidak ditemukan.</p>
          <button className="link" onClick={() => setQ("")}>
            Hapus pencarian
          </button>
        </div>
      )}
      {!compact && (
        <p className="pad note">
          Tersedia = fisik − ditahan untuk pembayaran − alokasi pesanan.
        </p>
      )}
    </Panel>
  );
}
export function Dashboard({ approval = false }: { approval?: boolean }) {
  const { s, open, go } = useApp();
  return (
    <div className="stack">
      {!approval && <SectionCards />}
      <div className="split">
        <div className="stack">
          <Decision />
          {!approval ? (
            <Inventory compact />
          ) : (
            <Panel title="Riwayat keputusan">
              <Entry
                icon={FileText}
                onClick={() => go("/jejak")}
                sub="Lihat pelaksana, waktu dan dasar keputusan"
              >
                Periksa jejak sesi
              </Entry>
            </Panel>
          )}
        </div>
        <div className="stack">
          {summary(s).replaced && !s.reason && !summary(s).committed && (
            <Panel
              title="Proyeksi stok"
              more={
                <button className="mini" onClick={() => open("all")}>
                  5 hari <ChevronRight />
                </button>
              }
            >
              <Projection params={s.params} />
            </Panel>
          )}
          <Timeline limit={4} />
        </div>
      </div>
    </div>
  );
}
export function Orders() {
  const { s, busy, send, open, go } = useApp(),
    a = summary(s);
  if (!a.paid)
    return (
      <Empty
        title={
          s.stage === "payment"
            ? "Menunggu pembayaran"
            : "Belum ada pesanan lunas"
        }
        info="Mulai dari etalase atau lanjutkan transaksi."
        label="Buka etalase"
        action={() => go("/s/kopi-nusantara-demo")}
      />
    );
  return (
    <Panel title="Pesanan masuk" more={<Pill tone="green">Lunas</Pill>}>
      <Table aria-label="Pesanan">
        <thead>
          <tr>
            <th>Invoice</th>
            <th>Pembeli</th>
            <th>Unit</th>
            <th>Total</th>
            <th>Pengiriman</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <button className="link" onClick={() => open("detail")}>
                INV-0042
              </button>
            </td>
            <td>Dina Putri</td>
            <td>{s.order.coffee + s.order.sugar}</td>
            <td>{money(a.gross)}</td>
            <td>{s.stage === "paid" ? "Siap dikirim" : "Diterima"}</td>
          </tr>
          {a.replaced && (
            <tr>
              <td>G12 · Penggantian</td>
              <td>Dina Putri</td>
              <td>1</td>
              <td>Rp0</td>
              <td>Diterima</td>
            </tr>
          )}
        </tbody>
      </Table>
      <div className="pad space">
        <div>
          <b>
            {s.duplicate
              ? "Notifikasi ganda diabaikan · " + s.duplicate
              : "Pembayaran dicatat satu kali"}
          </b>
          <small>
            1 transaksi · 1 kredit CRM · Tersedia {a.available} Arabika
          </small>
        </div>
        <button
          className="btn"
          disabled={busy}
          onClick={() => send({ type: "replay" })}
        >
          Ulangi notifikasi
        </button>
        {s.stage === "paid" ? (
          <button
            className="btn primary"
            disabled={busy}
            onClick={() => send({ type: "deliver" }, "/inbox")}
          >
            <Truck />
            Simulasikan paket diterima
          </button>
        ) : (
          <button className="btn primary" onClick={() => go("/inbox")}>
            Buka chat
            <ArrowRight />
          </button>
        )}
      </div>
    </Panel>
  );
}
export function CRM() {
  const { s, go } = useApp(),
    a = summary(s);
  return !a.paid ? (
    <Empty
      title="Belum ada pelanggan"
      info="Pelanggan uji muncul setelah pembayaran."
      label="Buka etalase"
      action={() => go("/s/kopi-nusantara-demo")}
    />
  ) : (
    <Panel title="Pelanggan terverifikasi">
      <Table aria-label="Pelanggan">
        <thead>
          <tr>
            <th>Pelanggan</th>
            <th>Belanja bersih</th>
            <th>Pesanan</th>
            <th>Rincian</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Dina Putri</td>
            <td>{money(a.gross)}</td>
            <td>1</td>
            <td>
              <button className="link" onClick={() => go("/inbox")}>
                Buka chat
              </button>
            </td>
          </tr>
        </tbody>
      </Table>
    </Panel>
  );
}
export function Detail() {
  const { s } = useApp(),
    a = summary(s);
  return (
    <Modal title="Bukti transaksi · INV-0042">
      <div className="kv">
        Pelanggan<b>Dina Putri · Uji</b>
      </div>
      <div className="kv">
        Arabika × {s.order.coffee}
        <b>{money(s.order.coffee * 80000)}</b>
      </div>
      {!!s.order.sugar && (
        <div className="kv">
          Gula Aren × {s.order.sugar}
          <b>{money(s.order.sugar * 20000)}</b>
        </div>
      )}
      <div className="kv">
        Lunas<b>{money(a.gross)}</b>
      </div>
      <div className="kv">
        Pengiriman<b>{s.stage === "paid" ? "Belum dikirim" : "Diterima"}</b>
      </div>
      {s.stage === "claim" && (
        <p className="highlightbox">
          K17 · Nomor uji terikat ke invoice. Waktu klaim di bawah 7 hari. Satu
          dari empat unit diajukan, tanpa klaim sebelumnya.
        </p>
      )}
    </Modal>
  );
}
export function Inbox() {
  const { s, open, send, go, busy } = useApp();
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [s.messages]);
  const [text, set] = useState(""),
    [tab, switchTab] = useState("Chat");
  return (
    <div className="stack">
      <div className="filters phoneTabs">
        {["Percakapan", "Chat", "Bukti"].map((x) => (
          <button key={x} aria-pressed={tab === x} onClick={() => switchTab(x)}>
            {x}
          </button>
        ))}
      </div>
      <div className={"inbox t" + tab}>
        <Card className="convos">
          <h2>Percakapan</h2>
          <button className="lineitem" onClick={() => switchTab("Chat")}>
            <span className="avatar">DP</span>
            <span>
              <b>Dina Putri</b>
              <small>WhatsApp simulasi</small>
            </span>
          </button>
          <button className="lineitem" onClick={() => go("/pengadaan")}>
            <span className="avatar">PO</span>
            <span>
              <b>Portal pemasok</b>
              <small>
                {summary(s).committed
                  ? "1 PO diakui · simulasi"
                  : "Kotak masuk kosong"}
              </small>
            </span>
          </button>
        </Card>
        <Card className="chat">
          <div className="panelHead">
            <div>
              <h2>Dina Putri</h2>
              <small>{s.handoff ? "Ditangani staf" : "Balasan simulasi"}</small>
            </div>
            <button
              className="btn"
              disabled={busy}
              onClick={() => send({ type: "handoff" })}
            >
              <UserRoundCheck />
              {s.handoff ? "Kembalikan" : "Ambil alih"}
            </button>
          </div>
          <div className="messages" role="log" ref={scroll}>
            {s.messages.length === 0 && (
              <p className="note">
                Belum ada pesan. Ketik “status pesanan” untuk mencoba.
              </p>
            )}
            {s.messages.map((m, i) => (
              <div key={i} className={"bubble " + m.from}>
                <small>
                  {m.from === "agent"
                    ? "PartnerJual · Aturan lokal"
                    : m.from === "staff"
                      ? "Staf toko"
                      : "Dina Putri"}
                </small>
                {m.text}
              </div>
            ))}
          </div>
          <div className="chatTools">
            {summary(s).paid && (
              <button className="link" onClick={() => open("detail")}>
                INV-0042
                <ArrowUpRight />
              </button>
            )}
            {s.stage === "delivered" && s.order.coffee === 4 && !s.handoff && (
              <button
                className="btn"
                onClick={() =>
                  set(
                    "Satu bungkus sobek. Tolong ganti satu saja, tiga lainnya aman.",
                  )
                }
              >
                Contoh klaim
              </button>
            )}
            {s.stage === "claim" && (
              <button
                className="btn primary"
                onClick={() => go("/persetujuan")}
              >
                Periksa klaim K17
              </button>
            )}
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (text.trim() && (await send({ type: "message", text })))
                set("");
            }}
          >
            <input
              aria-label="Pesan"
              placeholder={
                s.handoff ? "Balas sebagai staf" : "Ketik sebagai pembeli uji…"
              }
              value={text}
              onChange={(e) => set(e.target.value)}
              maxLength={400}
            />
            <button
              className="btn primary"
              disabled={!text.trim() || busy}
              aria-label="Kirim pesan"
            >
              <Send />
            </button>
          </form>
        </Card>
        <div className="proof">
          <Timeline limit={6} />
        </div>
      </div>
    </div>
  );
}
export function Procurement() {
  const { s, open, go } = useApp();
  const opt = simulate(s.params).best,
    committed = summary(s).committed;
  return (
    <div className="stack">
      <Panel title="Kotak pemasok" more={<Pill tone="green">Simulasi</Pill>}>
        <div className="pad space">
          {["A", "B"].map((v) => (
            <div key={v}>
              <b>Pemasok {v}</b>
              <small>
                {committed && opt.vendor === v
                  ? `1 pesan · PO-001 · ${opt.qty} unit · ${money(opt.cost)}`
                  : "0 pesan · Belum ada PO"}
              </small>
            </div>
          ))}
          {s.stage === "ordered" && (
            <button className="btn primary" onClick={() => open("receive")}>
              <PackageCheck />
              Terima barang
            </button>
          )}
        </div>
      </Panel>
      {summary(s).replaced ? (
        <>
          <Decision />
          <Panel title="Perbandingan pasokan" more={<Pill>5 hari</Pill>}>
            <OptionTable p={s.params} />
            <p className="note pad">
              Simulasi saat perencanaan · stok awal 5 bungkus. Kebutuhan 2 per
              hari. Hari pasok dihitung setelah penjualan hari tersebut.
            </p>
          </Panel>
        </>
      ) : (
        <Empty
          title="Belum ada kebutuhan"
          info="Persetujuan penggantian dapat memicu evaluasi stok."
          label="Lihat ringkasan"
          action={() => go("/")}
        />
      )}
    </div>
  );
}
