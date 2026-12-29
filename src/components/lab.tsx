"use client";
import { useState } from "react";
import { useApp } from "./shared";
import { examples, routes } from "@/lib/lab";
import { Card } from "./ui/primitives";
export function Lab() {
  const { s, model, busy, send, go } = useApp();
  const last = s.lab;
  const [index, select] = useState(last?.index ?? 0);
  const [value, change] = useState(String(last?.value ?? examples[0][2]));
  const [flag, check] = useState<boolean>(last?.flag ?? examples[0][5]);
  const [llm, toggle] = useState(false);
  const data = examples[index];
  const result =
    last?.index === index && last.value === Number(value) && last.flag === flag
      ? last
      : null;
  return (
    <div className="labgrid">
      <Card className="pad stack">
        <h2>Uji keputusan agen</h2>
        <p className="note">
          14 kasus sintetis terpisah dari pesanan utama. Hanya hasil latihan
          terakhir dan jejak lokal yang disimpan. Tanpa pengiriman atau mutasi
          stok.
        </p>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void send(
              { type: "lab", trial: { index, value: Number(value), flag } },
              undefined,
              llm,
            );
          }}
        >
          <label>
            Kasus
            <select
              disabled={busy}
              value={index}
              onChange={(e) => {
                const i = Number(e.target.value);
                select(i);
                change(String(examples[i][2]));
                check(examples[i][5]);
              }}
            >
              {examples.map((r, i) => (
                <option key={i} value={i}>
                  {r[0]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {data[1]}
            <input
              required
              disabled={busy}
              type="number"
              step="1"
              min={0}
              max={data[3]}
              value={value}
              onChange={(e) => change(e.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={flag}
              onChange={(e) => check(e.target.checked)}
            />{" "}
            {data[4]}
          </label>
          {model && (
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={llm}
                onChange={(e) => toggle(e.target.checked)}
              />{" "}
              Gunakan {model} untuk memilih tindakan
            </label>
          )}
          <button type="submit" className="btn primary" disabled={busy}>
            {busy
              ? "Memeriksa…"
              : llm
                ? "Minta keputusan model"
                : "Uji aturan lokal"}
          </button>
        </form>
      </Card>
      <Card className="pad stack" aria-live="polite">
        <h2>{result ? routes[result.route] : "Hasil pemeriksaan"}</h2>
        {result ? (
          <>
            <strong>{result.fact}</strong>
            <p>{result.detail}</p>
            <p className="note">
              {result.mode} · Skenario terpisah. Semua keputusan berdampak tetap
              pada pemilik.
            </p>
          </>
        ) : (
          <p>
            Ubah kondisi kasus, lalu jalankan pemeriksaan. Bandingkan keputusan
            saat stok, bukti atau izin berubah.
          </p>
        )}
        <button className="btn" onClick={() => go("/jejak")}>
          Lihat jejak agen
        </button>
        <button className="link" onClick={() => go("/demo")}>
          Kembali ke panduan
        </button>
      </Card>
    </div>
  );
}
