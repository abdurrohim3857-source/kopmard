# Kasir KOPMARD — Koperasi Mardhotullah

Aplikasi kasir web: penjualan dengan nota 58 mm, data barang (impor Excel), barang masuk, stok opname, riwayat, laporan, dan rekap tahunan untuk RAT.
Versi **KM-1.0** · Vercel + Supabase (cara pasang sama seperti e-rapor).

## Isi folder
| Folder/file | Isi |
|---|---|
| `public/` | Tampilan aplikasi (`index.html`), logo, ikon, panduan printer (`panduan.html`) |
| `api/` | Pintu server (`rpc.js`) dan detak harian (`detak.js`) |
| `lib/` | Logika aplikasi (`Code.gs`) dan penghubung database |
| `supabase/schema.sql` | Struktur database (dijalankan sekali) |

## Cara memasang

### 1. Database (Supabase)
Paket gratis Supabase hanya boleh punya **2 project aktif**. Karena itu, aplikasi ini memakai tabel berawalan `kasir_` dan **boleh dipasang di project Supabase yang sudah ada** (misalnya project aplikasi pesantren) tanpa mengganggu data lain.

1. Buka project Supabase → **SQL Editor → New query**.
2. Tempel seluruh isi `supabase/schema.sql`, lalu klik **Run**. Hasilnya harus *Success*.
3. Catat **Project URL** dan **Secret key** (Project Settings → API Keys). **Jangan pernah membagikan secret key di chat.**

### 2. Kode (GitHub + Vercel)
1. Buat repository GitHub baru, misalnya `kasir-kopmard`, lalu unggah **seluruh isi** folder ini (folder `public`, `api`, `lib`, `supabase`, beserta `package.json` dan `vercel.json`).
2. Di Vercel: **Add New → Project → Import** repository tersebut, lalu klik Deploy.
3. Buka **Settings → Environment Variables** dan isi dua variabel berikut, lalu lakukan **Redeploy**:
   - `SUPABASE_URL` = Project URL Supabase
   - `SUPABASE_SECRET_KEY` = Secret key Supabase
4. Buka alamat aplikasi dan login dengan **admin / kopmard123**. Aplikasi akan langsung meminta Anda mengganti password.

### 3. Mulai memakai
1. **Pengguna**: buat akun kasir (peran *Kasir*), serta akun ketua dan bendahara (peran *Pengurus*, khusus melihat laporan dari HP).
2. **Barang**: klik **Unduh template Excel**, isi data barang (boleh bertahap), lalu **Impor Excel**. Barang juga bisa ditambah satu per satu.
3. **Pengaturan**: periksa identitas nota (alamat, telepon/WA), lalu klik **Uji cetak nota**.
4. Pasang printer dan shortcut mode kasir sesuai `panduan.html`. Panduan ini juga bisa dibuka dari menu akun di aplikasi.

## Aturan penting
- **Tanggal nota = tanggal transaksi sebenarnya.**
  - Transaksi susulan hanya boleh beberapa hari ke belakang (bawaan 7 hari), wajib diberi alasan, dan tanggal serta jam input aslinya tercetak di nota.
  - Tanggal ke depan tidak bisa dipakai.
- Harga selalu diambil dari data barang di server, bukan dari layar kasir.
- Transaksi tidak dihapus, hanya **dibatalkan**. Pembatalan khusus Admin, wajib diberi alasan, dan stoknya otomatis dikembalikan.
- Barang yang pernah terjual tidak bisa dihapus, hanya dinonaktifkan, supaya riwayat tetap utuh.
- Laba kotor dihitung dari harga beli **saat barang dijual**.
- Bila dua orang menyimpan bersamaan, server otomatis mengulang penyimpanan supaya stok tidak selisih.

## Pembaruan versi
Timpa semua file di repository GitHub, lalu tunggu Vercel selesai deploy (*Ready*). Bila sebuah pembaruan memerlukan perubahan database, catatannya akan disertakan tersendiri.
