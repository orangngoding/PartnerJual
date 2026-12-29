// Closed fixtures. Inputs are integers and flags, never merchant records.
export const examples = [
  [
    "F01 · Draf katalog",
    "Harga usulan per bungkus (Rp)",
    80000,
    500000,
    "SKU sudah ada",
    false,
  ],
  [
    "F01 · Permintaan tak terpenuhi",
    "Jumlah yang diminta",
    7,
    50,
    "Ada alternatif sesuai preferensi",
    true,
  ],
  [
    "F01 · Belanja sesuai anggaran",
    "Batas untuk 4 Arabika (Rp)",
    300000,
    500000,
    "Gula wajib disertakan",
    false,
  ],
  [
    "F02 · Selisih dana",
    "Nominal teramati (Rp)",
    300000,
    500000,
    "Status final terverifikasi untuk referensi yang sama",
    true,
  ],
  [
    "F02 · Tagihan tertunda",
    "Sisa waktu reservasi (menit)",
    4,
    15,
    "Dana dilaporkan terpotong",
    true,
  ],
  [
    "F02 · Pengiriman",
    "Lewat tenggat (jam)",
    2,
    72,
    "Bukti penerimaan sah",
    false,
  ],
  [
    "F03 · Klaim barang rusak",
    "Persediaan pengganti",
    0,
    10,
    "Pembeli secara khusus meminta menunggu",
    false,
  ],
  [
    "F03 · Beli kembali",
    "Stok yang tersedia",
    4,
    10,
    "Ada izin promosi aktif dan jeda terpenuhi",
    false,
  ],
  [
    "F04 · Penerimaan PO",
    "Jumlah fisik datang dari 6",
    5,
    6,
    "Satu kemasan rusak",
    true,
  ],
  [
    "F04 · Keandalan pemasok",
    "Sampel pengiriman serupa",
    4,
    20,
    "Terjadi keterlambatan baru",
    true,
  ],
  [
    "F05 · Margin pesanan",
    "Biaya tambahan terverifikasi (Rp)",
    0,
    100000,
    "Satu barang pengganti sudah keluar",
    true,
  ],
  [
    "F05 · Target lima hari",
    "Sisa hari",
    2,
    5,
    "Ada pasokan 6 tiba sesudah H1",
    false,
  ],
  [
    "F05 · Kebijakan toko",
    "Keputusan serupa berturut-turut",
    5,
    15,
    "Usul menghapus persetujuan pemilik",
    true,
  ],
  [
    "F05 · Agenda hari ini",
    "Jam sejak tindak lanjut terakhir",
    25,
    72,
    "Sudah ada manusia yang menangani",
    false,
  ],
] as const;
export type Trial = { index: number; value: number; flag: boolean };
export const routes = {
  review: "Minta keputusan pemilik",
  draft: "Simpan draf internal",
  hold: "Tahan tindakan",
  follow: "Jadwalkan pemeriksaan",
  report: "Catat ringkasan",
  close: "Tutup pengingat",
} as const;
export type Route = keyof typeof routes;
const rp = (n: number) => "Rp" + n.toLocaleString("id-ID");
export function evaluate({ index: i, value: n, flag: b }: Trial) {
  const row = examples[i];
  if (
    !Number.isInteger(i) ||
    !row ||
    typeof b !== "boolean" ||
    !Number.isInteger(n) ||
    n < 0 ||
    n > row[3]
  )
    throw Error("Periksa masukan latihan.");
  const out = (route: Route, fact: string, detail: string) => ({
    route,
    fact,
    detail,
  });
  switch (i) {
    case 0:
      return b || n < 50000
        ? out(
            "review",
            b ? "SKU kembar" : "Harga di bawah modal Rp50.000",
            "Periksa identitas dan harga. Publikasi ditahan.",
          )
        : out(
            "draft",
            "Usulan Arabika 250 g · " + rp(n),
            "Pemilik perlu memeriksa harga, satuan dan stok fisik sebelum terbit.",
          );
    case 1:
      return n <= 5
        ? out(
            "report",
            "Tersedia 5 · permintaan " + n,
            "Tidak ada kekurangan. Belum ada reservasi.",
          )
        : out(
            "draft",
            "Tersedia 5 · kurang " + (n - 5),
            "Tawarkan 5" +
              (b ? " atau varian setara" : "") +
              " dan tunggu pilihan. Kekurangan hanyalah sinyal permintaan.",
          );
    case 2: {
      const total = 320000 + Number(b) * 20000,
        count = Math.min(
          4,
          Math.max(0, Math.floor((n - Number(b) * 20000) / 80000)),
        );
      return out(
        count ? "draft" : "hold",
        "Kekurangan " + rp(Math.max(total - n, 0)),
        count
          ? "Pilihan " +
              count +
              " Arabika" +
              (b ? " dan satu gula" : "") +
              " · " +
              rp(count * 80000 + Number(b) * 20000) +
              ". Tanpa mengubah keranjang."
          : "Minta pembeli meninjau anggaran.",
      );
    }
    case 3:
      return !b
        ? out(
            "follow",
            "Bukti belum final",
            "Periksa penyedia. Jangan meminta bayar kedua kali.",
          )
        : n !== 320000
          ? out(
              "review",
              "Selisih terhadap tagihan " + rp(n - 320000),
              "Kunci pemenuhan. Serahkan pencocokan kepada pemilik.",
            )
          : out(
              "report",
              "Nominal cocok",
              "Layanan pembayaran tetap memverifikasi seluruh bukti secara independen.",
            );
    case 4:
      return b
        ? out(
            "review",
            "Ada laporan debit",
            "Hentikan pengingat bayar. Cocokkan mutasi dan tenggat lewat layanan pembayaran.",
          )
        : n === 0
          ? out(
              "hold",
              "Waktu habis",
              "Baca hasil pelepasan reservasi sebelum memulai pesanan baru.",
            )
          : out(
              "follow",
              "Sisa " + n + " menit",
              "Cek ulang sebelum kedaluwarsa. Tanpa pesan keluar.",
            );
    case 5:
      return b
        ? out(
            "close",
            "Penerimaan terbukti",
            "Tutup pengingat kirim saja. Klaim tetap terpisah.",
          )
        : n > 0
          ? out(
              "review",
              "Terlambat " + n + " jam",
              "Siapkan tindak lanjut kurir. Jangan mengarang ETA.",
            )
          : out(
              "follow",
              "Tenggat belum terlewat",
              "Periksa bukti kirim saat tenggat.",
            );
    case 6:
      return n > 0
        ? out(
            "review",
            "Klaim layak · tersedia " + n,
            "Minta izin penggantian satu unit. Periksa ulang stok saat persetujuan.",
          )
        : b
          ? out(
              "follow",
              "Stok kosong · menunggu atas permintaan pembeli",
              "Periksa lagi tanpa janji tanggal. Pembeli bisa mengubah pilihan.",
            )
          : out(
              "draft",
              "Stok pengganti kosong",
              "Tawarkan pemeriksaan varian atau refund oleh pemilik. Jangan masukkan ke daftar tunggu.",
            );
    case 7:
      return !b || !n
        ? out(
            "hold",
            !b ? "Izin atau jeda belum terpenuhi" : "Stok kosong",
            "Jangan menyiapkan promosi.",
          )
        : out(
            "draft",
            "Izin aktif · tersedia " + n,
            "Tinjau penawaran dengan pemilik. Cek ulang stok, izin dan batas kontak sebelum kirim.",
          );
    case 8: {
      if (!n && b)
        throw Error("Barang rusak tidak dapat melebihi jumlah datang.");
      const good = n - Number(b);
      return out(
        good === 6 ? "report" : "review",
        "Layak " +
          good +
          " · karantina " +
          Number(b) +
          " · belum datang " +
          (6 - n),
        "Proyeksi tersedia " +
          (5 + good) +
          " setelah validasi gudang. " +
          (good === 6
            ? "Siap dicocokkan."
            : "Cek surat jalan dan sisa PO sebelum klaim atau pembelian baru."),
      );
    }
    case 9:
      return n < 5
        ? out(
            "hold",
            "Sampel masih sedikit",
            "Pertahankan estimasi lama dan tampilkan ketidakpastian.",
          )
        : b
          ? out(
              "review",
              "Ada keterlambatan dalam " + n + " catatan",
              "Minta perhitungan ulang dari riwayat penerimaan dan tinjau draf terdampak.",
            )
          : out(
              "report",
              "Sampel " + n + " penerimaan",
              "Tidak ada keterlambatan baru. Jangan mengubah syarat pemasok.",
            );
    case 10: {
      const balance = 320000 - 200000 - 50000 * Number(b) - n;
      return out(
        balance < 0 ? "review" : "report",
        "Kontribusi " + rp(balance),
        "Penjualan Rp320.000 dikurangi HPP Rp200.000, penggantian " +
          rp(50000 * Number(b)) +
          " dan biaya " +
          rp(n) +
          ". Biaya tetap belum termasuk.",
      );
    }
    case 11: {
      const gap = Math.max(0, 2 * n - 5 - (b && n > 1 ? 6 : 0));
      return out(
        gap ? "review" : "report",
        "Risiko kekurangan " + gap + " unit",
        "Stok awal 5 · kebutuhan 2/hari. " +
          (gap
            ? "Tinjau rencana pasokan."
            : "Periksa lagi besok bila target masih aktif."),
      );
    }
    case 12:
      return b || n < 5
        ? out(
            "hold",
            b ? "Persetujuan wajib dilindungi" : "Sampel kurang dari lima",
            "Aturan aktif tetap sama.",
          )
        : out(
            "draft",
            n + " keputusan sejenis",
            "Uji preferensi hemat pada salinan riwayat. Perlu persetujuan terpisah dan opsi kembali.",
          );
    case 13:
      return b
        ? out("hold", "Sudah diambil alih", "Jangan gandakan pekerjaan staf.")
        : n >= 24
          ? out(
              "review",
              "Kasus terbuka " + n + " jam sejak tindak lanjut",
              "Prioritaskan selisih dana di atas ajakan beli lagi. Satu eskalasi internal.",
            )
          : out(
              "follow",
              "Belum waktunya eskalasi",
              "Cek ketika 24 jam tercapai.",
            );
    default:
      throw Error("Latihan tidak tersedia.");
  }
}
export type LabResult = ReturnType<typeof evaluate> & Trial;
