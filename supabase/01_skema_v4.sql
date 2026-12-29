-- =====================================================================
-- SHOPFLOOR V4 - TAHAP 1: STRUKTUR DATABASE
-- Jalankan sekali di Supabase > SQL Editor, setelah diperiksa.
--
-- * Hanya MEMBUAT tabel baru. Tabel lama (t_*) tidak disentuh.
-- * Semua tabel terkunci: browser tidak bisa membaca atau menulis tabel
--   secara langsung, hanya lewat fungsi v4_* di file 02.
-- * Bila ada satu baris yang gagal, seluruh isi file dibatalkan.
-- =====================================================================
begin;

-- Skema tertutup untuk PIN, token, dan fungsi bantu. Tidak terlihat dari API.
create schema rahasia;
revoke all on schema rahasia from public;

-- ---------------------------------------------------------------------
-- MASTER
-- ---------------------------------------------------------------------
create table public.m_subbrand (
  id    bigint generated always as identity primary key,
  nama  text not null unique,
  aktif boolean not null default true
);

create table public.m_item (
  id           text primary key,              -- M-0001, PAL-001, KMP-..., PRD-...
  nama         text not null,
  jenis        text not null check (jenis in ('produk','palette','pigmen','komponen','ruahan')),
  subbrand_id  bigint references public.m_subbrand(id),
  isi_kemasan  text,
  satuan       text,
  status       text not null default 'aktif' check (status in ('aktif','nonaktif')),
  catatan      text
);

-- Isi kit: satu produk terdiri dari beberapa barang.
create table public.m_komposisi (
  produk_id text not null references public.m_item(id),
  isi_id    text not null references public.m_item(id),
  urutan    int  not null default 1,
  aktif     boolean not null default true,
  primary key (produk_id, isi_id),
  check (produk_id <> isi_id)
);

-- Tulisan lama di log diarahkan ke barang yang benar.
create table public.m_alias (
  tulisan text primary key,
  item_id text not null references public.m_item(id),
  yakin   boolean not null default false
);

create table public.m_mesin (
  id     bigint generated always as identity primary key,
  proses text not null,                       -- Mixing, TR, Hammer, Press, Filling, Packing, Blister
  nama   text not null,
  nomor  text not null,
  satuan text not null check (satuan in ('Kg','Pcs')),
  urutan int  not null default 1,
  aktif  boolean not null default true,
  unique (nama, nomor)
);

create table public.m_target (
  id             bigint generated always as identity primary key,
  item_id        text   references public.m_item(id),
  subbrand_id    bigint references public.m_subbrand(id),
  mesin_id       bigint references public.m_mesin(id),
  target_per_jam numeric not null check (target_per_jam > 0),
  berlaku_mulai  date not null default current_date,
  check (item_id is not null or subbrand_id is not null)
);

create table public.m_karyawan (
  id        bigint generated always as identity primary key,
  nama      text not null,
  peran     text not null check (peran in ('OPERATOR','QC','SPV')),
  pin_hash  text not null unique,             -- PIN tidak pernah disimpan apa adanya
  aktif     boolean not null default true
);

create table public.m_daftar_pilihan (
  id    bigint generated always as identity primary key,
  jenis text not null check (jenis in ('cacat','alasan')),
  nama  text not null,
  aktif boolean not null default true,
  unique (jenis, nama)
);

-- ---------------------------------------------------------------------
-- TELUSUR BATCH
-- ---------------------------------------------------------------------
create table public.b_batch (
  id           uuid primary key default gen_random_uuid(),
  no_batch     text not null,                 -- diketik operator, tidak menentukan varian
  item_id      text not null references public.m_item(id),
  proses_asal  text not null,
  jumlah       numeric not null default 0,
  satuan       text not null,
  status       text not null default 'AKTIF' check (status in ('AKTIF','CLOSED')),
  status_mutu  text not null default 'BELUM DIUJI',   -- dipakai tahap 3
  tujuan       text,                                  -- dipakai tahap 3
  dibuat_pada  timestamptz not null default now(),
  ditutup_pada timestamptz,
  ditutup_oleh bigint references public.m_karyawan(id),
  unique (no_batch, item_id, proses_asal)
);

-- ---------------------------------------------------------------------
-- PRODUKSI
-- ---------------------------------------------------------------------
create table public.p_sesi (
  id               uuid primary key,          -- dibuat di HP, aman dikirim ulang
  tanggal_produksi date not null,             -- tanggal MULAI shift
  shift            smallint not null check (shift in (1,2,3)),
  mesin_id         bigint not null references public.m_mesin(id),
  item_id          text not null references public.m_item(id),
  batch_id         uuid not null references public.b_batch(id),
  no_batch         text not null,
  operator_id      bigint not null references public.m_karyawan(id),
  status           text not null default 'BERJALAN'
                   check (status in ('BERJALAN','HASIL_BELUM','SELESAI','BATAL')),
  mulai            timestamptz not null,
  selesai          timestamptz,
  diterima_pada    timestamptz not null default now()
);
create index on public.p_sesi (operator_id, mulai desc);
create index on public.p_sesi (no_batch);
create index on public.p_sesi (batch_id);
create index on public.p_sesi (mulai desc);

create table public.p_log_jam (
  id            uuid primary key,
  sesi_id       uuid not null references public.p_sesi(id),
  waktu         timestamptz not null,
  status        text not null
                check (status in ('MULAI','SEDANG PROSES','ISTIRAHAT','SANITASI','SELESAI')),
  output        numeric not null default 0 check (output >= 0 and output <= 10000000),
  alasan        text,
  dihapus       boolean not null default false,
  diterima_pada timestamptz not null default now()
);
create index on public.p_log_jam (sesi_id, waktu);

create table public.p_hasil (
  sesi_id         uuid primary key references public.p_sesi(id),
  jam_mulai       timestamptz not null,
  jam_selesai     timestamptz not null,
  menit_istirahat int not null default 0 check (menit_istirahat between 0 and 720),
  menit_bersih    int not null,
  total_output    numeric not null check (total_output >= 0),
  jumlah_mp       int not null default 0 check (jumlah_mp between 0 and 500),
  spv_id          bigint references public.m_karyawan(id),
  kemas_rusak     numeric not null default 0 check (kemas_rusak >= 0),
  alasan_rusak    text,
  total_per_jam   numeric,                    -- jumlah output per jam, dihitung otomatis
  selisih_persen  numeric,                    -- dihitung otomatis, batas pengingat 5%
  catatan_selisih text,
  check (jam_selesai >= jam_mulai)
);

create table public.p_qc_proses (
  id                uuid primary key,
  sesi_id           uuid not null references public.p_sesi(id),
  waktu             timestamptz not null,
  status_monitoring text not null check (status_monitoring in ('AWAL','AKHIR')),
  reject_pcs        numeric not null default 0 check (reject_pcs >= 0),
  reproses_kg       numeric not null default 0 check (reproses_kg >= 0),
  jenis_cacat_id    bigint references public.m_daftar_pilihan(id),
  catatan           text,
  qc_id             bigint not null references public.m_karyawan(id),
  diterima_pada     timestamptz not null default now()
);
create index on public.p_qc_proses (sesi_id);
create index on public.p_qc_proses (qc_id, waktu desc);

-- Batch apa dipakai di pekerjaan mana. Satu palette boleh memakai banyak batch.
create table public.b_pemakaian (
  id       uuid primary key,
  sesi_id  uuid not null references public.p_sesi(id),
  item_id  text not null references public.m_item(id),
  batch_id uuid references public.b_batch(id),   -- kosong bila batch diketik manual dan belum ada
  no_batch text not null,
  jumlah   numeric,
  waktu    timestamptz not null default now(),
  dihapus  boolean not null default false
);
create index on public.b_pemakaian (sesi_id);
create index on public.b_pemakaian (batch_id);

-- ---------------------------------------------------------------------
-- RIWAYAT PERUBAHAN
-- ---------------------------------------------------------------------
create table public.x_riwayat (
  id       bigint generated always as identity primary key,
  tabel    text not null,
  baris_id text not null,
  aksi     text not null,
  sebelum  jsonb,
  sesudah  jsonb,
  oleh     bigint,
  waktu    timestamptz not null default now()
);
create index on public.x_riwayat (tabel, baris_id);

-- ---------------------------------------------------------------------
-- TABEL TEKNIS (tertutup)
-- ---------------------------------------------------------------------
create table rahasia.kunci (satu boolean primary key default true check (satu), nilai text not null);
insert into rahasia.kunci (nilai) values (gen_random_uuid()::text || gen_random_uuid()::text);

create table rahasia.token (
  token_hash  text primary key,
  karyawan_id bigint not null references public.m_karyawan(id),
  berlaku     timestamptz not null
);
create table rahasia.gagal_login (waktu timestamptz not null default now());
create index on rahasia.gagal_login (waktu);

-- Setiap kiriman punya nomor unik, jadi kiriman ulang tidak tercatat dua kali.
create table rahasia.kiriman (
  id          uuid primary key,
  karyawan_id bigint not null,
  aksi        text not null,
  waktu       timestamptz not null default now()
);

create function rahasia.catat_riwayat() returns trigger
language plpgsql security definer set search_path = '' as $$
declare lama jsonb; baru jsonb; acuan jsonb;
begin
  if tg_op <> 'INSERT' then lama := to_jsonb(old) - 'pin_hash'; end if;
  if tg_op <> 'DELETE' then baru := to_jsonb(new) - 'pin_hash'; end if;
  if lama is not distinct from baru then return null; end if;
  acuan := coalesce(baru, lama);
  insert into public.x_riwayat (tabel, baris_id, aksi, sebelum, sesudah, oleh)
  values (tg_table_name, coalesce(acuan->>'id', acuan->>'sesi_id', acuan->>'tulisan', acuan->>'produk_id'),
          tg_op, lama, baru, nullif(current_setting('v4.aktor', true), '')::bigint);
  return null;
end $$;

-- Data produksi: catat perubahan saja (data awalnya sudah ada di tabelnya).
create trigger riwayat after update or delete on public.p_sesi      for each row execute function rahasia.catat_riwayat();
create trigger riwayat after update or delete on public.p_log_jam   for each row execute function rahasia.catat_riwayat();
create trigger riwayat after update or delete on public.p_hasil     for each row execute function rahasia.catat_riwayat();
create trigger riwayat after update or delete on public.p_qc_proses for each row execute function rahasia.catat_riwayat();
create trigger riwayat after update or delete on public.b_pemakaian for each row execute function rahasia.catat_riwayat();
create trigger riwayat after update or delete on public.b_batch     for each row execute function rahasia.catat_riwayat();
create trigger riwayat after update or delete on public.m_item      for each row execute function rahasia.catat_riwayat();
create trigger riwayat after update or delete on public.m_komposisi for each row execute function rahasia.catat_riwayat();
create trigger riwayat after update or delete on public.m_mesin     for each row execute function rahasia.catat_riwayat();
create trigger riwayat after insert or update or delete on public.m_karyawan for each row execute function rahasia.catat_riwayat();

-- ---------------------------------------------------------------------
-- KUNCI SEMUA TABEL BARU
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['m_subbrand','m_item','m_komposisi','m_alias','m_mesin','m_target','m_karyawan',
    'm_daftar_pilihan','b_batch','b_pemakaian','p_sesi','p_log_jam','p_hasil','p_qc_proses','x_riwayat']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

commit;
