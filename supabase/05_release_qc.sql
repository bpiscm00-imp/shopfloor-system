-- =====================================================================
-- SHOPFLOOR V4 - RELEASE QC RUAHAN
-- Jalankan file ini SEBELUM 02_fungsi_v4.sql (lalu jalankan ulang 02).
-- Aman dijalankan ulang. Tabel t_* milik V3 tidak disentuh.
--
-- Alur : hasil akhir Mixing > QC menguji > SPV QC > Manager QC > RELEASE
-- Patokan: hasil akhir Mixing. Hammer dan TR tidak ikut diuji di sini.
-- =====================================================================
begin;

alter table public.m_karyawan drop constraint if exists m_karyawan_peran_check;
alter table public.m_karyawan add constraint m_karyawan_peran_check
  check (peran in ('OPERATOR','QC','SPV','SPV_QC','MANAGER_QC'));

-- Ruahan yang dipakai Press / Filling. TIDAK TERCATAT = ruahan dibuat di V3.
alter table public.p_sesi add column if not exists ruahan_no text;
alter table public.p_sesi add column if not exists ruahan_mutu text;

create table if not exists public.q_uji (
  id            uuid primary key,
  batch_id      uuid not null references public.b_batch(id),
  putaran       int not null,                 -- 1 = uji pertama, 2 = uji ulang setelah adjust, dst.
  status        text not null default 'SEDANG DIUJI'
                check (status in ('SEDANG DIUJI','MENUNGGU SPV QC','MENUNGGU MANAGER QC','RELEASE','PERLU ADJUST','REJECT')),
  mulai         timestamptz not null,
  mulai_oleh    bigint not null references public.m_karyawan(id),
  ajuan         int not null default 0,       -- naik tiap kali diajukan, supaya persetujuan tidak salah versi
  usulan        text check (usulan in ('RELEASE','ADJUST','REJECT')),
  tujuan        text check (tujuan in ('LANGSUNG PRODUKSI','GUDANG RUAHAN')),
  catatan       text,
  diajukan_pada timestamptz,
  diajukan_oleh bigint references public.m_karyawan(id),
  selesai       timestamptz,                  -- waktu disetujui Manager QC
  unique (batch_id, putaran)
);
create table if not exists public.q_hasil (
  id       bigint generated always as identity primary key,
  uji_id   uuid not null references public.q_uji(id),
  kelompok text not null check (kelompok in ('FISIKA','KIMIA','BIOLOGI')),
  hasil    text not null check (hasil in ('LULUS','LULUS DENGAN CATATAN','TIDAK LULUS')),
  catatan  text,
  waktu    timestamptz not null,
  oleh     bigint not null references public.m_karyawan(id),
  unique (uji_id, kelompok),
  check (hasil = 'LULUS' or catatan is not null)
);
create table if not exists public.q_persetujuan (
  id        uuid primary key,
  uji_id    uuid not null references public.q_uji(id),
  tingkat   text not null check (tingkat in ('SPV_QC','MANAGER_QC')),
  keputusan text not null check (keputusan in ('SETUJU','KEMBALIKAN')),
  catatan   text,
  waktu     timestamptz not null default now(),
  oleh      bigint not null references public.m_karyawan(id),
  check (keputusan = 'SETUJU' or catatan is not null)
);
create index if not exists q_persetujuan_uji on public.q_persetujuan (uji_id);

do $$
declare t text;
begin
  foreach t in array array['q_uji','q_hasil','q_persetujuan'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop trigger if exists riwayat on public.%I', t);
    execute format('create trigger riwayat after update or delete on public.%I for each row execute function rahasia.catat_riwayat()', t);
  end loop;
end $$;

-- Status mutu satu batch Mixing. Bila Mixing dikerjakan lagi setelah ada keputusan, ruahan harus diuji lagi.
create or replace function rahasia.status_ruahan(p_batch uuid) returns text
language plpgsql stable set search_path = '' as $$
declare u public.q_uji; v_sesi int; v_belum int;
begin
  select * into u from public.q_uji where batch_id=p_batch order by putaran desc limit 1;
  if u.id is not null and u.status in ('SEDANG DIUJI','MENUNGGU SPV QC','MENUNGGU MANAGER QC') then return u.status; end if;
  select count(*), count(*) filter (where status<>'SELESAI') into v_sesi, v_belum from public.p_sesi
   where batch_id=p_batch and status<>'BATAL' and (u.id is null or mulai > u.mulai);
  if v_belum > 0 then return 'MASIH DIPROSES'; end if;
  if v_sesi > 0 then return 'MENUNGGU UJI'; end if;
  return coalesce(u.status, 'BELUM DIUJI');
end $$;

-- Dipakai saat Press / Filling dimulai. Ruahan yang tercatat di V4 wajib sudah RELEASE.
create or replace function rahasia.cek_ruahan(p_no text) returns text
language plpgsql set search_path = '' as $$
declare v_status text;
begin
  select b.status_mutu into v_status from public.b_batch b
   where b.no_batch=p_no and b.proses_asal='Mixing' and exists (select 1 from public.p_sesi s where s.batch_id=b.id and s.status<>'BATAL')
   order by (b.status_mutu='RELEASE') limit 1;
  if v_status is null then return 'TIDAK TERCATAT'; end if;
  if v_status <> 'RELEASE' then raise exception 'Ruahan % belum release QC (status: %). Belum boleh dipakai.', p_no, lower(v_status); end if;
  return v_status;
end $$;

create or replace function rahasia.daftar_ruahan() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.siap),'[]') from (
    select b.id, b.no_batch, i.nama item_nama, b.jumlah, b.status_mutu status,
      (select max(h.jam_selesai) from public.p_hasil h join public.p_sesi s on s.id=h.sesi_id where s.batch_id=b.id and s.status<>'BATAL') siap,
      (select jsonb_agg(jsonb_build_object('id',u.id,'putaran',u.putaran,'status',u.status,'mulai',u.mulai,'mulai_oleh',(select nama from public.m_karyawan where id=u.mulai_oleh),
          'ajuan',u.ajuan,'usulan',u.usulan,'tujuan',u.tujuan,'catatan',u.catatan,'diajukan_pada',u.diajukan_pada,
          'diajukan_oleh',(select nama from public.m_karyawan where id=u.diajukan_oleh),'selesai',u.selesai,
          'hasil',(select coalesce(jsonb_object_agg(q.kelompok,jsonb_build_object('hasil',q.hasil,'catatan',q.catatan,'waktu',q.waktu,'oleh',k.nama)),'{}')
             from public.q_hasil q join public.m_karyawan k on k.id=q.oleh where q.uji_id=u.id),
          'persetujuan',(select coalesce(jsonb_agg(jsonb_build_object('tingkat',p.tingkat,'keputusan',p.keputusan,'catatan',p.catatan,'waktu',p.waktu,'oleh',k.nama) order by p.waktu),'[]')
             from public.q_persetujuan p join public.m_karyawan k on k.id=p.oleh where p.uji_id=u.id)) order by u.putaran)
        from public.q_uji u where u.batch_id=b.id) uji
    from public.b_batch b join public.m_item i on i.id=b.item_id
    where b.proses_asal='Mixing' and b.status_mutu not in ('BELUM DIUJI','MASIH DIPROSES')
      and (b.status='AKTIF' or exists (select 1 from public.q_uji u where u.batch_id=b.id))
      and (b.status_mutu not in ('RELEASE','REJECT') or exists (select 1 from public.q_uji u where u.batch_id=b.id and u.selesai > now() - interval '14 days'))) x
$$;

-- Semua langkah uji dan persetujuan.
create or replace function rahasia.kirim_uji(k public.m_karyawan, p_aksi text, d jsonb) returns void
language plpgsql set search_path = '' as $$
declare u public.q_uji; b public.b_batch; v_uji uuid := (d->>'uji_id')::uuid; v_waktu timestamptz := rahasia.jam_wajar((d->>'waktu')::timestamptz);
  v_cat text := nullif(trim(d->>'catatan'),''); v_isi int; v_gagal int;
begin
  if p_aksi = 'uji_mulai' then
    select * into b from public.b_batch where id=(d->>'batch_id')::uuid and proses_asal='Mixing' for update;
    if not found then raise exception 'Ruahan tidak ditemukan.'; end if;
    if b.status_mutu not in ('MENUNGGU UJI','PERLU ADJUST') then raise exception 'Ruahan % tidak sedang menunggu uji (status: %).', b.no_batch, lower(b.status_mutu); end if;
    insert into public.q_uji (id, batch_id, putaran, mulai, mulai_oleh)
    values (v_uji, b.id, 1 + (select count(*) from public.q_uji where batch_id=b.id), v_waktu, k.id);
    -- Jam HP yang tertinggal tidak boleh membuat uji tampak mendahului Mixing.
    update public.q_uji set mulai=greatest(mulai,(select max(mulai) from public.p_sesi where batch_id=b.id and status<>'BATAL')) where id=v_uji;
    perform rahasia.jumlah_batch(b.id);
    return;
  end if;

  select * into u from public.q_uji where id=v_uji for update;
  if not found then raise exception 'Uji tidak ditemukan.'; end if;
  if p_aksi = 'uji_isi' then
    if u.status <> 'SEDANG DIUJI' then raise exception 'Uji ini sudah diajukan, hasilnya tidak bisa diubah.'; end if;
    if d->>'hasil' <> 'LULUS' and v_cat is null then raise exception 'Catatan wajib diisi.'; end if;
    insert into public.q_hasil as h (uji_id, kelompok, hasil, catatan, waktu, oleh) values (u.id, d->>'kelompok', d->>'hasil', v_cat, v_waktu, k.id)
    on conflict (uji_id, kelompok) do update set hasil=excluded.hasil, catatan=excluded.catatan, waktu=excluded.waktu, oleh=excluded.oleh;

  elsif p_aksi = 'uji_ajukan' then
    if u.status <> 'SEDANG DIUJI' then raise exception 'Uji ini sudah diajukan.'; end if;
    select count(*), count(*) filter (where hasil='TIDAK LULUS') into v_isi, v_gagal from public.q_hasil where uji_id=u.id;
    if d->>'usulan' is null then raise exception 'Keputusan belum dipilih.'; end if;
    if d->>'usulan' = 'RELEASE' then
      if v_isi < 3 or v_gagal > 0 then raise exception 'Release hanya bisa diajukan bila Fisika, Kimia, dan Biologi lulus semua.'; end if;
      if d->>'tujuan' is null then raise exception 'Tujuan ruahan belum dipilih.'; end if;
    else
      if v_isi < 3 and v_gagal = 0 then raise exception 'Lengkapi hasil uji terlebih dahulu.'; end if;
      if v_cat is null then raise exception 'Alasan wajib diisi.'; end if;
    end if;
    update public.q_uji set status='MENUNGGU SPV QC', usulan=d->>'usulan', tujuan=case when d->>'usulan'='RELEASE' then d->>'tujuan' end,
      catatan=v_cat, diajukan_pada=v_waktu, diajukan_oleh=k.id, ajuan=ajuan+1 where id=u.id;

  elsif p_aksi = 'uji_putus' then
    if u.status <> (case k.peran when 'SPV_QC' then 'MENUNGGU SPV QC' else 'MENUNGGU MANAGER QC' end) or u.ajuan <> (d->>'ajuan')::int then
      raise exception 'Pengajuan ini sudah berubah. Buka lagi untuk melihat yang terbaru.';
    end if;
    if d->>'keputusan' = 'KEMBALIKAN' and v_cat is null then raise exception 'Alasan wajib diisi.'; end if;
    insert into public.q_persetujuan (id, uji_id, tingkat, keputusan, catatan, oleh)
    values ((d->>'putus_id')::uuid, u.id, k.peran, d->>'keputusan', v_cat, k.id);
    update public.q_uji set
      status = case when d->>'keputusan'='KEMBALIKAN' then 'SEDANG DIUJI' when k.peran='SPV_QC' then 'MENUNGGU MANAGER QC'
                    when usulan='ADJUST' then 'PERLU ADJUST' else usulan end,
      selesai = case when d->>'keputusan'='SETUJU' and k.peran='MANAGER_QC' then now() end where id=u.id;
    if d->>'keputusan'='SETUJU' and k.peran='MANAGER_QC' then update public.b_batch set tujuan=u.tujuan where id=u.batch_id; end if;
  end if;
  perform rahasia.jumlah_batch(u.batch_id);
end $$;

revoke all on all functions in schema rahasia from public;
commit;
