/**
 * Sheet apa saja yang perlu dimuat untuk setiap aksi (khusus versi web).
 * Transaksi (Penjualan, Pembelian, Opname) bisa sangat banyak, jadi hanya dimuat
 * untuk rentang tanggal yang dibutuhkan. Bila Code.gs ternyata membaca sheet lain,
 * rpc.js otomatis mengulang dengan sheet tersebut dimuat penuh.
 */
'use strict';
const { formatTanggal } = require('./gas');

const KOSONG = { dari: '9999-99-99', sampai: '0000-00-00' }; // dimuat tanpa baris (cukup untuk menambah data baru)
const TGL = /^\d{4}-\d{2}-\d{2}$/;

function hariIni() { return formatTanggal(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd'); }
function rentang(d) {
  const dari = TGL.test(String(d && d.dari)) ? d.dari : hariIni();
  const sampai = TGL.test(String(d && d.sampai)) ? d.sampai : dari;
  return { dari: dari, sampai: sampai };
}
function satuHari(t) { t = TGL.test(String(t)) ? t : hariIni(); return { dari: t, sampai: t }; }

const DASAR = { Config: true, Users: true };

function rencana(fn, args) {
  const r = Object.assign({}, DASAR);
  if (fn !== 'api') return r; // login, infoAwal, logout
  const aksi = String(args[1] || ''), d = args[2] || {};
  switch (aksi) {
    case 'muat':
    case 'ringkasHariIni':
      r.Barang = true; r.Penjualan = satuHari(); break;
    case 'jual':
      r.Barang = true; r.Penjualan = KOSONG; break;
    case 'riwayat':
      r.Penjualan = rentang(d); break;
    case 'detailNota':
    case 'cetakUlang':
      r.Penjualan = satuHari(d.Tanggal); break;
    case 'batalJual':
      r.Barang = true; r.Penjualan = satuHari(d.Tanggal); break;
    case 'simpanPembelian':
      r.Barang = true; r.Pembelian = KOSONG; break;
    case 'riwayatPembelian':
      r.Pembelian = rentang(d); break;
    case 'batalPembelian':
      r.Barang = true; r.Pembelian = satuHari(d.Tanggal); break;
    case 'simpanOpname':
      r.Barang = true; r.Opname = KOSONG; break;
    case 'riwayatOpname':
      r.Opname = rentang(d); break;
    case 'laporan':
      r.Barang = true; r.Penjualan = rentang(d); r.Pembelian = rentang(d); r.Opname = rentang(d); break;
    default:
      r.Barang = true;
  }
  return r;
}

module.exports = { rencana, hariIni };
