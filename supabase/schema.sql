-- ============================================================
--  Kasir KOPMARD (Koperasi Mardhotullah) — database Supabase
--  Jalankan sekali di Supabase: SQL Editor -> New query -> tempel -> Run.
--  Aman dijalankan ulang (tidak menghapus data).
--
--  Semua tabel berawalan kasir_, jadi boleh dipasang di project Supabase yang sudah ada
--  (mis. project e-rapor / aplikasi pesantren) tanpa bertabrakan.
--
--    kasir_kepala : judul kolom tiap "sheet"
--    kasir_baris  : satu baris sheet = satu baris tabel (isi kolom di "data", JSON)
--    kasir_kv     : sesi login & penanda
-- ============================================================

create table if not exists public.kasir_kepala (
  sheet  text primary key,
  kolom  jsonb not null default '[]'::jsonb
);

create table if not exists public.kasir_baris (
  sheet  text not null,
  rid    text not null,
  urut   integer not null default 0,
  data   jsonb not null default '{}'::jsonb,
  diubah timestamptz not null default now(),
  primary key (sheet, rid)
);
create index if not exists kasir_baris_urut on public.kasir_baris (sheet, urut);
create index if not exists kasir_baris_tanggal on public.kasir_baris (sheet, (data->>'Tanggal'));

create table if not exists public.kasir_kv (
  kunci       text primary key,
  nilai       text not null,
  kedaluwarsa timestamptz not null
);

alter table public.kasir_kepala enable row level security;
alter table public.kasir_baris  enable row level security;
alter table public.kasir_kv     enable row level security;

-- ---------- Muat data yang dibutuhkan saja ----------
-- p = { "Barang": true, "Penjualan": {"dari":"2026-12-01","sampai":"2026-12-31"}, ... }
-- Sheet yang tidak disebut hanya dikirim judul kolomnya.
create or replace function public.kasir_muat(p jsonb)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'kepala', coalesce((select jsonb_object_agg(k.sheet, k.kolom) from kasir_kepala k), '{}'::jsonb),
    'dimuat', coalesce((select jsonb_agg(e.key) from jsonb_each(p) e), '[]'::jsonb),
    'baris',  coalesce((
        select jsonb_agg(jsonb_build_array(b.sheet, b.rid, b.data) order by b.sheet, b.urut, b.rid)
          from kasir_baris b
          join jsonb_each(p) e on e.key = b.sheet
         where jsonb_typeof(e.value) <> 'object'
            or (b.data->>'Tanggal' >= e.value->>'dari' and b.data->>'Tanggal' <= e.value->>'sampai')
      ), '[]'::jsonb),
    'sejak',  to_jsonb(clock_timestamp()),
    'kv',     coalesce((select jsonb_object_agg(v.kunci, v.nilai) from kasir_kv v where v.kedaluwarsa > now()), '{}'::jsonb)
  );
$$;

-- ---------- Simpan perubahan satu permintaan dalam satu transaksi ----------
-- p = { sejak, kepala: {sheet: [kolom]}, hapusSheet: [sheet], hapus: [[sheet, rid]],
--       upsert: [[sheet, rid, urut, data]], kv: {kunci: {nilai, detik} | null} }
-- Bila baris yang akan diubah ternyata sudah diubah permintaan lain sejak dimuat,
-- dibatalkan dengan pesan KONFLIK_DATA (server otomatis mengulang).
create or replace function public.kasir_simpan(p jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(7311);

  if p ? 'sejak' and exists (
      select 1 from kasir_baris b
        join (select e->>0 as sheet, e->>1 as rid from jsonb_array_elements(coalesce(p->'upsert', '[]'::jsonb)) e
              union all
              select h->>0, h->>1 from jsonb_array_elements(coalesce(p->'hapus', '[]'::jsonb)) h) x
          on x.sheet = b.sheet and x.rid = b.rid
       where b.diubah > (p->>'sejak')::timestamptz) then
    raise exception 'KONFLIK_DATA';
  end if;

  delete from kasir_baris  where sheet in (select jsonb_array_elements_text(coalesce(p->'hapusSheet', '[]'::jsonb)));
  delete from kasir_kepala where sheet in (select jsonb_array_elements_text(coalesce(p->'hapusSheet', '[]'::jsonb)));

  insert into kasir_kepala (sheet, kolom)
    select e.key, e.value from jsonb_each(coalesce(p->'kepala', '{}'::jsonb)) e
  on conflict (sheet) do update set kolom = excluded.kolom;

  delete from kasir_baris b
    using jsonb_array_elements(coalesce(p->'hapus', '[]'::jsonb)) h
   where b.sheet = h->>0 and b.rid = h->>1;

  insert into kasir_baris (sheet, rid, urut, data, diubah)
    select e->>0, e->>1, (e->>2)::integer, e->3, clock_timestamp()
      from jsonb_array_elements(coalesce(p->'upsert', '[]'::jsonb)) e
  on conflict (sheet, rid) do update set urut = case when excluded.urut < 0 then kasir_baris.urut else excluded.urut end,
                                         data = excluded.data, diubah = clock_timestamp();

  delete from kasir_kv
   where kedaluwarsa < now()
      or kunci in (select e.key from jsonb_each(coalesce(p->'kv', '{}'::jsonb)) e where e.value = 'null'::jsonb);

  insert into kasir_kv (kunci, nilai, kedaluwarsa)
    select e.key, e.value->>'nilai', now() + make_interval(secs => greatest(1, (e.value->>'detik')::integer))
      from jsonb_each(coalesce(p->'kv', '{}'::jsonb)) e
     where e.value <> 'null'::jsonb
  on conflict (kunci) do update set nilai = excluded.nilai, kedaluwarsa = excluded.kedaluwarsa;
end;
$$;

-- ---------- Detak harian: menjaga project gratis tidak dijeda saat koperasi libur ----------
create or replace function public.kasir_detak()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into kasir_kv (kunci, nilai, kedaluwarsa) values ('detak', now()::text, now() + interval '30 days')
  on conflict (kunci) do update set nilai = excluded.nilai, kedaluwarsa = excluded.kedaluwarsa;
  delete from kasir_kv where kedaluwarsa < now();
  return jsonb_build_object('waktu', now());
end;
$$;

-- ---------- Cadangan: daftar sheet & isi per halaman ----------
create or replace function public.kasir_cadangan_info()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(k.sheet, jsonb_build_object(
           'kolom', k.kolom,
           'jumlah', (select count(*) from kasir_baris b where b.sheet = k.sheet))), '{}'::jsonb)
    from kasir_kepala k;
$$;

create or replace function public.kasir_cadangan(nama text, mulai integer, batas integer)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(x.data order by x.urut, x.rid), '[]'::jsonb)
    from (select b.data, b.urut, b.rid from kasir_baris b where b.sheet = nama
          order by b.urut, b.rid offset greatest(mulai, 0) limit least(greatest(batas, 1), 5000)) x;
$$;

-- Fungsi hanya boleh dipanggil server
revoke all on function public.kasir_muat(jsonb)    from public;
revoke all on function public.kasir_simpan(jsonb)  from public;
revoke all on function public.kasir_detak()        from public;
revoke all on function public.kasir_cadangan_info() from public;
revoke all on function public.kasir_cadangan(text, integer, integer) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.kasir_muat(jsonb), public.kasir_simpan(jsonb), public.kasir_detak(), public.kasir_cadangan_info(), public.kasir_cadangan(text, integer, integer) from anon, authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function public.kasir_muat(jsonb), public.kasir_simpan(jsonb), public.kasir_detak(), public.kasir_cadangan_info(), public.kasir_cadangan(text, integer, integer) to service_role';
    execute 'grant all on public.kasir_kepala, public.kasir_baris, public.kasir_kv to service_role';
  end if;
end $$;

-- ---------- Tampilan untuk dibaca di Table Editor ----------
create or replace view public.v_kasir_barang with (security_invoker = true) as
  select data->>'Kode' as kode, data->>'Nama' as nama, data->>'Kategori' as kategori, data->>'Satuan' as satuan,
         nullif(data->>'HargaBeli', '')::numeric as harga_beli, nullif(data->>'HargaJual', '')::numeric as harga_jual,
         nullif(data->>'Stok', '')::numeric as stok, data->>'Aktif' as aktif
    from kasir_baris where sheet = 'Barang' order by data->>'Nama';
create or replace view public.v_kasir_penjualan with (security_invoker = true) as
  select data->>'No' as no, data->>'Tanggal' as tanggal, data->>'Jam' as jam, data->>'Kasir' as kasir,
         nullif(data->>'Total', '')::numeric as total, data->>'Metode' as metode, data->>'Status' as status, data->>'Susulan' as susulan
    from kasir_baris where sheet = 'Penjualan' order by data->>'Tanggal' desc, data->>'Jam' desc;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.v_kasir_barang, public.v_kasir_penjualan from anon, authenticated';
  end if;
end $$;
