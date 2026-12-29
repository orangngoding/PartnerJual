"use client";
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  LockKeyhole,
  ShieldCheck,
  Store,
} from "lucide-react";
import { useState } from "react";
import { Mark, Pack, Pill, useApp } from "./shared";

export function Welcome() {
  const { go, send, busy, model } = useApp();
  const [live, showLive] = useState(false);
  return (
    <div className="welcome">
      <header>
        <div className="brand">
          <Mark />
          PartnerJual
        </div>
        <button className="btn" onClick={() => go("/")}>
          Kembali ke dasbor <ArrowRight />
        </button>
      </header>
      <main>
        <section>
          <div className="eyebrow">
            <Store /> Untuk pemilik toko kopi kemasan
          </div>
          <h1>
            Satu bungkus diganti.
            <br />
            Stok tinggal lima.
            <br />
            <em>Belanja berapa?</em>
          </h1>
          <p>
            PartnerJual menghubungkan chat pembeli, stok, dan pesanan pemasok.
            Periksa pilihan agen dan putuskan kapan toko boleh mengirim barang
            atau berbelanja.
          </p>
          <div className="space">
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                send(
                  { type: "reset", scenario: "start" },
                  "/s/kopi-nusantara-demo",
                )
              }
            >
              {busy ? "Menyiapkan…" : "Coba mode demo"}
              <ArrowRight />
            </button>
            <button
              className="btn"
              aria-expanded={live}
              aria-controls="live-setup"
              onClick={() => showLive(!live)}
            >
              <LockKeyhole />
              Mode pemilik
            </button>
          </div>
          <small>
            Demo memulai ulang sesi latihan. Semua pembayaran dan WhatsApp
            disimulasikan.
          </small>
          <div id="live-setup" hidden={!live} className="highlightbox">
            <b>Mode pemilik belum aktif di starter.</b>
            <p>
              Untuk membuka toko, pengembang perlu menyambungkan autentikasi,
              data per toko dan verifikasi kanal. Jangan masukkan kunci atau
              data pelanggan ke sesi ini.
            </p>
          </div>
        </section>
        <article>
          <div className="space">
            <b>Kopi Nusantara</b>
            <Pill tone="yellow">Contoh kasus</Pill>
          </div>
          <div className="samplePack">
            <Pack />
            <div>
              <small>AR250</small>
              <h2>Kopi Arabika</h2>
              <b>5 bungkus tersedia</b>
            </div>
          </div>
          <ol>
            {[
              ["1 penggantian", "Atas persetujuan pemilik toko."],
              ["7 opsi pasokan", "Bandingkan harga, ongkir, dan waktu tiba."],
              [
                "2 keputusan pemilik",
                "Izinkan penggantian dan PO secara terpisah.",
              ],
            ].map(([title, sub], i) => (
              <li key={title}>
                {i === 2 ? <ShieldCheck /> : <CheckCircle2 />}
                <div>
                  <b>{title}</b>
                  <small>{sub}</small>
                </div>
              </li>
            ))}
          </ol>
          <button className="link" onClick={() => go("/demo")}>
            <Clock3 />
            Lihat panduan 02:45
            <ArrowRight />
          </button>
        </article>
      </main>
      <footer>
        PartnerJual 0.2.0 ·{" "}
        {model
          ? "Model opsional diatur · " + model
          : "Aturan lokal · tanpa LLM"}
      </footer>
    </div>
  );
}
