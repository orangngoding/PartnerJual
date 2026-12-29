"use client";
import { createContext, useContext, useEffect, useRef } from "react";
import {
  X,
  ChevronRight,
  Check,
  Inbox,
  ClipboardList,
  PackageCheck,
  Store,
  RotateCcw,
  ArrowRight,
} from "lucide-react";
import {
  money,
  summary,
  simulate,
  type State,
  type Action,
} from "@/lib/domain";
import { Card } from "./ui/primitives";
export type Overlay =
  | "setup"
  | "plan"
  | "approve"
  | "reject"
  | "search"
  | "receive"
  | "menu"
  | "detail"
  | "all"
  | "checkout"
  | "agent"
  | "handoff"
  | "contact"
  | "history"
  | "guide"
  | "change"
  | "cancel"
  | null;
export type Ctx = {
  s: State;
  route: string;
  busy: boolean;
  error: string;
  modal: Overlay;
  open: (m: Overlay) => void;
  go: (route: string) => void;
  reload: () => void;
  offset: number;
  notify: (x: string) => void;
  model: string | null;
  send: (a: Action, to?: string, useModel?: boolean) => Promise<boolean>;
};
export const App = createContext<Ctx | null>(null);
export const useApp = () => useContext(App)!;
export const clock = (t: number) =>
  new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  })
    .format(t)
    .replace(".", ":");
export function Mark() {
  return (
    <svg
      width="35"
      height="35"
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
    >
      <path
        fill="#d5f58b"
        d="M4 34V11L18 4a11.4 11.4 0 0 1 11 20l-6 3v-8l3-2a3.7 3.7 0 1 0-4-6l-11 5v15z"
      />
      <path d="M15 19l5-2.5v17L15 36z" fill="white" />
    </svg>
  );
}
export function Pack({ sugar = false }: { sugar?: boolean }) {
  return (
    <span aria-hidden="true" className={"pack " + (sugar ? "sugar" : "")}>
      <svg viewBox="0 0 110 110" width="100%" height="100%" fill="none">
        <ellipse cx="54" cy="99" rx="35" ry="4" fill="#281609" opacity=".15" />
        <path
          d="M24 93L29 15 40 10H84L90 94 75 100 34 99Z"
          fill={sugar ? "#995834" : "#0b372b"}
        />
        <path
          d="M28 9H79L78 21 84 95 75 98H27L22 94 29 21Z"
          fill={sugar ? "#BD6E3E" : "#236451"}
        />
        <path d="M29 12H78M29 16H78M29 21H77" stroke="#fff" opacity=".4" />
        <path
          d="M23 90L30 80 34 96M75 96L79 85 83 93M78 22L82 17"
          stroke="#fff"
          opacity=".25"
        />
        <path d="M32 28H74L76 78H31Z" fill="#f7e9ca" />
        <circle cx="59" cy="57" r="9" fill="#ed9d53" />
        <path d="M31 68L46 50 63 68 75 59 76 78H31Z" fill="#9ba16d" />
        <path d="M31 72L49 66 56 69 75 58 76 78H31Z" fill="#286452" />
        <path
          d="M34 77L47 69M45 77L51 71M58 77L71 68"
          stroke="#e8df9c"
          strokeWidth="1.3"
        />
        <text
          x="53"
          y="39"
          textAnchor="middle"
          fontSize="7"
          fontWeight="bold"
          fill="#23473b"
        >
          {sugar ? "GULA AREN" : "ARABIKA"}
        </text>
        <text x="53" y="46" textAnchor="middle" fontSize="4" fill="#23473b">
          N U S A N T A R A
        </text>
      </svg>
    </span>
  );
}
export function Pill({
  tone = "",
  children,
}: {
  tone?: string;
  children: React.ReactNode;
}) {
  return <span className={"pill " + tone}>{children}</span>;
}
export function Empty({
  title,
  info,
  label,
  action,
}: {
  title: string;
  info: string;
  label: string;
  action: () => void;
}) {
  return (
    <Card className="empty">
      <Inbox />
      <h2>{title}</h2>
      <p>{info}</p>
      <button className="btn primary" onClick={action}>
        {label}
        <ArrowRight />
      </button>
    </Card>
  );
}
export function Panel({
  title,
  children,
  more,
}: {
  title: string;
  children: React.ReactNode;
  more?: React.ReactNode;
}) {
  return (
    <Card className="panel">
      <div className="panelHead">
        <h2>{title}</h2>
        {more}
      </div>
      {children}
    </Card>
  );
}
export function Modal({
  title,
  children,
  wide = false,
}: {
  title: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const { open, busy, error } = useApp();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const prior = document.activeElement;
    el.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      el.close();
      document.body.style.overflow = "";
      if (prior instanceof HTMLElement && prior.isConnected)
        prior.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      aria-labelledby="dialogTitle"
      className={wide ? "wide" : ""}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) open(null);
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) open(null);
      }}
    >
      <div className="inside">
        <div className="panelHead">
          <h2 id="dialogTitle">{title}</h2>
          <button
            aria-label="Tutup"
            className="icon"
            disabled={busy}
            onClick={() => open(null)}
          >
            <X />
          </button>
        </div>
        <div className="dialogBody">
          {children}
          {error && (
            <p role="alert" className="err">
              {error}
            </p>
          )}
        </div>
      </div>
    </dialog>
  );
}
export function Commit({
  label,
  onClick,
  disabled = false,
  danger = false,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  const { busy } = useApp();
  return (
    <button
      type="button"
      className={"btn " + (danger ? "danger" : "primary")}
      aria-busy={busy}
      disabled={disabled || busy}
      onClick={onClick}
    >
      {busy ? (
        <>
          <span className="spinner" />
          Memeriksa…
        </>
      ) : (
        <>
          <Check />
          {label}
        </>
      )}
    </button>
  );
}
export function Entry({
  children,
  onClick,
  sub,
  icon: Icon,
}: {
  children: React.ReactNode;
  sub?: string;
  onClick: () => void;
  icon: typeof Store;
}) {
  return (
    <button type="button" className="entry" onClick={onClick}>
      <Icon />
      <span>
        <b>{children}</b>
        {sub && <small>{sub}</small>}
      </span>
      <ChevronRight />
    </button>
  );
}
export function Setup() {
  const { send, busy } = useApp();
  return (
    <Modal title="Pilih skenario demo">
      <p className="note">
        Memulai skenario akan mengganti data latihan di peramban ini. Semua
        pembayaran, pesan dan kiriman disimulasikan.
      </p>
      <fieldset disabled={busy}>
        <Entry
          icon={Store}
          onClick={() =>
            send({ type: "reset", scenario: "start" }, "/s/kopi-nusantara-demo")
          }
          sub="Stok 10 · mulai dari etalase pembeli"
        >
          Mulai dari awal
        </Entry>
        <Entry
          icon={PackageCheck}
          onClick={() =>
            send({ type: "reset", scenario: "claim" }, "/persetujuan")
          }
          sub="Klaim K17 · menunggu izin pertama"
        >
          Penggantian satu unit
        </Entry>
        <Entry
          icon={ClipboardList}
          onClick={() => send({ type: "reset", scenario: "original" }, "/")}
          sub="Pemasok A · 10 unit · Rp500.000"
        >
          Pengadaan awal
        </Entry>
        <Entry
          icon={RotateCcw}
          onClick={() => send({ type: "reset", scenario: "revision" }, "/")}
          sub="A terlambat · plafon Rp400.000 · revisi B6"
        >
          Ulangi skenario utama
        </Entry>
      </fieldset>
    </Modal>
  );
}
export function Approval() {
  const { s, modal, open, send, busy } = useApp(),
    claim = s.stage === "claim",
    op = simulate(s.params).best;
  const text = useRef<HTMLTextAreaElement>(null);
  if (modal === "reject")
    return (
      <Modal title="Tolak permintaan">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send({ type: "reject", reason: text.current!.value });
          }}
        >
          <label>
            Alasan penolakan
            <textarea
              placeholder="Jelaskan apa yang perlu diperbaiki"
              required
              ref={text}
              minLength={3}
              maxLength={180}
            />
          </label>
          <p className="note">
            Tidak ada barang atau PO yang dikirim karena penolakan ini.
          </p>
          <footer>
            <button type="button" className="btn" onClick={() => open(null)}>
              Kembali
            </button>
            <button className="btn danger" disabled={busy}>
              {busy ? "Memeriksa…" : "Tolak permintaan"}
            </button>
          </footer>
        </form>
      </Modal>
    );
  if (!summary(s).needs || !op)
    return (
      <Modal title="Status berubah">
        <p>Permintaan tidak lagi aktif. Periksa riwayat.</p>
      </Modal>
    );
  return (
    <Modal title={claim ? "Setujui penggantian?" : "Setujui dan kirim PO?"}>
      <div className="lineitem">
        <Pack />
        <span>
          <b>Kopi Arabika 250 g</b>
          <small>
            {claim
              ? "Klaim K17 · INV-0042"
              : "Pemasok " + op.vendor + " · " + op.id + " · versi " + s.draft}
          </small>
        </span>
      </div>
      <div className="kv">
        <span>Jumlah</span>
        <b>{claim ? 1 : op.qty} bungkus</b>
      </div>
      {!claim && (
        <div className="kv">
          <span>Termasuk ongkir</span>
          <b>{money(op.vendor === "B" ? s.params.freight : 0)}</b>
        </div>
      )}
      <div className="kv">
        <span>{claim ? "Biaya penggantian" : "Total komitmen"}</span>
        <Pill tone="green">{money(claim ? 50000 : op.cost)}</Pill>
      </div>
      <div className="kv">
        <span>{claim ? "Stok tersedia" : "Sisa plafon kasus"}</span>
        <b>{claim ? "6 → 5 bungkus" : money(s.params.budget - op.cost)}</b>
      </div>
      <p className="note">
        {claim
          ? "Barang pengganti akan diserahkan dalam simulasi dan stok diperiksa untuk pengadaan."
          : "Server memeriksa versi, tujuan dan plafon sebelum mengirim satu PO ke pemasok simulasi. Stok baru bertambah saat penerimaan."}
      </p>
      <footer>
        <button className="btn" disabled={busy} onClick={() => open(null)}>
          Batal
        </button>
        <Commit
          label={
            claim ? "Setujui 1 pengganti" : "Setujui PO · " + money(op.cost)
          }
          onClick={() => send({ type: claim ? "replace" : "approve" }, "/")}
        />
      </footer>
    </Modal>
  );
}
