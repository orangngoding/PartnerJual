"use client";
// PartnerJual adaptation of the dashboard-01 composition. See THIRD_PARTY_NOTICES.md.
import { useState, useEffect, useRef, useCallback } from "react";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  ClipboardCheck,
  MessagesSquare,
  Activity,
  Package,
  ShoppingBag,
  Users,
  Truck,
  Store,
  ArrowUpRight,
  Menu,
  Search,
  Settings2,
  FlaskConical,
  ChevronDown,
  Coffee,
  ChevronRight,
  PanelLeft,
  CalendarDays,
  WifiOff,
  X,
  BookOpen,
  Play,
  RotateCw,
} from "lucide-react";
import {
  type Action,
  type State,
  contribution,
  money,
  summary,
} from "@/lib/domain";
import {
  useApp,
  App,
  Entry,
  Setup,
  Approval,
  type Overlay,
  Modal,
  Mark,
} from "./shared";
import {
  Dashboard,
  Orders,
  CRM,
  Detail,
  Inbox,
  Inventory,
  Procurement,
} from "./operations";
import { OptionTable, Planner, Receive } from "./procurement";
import { Timeline } from "./evidence";
import { Storefront } from "./storefront";
import { Card } from "./ui/primitives";
import { Lab } from "./lab";
import { Welcome } from "./welcome";

const shop = "/s/kopi-nusantara-demo";
const pages = [
  ["/", "Pusat Kendali", LayoutDashboard],
  ["/persetujuan", "Persetujuan", ClipboardCheck],
  ["/inbox", "Kotak Masuk", MessagesSquare],
  ["/jejak", "Jejak Agen", Activity],
  ["/produk", "Produk & Stok", Package],
  ["/pesanan", "Pesanan", ShoppingBag],
  ["/pelanggan", "Pelanggan", Users],
  ["/pengadaan", "Pengadaan", Truck],
  [shop, "Etalase", Store],
  ["/lab", "Uji 14 Kasus", FlaskConical],
  ["/demo", "Panduan Demo", BookOpen],
  ["/beranda", "Beranda", Store],
] as const;
function AppSidebar() {
  const { route, go, open, s, model } = useApp();
  return (
    <div className="sideContent">
      <button
        className="brand"
        aria-label="Beranda PartnerJual"
        onClick={() => go("/beranda")}
      >
        <Mark />
        PartnerJual
      </button>
      <button className="storeName" onClick={() => open("guide")}>
        <span>
          <Coffee />
        </span>
        <span>
          <b>Kopi Nusantara</b>
          <small>Toko demo</small>
        </span>
        <ChevronDown />
      </button>
      <nav>
        {pages.slice(0, 10).map(([to, name, I], i) => (
          <div key={to}>
            {(i === 0 || i === 4) && (
              <div className="navlabel">
                {i ? "Operasional" : "Ruang kerja"}
              </div>
            )}
            <button
              className={route === to ? "chosen" : ""}
              aria-current={route === to ? "page" : undefined}
              onClick={() => go(to)}
            >
              <I />
              {name}
              {i === 1 && summary(s).needs ? (
                <span className="count">1</span>
              ) : i === 8 ? (
                <ArrowUpRight className="out" />
              ) : null}
            </button>
          </div>
        ))}
      </nav>
      <div className="bottom">
        <button onClick={() => open("agent")} className="modelStatus">
          <span className="statusDot" />
          <span>
            <b>{model ? "Model dikonfigurasi" : "Mesin simulasi"}</b>
            <small>
              {model ? "Keranjang, PO & kasus" : "Aturan lokal · tanpa LLM"}
            </small>
          </span>
          <ChevronRight />
        </button>
        <button onClick={() => go("/demo")} className="owner">
          <span className="avatar">AS</span>
          <span>
            <b>Arif Setiawan</b>
            <small>Pemilik toko · Demo</small>
          </span>
          <Settings2 />
        </button>
      </div>
    </div>
  );
}
function SearchPages() {
  const [q, set] = useState(""),
    { go } = useApp();
  const shown = pages.filter(([, name]) =>
    name.toLowerCase().includes(q.trim().toLowerCase()),
  );
  return (
    <Modal title="Cari halaman">
      <input
        autoFocus
        placeholder="Pesanan, stok, pengadaan…"
        aria-label="Cari halaman"
        value={q}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && shown[0]) go(shown[0][0]);
        }}
      />
      <div className="searchResults">
        {shown.map(([url, n, I]) => (
          <Entry key={url} onClick={() => go(url)} icon={I}>
            {n}
          </Entry>
        ))}
        {!shown.length && (
          <button className="link" onClick={() => set("")}>
            Tidak ada hasil · Hapus filter
          </button>
        )}
      </div>
    </Modal>
  );
}
function SiteHeader({ title, toggle }: { title: string; toggle: () => void }) {
  const { open } = useApp();
  return (
    <header className="siteHeader">
      <div className="crumbs">
        <button className="icon" aria-label="Alihkan navigasi" onClick={toggle}>
          <PanelLeft className="desktop" />
          <Menu className="mobile" />
        </button>
        <span className="desktop">Ruang kerja</span>
        <ChevronRight className="desktop" />
        <b>{title}</b>
      </div>
      <div className="toolbox">
        <button
          className="searchtrigger"
          aria-label="Cari halaman"
          onClick={() => open("search")}
        >
          <Search />
          <span>Cari halaman</span>
          <kbd>Ctrl K</kbd>
        </button>
        <button className="demobutton" onClick={() => open("setup")}>
          <FlaskConical />
          Demo
          <ChevronDown />
        </button>
      </div>
    </header>
  );
}
function Guide() {
  const { open, send, model, busy, go } = useApp();
  return (
    <div className="stack">
      <div className="intro">
        <span className="lightlabel">KOPI NUSANTARA · 02:45</span>
        <h2>Dari klaim pembeli ke pesanan pemasok</h2>
        <p>
          Ubah batas belanja. Periksa alasan agen. Anda yang memutuskan apakah
          pesanan dikirim.
        </p>
        <button
          className="btn"
          disabled={busy}
          onClick={() => send({ type: "reset", scenario: "start" }, shop)}
        >
          <Play />
          Mulai sesi baru
        </button>
      </div>
      <Card className="pad stack">
        <h2>Pilih titik awal latihan</h2>
        <p>
          Semua data sintetis. Sesi baru mengganti latihan sebelumnya.
          Pembayaran dan pesan tidak meninggalkan aplikasi.
        </p>
        <button className="btn" onClick={() => open("setup")}>
          Pilih skenario
        </button>
        <button className="link" onClick={() => go("/beranda")}>
          Lihat beranda dua mode <ArrowUpRight />
        </button>
        <button className="btn" onClick={() => go("/lab")}>
          Uji 14 kasus operasional
        </button>
        <ol className="instructions">
          <li>
            Di etalase, pindahkan contoh keranjang ke WhatsApp. Terapkan teks
            koreksi, lalu checkout dan bayar.
          </li>
          <li>
            Simulasikan paket diterima. Di kotak masuk gunakan contoh klaim,
            kirim, lalu periksa penggantian.
          </li>
          <li>
            Setujui satu pengganti. Pada draf A10, ubah pasokan A ke 4 hari dan
            batas ke Rp400.000.
          </li>
          <li>
            Periksa B6, setujui, lalu terima enam barang. Ulangi dengan
            Rp300.000 untuk melihat kondisi ditahan.
          </li>
        </ol>
        <p className="note">
          {model
            ? "Model opsional: " +
              model +
              ". Pilih di keranjang chat atau Ubah batas."
            : "LLM belum dikonfigurasi. Kalkulasi dan respons chat memakai aturan lokal."}{" "}
          Template ini bukan implementasi produksi.
        </p>
      </Card>
    </div>
  );
}
function Overlays() {
  const { modal: which, open, go, model, s } = useApp();
  if (which === "setup") return <Setup />;
  if (which === "plan") return <Planner />;
  if (which === "receive") return <Receive />;
  if (which === "search") return <SearchPages />;
  if (which === "detail") return <Detail />;
  if (which === "approve" || which === "reject") return <Approval />;
  if (which === "menu")
    return (
      <Modal title="Navigasi">
        <div className="miniSidebar">
          <AppSidebar />
        </div>
      </Modal>
    );
  if (which === "guide" || which === "agent")
    return (
      <Modal title="Kopi Nusantara · Demo">
        <p className="note">
          Satu ruang latihan di peramban ini. Pembayaran, pesan dan pengiriman
          selalu disimulasikan.
        </p>
        <Entry
          icon={FlaskConical}
          onClick={() => open("setup")}
          sub="Mulai ulang atau ganti titik awal"
        >
          Skenario demo
        </Entry>
        <Entry
          icon={BookOpen}
          onClick={() => go("/demo")}
          sub="Panduan untuk presentasi 02:45"
        >
          Panduan dan pengaturan
        </Entry>
        <Entry
          icon={Activity}
          onClick={() => go("/jejak")}
          sub={model || "Aturan lokal · tanpa model bahasa"}
        >
          Jejak agen
        </Entry>
      </Modal>
    );
  if (which === "all")
    return (
      <Modal wide title="Bandingkan 7 opsi">
        <p className="note">
          Stok awal 5 bungkus · permintaan 2 per hari. Pasokan tersedia setelah
          hari kedatangan. H1–H5 menunjukkan sisa setiap akhir hari.
        </p>
        <OptionTable p={s.params} />
        <p className="note">
          Opsi yang terlambat atau melampaui plafon tidak dapat disetujui.
          Proyeksi tidak mengubah saldo gudang.
        </p>
      </Modal>
    );
  return null;
}
function Screen() {
  const { s, route, open, go } = useApp();
  const impact = contribution(s);
  const [collapsed, collapse] = useState(false);
  const title = pages.find((p) => p[0] === route)?.[1] ?? "Pusat Kendali";
  const today = new Intl.DateTimeFormat("id-ID", {
    dateStyle: "full",
    timeZone: "Asia/Jakarta",
  }).format(Date.now());
  if (route === "/beranda") return <Welcome />;
  if (route === shop) return <Storefront key={s.generation} />;
  return (
    <div className={"shell " + (collapsed ? "collapsed" : "")}>
      <aside>
        <AppSidebar />
      </aside>
      <section className="inset">
        <SiteHeader
          title={title}
          toggle={() =>
            window.matchMedia("(max-width: 1000px)").matches
              ? open("menu")
              : collapse(!collapsed)
          }
        />
        <main>
          <div className="titleRow">
            <div>
              <h1>{title}</h1>
              <div className="subdate">
                <CalendarDays />
                {today}
                <span>·</span>Kopi Nusantara
              </div>
            </div>
            <div className="tools">
              <button className="btn" onClick={() => open("setup")}>
                <Settings2 />
                Skenario<span className="desktop"> demo</span>
              </button>
              <button className="btn primary" onClick={() => go(shop)}>
                <Store />
                Buka etalase
                <ArrowUpRight />
              </button>
            </div>
          </div>
          {impact &&
            s.stage === "received" &&
            ["/", "/persetujuan", "/pengadaan", "/jejak"].includes(route) && (
              <Card className="pad stack" style={{ marginBottom: 16 }}>
                <h2>Kontribusi pesanan · {money(impact.net)}</h2>
                <p>
                  Penjualan {money(impact.gross)} − HPP {money(impact.cogs)} −
                  penggantian {money(impact.service)}.
                </p>
                <p className="note">
                  Simulasi INV-0042 · Biaya variabel lain Rp0. Biaya tetap belum
                  termasuk. Nilai PO masuk ke persediaan.
                </p>
              </Card>
            )}
          {route === "/lab" ? (
            <Lab />
          ) : route === "/demo" ? (
            <Guide />
          ) : route === "/produk" ? (
            <Inventory />
          ) : route === "/jejak" ? (
            <Timeline />
          ) : route === "/pengadaan" ? (
            <Procurement />
          ) : route === "/inbox" ? (
            <Inbox />
          ) : route === "/pelanggan" ? (
            <CRM />
          ) : route === "/pesanan" ? (
            <Orders />
          ) : (
            <Dashboard approval={route === "/persetujuan"} />
          )}
        </main>
      </section>
    </div>
  );
}
export default function Workspace() {
  const route = usePathname();
  const [s, set] = useState<State | null>(null),
    [busy, working] = useState(false),
    [offset, sync] = useState(0),
    [modal, show] = useState<Overlay>(null),
    [error, fail] = useState(""),
    [toast, notify] = useState(""),
    [model, setModel] = useState<string | null>(null);
  const lock = useRef(false),
    epoch = useRef(0),
    uncertain = useRef(false);
  const open = (name: Overlay) => {
    if (!lock.current) {
      show(name);
      fail("");
      notify("");
    }
  };
  function go(to: string) {
    if (lock.current) return;
    open(null);
    window.history.pushState(null, "", to);
    window.scrollTo(0, 0);
  }
  function accept(data: {
    state: State | null;
    model: string | null;
    serverTime: number;
  }) {
    if (data.state) set(data.state);
    setModel(data.model);
    sync(data.serverTime - Date.now());
  }
  const reload = useCallback(async () => {
    if (lock.current) return;
    const n = ++epoch.current;

    try {
      const r = await fetch(
        "/api/demo" + (window.location.pathname === shop ? "?start=1" : ""),
        { cache: "no-store" },
      );
      if (!r.ok) throw Error();
      const d = await r.json();
      if (epoch.current === n) {
        accept(d);
        uncertain.current = false;
        fail("");
      }
    } catch {
      if (n === epoch.current)
        fail("Koneksi gagal. Periksa ulang status server.");
    }
  }, []);
  useEffect(() => {
    const timer = setTimeout(reload, 0);
    const keys = (e: KeyboardEvent) => {
      if (
        !document.querySelector("dialog[open]") &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === "k"
      ) {
        e.preventDefault();
        open("search");
      }
    };
    const back = () => {
      show(null);
      reload();
    };
    window.addEventListener("keydown", keys);
    window.addEventListener("popstate", back);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", keys);
      window.removeEventListener("popstate", back);
    };
  }, [reload]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => notify(""), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  async function send(action: Action, to?: string, useModel = false) {
    if (!s || lock.current) return false;
    if (uncertain.current) {
      fail("Muat ulang untuk memastikan status terakhir.");
      return false;
    }
    lock.current = true;
    working(true);
    epoch.current++;
    fail("");
    notify("");

    try {
      const r = await fetch("/api/demo", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          action,
          useModel,
          generation: s.generation,
          revision: s.revision,
        }),
        signal: AbortSignal.timeout(17000),
      });
      const data = await r.json();
      if (data.state) accept(data);
      if (!r.ok) {
        if (r.status === 409 || r.status === 401) show(null);
        if (r.status === 401) uncertain.current = true;
        fail(data.error);
        return false;
      }
      lock.current = false;
      show(null);
      if (to) go(to);
      notify(
        action.type === "reset"
          ? "Skenario siap"
          : action.type === "approve"
            ? "PO tercatat · 1 pesan simulasi"
            : action.type === "replace"
              ? "Penggantian tercatat · periksa draf PO"
              : "Perubahan tersimpan",
      );
      return true;
    } catch {
      uncertain.current = true;
      show(null);
      fail("Hasil belum diketahui. Muat ulang sebelum mencoba lagi.");
      return false;
    } finally {
      lock.current = false;
      working(false);
    }
  }
  if (!s)
    return (
      <main className="loading" aria-busy={!error}>
        {error ? (
          <button className="btn" onClick={reload}>
            <WifiOff />
            {error} Coba lagi
          </button>
        ) : (
          <>
            <span className="sr-only">Memuat toko</span>
            <div />
            <div />
            <div />
          </>
        )}
      </main>
    );
  return (
    <App.Provider
      value={{
        s,
        route,
        busy,
        error,
        modal,
        open,
        go,
        reload,
        offset,
        notify,
        model,
        send,
      }}
    >
      <Screen />
      <Overlays key={modal} />
      {(toast || (error && !modal)) && (
        <div
          className={
            "toast " +
            (error ? "bad" : "") +
            (route === shop ? " shopNotice" : "")
          }
          role={error ? "alert" : "status"}
        >
          {error || toast}
          {error && (
            <button onClick={reload}>
              <RotateCw /> Muat ulang
            </button>
          )}
          <button
            aria-label="Tutup pesan"
            onClick={() => {
              fail("");
              notify("");
            }}
          >
            <X />
          </button>
        </div>
      )}
    </App.Provider>
  );
}
