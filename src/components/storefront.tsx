"use client";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  ChevronLeft,
  Coffee,
  Minus,
  Plus,
  ShoppingBag,
  MessageCircle,
  Clock3,
  Send,
} from "lucide-react";
import { type Cart, money, amount, summary } from "@/lib/domain";
import { remainingSecondsFromOffset } from "@/lib/api";
import { Card } from "./ui/primitives";
import { Commit, Modal, Pack, Pill, useApp } from "./shared";
function Timer() {
  const { offset, s, reload } = useApp();
  const [ts, update] = useState(Date.now());
  const n = remainingSecondsFromOffset(s.expires, offset, ts);
  useEffect(() => {
    if (n <= 0) {
      reload();
      return;
    }
    const tick = setInterval(() => update(Date.now()), 500);
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        update(Date.now());
        reload();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [n <= 0, s.expires, reload]);
  return (
    <Pill tone="yellow">
      <Clock3 />
      {Math.floor(n / 60)}:{String(n % 60).padStart(2, "0")}
    </Pill>
  );
}
export function Storefront() {
  const { s, open, go, busy, modal, send, notify, model } = useApp();
  const [ai, enableAI] = useState(false);
  const key = "pj.cart." + s.generation;
  const [cart, setCart] = useState<Cart>(() => {
    try {
      const data = JSON.parse(localStorage.getItem(key) || "null");
      if (
        data &&
        Number.isInteger(data.coffee) &&
        Number.isInteger(data.sugar) &&
        data.sugar >= 0 &&
        data.sugar <= 15 &&
        data.coffee >= 0 &&
        data.coffee <= 10
      )
        return data;
    } catch {}
    return { coffee: 2, sugar: 1 };
  });
  const [chat, setChat] = useState(!!s.chatCart),
    [draft, setDraft] = useState(
      "Jadi 4 Arabika total, hapus gula. Maksimal 325 ribu. Jangan bayar dulu.",
    );
  const [consent, allow] = useState(false),
    [verify, confirm] = useState(false);
  const c = chat && s.chatCart ? s.chatCart : cart;
  const change = (field: keyof Cart, delta: number) => {
    const next = { ...cart, [field]: cart[field] + delta };
    setCart(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      notify("Keranjang hanya tersedia pada tab ini.");
    }
  };
  const finished = summary(s).paid,
    pending = s.stage === "payment";
  const list = finished || pending ? s.order : c;
  return (
    <div className="store">
      <div className="shopTop">
        <button className="link" onClick={() => go("/")}>
          <ChevronLeft />
          Dasbor
        </button>
        <Pill tone="yellow">Etalase demo</Pill>
      </div>
      <header className="shopHero">
        <div>
          <Coffee />
        </div>
        <h1>Kopi Nusantara</h1>
        <p>Kopi dan gula pilihan · Bandung</p>
      </header>
      <div className="stack shopMain">
        {finished ? (
          <Card className="pad stack">
            <h2>Transaksi latihan tercatat</h2>
            <p>INV-0042 · {money(amount(s.order))} · Lunas</p>
            <button className="btn primary" onClick={() => go("/pesanan")}>
              Buka pesanan <ArrowRight />
            </button>
            <button
              className="btn"
              onClick={() => send({ type: "reset", scenario: "start" })}
              disabled={busy}
            >
              Mulai belanja dari awal
            </button>
          </Card>
        ) : pending ? (
          <Card className="pad stack">
            <div className="space">
              <h2>Sisa waktu bayar</h2>
              <Timer />
            </div>
            <p>INV-0042 · Stok ditahan selama 15 menit.</p>
            <div className="kv">
              Total tagihan<b>{money(amount(list))}</b>
            </div>
            <Commit
              label="Konfirmasi bayar · Simulasi"
              onClick={() => send({ type: "pay" }, "/pesanan")}
            />
            <button className="link" onClick={() => open("cancel")}>
              Batalkan tagihan
            </button>
          </Card>
        ) : (
          <>
            {s.stage === "expired" && (
              <div className="err">
                Reservasi berakhir. Periksa keranjang dan lanjutkan lagi.
              </div>
            )}
            <div className="space">
              <h2>{chat ? "WhatsApp simulasi" : "Produk pilihan"}</h2>
              <button
                className="link"
                onClick={() => (chat ? setChat(false) : open("setup"))}
              >
                {chat ? "Kembali ke web" : "Skenario demo"}
              </button>
            </div>
            {chat ? (
              <Card className="pad stack">
                <p className="note">
                  Keranjang chat · Gunakan pola contoh dan ubah angkanya. Belum
                  ada tagihan.
                </p>
                <div className="kv">
                  Arabika × {c.coffee} · Gula × {c.sugar}
                  <b>{money(amount(c))}</b>
                </div>
                <label>
                  Pesan pembeli
                  <textarea
                    maxLength={200}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                  />
                </label>
                {model ? (
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={ai}
                      onChange={(e) => enableAI(e.target.checked)}
                    />
                    Gunakan {model} untuk contoh ini
                  </label>
                ) : (
                  <small>Simulasi lokal · tanpa model bahasa</small>
                )}
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() =>
                    send({ type: "correct", text: draft }, undefined, ai)
                  }
                >
                  <Send />
                  Perbarui lewat chat
                </button>
                {s.logs[0]?.detail.includes("apply_cart_patch") && (
                  <div className="highlightbox">
                    Keranjang sudah diperbarui. Belum ada tagihan.
                    <small>read_cart_context → apply_cart_patch</small>
                  </div>
                )}
              </Card>
            ) : (
              <div className="shopGrid">
                {(["coffee", "sugar"] as const).map((id, i) => (
                  <Card className="product" key={id}>
                    <Pack sugar={!!i} />
                    <div>
                      <h3>{i ? "Gula Aren" : "Kopi Arabika"}</h3>
                      <small>{i ? "200 g · Stok 15" : "250 g · Stok 10"}</small>
                      <b>{money(i ? 20000 : 80000)}</b>
                      <div className="qty">
                        <button
                          aria-label={
                            "Kurangi " + (i ? "Gula Aren" : "Arabika")
                          }
                          disabled={!cart[id]}
                          onClick={() => change(id, -1)}
                        >
                          <Minus />
                        </button>
                        <b>{cart[id]}</b>
                        <button
                          aria-label={"Tambah " + (i ? "Gula Aren" : "Arabika")}
                          disabled={cart[id] >= (i ? 15 : 10)}
                          onClick={() => change(id, 1)}
                        >
                          <Plus />
                        </button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
            {!chat && (
              <>
                <small>
                  Keranjang contoh dapat diubah. Pembayaran dan WhatsApp
                  disimulasikan.
                </small>
                <button
                  className="btn"
                  disabled={busy || !amount(c)}
                  onClick={async () => {
                    if (await send({ type: "transfer", cart })) setChat(true);
                  }}
                >
                  <MessageCircle />
                  Pesan via WhatsApp
                </button>
              </>
            )}
            <div className="shopBottom">
              <div>
                <small>{c.coffee + c.sugar} barang · Total</small>
                <strong>{money(amount(c))}</strong>
              </div>
              <button
                className="btn primary"
                disabled={busy || !amount(c)}
                onClick={() => open("checkout")}
              >
                <ShoppingBag />
                Checkout
              </button>
            </div>
          </>
        )}
      </div>
      {modal === "checkout" && (
        <Modal title="Tinjau pesanan">
          <p className="note">
            Pembeli tamu · Hanya data contoh. Jangan masukkan data pribadi.
          </p>
          <div className="kv">
            Kopi Arabika × {c.coffee}
            <b>{money(c.coffee * 80000)}</b>
          </div>
          {!!c.sugar && (
            <div className="kv">
              Gula Aren × {c.sugar}
              <b>{money(c.sugar * 20000)}</b>
            </div>
          )}
          <div className="kv">
            Ongkir zona uji<b>Rp0</b>
          </div>
          <div className="kv">
            Total<b>{money(amount(c))}</b>
          </div>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={verify}
              onChange={(e) => confirm(e.target.checked)}
            />
            Saya konfirmasi alamat uji Dina Putri, Jl. Contoh 10, Bandung, dan
            nomor simulasi ••42.
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => allow(e.target.checked)}
            />
            Kirim struk ke percakapan uji ini (opsional).
          </label>
          <footer>
            <Commit
              label="Lanjut pembayaran"
              disabled={!verify}
              onClick={() =>
                send({ type: "checkout", cart: c, optin: consent })
              }
            />
          </footer>
        </Modal>
      )}
      {modal === "cancel" && (
        <Modal title="Batalkan tagihan?">
          <p>Reservasi stok akan dilepas.</p>
          <Commit
            danger
            label="Ya, batalkan"
            onClick={() => send({ type: "cancel" })}
          />
        </Modal>
      )}
    </div>
  );
}
