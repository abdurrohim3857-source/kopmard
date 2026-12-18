/**
 * Satu pintu API: menggantikan google.script.run.
 * Permintaan: POST /api/rpc  { fn: "api" | "login" | "infoAwal" | "logout" | "cadangan", args: [...] }
 * Jawaban   : { ok: true, hasil } atau { ok: false, pesan }
 */
'use strict';
const gas = require('../lib/gas');
const db = require('../lib/db');
const { rencana } = require('../lib/rencana');

const BOLEH = ['api', 'login', 'infoAwal', 'logout'];

async function jalankanFungsi(fn, args) {
  const r = rencana(fn, args);
  for (let coba = 0; coba < 6; coba++) {
    const snap = await db.muat(r);
    const h = gas.jalankan(snap, fn, args);
    if (h.kurang && h.kurang.length) { h.kurang.forEach(function (s) { r[s] = true; }); continue; }
    if (h.perubahan && h.perubahan.ada) {
      try { await db.simpan(h.perubahan, snap.sejak); }
      catch (e) { if (/KONFLIK_DATA/.test(e.message)) continue; throw e; } // data berubah oleh permintaan lain: ulangi
    }
    if (h.galat !== undefined) throw new Error(h.galat);
    return h.nilai;
  }
  throw new Error('Data yang dibutuhkan tidak dapat dimuat. Coba lagi.');
}

/** Cadangan: tanpa sheet = daftar sheet & jumlah baris; dengan sheet = isi per halaman (khusus Admin). */
async function cadangan(token, p) {
  const snap = await db.muat({ Config: true, Users: true });
  const cek = gas.jalankan(snap, 'cekAdminWeb_', [token]);
  if (cek.galat !== undefined) throw new Error(cek.galat);
  if (cek.perubahan && cek.perubahan.ada) await db.simpan(cek.perubahan, snap.sejak);
  p = p || {};
  if (!p.sheet) return await db.cadanganInfo();
  return await db.cadangan(String(p.sheet), Number(p.mulai) || 0, Math.min(Number(p.batas) || 1000, 5000));
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ ok: false, pesan: 'Gunakan POST.' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const fn = String(body.fn || '');
  const args = Array.isArray(body.args) ? body.args : [];
  try {
    let hasil;
    if (fn === 'cadangan') hasil = await cadangan(args[0], args[1]);
    else if (BOLEH.indexOf(fn) >= 0) hasil = await jalankanFungsi(fn, args);
    else { res.status(400).json({ ok: false, pesan: 'Fungsi tidak dikenal.' }); return; }
    res.status(200).json({ ok: true, hasil: hasil });
  } catch (e) {
    console.error('[rpc]', fn, e && e.stack || e);
    res.status(200).json({ ok: false, pesan: (e && e.message) || 'Terjadi kesalahan server.' });
  }
};
