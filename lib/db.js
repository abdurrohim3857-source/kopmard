/**
 * Akses Supabase lewat REST (PostgREST) tanpa pustaka tambahan.
 * Variabel lingkungan di Vercel:
 *   SUPABASE_URL         contoh: https://abcdefgh.supabase.co
 *   SUPABASE_SECRET_KEY  kunci rahasia (sb_secret_...) atau kunci service_role lama (eyJ...)
 */
'use strict';

function konfigurasi() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const kunci = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !kunci) throw new Error('Server belum dihubungkan ke Supabase. Isi SUPABASE_URL dan SUPABASE_SECRET_KEY di pengaturan Vercel.');
  return { url: url, kunci: kunci };
}

function pesanRamah(status, teks) {
  if (/^\s*</.test(teks) || (status >= 500 && status <= 599)) {
    return 'Server database (Supabase) sedang tidak merespons (kode ' + status + '). Tunggu 1–2 menit lalu coba lagi.';
  }
  let pesan = teks;
  try { const j = JSON.parse(teks); pesan = j.message || j.msg || j.error || teks; } catch (e) { /* biarkan */ }
  return 'Database: ' + pesan + ' (HTTP ' + status + ')';
}

const tunggu = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

/** ulang: berapa kali mencoba lagi bila jaringan/Supabase sedang gangguan sesaat (hanya untuk baca). */
async function rpc(fungsi, isi, ulang) {
  const k = konfigurasi();
  const kepala = { 'Content-Type': 'application/json', apikey: k.kunci };
  if (/^eyJ/.test(k.kunci)) kepala.Authorization = 'Bearer ' + k.kunci;
  for (let coba = 0; ; coba++) {
    let res, teks;
    try {
      res = await fetch(k.url + '/rest/v1/rpc/' + fungsi, { method: 'POST', headers: kepala, body: JSON.stringify(isi || {}) });
      teks = await res.text();
    } catch (e) {
      if (coba < (ulang || 0)) { await tunggu(1500 * (coba + 1)); continue; }
      throw new Error('Tidak dapat terhubung ke database. Periksa koneksi lalu coba lagi.');
    }
    if (!res.ok) {
      if (coba < (ulang || 0) && (res.status >= 502 && res.status <= 504 || res.status >= 520 && res.status <= 524)) { await tunggu(1500 * (coba + 1)); continue; }
      throw new Error(pesanRamah(res.status, teks));
    }
    return teks ? JSON.parse(teks) : null;
  }
}

/** rencana = { sheet: true | {dari, sampai} } — sheet lain hanya dimuat judul kolomnya. */
function muat(rencana) { return rpc('kasir_muat', { p: rencana || {} }, 1); }

/** Perubahan hasil emulator, dalam satu transaksi. Tidak diulang otomatis agar tidak tersimpan dua kali. */
function simpan(p, sejak) {
  return rpc('kasir_simpan', { p: { sejak: sejak, kepala: p.kepala, hapusSheet: p.hapusSheet, hapus: p.hapus, upsert: p.upsert, kv: p.kv } });
}

function detak() { return rpc('kasir_detak', {}); }
function cadanganInfo() { return rpc('kasir_cadangan_info', {}, 1); }
function cadangan(nama, mulai, batas) { return rpc('kasir_cadangan', { nama: nama, mulai: mulai, batas: batas }, 1); }

module.exports = { muat, simpan, detak, cadanganInfo, cadangan, rpc };
