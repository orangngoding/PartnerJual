# PartnerJual

PartnerJual adalah simulator lokal untuk mengelola pesanan, percakapan pelanggan, stok, dan pengadaan di toko kopi kemasan. Ikuti satu pesanan dari keranjang hingga penerimaan barang, lalu lihat bagaimana perubahan waktu pasok dan anggaran memengaruhi pilihan pemasok.

**Versi 0.2.0** · Next.js App Router · TypeScript · Tailwind CSS · SQLite · FastAPI (opsional)

## Menjalankan aplikasi

Gunakan **Node.js 24 LTS**, npm, dan direktori yang dapat ditulis. Setelah melakukan clone, buka terminal di folder yang berisi `package.json`. Instalasi pertama membutuhkan koneksi ke registri npm.

```sh
node --version
npm ci
npm run dev
```

Di Windows PowerShell, gunakan `npm.cmd ci` dan `npm.cmd run dev` jika eksekusi `npm.ps1` dibatasi.

Buka [Beranda](http://127.0.0.1:3000/beranda) lalu pilih **Coba mode demo**. Aplikasi berjalan tanpa akun, kunci API, atau berkas `.env.local`. Gunakan alamat dan port yang ditampilkan terminal jika port 3000 sudah dipakai. Tekan Ctrl+C untuk menghentikan server.

| Halaman | Yang dapat dicoba |
| --- | --- |
| [Pusat Kendali](http://127.0.0.1:3000/) | Buka dari sesi baru untuk membandingkan dua draf pengadaan. |
| [Panduan Demo](http://127.0.0.1:3000/demo) | Pilih titik awal atau mulai ulang latihan. |
| [Etalase](http://127.0.0.1:3000/s/kopi-nusantara-demo) | Ubah isi keranjang, pindahkan ke chat dan periksa total. |
| [Laboratorium](http://127.0.0.1:3000/lab) | Coba 14 kasus operasional dengan data sintetis. |

## Mencoba pengadaan

1. Pada sesi baru, buka Pusat Kendali dan pilih **Lihat 7 opsi**. Periksa mengapa enam bungkus dari pemasok B berbiaya Rp340.000 termasuk ongkir.
2. Pilih **Ubah batas**. Dengan waktu pasok A empat hari, uji plafon Rp300.000. Pembelian ditahan karena kebutuhan minimum melebihi plafon sebesar Rp40.000.
3. Kembalikan plafon menjadi Rp400.000. Simpan draf B6, muat ulang halaman dan periksa keputusan yang masih menunggu persetujuan.
4. Konfirmasikan PO simulasi. Stok tetap lima sampai barang diterima. Catat penerimaan empat bungkus, lalu dua lagi. Stok akhir menjadi sebelas.

## Data dan batas penggunaan

- Gunakan data contoh saja. Pembayaran, WhatsApp, pengiriman, dan penerimaan pemasok disimulasikan. Mode bawaan memakai aturan lokal. Adaptor model opsional dinonaktifkan dalam [contoh konfigurasi](.env.example).
- Server terikat ke `127.0.0.1`. Satu sesi latihan berbagi akses beberapa peran. Jangan membuka server ini ke internet atau memakainya untuk transaksi nyata.
- SQLite menyimpan sesi di `.partnerjual/sandbox-02.db`. Browser menyimpan keranjang per sesi. Dua tab pada profil yang sama berbagi sesi. Gunakan jendela privat untuk sesi terpisah. Memulai ulang latihan mengganti sesi sebelumnya.

## Pemeriksaan web

Hentikan server pengembangan sebelum menjalankan build. Biarkan model nonaktif.

```sh
npm run typecheck
npm test
npm run build
npm run test:export
npm run start
```

Biarkan server aktif. Di terminal kedua, instal Chromium untuk Playwright sekali bila diperlukan dan jalankan uji browser.

```sh
npx playwright install chromium --only-shell
npm run test:e2e
```

Gunakan `npx.cmd` dan `npm.cmd` di PowerShell jika perlu. Uji browser hanya menerima alamat loopback. Gunakan `BASE_URL` untuk port lain. Pemeriksaan ekspor menguji kompilasi 12 rute HTML. Aplikasi interaktif tetap memerlukan API lokal.

## Menjalankan FastAPI secara terpisah

Langkah ini opsional. Aplikasi web menggunakan `/api/demo` milik Next.js dan SQLite lokal. Layanan FastAPI di `apps/api` menyediakan pemeriksaan layanan, [kontrak OpenAPI](docs/api/openapi.json) dan uji baca katalog sintetis. Menyalakan FastAPI tidak mengalihkan transaksi web ke layanan ini.

### Menyiapkan lingkungan Python

Gunakan Python 3.12 dan `uv`. Dari akar proyek di Git Bash, macOS atau Linux, jalankan perintah berikut. Instalasi awal memerlukan akses internet. Gunakan lingkungan virtual khusus proyek karena `uv pip sync` menyamakan paket dengan lockfile.

```bash
cd apps/api
if [ ! -d .venv ]; then uv venv --python 3.12 .venv; fi
PY=.venv/bin/python
if [ -f .venv/Scripts/python.exe ]; then PY=.venv/Scripts/python.exe; fi
"$PY" --version
```

Lanjutkan di terminal yang sama jika versi yang ditampilkan adalah Python 3.12.x. Jika lingkungan yang sudah ada memakai versi lain, siapkan lingkungan Python 3.12 terpisah sebelum menyinkronkan dependensi.

```bash
uv pip sync --python "$PY" requirements-dev.lock
uv pip check --python "$PY"
```

### Memeriksa layanan dan katalog

Tetap di terminal yang sama di dalam `apps/api`. Gunakan data sintetis dan penyedia tiruan. Pemeriksaan ini berjalan tanpa akun penyedia, Docker atau basis data eksternal.

```bash
unset GROQ_API_KEY GEMINI_API_KEY DATABASE_URL
export APP_ENV=local MODEL_MODE=mock MODEL_BUDGET_IDR=0
export MODEL_DATA_CLASS=synthetic MODEL_AUDIENCE=adult_business
export PAYMENT_ADAPTERS=simulator WA_ADAPTER=simulator
"$PY" -m pytest -v
"$PY" scripts/export_openapi.py --check
"$PY" scripts/run_read_probe.py --mode mock
"$PY" -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Hasil uji katalog memuat label `SIMULATOR`, produk `AR250` dan biaya inferensi Rp0. Selama server aktif, buka [status layanan](http://127.0.0.1:8000/health), [kesiapan](http://127.0.0.1:8000/ready) atau [metadata API](http://127.0.0.1:8000/v1/meta). Status basis data `not_configured` sesuai untuk sesi ini.

Untuk melihat respons katalog, jalankan perintah berikut dari terminal kedua.

```bash
curl -fsS -H 'Content-Type: application/json' --data '{"prompt":"Cek AR250"}' http://127.0.0.1:8000/v1/demo/read-probe
```

Tekan Ctrl+C di terminal server untuk menghentikannya. Kembali ke akar proyek dengan `cd ../..` sebelum menjalankan perintah web.

## Lisensi

Kode PartnerJual menggunakan [lisensi MIT](LICENSE). Lihat [atribusi dan lisensi pihak ketiga](THIRD_PARTY_NOTICES.md) untuk komponen, ikon, dan font.
