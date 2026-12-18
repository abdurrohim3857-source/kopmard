/**
 * ============================================================
 *  KASIR KOPMARD — Koperasi Mardhotullah
 *  Aplikasi kasir toko: penjualan, nota 58 mm, stok, barang masuk, opname, laporan & RAT.
 *
 *  Kode ini berjalan di dua tempat tanpa perubahan:
 *   - Versi web  : Vercel + Supabase (lib/gas.js meniru Google Apps Script)
 *   - Versi GAS  : Google Spreadsheet + Apps Script (salin file ini ke Code.gs)
 *
 *  Prinsip nota: tanggal nota = tanggal transaksi sebenarnya. Transaksi susulan
 *  (diinput belakangan) wajib diberi alasan, dibatasi beberapa hari ke belakang,
 *  dan waktu input aslinya tetap tercatat & tercetak di nota.
 * ============================================================
 */

const VERSI = 'KM-1.1';
const PERAN = ['Admin', 'Kasir', 'Pengurus'];
const PASSWORD_AWAL = 'kopmard123';
const LAMA_SESI = 21600;   // 6 jam (detik)
const CACHE_DETIK = 600;
const POTONG = 40000;
const ZONA = 'Asia/Jakarta';

const MEMO = {};
const MEMO_KEPALA = {};

const SKEMA = {
  Config:    ['Kunci', 'Nilai', 'Keterangan'],
  Users:     ['ID', 'Username', 'Nama', 'Peran', 'PasswordHash', 'Salt', 'Aktif', 'WajibGanti', 'Dibuat'],
  Barang:    ['ID', 'Kode', 'Nama', 'Kategori', 'Satuan', 'HargaBeli', 'HargaJual', 'Stok', 'StokMin', 'Aktif', 'Laku', 'Dibuat', 'Diubah'],
  Penjualan: ['ID', 'No', 'Tanggal', 'Jam', 'DiinputPada', 'Susulan', 'Alasan', 'Pembeli', 'Items', 'JumlahItem',
              'Subtotal', 'Diskon', 'Total', 'HPP', 'Bayar', 'Kembali', 'Metode', 'KasirID', 'Kasir',
              'Status', 'BatalAlasan', 'BatalOleh', 'BatalPada', 'Cetak'],
  Pembelian: ['ID', 'No', 'Tanggal', 'DiinputPada', 'Pemasok', 'Items', 'JumlahItem', 'Total', 'Catatan', 'Oleh',
              'Status', 'BatalAlasan', 'BatalOleh', 'BatalPada'],
  Opname:    ['ID', 'No', 'Tanggal', 'DiinputPada', 'Items', 'JumlahItem', 'Selisih', 'NilaiSelisih', 'Catatan', 'Oleh']
};

const CONFIG_DEFAULT = [
  ['namaToko',      'KOPMARD',                     'Nama singkat di nota'],
  ['namaLengkap',   'Koperasi Mardhotullah',       'Nama lengkap koperasi'],
  ['alamat',        'Jl. Kyai Legi, Siyono Wetan, Logandeng, Playen, Gunungkidul, DIY', 'Alamat di nota'],
  ['telepon',       '',                            'Telepon/WA di nota (boleh kosong)'],
  ['catatanNota',   'Terima kasih atas kunjungan Anda', 'Ucapan di bawah nota'],
  ['catatanNota2',  'Barang yang sudah dibeli tidak dapat ditukar', 'Baris kedua di bawah nota'],
  ['logoNota',      'Ya',                          'Tampilkan logo di nota (Ya/Tidak)'],
  ['logo',          '',                            'Logo khusus (data gambar) — kosong = logo KOPMARD bawaan'],
  ['batasSusulan',  '7',                           'Transaksi susulan paling lama berapa hari ke belakang'],
  ['stokMinus',     'Ya',                          'Boleh menjual walau stok di aplikasi 0 (Ya/Tidak)'],
  ['stokMinDefault','5',                           'Batas stok menipis bawaan'],
  ['urutNota',      '',                            'Penomoran nota (otomatis)'],
  ['urutBeli',      '',                            'Penomoran barang masuk (otomatis)'],
  ['urutOpname',    '',                            'Penomoran opname (otomatis)']
];
const KUNCI_CONFIG_BOLEH = ['namaToko', 'namaLengkap', 'alamat', 'telepon', 'catatanNota', 'catatanNota2', 'logoNota', 'batasSusulan', 'stokMinus', 'stokMinDefault'];

/* ============================================================
 *  PINTU MASUK
 * ============================================================ */

function doGet() {
  siapkan_();
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Kasir KOPMARD')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Kasir KOPMARD')
    .addItem('Siapkan / perbaiki sheet', 'setup')
    .addItem('Bersihkan cache data', 'bersihkanSemuaCache')
    .addToUi();
}

function onEdit(e) {
  try { bersihkanCache_(e.range.getSheet().getName()); } catch (err) { /* abaikan */ }
}

function bersihkanSemuaCache() {
  ss_().getSheets().forEach(function (sh) { bersihkanCache_(sh.getName()); });
  CacheService.getScriptCache().remove('siap_' + VERSI);
}

function setup() {
  CacheService.getScriptCache().remove('siap_' + VERSI);
  siapkan_();
  try { ss_().toast('Sheet siap. Login awal: admin / ' + PASSWORD_AWAL, 'Kasir KOPMARD', 8); } catch (e) { /* dari editor */ }
}

function infoAwal() {
  siapkan_();
  const c = configObj_();
  return { namaToko: c.namaToko, namaLengkap: c.namaLengkap, versi: VERSI };
}

function login(username, password) {
  try {
    siapkan_();
    const un = String(username || '').trim().toLowerCase();
    const u = baca_('Users').filter(function (x) { return x.Username.toLowerCase() === un; })[0];
    if (!u || u.Aktif !== 'Ya' || hash_(String(password || ''), u.Salt) !== u.PasswordHash) {
      throw galat_('Username atau password salah.');
    }
    const token = Utilities.getUuid();
    CacheService.getScriptCache().put('tok_' + token, JSON.stringify({ id: u.ID }), LAMA_SESI);
    return { ok: true, data: { token: token, wajibGanti: hash_(PASSWORD_AWAL, u.Salt) === u.PasswordHash || u.WajibGanti === 'Ya' } };
  } catch (e) {
    return { ok: false, pesan: e.message, kode: e.kode || '' };
  }
}

function logout(token) {
  if (token) CacheService.getScriptCache().remove('tok_' + token);
  return { ok: true };
}

/**
 * peran: daftar peran yang boleh (kosong = semua yang sudah login)
 * tulis: dijalankan di dalam kunci
 */
const KASIR = ['Admin', 'Kasir'];
const SEMUA = ['Admin', 'Kasir', 'Pengurus'];
const AKSI = {
  muat:            { f: function (d, u) { return state_(u); } },
  ringkasHariIni:  { f: function (d, u) { return ringkasHariIni_(); } },
  gantiPassword:   { tulis: true, f: gantiPassword_ },

  jual:            { peran: KASIR, tulis: true, f: jual_ },
  riwayat:         { peran: SEMUA, f: riwayat_ },
  detailNota:      { peran: SEMUA, f: function (d, u) { return { nota: notaDari_(cariTransaksi_('Penjualan', d.ID, d.Tanggal)) }; } },
  cetakUlang:      { peran: KASIR, tulis: true, f: cetakUlang_ },
  batalJual:       { peran: ['Admin'], tulis: true, f: batalJual_ },

  simpanBarang:    { peran: KASIR, tulis: true, f: simpanBarang_ },
  hapusBarang:     { peran: KASIR, tulis: true, f: hapusBarang_ },
  imporBarang:     { peran: KASIR, tulis: true, f: imporBarang_ },

  simpanPembelian: { peran: KASIR, tulis: true, f: simpanPembelian_ },
  riwayatPembelian:{ peran: SEMUA, f: function (d, u) { return { daftar: daftarRentang_('Pembelian', d).map(ringkasPembelian_) }; } },
  batalPembelian:  { peran: ['Admin'], tulis: true, f: batalPembelian_ },

  simpanOpname:    { peran: KASIR, tulis: true, f: simpanOpname_ },
  riwayatOpname:   { peran: SEMUA, f: function (d, u) { return { daftar: daftarRentang_('Opname', d).map(function (r) { const o = bersih_(r); o.Items = jsonAman_(r.Items, []); return o; }) }; } },

  laporan:         { peran: SEMUA, f: laporan_ },

  simpanConfig:    { peran: ['Admin'], tulis: true, f: simpanConfig_ },
  simpanLogo:      { peran: ['Admin'], tulis: true, f: function (d, u) { setConfig_('logo', String(d.data || '').slice(0, 200000)); return state_(u); } },
  simpanUser:      { peran: ['Admin'], tulis: true, f: simpanUser_ },
  hapusUser:       { peran: ['Admin'], tulis: true, f: hapusUser_ },
  resetPassword:   { peran: ['Admin'], tulis: true, f: resetPassword_ }
};

function api(token, aksi, data) {
  try {
    const user = sesi_(token);
    const a = AKSI[aksi];
    if (!a) throw galat_('Aksi tidak dikenal: ' + aksi);
    if (a.peran && !a.peran.some(function (p) { return punya_(user, p); })) throw galat_('Akses ditolak untuk peran Anda.');
    const jalan = function () { return a.f(data || {}, user); };
    return { ok: true, data: a.tulis ? denganKunci_(jalan) : jalan() };
  } catch (e) {
    return { ok: false, pesan: e.message, kode: e.kode || '' };
  }
}

/* ============================================================
 *  PENYIAPAN SHEET
 * ============================================================ */

function siapkan_() {
  const cache = CacheService.getScriptCache();
  if (cache.get('siap_' + VERSI)) return;
  const ss = ss_();
  Object.keys(SKEMA).forEach(function (nama) {
    const kolom = SKEMA[nama];
    let sh = ss.getSheetByName(nama);
    if (!sh) {
      sh = ss.insertSheet(nama);
      sh.getRange(1, 1, sh.getMaxRows(), kolom.length).setNumberFormat('@');
      sh.getRange(1, 1, 1, kolom.length).setValues([kolom]).setFontWeight('bold').setBackground('#14532d').setFontColor('#ffffff');
      sh.setFrozenRows(1);
    } else {
      const ada = sh.getLastColumn() ? kepala_(sh) : [];
      kolom.forEach(function (k) {
        if (ada.indexOf(k) < 0) {
          const c = ada.length + 1;
          sh.getRange(1, c, sh.getMaxRows(), 1).setNumberFormat('@');
          sh.getRange(1, c).setValue(k).setFontWeight('bold').setBackground('#14532d').setFontColor('#ffffff');
          ada.push(k);
        }
      });
      bersihkanCache_(nama);
    }
  });
  ['Sheet1', 'Lembar1', 'Lembar 1'].forEach(function (n) {
    const sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });
  // Config: isi yang belum ada, buang kunci ganda
  const cfg = baca_('Config'), lihat = {}, ganda = [];
  cfg.forEach(function (r) { if (lihat[r.Kunci]) ganda.push(r); else lihat[r.Kunci] = true; });
  hapusBanyak_('Config', ganda);
  CONFIG_DEFAULT.forEach(function (r) {
    if (!lihat[r[0]]) tambah_('Config', { Kunci: r[0], Nilai: r[1], Keterangan: r[2] });
  });
  if (!baca_('Users').length) {
    const salt = uid_();
    tambah_('Users', { ID: uid_(), Username: 'admin', Nama: 'Administrator', Peran: 'Admin, Kasir',
      PasswordHash: hash_(PASSWORD_AWAL, salt), Salt: salt, Aktif: 'Ya', WajibGanti: 'Ya', Dibuat: sekarang_() });
  }
  cache.put('siap_' + VERSI, '1', LAMA_SESI);
}

/* ============================================================
 *  DATA UNTUK ANTARMUKA
 * ============================================================ */

function state_(u) {
  const c = configObj_();
  const admin = punya_(u, 'Admin');
  const out = {
    versi: VERSI,
    hariIni: hariIni_(),
    user: { ID: u.ID, Nama: u.Nama, Username: u.Username, Peran: daftarPeran_(u.Peran) },
    config: {}, barang: [], hari: ringkasHariIni_()
  };
  Object.keys(c).forEach(function (k) { if (!/^urut/.test(k)) out.config[k] = c[k]; });
  out.barang = baca_('Barang').map(barangKeKlien_);
  out.barang.sort(function (a, b) { return a.Nama.localeCompare(b.Nama); });
  if (admin) out.users = baca_('Users').map(function (x) { return { ID: x.ID, Username: x.Username, Nama: x.Nama, Peran: daftarPeran_(x.Peran), Aktif: x.Aktif }; });
  return out;
}

function barangKeKlien_(b) {
  return { ID: b.ID, Kode: b.Kode, Nama: b.Nama, Kategori: b.Kategori, Satuan: b.Satuan,
    HargaBeli: angka_(b.HargaBeli), HargaJual: angka_(b.HargaJual), Stok: angka_(b.Stok),
    StokMin: b.StokMin === '' ? null : angka_(b.StokMin), Aktif: b.Aktif === 'Tidak' ? 'Tidak' : 'Ya', Laku: angka_(b.Laku) };
}

function ringkasHariIni_() {
  const t = hariIni_();
  const rows = baca_('Penjualan').filter(function (r) { return r.Tanggal === t && r.Status !== 'Batal'; });
  return {
    tanggal: t,
    transaksi: rows.length,
    omzet: rows.reduce(function (s, r) { return s + angka_(r.Total); }, 0),
    tunai: rows.filter(function (r) { return r.Metode !== 'QRIS'; }).reduce(function (s, r) { return s + angka_(r.Total); }, 0),
    qris: rows.filter(function (r) { return r.Metode === 'QRIS'; }).reduce(function (s, r) { return s + angka_(r.Total); }, 0),
    terakhir: rows.sort(function (a, b) { return a.DiinputPada < b.DiinputPada ? 1 : -1; }).slice(0, 15).map(ringkasJual_)
  };
}

/* ============================================================
 *  PENJUALAN
 * ============================================================ */

/**
 * d = { items: [{ID, Jumlah, Diskon}], Diskon, Bayar, Metode, Pembeli, Tanggal, Alasan }
 * Harga diambil dari data barang di server (bukan dari browser).
 */
function jual_(d, u) {
  const c = configObj_();
  const hari = hariIni_();
  const tgl = String(d.Tanggal || hari);
  let susulan = '';
  let alasan = '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl)) throw galat_('Tanggal transaksi tidak valid.');
  if (tgl > hari) throw galat_('Tanggal transaksi tidak boleh melebihi hari ini.');
  if (tgl < hari) {
    const batas = Math.max(0, Math.floor(angka_(c.batasSusulan)));
    if (selisihHari_(tgl, hari) > batas) throw galat_('Transaksi susulan paling lama ' + batas + ' hari ke belakang.');
    alasan = String(d.Alasan || '').trim();
    if (alasan.length < 5) throw galat_('Transaksi susulan wajib diberi alasan (minimal 5 huruf).');
    susulan = 'Ya';
  }
  const items = Array.isArray(d.items) ? d.items : [];
  if (!items.length) throw galat_('Keranjang masih kosong.');
  if (items.length > 200) throw galat_('Terlalu banyak baris barang dalam satu nota.');

  const barang = baca_('Barang');
  const peta = {};
  barang.forEach(function (b) { peta[b.ID] = b; });
  const ubah = {};
  const baris = [];
  let subtotal = 0, hpp = 0, jumlahItem = 0;
  const gabung = {};
  items.forEach(function (it) {
    const b = peta[it.ID];
    if (!b) throw galat_('Ada barang yang sudah tidak ada di data. Muat ulang halaman.');
    if (b.Aktif === 'Tidak') throw galat_(b.Nama + ' sudah dinonaktifkan.');
    const q = angka_(it.Jumlah);
    if (!(q > 0) || q > 100000) throw galat_('Jumlah ' + b.Nama + ' tidak valid.');
    const harga = angka_(b.HargaJual);
    const disk = Math.max(0, Math.min(angka_(it.Diskon), harga * q));
    const sub = bulat_(harga * q - disk);
    baris.push({ id: b.ID, k: b.Kode, n: b.Nama, s: b.Satuan, q: q, h: harga, d: disk, t: sub, hb: angka_(b.HargaBeli) });
    subtotal += sub; hpp += bulat_(angka_(b.HargaBeli) * q); jumlahItem += q;
    gabung[b.ID] = (gabung[b.ID] || 0) + q;
  });
  Object.keys(gabung).forEach(function (id) {
    const b = peta[id];
    const sisa = angka_(b.Stok) - gabung[id];
    if (sisa < 0 && c.stokMinus === 'Tidak') throw galat_('Stok ' + b.Nama + ' tidak cukup (tersisa ' + angka_(b.Stok) + ').');
    b.Stok = String(sisa);
    b.Laku = String(angka_(b.Laku) + gabung[id]);
    ubah[id] = b;
  });
  const diskon = Math.max(0, Math.min(angka_(d.Diskon), subtotal));
  const total = bulat_(subtotal - diskon);
  const metode = d.Metode === 'QRIS' ? 'QRIS' : 'Tunai';
  let bayar = metode === 'QRIS' ? total : angka_(d.Bayar);
  if (bayar < total) throw galat_('Uang yang dibayarkan kurang dari total.');
  const waktu = sekarangDetik_();
  const r = {
    ID: uid_(), No: nomorBaru_('urutNota', 'KM'), Tanggal: tgl, Jam: susulan ? '' : waktu.slice(11, 16),
    DiinputPada: waktu, Susulan: susulan, Alasan: alasan, Pembeli: String(d.Pembeli || '').trim().slice(0, 80),
    Items: JSON.stringify(baris), JumlahItem: String(jumlahItem), Subtotal: String(subtotal), Diskon: String(diskon),
    Total: String(total), HPP: String(hpp), Bayar: String(bayar), Kembali: String(bayar - total), Metode: metode,
    KasirID: u.ID, Kasir: u.Nama, Status: 'Selesai', Cetak: '1'
  };
  tambah_('Penjualan', r);
  const diubah = Object.keys(ubah).map(function (id) { ubah[id].Diubah = waktu; return ubah[id]; });
  tulisBanyak_('Barang', diubah, []);
  return { nota: notaDari_(r), barang: diubah.map(barangKeKlien_), hari: tgl === hari ? ringkasHariIni_() : null };
}

function notaDari_(r) {
  return {
    ID: r.ID, No: r.No, Tanggal: r.Tanggal, Jam: r.Jam, DiinputPada: r.DiinputPada, Susulan: r.Susulan, Alasan: r.Alasan,
    Pembeli: r.Pembeli, Items: jsonAman_(r.Items, []), JumlahItem: angka_(r.JumlahItem), Subtotal: angka_(r.Subtotal),
    Diskon: angka_(r.Diskon), Total: angka_(r.Total), Bayar: angka_(r.Bayar), Kembali: angka_(r.Kembali), Metode: r.Metode,
    Kasir: r.Kasir, Status: r.Status, BatalAlasan: r.BatalAlasan, BatalOleh: r.BatalOleh, BatalPada: r.BatalPada,
    Cetak: angka_(r.Cetak), HPP: angka_(r.HPP)
  };
}

function ringkasJual_(r) {
  return { ID: r.ID, No: r.No, Tanggal: r.Tanggal, Jam: r.Jam, DiinputPada: r.DiinputPada, Susulan: r.Susulan,
    Pembeli: r.Pembeli, JumlahItem: angka_(r.JumlahItem), Total: angka_(r.Total), Metode: r.Metode, Kasir: r.Kasir, Status: r.Status };
}

function cariTransaksi_(sheet, id, tanggal) {
  const r = baca_(sheet).filter(function (x) { return x.ID === id && (!tanggal || x.Tanggal === tanggal); })[0];
  if (!r) throw galat_('Data transaksi tidak ditemukan. Muat ulang halaman.');
  return r;
}

function riwayat_(d, u) {
  const q = String(d.q || '').toLowerCase().trim();
  const rows = daftarRentang_('Penjualan', d).filter(function (r) {
    if (d.status === 'Batal' && r.Status !== 'Batal') return false;
    if (d.susulan && r.Susulan !== 'Ya') return false;
    if (!q) return true;
    return (r.No + ' ' + r.Pembeli + ' ' + r.Kasir + ' ' + r.Items).toLowerCase().indexOf(q) >= 0;
  });
  return { daftar: rows.map(ringkasJual_) };
}

function cetakUlang_(d, u) {
  const r = cariTransaksi_('Penjualan', d.ID, d.Tanggal);
  r.Cetak = String(angka_(r.Cetak) + 1);
  ubah_('Penjualan', r);
  return { nota: notaDari_(r) };
}

/** Pembatalan: stok dikembalikan, transaksi tetap tersimpan dengan status Batal. */
function batalJual_(d, u) {
  const r = cariTransaksi_('Penjualan', d.ID, d.Tanggal);
  if (r.Status === 'Batal') throw galat_('Transaksi ini sudah dibatalkan.');
  const alasan = String(d.Alasan || '').trim();
  if (alasan.length < 5) throw galat_('Alasan pembatalan wajib diisi (minimal 5 huruf).');
  const barang = baca_('Barang'), peta = {};
  barang.forEach(function (b) { peta[b.ID] = b; });
  const ubah = {};
  jsonAman_(r.Items, []).forEach(function (it) {
    const b = peta[it.id];
    if (!b) return;
    b.Stok = String(angka_(b.Stok) + angka_(it.q));
    b.Laku = String(Math.max(0, angka_(b.Laku) - angka_(it.q)));
    ubah[b.ID] = b;
  });
  tulisBanyak_('Barang', Object.keys(ubah).map(function (k) { return ubah[k]; }), []);
  r.Status = 'Batal'; r.BatalAlasan = alasan; r.BatalOleh = u.Nama; r.BatalPada = sekarangDetik_();
  ubah_('Penjualan', r);
  return { nota: notaDari_(r), barang: Object.keys(ubah).map(function (k) { return barangKeKlien_(ubah[k]); }) };
}

/* ============================================================
 *  BARANG
 * ============================================================ */

function rapikanBarang_(d, c) {
  const nama = String(d.Nama || '').replace(/\s+/g, ' ').trim();
  if (!nama) throw galat_('Nama barang wajib diisi.');
  if (nama.length > 80) throw galat_('Nama barang maksimal 80 huruf.');
  const hj = angka_(d.HargaJual);
  if (!(hj >= 0)) throw galat_('Harga jual ' + nama + ' tidak valid.');
  return {
    Kode: String(d.Kode || '').trim().slice(0, 40),
    Nama: nama,
    Kategori: String(d.Kategori || '').replace(/\s+/g, ' ').trim().slice(0, 40),
    Satuan: String(d.Satuan || 'pcs').trim().slice(0, 15) || 'pcs',
    HargaBeli: String(Math.max(0, angka_(d.HargaBeli))),
    HargaJual: String(hj),
    StokMin: d.StokMin === '' || d.StokMin == null ? '' : String(Math.max(0, angka_(d.StokMin))),
    Aktif: d.Aktif === 'Tidak' ? 'Tidak' : 'Ya'
  };
}

function cekGandaBarang_(semua, b, kecualiID) {
  const nm = b.Nama.toLowerCase();
  semua.forEach(function (x) {
    if (x.ID === kecualiID) return;
    if (x.Nama.toLowerCase() === nm) throw galat_('Nama barang "' + b.Nama + '" sudah ada.');
    if (b.Kode && x.Kode && x.Kode.toLowerCase() === b.Kode.toLowerCase()) throw galat_('Kode "' + b.Kode + '" sudah dipakai ' + x.Nama + '.');
  });
}

function simpanBarang_(d, u) {
  const c = configObj_();
  const semua = baca_('Barang');
  const b = rapikanBarang_(d, c);
  cekGandaBarang_(semua, b, d.ID);
  const waktu = sekarang_();
  let hasil;
  if (d.ID) {
    const lama = cari_('Barang', d.ID, semua);
    Object.keys(b).forEach(function (k) { lama[k] = b[k]; });
    lama.Diubah = waktu;
    ubah_('Barang', lama);
    hasil = lama;
  } else {
    hasil = Object.assign({ ID: uid_(), Stok: String(Math.max(0, angka_(d.Stok))), Laku: '0', Dibuat: waktu, Diubah: waktu }, b);
    tambah_('Barang', hasil);
  }
  return { barang: barangKeKlien_(hasil) };
}

/** Barang yang pernah terjual tidak dihapus, hanya dinonaktifkan (riwayat tetap utuh). */
function hapusBarang_(d, u) {
  const b = cari_('Barang', d.ID);
  if (angka_(b.Laku) > 0 || !d.paksa) {
    b.Aktif = 'Tidak'; b.Diubah = sekarang_();
    ubah_('Barang', b);
    return { barang: barangKeKlien_(b), nonaktif: true };
  }
  hapus_('Barang', b._row);
  return { dihapus: d.ID };
}

/**
 * Impor dari template Excel. d.baris = [{Kode, Nama, Kategori, Satuan, HargaBeli, HargaJual, Stok, StokMin}]
 * Barang dicocokkan menurut Kode (bila ada) lalu Nama. Barang lama: data & harga diperbarui, stok TIDAK diubah
 * (gunakan Barang Masuk / Opname). Barang baru: stok awal dari kolom Stok. Semua dicek dulu; bila ada yang salah,
 * tidak ada yang disimpan.
 */
function imporBarang_(d, u) {
  const c = configObj_();
  const rows = Array.isArray(d.baris) ? d.baris : [];
  if (!rows.length) throw galat_('Tidak ada baris barang di file.');
  if (rows.length > 3000) throw galat_('Maksimal 3.000 baris sekali impor.');
  const semua = baca_('Barang');
  const perKode = {}, perNama = {};
  semua.forEach(function (x) { if (x.Kode) perKode[x.Kode.toLowerCase()] = x; perNama[x.Nama.toLowerCase()] = x; });
  const salah = [], ubah = [], tambah = [], lihat = {};
  const waktu = sekarang_();
  rows.forEach(function (raw, i) {
    const no = raw._baris || (i + 2);
    try {
      const b = rapikanBarang_(raw, c);
      const kunci = (b.Kode ? 'k:' + b.Kode.toLowerCase() : 'n:' + b.Nama.toLowerCase());
      if (lihat[kunci] || lihat['n:' + b.Nama.toLowerCase()]) throw galat_('ganda di dalam file');
      lihat[kunci] = true; lihat['n:' + b.Nama.toLowerCase()] = true;
      const lama = (b.Kode && perKode[b.Kode.toLowerCase()]) || perNama[b.Nama.toLowerCase()];
      if (lama) {
        if (b.Kode && lama.Kode && lama.Kode.toLowerCase() !== b.Kode.toLowerCase() && perNama[b.Nama.toLowerCase()] === lama) {
          throw galat_('nama sama dengan barang berkode ' + lama.Kode);
        }
        const kodeLain = b.Kode && perKode[b.Kode.toLowerCase()];
        if (kodeLain && kodeLain !== lama) throw galat_('kode sudah dipakai ' + kodeLain.Nama);
        if (!raw.StokMin && raw.StokMin !== 0) b.StokMin = lama.StokMin;
        Object.keys(b).forEach(function (k) { lama[k] = b[k]; });
        lama.Aktif = 'Ya'; lama.Diubah = waktu;
        ubah.push(lama);
      } else {
        if (b.Kode && perKode[b.Kode.toLowerCase()]) throw galat_('kode sudah dipakai ' + perKode[b.Kode.toLowerCase()].Nama);
        tambah.push(Object.assign({ ID: uid_(), Stok: String(Math.max(0, angka_(raw.Stok))), Laku: '0', Dibuat: waktu, Diubah: waktu }, b));
      }
    } catch (e) {
      salah.push('Baris ' + no + ': ' + e.message);
    }
  });
  if (salah.length) {
    const e = galat_('Impor dibatalkan, perbaiki dulu:\n' + salah.slice(0, 25).join('\n') + (salah.length > 25 ? '\n…dan ' + (salah.length - 25) + ' lainnya' : ''));
    throw e;
  }
  if (d.cekSaja) return { baru: tambah.length, diperbarui: ubah.length };
  tulisBanyak_('Barang', ubah, tambah);
  return { baru: tambah.length, diperbarui: ubah.length, barang: baca_('Barang').map(barangKeKlien_) };
}

/* ============================================================
 *  BARANG MASUK (KULAKAN)
 * ============================================================ */

/** d = { Tanggal, Pemasok, Catatan, items: [{ID, Jumlah, HargaBeli, HargaJual?}] } */
function simpanPembelian_(d, u) {
  const hari = hariIni_();
  const tgl = String(d.Tanggal || hari);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tgl) || tgl > hari) throw galat_('Tanggal barang masuk tidak valid.');
  const items = Array.isArray(d.items) ? d.items : [];
  if (!items.length) throw galat_('Belum ada barang yang dimasukkan.');
  const barang = baca_('Barang'), peta = {};
  barang.forEach(function (b) { peta[b.ID] = b; });
  const ubah = {}, baris = [];
  let total = 0, jumlah = 0;
  const waktu = sekarangDetik_();
  items.forEach(function (it) {
    const b = peta[it.ID];
    if (!b) throw galat_('Ada barang yang tidak ditemukan. Muat ulang halaman.');
    const q = angka_(it.Jumlah);
    if (!(q > 0)) throw galat_('Jumlah ' + b.Nama + ' harus lebih dari 0.');
    const hb = it.HargaBeli === '' || it.HargaBeli == null ? angka_(b.HargaBeli) : Math.max(0, angka_(it.HargaBeli));
    const stokLama = angka_(b.Stok);
    b.Stok = String(stokLama + q);
    b.HargaBeli = String(hb);
    if (it.HargaJual !== '' && it.HargaJual != null && angka_(it.HargaJual) > 0) b.HargaJual = String(angka_(it.HargaJual));
    b.Aktif = 'Ya'; b.Diubah = waktu;
    ubah[b.ID] = b;
    baris.push({ id: b.ID, n: b.Nama, s: b.Satuan, q: q, hb: hb, t: bulat_(hb * q), sl: stokLama });
    total += bulat_(hb * q); jumlah += q;
  });
  const r = { ID: uid_(), No: nomorBaru_('urutBeli', 'BM'), Tanggal: tgl, DiinputPada: waktu,
    Pemasok: String(d.Pemasok || '').trim().slice(0, 80), Items: JSON.stringify(baris), JumlahItem: String(jumlah),
    Total: String(total), Catatan: String(d.Catatan || '').trim().slice(0, 200), Oleh: u.Nama, Status: 'Selesai' };
  tambah_('Pembelian', r);
  tulisBanyak_('Barang', Object.keys(ubah).map(function (k) { return ubah[k]; }), []);
  return { pembelian: ringkasPembelian_(r), barang: Object.keys(ubah).map(function (k) { return barangKeKlien_(ubah[k]); }) };
}

function ringkasPembelian_(r) {
  return { ID: r.ID, No: r.No, Tanggal: r.Tanggal, DiinputPada: r.DiinputPada, Pemasok: r.Pemasok, Items: jsonAman_(r.Items, []),
    JumlahItem: angka_(r.JumlahItem), Total: angka_(r.Total), Catatan: r.Catatan, Oleh: r.Oleh, Status: r.Status, BatalAlasan: r.BatalAlasan };
}

function batalPembelian_(d, u) {
  const r = cariTransaksi_('Pembelian', d.ID, d.Tanggal);
  if (r.Status === 'Batal') throw galat_('Sudah dibatalkan.');
  const alasan = String(d.Alasan || '').trim();
  if (alasan.length < 5) throw galat_('Alasan pembatalan wajib diisi (minimal 5 huruf).');
  const barang = baca_('Barang'), peta = {}, ubah = {};
  barang.forEach(function (b) { peta[b.ID] = b; });
  jsonAman_(r.Items, []).forEach(function (it) {
    const b = peta[it.id];
    if (!b) return;
    b.Stok = String(angka_(b.Stok) - angka_(it.q));
    ubah[b.ID] = b;
  });
  tulisBanyak_('Barang', Object.keys(ubah).map(function (k) { return ubah[k]; }), []);
  r.Status = 'Batal'; r.BatalAlasan = alasan; r.BatalOleh = u.Nama; r.BatalPada = sekarangDetik_();
  ubah_('Pembelian', r);
  return { pembelian: ringkasPembelian_(r), barang: Object.keys(ubah).map(function (k) { return barangKeKlien_(ubah[k]); }) };
}

/* ============================================================
 *  STOK OPNAME (hitung fisik)
 * ============================================================ */

/** d = { Catatan, items: [{ID, Fisik}] } — stok aplikasi disamakan dengan hitungan fisik. */
function simpanOpname_(d, u) {
  const items = Array.isArray(d.items) ? d.items : [];
  if (!items.length) throw galat_('Belum ada barang yang dihitung.');
  const barang = baca_('Barang'), peta = {}, ubah = [], baris = [];
  barang.forEach(function (b) { peta[b.ID] = b; });
  let selisih = 0, nilai = 0;
  const waktu = sekarangDetik_();
  items.forEach(function (it) {
    const b = peta[it.ID];
    if (!b) throw galat_('Ada barang yang tidak ditemukan. Muat ulang halaman.');
    const f = angka_(it.Fisik);
    if (it.Fisik === '' || it.Fisik == null || f < 0) throw galat_('Hitungan fisik ' + b.Nama + ' tidak valid.');
    const sis = angka_(b.Stok), sel = f - sis;
    baris.push({ id: b.ID, n: b.Nama, s: b.Satuan, sistem: sis, fisik: f, selisih: sel, hb: angka_(b.HargaBeli) });
    selisih += sel; nilai += bulat_(sel * angka_(b.HargaBeli));
    if (sel !== 0) { b.Stok = String(f); b.Diubah = waktu; ubah.push(b); }
  });
  const r = { ID: uid_(), No: nomorBaru_('urutOpname', 'SO'), Tanggal: hariIni_(), DiinputPada: waktu, Items: JSON.stringify(baris),
    JumlahItem: String(baris.length), Selisih: String(selisih), NilaiSelisih: String(nilai),
    Catatan: String(d.Catatan || '').trim().slice(0, 200), Oleh: u.Nama };
  tambah_('Opname', r);
  tulisBanyak_('Barang', ubah, []);
  return { opname: { No: r.No, JumlahItem: baris.length, Selisih: selisih, NilaiSelisih: nilai }, barang: ubah.map(barangKeKlien_) };
}

/* ============================================================
 *  LAPORAN
 * ============================================================ */

function daftarRentang_(sheet, d) {
  const dari = String(d.dari || hariIni_()), sampai = String(d.sampai || dari);
  return baca_(sheet).filter(function (r) { return r.Tanggal >= dari && r.Tanggal <= sampai; })
    .sort(function (a, b) { return (b.Tanggal + b.DiinputPada) < (a.Tanggal + a.DiinputPada) ? -1 : 1; });
}

/** d = { dari, sampai, per: 'hari' | 'bulan' } */
function laporan_(d, u) {
  const dari = String(d.dari || hariIni_()), sampai = String(d.sampai || dari);
  const per = d.per === 'bulan' ? 'bulan' : 'hari';
  const jual = daftarRentang_('Penjualan', d);
  const sah = jual.filter(function (r) { return r.Status !== 'Batal'; });
  const kunci = function (t) { return per === 'bulan' ? t.slice(0, 7) : t; };
  const grup = {}, perBarang = {}, perKategori = {}, perKasir = {};
  const barang = baca_('Barang'), petaB = {};
  barang.forEach(function (b) { petaB[b.ID] = b; });
  const tot = { transaksi: 0, omzet: 0, hpp: 0, diskon: 0, tunai: 0, qris: 0, item: 0, batal: jual.length - sah.length, susulan: 0 };
  sah.forEach(function (r) {
    const k = kunci(r.Tanggal);
    const g = grup[k] = grup[k] || { periode: k, transaksi: 0, omzet: 0, hpp: 0, tunai: 0, qris: 0, item: 0 };
    const total = angka_(r.Total), hpp = angka_(r.HPP);
    g.transaksi++; g.omzet += total; g.hpp += hpp; g.item += angka_(r.JumlahItem);
    if (r.Metode === 'QRIS') { g.qris += total; tot.qris += total; } else { g.tunai += total; tot.tunai += total; }
    tot.transaksi++; tot.omzet += total; tot.hpp += hpp; tot.diskon += angka_(r.Diskon); tot.item += angka_(r.JumlahItem);
    if (r.Susulan === 'Ya') tot.susulan++;
    const ks = perKasir[r.Kasir] = perKasir[r.Kasir] || { kasir: r.Kasir, transaksi: 0, omzet: 0 };
    ks.transaksi++; ks.omzet += total;
    // Diskon nota dibagi rata ke barang menurut nilai, agar omzet per barang = omzet total
    const items = jsonAman_(r.Items, []);
    const sub = angka_(r.Subtotal) || 1, faktor = total / sub;
    items.forEach(function (it) {
      const pb = perBarang[it.id] = perBarang[it.id] || { id: it.id, nama: it.n, satuan: it.s, kategori: (petaB[it.id] || {}).Kategori || '', jumlah: 0, omzet: 0, hpp: 0 };
      const om = angka_(it.t) * faktor;
      pb.jumlah += angka_(it.q); pb.omzet += om; pb.hpp += angka_(it.hb) * angka_(it.q);
      const kat = pb.kategori || 'Tanpa kategori';
      const pk = perKategori[kat] = perKategori[kat] || { kategori: kat, jumlah: 0, omzet: 0, hpp: 0 };
      pk.jumlah += angka_(it.q); pk.omzet += om; pk.hpp += angka_(it.hb) * angka_(it.q);
    });
  });
  tot.laba = tot.omzet - tot.hpp;
  const beli = daftarRentang_('Pembelian', d).filter(function (r) { return r.Status !== 'Batal'; });
  const opn = daftarRentang_('Opname', d);
  const bulatkan = function (o) { ['omzet', 'hpp'].forEach(function (k) { if (o[k] != null) o[k] = bulat_(o[k]); }); o.laba = bulat_(o.omzet - o.hpp); return o; };
  const aktif = barang.filter(function (b) { return b.Aktif !== 'Tidak'; });
  const cfg = configObj_();
  const minDef = angka_(cfg.stokMinDefault);
  return {
    dari: dari, sampai: sampai, per: per, total: tot,
    periode: Object.keys(grup).sort().map(function (k) { return bulatkan(grup[k]); }),
    barang: Object.keys(perBarang).map(function (k) { return bulatkan(perBarang[k]); }).sort(function (a, b) { return b.omzet - a.omzet; }),
    kategori: Object.keys(perKategori).map(function (k) { return bulatkan(perKategori[k]); }).sort(function (a, b) { return b.omzet - a.omzet; }),
    kasir: Object.keys(perKasir).map(function (k) { return perKasir[k]; }),
    pembelian: { jumlah: beli.length, total: beli.reduce(function (s, r) { return s + angka_(r.Total); }, 0),
      perPemasok: beli.reduce(function (o, r) { const p = r.Pemasok || 'Tanpa nama'; o[p] = (o[p] || 0) + angka_(r.Total); return o; }, {}) },
    opname: { jumlah: opn.length, nilaiSelisih: opn.reduce(function (s, r) { return s + angka_(r.NilaiSelisih); }, 0) },
    persediaan: {
      jenis: aktif.length,
      nilaiBeli: bulat_(aktif.reduce(function (s, b) { return s + Math.max(0, angka_(b.Stok)) * angka_(b.HargaBeli); }, 0)),
      nilaiJual: bulat_(aktif.reduce(function (s, b) { return s + Math.max(0, angka_(b.Stok)) * angka_(b.HargaJual); }, 0)),
      menipis: aktif.filter(function (b) { return angka_(b.Stok) <= (b.StokMin === '' ? minDef : angka_(b.StokMin)); })
        .map(barangKeKlien_).sort(function (a, b) { return a.Stok - b.Stok; }),
      tidakLaku: aktif.filter(function (b) { return !perBarang[b.ID] && angka_(b.Stok) > 0; }).length
    }
  };
}

/* ============================================================
 *  PENGATURAN & PENGGUNA
 * ============================================================ */

function simpanConfig_(d, u) {
  Object.keys(d || {}).forEach(function (k) {
    if (KUNCI_CONFIG_BOLEH.indexOf(k) < 0) return;
    let v = String(d[k] == null ? '' : d[k]).trim().slice(0, 200);
    if (k === 'namaToko' && !v) throw galat_('Nama toko wajib diisi.');
    if (k === 'batasSusulan') v = String(Math.max(0, Math.min(31, Math.floor(angka_(v)))));
    if (k === 'stokMinDefault') v = String(Math.max(0, angka_(v)));
    if (k === 'logoNota' || k === 'stokMinus') v = v === 'Tidak' ? 'Tidak' : 'Ya';
    setConfig_(k, v);
  });
  return state_(u);
}

function setConfig_(kunci, nilai) {
  const rows = baca_('Config').filter(function (r) { return r.Kunci === kunci; });
  if (rows.length) { rows[0].Nilai = nilai; ubah_('Config', rows[0]); hapusBanyak_('Config', rows.slice(1)); }
  else tambah_('Config', { Kunci: kunci, Nilai: nilai, Keterangan: '' });
}

/** Nomor urut harian: AWALAN-yyMMdd-0001 (berdasarkan tanggal input). */
function nomorBaru_(kunci, awalan) {
  const t = Utilities.formatDate(new Date(), ZONA, 'yyyyMMdd').slice(2);
  const lama = String(configObj_()[kunci] || '').split('|');
  const n = lama[0] === t ? (Number(lama[1]) || 0) + 1 : 1;
  setConfig_(kunci, t + '|' + n);
  return awalan + '-' + t + '-' + ('000' + n).slice(-4);
}

function gantiPassword_(d, u) {
  const pw = String(d.baru || '');
  if (hash_(String(d.lama || ''), u.Salt) !== u.PasswordHash) throw galat_('Password lama salah.');
  if (pw.length < 6) throw galat_('Password baru minimal 6 karakter.');
  if (pw === PASSWORD_AWAL) throw galat_('Jangan memakai password awal.');
  const salt = uid_();
  u.Salt = salt; u.PasswordHash = hash_(pw, salt); u.WajibGanti = '';
  ubah_('Users', u);
  return { ok: true };
}

function simpanUser_(d, u) {
  const semua = baca_('Users');
  const un = String(d.Username || '').trim().toLowerCase();
  if (!/^[a-z0-9._]{3,30}$/.test(un)) throw galat_('Username 3–30 huruf kecil/angka/titik, tanpa spasi.');
  const nama = String(d.Nama || '').trim();
  if (!nama) throw galat_('Nama wajib diisi.');
  const peran = (Array.isArray(d.Peran) ? d.Peran : String(d.Peran || '').split(',')).map(function (p) { return String(p).trim(); })
    .filter(function (p) { return PERAN.indexOf(p) >= 0; });
  if (!peran.length) throw galat_('Pilih minimal satu peran.');
  if (semua.some(function (x) { return x.Username.toLowerCase() === un && x.ID !== d.ID; })) throw galat_('Username sudah dipakai.');
  if (d.ID) {
    const x = cari_('Users', d.ID, semua);
    if (x.ID === u.ID && peran.indexOf('Admin') < 0) throw galat_('Anda tidak dapat mencabut peran Admin dari akun sendiri.');
    if (x.ID === u.ID && d.Aktif === 'Tidak') throw galat_('Anda tidak dapat menonaktifkan akun sendiri.');
    x.Username = un; x.Nama = nama; x.Peran = peran.join(', '); x.Aktif = d.Aktif === 'Tidak' ? 'Tidak' : 'Ya';
    ubah_('Users', x);
  } else {
    const salt = uid_();
    tambah_('Users', { ID: uid_(), Username: un, Nama: nama, Peran: peran.join(', '), PasswordHash: hash_(PASSWORD_AWAL, salt),
      Salt: salt, Aktif: 'Ya', WajibGanti: 'Ya', Dibuat: sekarang_() });
  }
  return state_(u);
}

function hapusUser_(d, u) {
  if (d.ID === u.ID) throw galat_('Tidak dapat menghapus akun sendiri.');
  const x = cari_('Users', d.ID);
  hapus_('Users', x._row);
  return state_(u);
}

function resetPassword_(d, u) {
  const x = cari_('Users', d.ID);
  const salt = uid_();
  x.Salt = salt; x.PasswordHash = hash_(PASSWORD_AWAL, salt); x.WajibGanti = 'Ya';
  ubah_('Users', x);
  return { password: PASSWORD_AWAL };
}

/* ============================================================
 *  PEMBANTU SHEET (sama dengan e-rapor)
 * ============================================================ */

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function sheet_(nama) {
  const sh = ss_().getSheetByName(nama);
  if (!sh) throw galat_('Sheet "' + nama + '" tidak ditemukan. Jalankan menu Kasir KOPMARD > Siapkan sheet.');
  return sh;
}

function kepala_(sh) {
  const n = sh.getName();
  if (!MEMO_KEPALA[n]) MEMO_KEPALA[n] = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  return MEMO_KEPALA[n].slice();
}

function baca_(nama) {
  let teks = MEMO[nama];
  if (teks === undefined) {
    teks = cacheAmbil_('sh_' + nama);
    if (teks === null) {
      teks = JSON.stringify(bacaSheet_(nama));
      cacheSimpan_('sh_' + nama, teks);
    }
    MEMO[nama] = teks;
  }
  return JSON.parse(teks);
}

function bacaSheet_(nama) {
  const sh = sheet_(nama);
  const last = sh.getLastRow(), lc = sh.getLastColumn();
  if (last < 2 || lc < 1) return [];
  const vals = sh.getRange(1, 1, last, lc).getValues();
  const head = vals[0].map(function (h) { return String(h).trim(); });
  const out = [];
  for (let i = 1; i < vals.length; i++) {
    const r = vals[i];
    if (r.every(function (v) { return v === '' || v === null; })) continue;
    const o = { _row: i + 1 };
    head.forEach(function (h, j) { if (h) o[h] = teks_(r[j]); });
    out.push(o);
  }
  return out;
}

function tambah_(nama, obj) {
  const sh = sheet_(nama);
  const head = kepala_(sh);
  const row = sh.getLastRow() + 1;
  sh.getRange(row, 1, 1, head.length).setNumberFormat('@').setValues([head.map(function (h) { return obj[h] == null ? '' : String(obj[h]); })]);
  obj._row = row;
  bersihkanCache_(nama);
  return obj;
}

function ubah_(nama, obj) {
  const sh = sheet_(nama);
  const head = kepala_(sh);
  sh.getRange(obj._row, 1, 1, head.length).setNumberFormat('@').setValues([head.map(function (h) { return obj[h] == null ? '' : String(obj[h]); })]);
  bersihkanCache_(nama);
}

function hapus_(nama, row) {
  sheet_(nama).deleteRow(row);
  bersihkanCache_(nama);
}

function tulisBanyak_(nama, ubahList, tambahList) {
  if (!ubahList.length && !tambahList.length) return;
  const sh = sheet_(nama);
  const head = kepala_(sh);
  const keBaris = function (o) { return head.map(function (h) { return o[h] == null ? '' : String(o[h]); }); };
  if (ubahList.length) {
    const urut = ubahList.slice().sort(function (a, b) { return a._row - b._row; });
    let grup = [urut[0]];
    const tulis = function (g) { sh.getRange(g[0]._row, 1, g.length, head.length).setNumberFormat('@').setValues(g.map(keBaris)); };
    for (let i = 1; i < urut.length; i++) {
      if (urut[i]._row === grup[grup.length - 1]._row + 1) grup.push(urut[i]);
      else { tulis(grup); grup = [urut[i]]; }
    }
    tulis(grup);
  }
  if (tambahList.length) {
    const r = sh.getLastRow() + 1;
    sh.getRange(r, 1, tambahList.length, head.length).setNumberFormat('@').setValues(tambahList.map(keBaris));
  }
  bersihkanCache_(nama);
}

function hapusBanyak_(nama, list) {
  if (!list.length) return;
  const sh = sheet_(nama);
  list.map(function (r) { return r._row; }).sort(function (a, b) { return b - a; }).forEach(function (row) { sh.deleteRow(row); });
  bersihkanCache_(nama);
}

function bersihkanCache_(nama) {
  delete MEMO[nama];
  delete MEMO_KEPALA[nama];
  cacheHapus_('sh_' + nama);
}

function cacheSimpan_(kunci, teks) {
  const n = Math.max(1, Math.ceil(teks.length / POTONG));
  if (n > 200) return;
  const isi = {};
  for (let i = 0; i < n; i++) isi[kunci + '_' + i] = teks.substr(i * POTONG, POTONG);
  isi[kunci] = String(n);
  try { CacheService.getScriptCache().putAll(isi, CACHE_DETIK); } catch (e) { /* abaikan */ }
}

function cacheAmbil_(kunci) {
  const c = CacheService.getScriptCache();
  const n = Number(c.get(kunci) || 0);
  if (!n) return null;
  const ks = [];
  for (let i = 0; i < n; i++) ks.push(kunci + '_' + i);
  const m = c.getAll(ks);
  let teks = '';
  for (let i = 0; i < n; i++) { const v = m[ks[i]]; if (v === undefined || v === null) return null; teks += v; }
  return teks;
}

function cacheHapus_(kunci) {
  const c = CacheService.getScriptCache();
  const n = Number(c.get(kunci) || 0);
  const daftar = [kunci];
  for (let i = 0; i < n; i++) daftar.push(kunci + '_' + i);
  c.removeAll(daftar);
}

function cari_(nama, id, rows) {
  const r = (rows || baca_(nama)).filter(function (x) { return x.ID === id; })[0];
  if (!r) throw galat_('Data tidak ditemukan. Muat ulang halaman.');
  return r;
}

function configObj_() {
  const o = {};
  CONFIG_DEFAULT.forEach(function (r) { o[r[0]] = r[1]; });
  baca_('Config').forEach(function (r) { o[r.Kunci] = r.Nilai; });
  return o;
}

function sesi_(token) {
  if (!token) throw galat_('Sesi berakhir, silakan login kembali.', 'SESI');
  const cache = CacheService.getScriptCache();
  const v = cache.get('tok_' + token);
  if (!v) throw galat_('Sesi berakhir, silakan login kembali.', 'SESI');
  const id = JSON.parse(v).id;
  const u = baca_('Users').filter(function (x) { return x.ID === id; })[0];
  if (!u || u.Aktif !== 'Ya') throw galat_('Akun tidak aktif.', 'SESI');
  cache.put('tok_' + token, v, LAMA_SESI);
  return u;
}

function daftarPeran_(s) {
  return String(s || '').split(',').map(function (p) { return p.trim(); }).filter(function (p) { return PERAN.indexOf(p) >= 0; });
}
function punya_(u, peran) { return daftarPeran_(u.Peran).indexOf(peran) >= 0; }

function denganKunci_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw galat_('Server sedang sibuk, silakan coba lagi.');
  try { return fn(); } finally { lock.releaseLock(); }
}

function hash_(pw, salt) {
  const b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + '|' + pw, Utilities.Charset.UTF_8);
  return b.map(function (x) { return ('0' + (x & 0xff).toString(16)).slice(-2); }).join('');
}

function uid_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 12); }
function sekarang_() { return Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd HH:mm'); }
function sekarangDetik_() { return Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd HH:mm:ss'); }
function hariIni_() { return Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd'); }
function selisihHari_(a, b) {
  const t = function (s) { const p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); };
  return Math.round((t(b) - t(a)) / 86400000);
}
function angka_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const s = String(v == null ? '' : v).replace(/[^0-9,.\-]/g, '');
  if (!s) return 0;
  // 12.500 atau 12,500 (ribuan) -> 12500 ; 2,5 -> 2.5
  let t = s;
  if (/^-?\d{1,3}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, '');
  else t = t.replace(',', '.');
  const n = Number(t);
  return isFinite(n) ? n : 0;
}
function bulat_(n) { return Math.round(n); }
function jsonAman_(s, cadangan) { try { const v = JSON.parse(s); return v == null ? cadangan : v; } catch (e) { return cadangan; } }

function teks_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, ZONA, 'yyyy-MM-dd HH:mm');
  return v === null || v === undefined ? '' : String(v).trim();
}

function galat_(pesan, kode) {
  const e = new Error(pesan);
  e.kode = kode || '';
  return e;
}

function bersih_(obj) {
  return JSON.parse(JSON.stringify(obj, function (k, v) { return k === '_row' ? undefined : v; }));
}
