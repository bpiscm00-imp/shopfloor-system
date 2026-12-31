-- =====================================================================
-- SHOPFLOOR V4 - TAHAP 1: FUNGSI
-- Jalankan setelah 01_skema_v4.sql dan 05_release_qc.sql. Aman dijalankan ulang.
--
-- Browser hanya bisa memanggil empat fungsi: v4_masuk, v4_master, v4_data,
-- dan v4_kirim. Ketiga fungsi terakhir wajib menyertakan token login.
-- =====================================================================
begin;

create or replace function rahasia.acak(teks text) returns text
language sql stable set search_path = '' as $$
  select encode(sha256(convert_to((select nilai from rahasia.kunci) || teks, 'UTF8')), 'hex')
$$;

create or replace function rahasia.rapikan_batch(teks text) returns text
language sql immutable set search_path = '' as $$ select upper(regexp_replace(coalesce(teks,''), '\s+', '', 'g')) $$;

-- Jam dari HP dipakai apa adanya, kecuali HP-nya terlalu maju.
create or replace function rahasia.jam_wajar(w timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select case when w is null or w > now() + interval '5 minutes' then now() else w end
$$;

create or replace function rahasia.cek_token(p_token text) returns public.m_karyawan
language plpgsql stable set search_path = '' as $$
declare k public.m_karyawan;
begin
  select m.* into k from rahasia.token t join public.m_karyawan m on m.id = t.karyawan_id
   where t.token_hash = rahasia.acak(p_token) and t.berlaku > now() and m.aktif;
  if not found then raise exception 'SESI_HABIS'; end if;
  return k;
end $$;

-- ---------------------------------------------------------------------
-- LOGIN: PIN V4 = 6 angka. Lebih dari 20 kali salah dalam 15 menit = ditahan.
-- ---------------------------------------------------------------------
create or replace function public.v4_masuk(p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k public.m_karyawan; v_token text;
begin
  if (select count(*) from rahasia.gagal_login where waktu > now() - interval '15 minutes') >= 20 then
    return jsonb_build_object('berhasil', false, 'pesan', 'Terlalu banyak PIN salah. Coba lagi 15 menit lagi.');
  end if;
  if p_pin ~ '^[0-9]{6}$' then
    select * into k from public.m_karyawan where pin_hash = rahasia.acak('pin:' || p_pin) and aktif;
  end if;
  if k.id is null then
    insert into rahasia.gagal_login default values;
    delete from rahasia.gagal_login where waktu < now() - interval '1 day';
    return jsonb_build_object('berhasil', false, 'pesan', 'PIN tidak terdaftar.');
  end if;
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  delete from rahasia.token where berlaku < now();
  insert into rahasia.token values (rahasia.acak(v_token), k.id, now() + interval '14 hours');
  return jsonb_build_object('berhasil', true, 'token', v_token, 'id', k.id, 'nama', k.nama, 'peran', k.peran);
end $$;

-- ---------------------------------------------------------------------
-- DAFTAR PILIHAN UNTUK FORM
-- ---------------------------------------------------------------------
create or replace function public.v4_master(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform rahasia.cek_token(p_token);
  return jsonb_build_object(
    'item', (select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'nama',i.nama,'jenis',i.jenis,'subbrand',s.nama) order by i.nama),'[]')
             from public.m_item i left join public.m_subbrand s on s.id = i.subbrand_id where i.status = 'aktif'),
    'komposisi', (select coalesce(jsonb_agg(jsonb_build_array(produk_id, isi_id) order by produk_id, urutan),'[]')
             from public.m_komposisi where aktif),
    'mesin', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'proses',proses,'nama',nama,'nomor',nomor,'satuan',satuan) order by proses, urutan),'[]')
             from public.m_mesin where aktif),
    'spv',   (select coalesce(jsonb_agg(jsonb_build_object('id',id,'nama',nama) order by nama),'[]')
             from public.m_karyawan where aktif and peran = 'SPV'),
    'cacat', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'nama',nama) order by nama),'[]')
             from public.m_daftar_pilihan where aktif and jenis = 'cacat'));
end $$;

-- ---------------------------------------------------------------------
-- DATA SESUAI PERAN
-- ---------------------------------------------------------------------
create or replace function public.v4_data(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare k public.m_karyawan := rahasia.cek_token(p_token); r jsonb := '{}';
begin
  if k.peran = 'OPERATOR' then
    r := jsonb_build_object(
      'sesi', (select coalesce(jsonb_agg(jsonb_build_object(
          'id',s.id,'tanggal',s.tanggal_produksi,'shift',s.shift,'mesin_id',s.mesin_id,'item_id',s.item_id,'item_nama',i.nama,
          'no_batch',s.no_batch,'ruahan_no',s.ruahan_no,'ruahan_mutu',s.ruahan_mutu,'status',s.status,'mulai',s.mulai,'selesai',s.selesai,'tutup',b.status='CLOSED',
          'log',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'waktu',l.waktu,'status',l.status,'output',l.output,'alasan',l.alasan) order by l.waktu),'[]')
                 from public.p_log_jam l where l.sesi_id=s.id and not l.dihapus),
          'pakai',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'item_id',p.item_id,'no_batch',p.no_batch) order by p.waktu),'[]')
                 from public.b_pemakaian p where p.sesi_id=s.id and not p.dihapus),
          'hasil',(select to_jsonb(h) from public.p_hasil h where h.sesi_id=s.id)) order by s.mulai desc),'[]')
        from public.p_sesi s join public.b_batch b on b.id=s.batch_id join public.m_item i on i.id=s.item_id
        where s.operator_id=k.id and s.status<>'BATAL'
          and (s.mulai > now() - interval '3 days'
            or b.status='AKTIF' and (s.status in ('BERJALAN','HASIL_BELUM') or s.mulai > now() - interval '30 days'))),
      'batch_isi', (select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'item_id',b.item_id,'no_batch',b.no_batch,'tanggal',b.dibuat_pada) order by b.dibuat_pada desc),'[]')
        from public.b_batch b join public.m_item i on i.id=b.item_id
        where i.jenis in ('palette','komponen') and b.proses_asal in ('Press','Filling') and b.status='AKTIF'
          and b.dibuat_pada > now() - interval '90 days'
          and exists (select 1 from public.p_sesi s where s.batch_id=b.id and s.status<>'BATAL')),
      'ruahan', (select coalesce(jsonb_agg(jsonb_build_object('no_batch',x.no_batch,'nama',x.nama,'status',x.status_mutu,'tujuan',x.tujuan) order by x.dibuat_pada desc),'[]')
        from (select b.no_batch, i.nama, b.status_mutu, b.tujuan, b.dibuat_pada from public.b_batch b join public.m_item i on i.id=b.item_id
          where b.proses_asal='Mixing' and b.dibuat_pada > now() - interval '180 days'
            and exists (select 1 from public.p_sesi s where s.batch_id=b.id and s.status<>'BATAL') order by b.dibuat_pada desc limit 1500) x));
  elsif k.peran in ('SPV_QC','MANAGER_QC') then
    r := jsonb_build_object('ruahan', rahasia.daftar_ruahan());
  elsif k.peran = 'QC' then
    r := jsonb_build_object('ruahan', rahasia.daftar_ruahan(),
      'sesi', (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'mesin_id',s.mesin_id,'item_id',s.item_id,'item_nama',i.nama,'no_batch',s.no_batch,
            'status',s.status,'mulai',s.mulai,'shift',s.shift,'operator',o.nama) order by s.mulai desc),'[]')
        from public.p_sesi s join public.m_karyawan o on o.id=s.operator_id join public.m_item i on i.id=s.item_id join public.b_batch b on b.id=s.batch_id
        where s.status<>'BATAL' and b.status='AKTIF' and s.mulai > now() - interval '2 days'),
      'qc', (select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'sesi_id',q.sesi_id,'waktu',q.waktu,'status',q.status_monitoring,'reject',q.reject_pcs,
            'reproses',q.reproses_kg,'cacat_id',q.jenis_cacat_id,'catatan',q.catatan) order by q.waktu desc),'[]')
        from public.p_qc_proses q where q.qc_id=k.id and q.waktu > now() - interval '3 days'));
  else
    r := jsonb_build_object('batch', (select coalesce(jsonb_agg(to_jsonb(x) order by x.mulai desc),'[]') from (
        select s.no_batch, min(s.mulai) mulai,
          count(*) filter (where s.status='BERJALAN') berjalan, count(*) filter (where s.status='HASIL_BELUM') hasil_belum,
          min(b.status_mutu) filter (where b.proses_asal='Mixing' and b.status_mutu not in ('RELEASE','REJECT','BELUM DIUJI')) mutu,
          jsonb_agg(jsonb_build_object('proses',m.proses,'mesin',m.nama||' - '||m.nomor,'item',i.nama,'operator',o.nama,'tanggal',s.tanggal_produksi,
            'shift',s.shift,'status',s.status,'satuan',m.satuan,'total',h.total_output,'selisih',h.selisih_persen,'catatan_selisih',h.catatan_selisih,'menit',h.menit_bersih,
            'reject',(select coalesce(sum(q.reject_pcs),0) from public.p_qc_proses q where q.sesi_id=s.id and q.status_monitoring='AKHIR'),
            'reproses',(select coalesce(sum(q.reproses_kg),0) from public.p_qc_proses q where q.sesi_id=s.id and q.status_monitoring='AKHIR')) order by s.mulai) rincian
        from public.p_sesi s join public.m_mesin m on m.id=s.mesin_id join public.m_item i on i.id=s.item_id
          join public.m_karyawan o on o.id=s.operator_id join public.b_batch b on b.id=s.batch_id
          left join public.p_hasil h on h.sesi_id=s.id
        where s.status<>'BATAL' and b.status='AKTIF' group by s.no_batch order by max(s.mulai) desc limit 300) x));
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- FUNGSI BANTU PENULISAN
-- ---------------------------------------------------------------------
create or replace function rahasia.siapkan_batch(p_no text, p_item text, p_mesin bigint) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid; v_status text; m public.m_mesin;
begin
  if p_no = '' then raise exception 'No batch wajib diisi.'; end if;
  if length(p_no) > 40 then raise exception 'No batch terlalu panjang.'; end if;
  select * into m from public.m_mesin where id = p_mesin;
  if not found then raise exception 'Mesin tidak ditemukan.'; end if;
  if not exists (select 1 from public.m_item where id = p_item) then raise exception 'Varian tidak ditemukan.'; end if;
  if exists (select 1 from public.b_batch where no_batch = p_no and status = 'CLOSED') then
    raise exception 'Batch % sudah ditutup SPV.', p_no;
  end if;
  insert into public.b_batch (no_batch, item_id, proses_asal, satuan) values (p_no, p_item, m.proses, m.satuan)
  on conflict (no_batch, item_id, proses_asal) do nothing;
  -- Kunci baris agar batch tidak ditutup di tengah penulisan.
  select id, status into v_id, v_status from public.b_batch
   where no_batch = p_no and item_id = p_item and proses_asal = m.proses for no key update;
  if v_status = 'CLOSED' then raise exception 'Batch % sudah ditutup SPV.', p_no; end if;
  return v_id;
end $$;

create or replace function rahasia.sesi_milik(p_id uuid, p_karyawan bigint) returns public.p_sesi
language plpgsql set search_path = '' as $$
declare s public.p_sesi;
begin
  select * into s from public.p_sesi where id = p_id and operator_id = p_karyawan and status <> 'BATAL' for update;
  if not found then raise exception 'Pekerjaan tidak ditemukan.'; end if;
  if (select status from public.b_batch where id = s.batch_id for no key update) = 'CLOSED' then
    raise exception 'Batch % sudah ditutup SPV, data tidak bisa diubah.', s.no_batch;
  end if;
  return s;
end $$;

-- Hitung ulang total, selisih, dan status setelah ada perubahan.
-- Mesin Kg (Mixing, TR, Hammer): output tiap jam adalah berat batch yang sama, jadi dipakai angka terakhir, bukan jumlah.
create or replace function rahasia.hitung_ulang(p_sesi uuid) returns void
language plpgsql set search_path = '' as $$
declare v_jam numeric; v_batch uuid; v_selesai timestamptz;
begin
  select case when (select m.satuan from public.p_sesi s join public.m_mesin m on m.id=s.mesin_id where s.id=p_sesi) = 'Kg'
      then coalesce((array_agg(output order by waktu desc, diterima_pada desc) filter (where output>0))[1],0)
      else coalesce(sum(output),0) end, max(waktu) filter (where status='SELESAI') into v_jam, v_selesai
    from public.p_log_jam where sesi_id = p_sesi and not dihapus;
  update public.p_hasil set total_per_jam = v_jam,
    selisih_persen = case when greatest(v_jam,total_output)=0 then null
                          else round(abs(v_jam-total_output)*100/greatest(v_jam,total_output),1) end
   where sesi_id = p_sesi;
  update public.p_sesi s set selesai = v_selesai, status = case
      when v_selesai is null then 'BERJALAN'
      when exists (select 1 from public.p_hasil h where h.sesi_id=s.id and h.total_output>0) then 'SELESAI'
      else 'HASIL_BELUM' end
   where s.id = p_sesi and s.status <> 'BATAL' returning s.batch_id into v_batch;
  if v_batch is null then select batch_id into v_batch from public.p_sesi where id = p_sesi; end if;
  perform rahasia.jumlah_batch(v_batch);
end $$;

-- Batch Kg yang dikerjakan beberapa shift tetap satu berat: dipakai hasil pekerjaan terakhir.
create or replace function rahasia.jumlah_batch(p_batch uuid) returns void
language sql set search_path = '' as $$
  update public.b_batch b set status_mutu = case when b.proses_asal='Mixing' then rahasia.status_ruahan(b.id) else b.status_mutu end,
    jumlah = coalesce((select case when b.satuan='Kg'
      then (array_agg(h.total_output order by s.mulai desc) filter (where h.total_output>0))[1] else sum(h.total_output) end
    from public.p_hasil h join public.p_sesi s on s.id=h.sesi_id where s.batch_id=b.id and s.status<>'BATAL'),0) where b.id = p_batch
$$;

create or replace function rahasia.simpan_pakai(p_sesi uuid, d jsonb) returns void
language plpgsql set search_path = '' as $$
declare v_no text := rahasia.rapikan_batch(d->>'no_batch'); v_item text := d->>'item_id';
begin
  if v_no = '' then raise exception 'No batch palette wajib diisi.'; end if;
  if not exists (select 1 from public.m_komposisi k join public.p_sesi s on s.item_id=k.produk_id
                 where s.id=p_sesi and k.isi_id=v_item) then
    raise exception 'Palette ini bukan isi produk tersebut.';
  end if;
  if exists (select 1 from public.b_pemakaian where sesi_id=p_sesi and item_id=v_item and no_batch=v_no and not dihapus) then return; end if;
  insert into public.b_pemakaian (id, sesi_id, item_id, batch_id, no_batch, waktu)
  values ((d->>'id')::uuid, p_sesi, v_item,
    (select id from public.b_batch where no_batch=v_no and item_id=v_item and proses_asal in ('Press','Filling') order by dibuat_pada desc limit 1),
    v_no, rahasia.jam_wajar((d->>'waktu')::timestamptz));
end $$;

-- ---------------------------------------------------------------------
-- SATU PINTU UNTUK SEMUA KIRIMAN
-- p_id = nomor unik kiriman. Dikirim dua kali pun hanya tercatat sekali.
-- ---------------------------------------------------------------------
create or replace function public.v4_kirim(p_token text, p_id uuid, p_aksi text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  k public.m_karyawan := rahasia.cek_token(p_token);
  d jsonb := p_data; s public.p_sesi; x jsonb; v_no text; v_batch uuid; v_lama uuid; v_mulai timestamptz; v_selesai timestamptz; v_ruahan text; v_mutu text;
  v_sesi uuid := (p_data->>'sesi_id')::uuid;
begin
  if p_id is null then raise exception 'Nomor kiriman kosong.'; end if;
  insert into rahasia.kiriman (id, karyawan_id, aksi) values (p_id, k.id, p_aksi) on conflict do nothing;
  if not found then return jsonb_build_object('ok', true, 'ulang', true); end if;
  perform set_config('v4.aktor', k.id::text, true);

  -- Hak akses per peran
  if not (case when p_aksi in ('qc','uji_mulai','uji_isi','uji_ajukan') then k.peran='QC'
      when p_aksi='uji_putus' then k.peran in ('SPV_QC','MANAGER_QC') when p_aksi='tutup_batch' then k.peran='SPV' else k.peran='OPERATOR' end) then
    raise exception 'Peran % tidak boleh melakukan ini.', k.peran;
  end if;

  case p_aksi
  when 'mulai' then
    v_no := rahasia.rapikan_batch(d->>'no_batch');
    v_mulai := rahasia.jam_wajar((d->>'waktu')::timestamptz);
    if abs((d->>'tanggal')::date - (v_mulai at time zone 'Asia/Jakarta')::date) > 1 then
      raise exception 'Tanggal produksi tidak sesuai dengan jam mulai.';
    end if;
    v_batch := rahasia.siapkan_batch(v_no, d->>'item_id', (d->>'mesin_id')::bigint);
    if (select proses in ('Press','Filling') from public.m_mesin where id=(d->>'mesin_id')::bigint) then
      v_ruahan := coalesce(nullif(rahasia.rapikan_batch(d->>'ruahan_no'),''), v_no); v_mutu := rahasia.cek_ruahan(v_ruahan);
    end if;
    insert into public.p_sesi (id, tanggal_produksi, shift, mesin_id, item_id, batch_id, no_batch, operator_id, mulai, ruahan_no, ruahan_mutu)
    values (v_sesi, (d->>'tanggal')::date, (d->>'shift')::smallint, (d->>'mesin_id')::bigint, d->>'item_id', v_batch, v_no, k.id, v_mulai, v_ruahan, v_mutu);
    perform rahasia.jumlah_batch(v_batch);
    insert into public.p_log_jam (id, sesi_id, waktu, status) values ((d->>'log_id')::uuid, v_sesi, v_mulai, 'MULAI');
    for x in select * from jsonb_array_elements(coalesce(d->'pakai','[]')) loop perform rahasia.simpan_pakai(v_sesi, x); end loop;

  when 'log' then
    s := rahasia.sesi_milik(v_sesi, k.id);
    if d->>'status' = 'MULAI' then raise exception 'Status tidak sesuai.'; end if;
    if d->>'status' = 'SELESAI' and exists (select 1 from public.p_log_jam where sesi_id=s.id and status='SELESAI' and not dihapus) then
      raise exception 'Pekerjaan ini sudah selesai.';
    end if;
    insert into public.p_log_jam (id, sesi_id, waktu, status, output, alasan)
    values ((d->>'log_id')::uuid, s.id, greatest(rahasia.jam_wajar((d->>'waktu')::timestamptz), s.mulai), d->>'status',
            coalesce((d->>'output')::numeric,0), nullif(trim(d->>'alasan'),''));
    perform rahasia.hitung_ulang(s.id);

  when 'ubah_log' then
    s := rahasia.sesi_milik(v_sesi, k.id);
    update public.p_log_jam set output=coalesce((d->>'output')::numeric,0), alasan=nullif(trim(d->>'alasan'),'')
     where id=(d->>'log_id')::uuid and sesi_id=s.id and not dihapus;
    if not found then raise exception 'Catatan tidak ditemukan.'; end if;
    perform rahasia.hitung_ulang(s.id);

  when 'hapus_log' then
    s := rahasia.sesi_milik(v_sesi, k.id);
    update public.p_log_jam set dihapus=true where id=(d->>'log_id')::uuid and sesi_id=s.id and status<>'MULAI';
    if not found then raise exception 'Catatan ini tidak bisa dihapus.'; end if;
    perform rahasia.hitung_ulang(s.id);

  when 'hasil' then
    s := rahasia.sesi_milik(v_sesi, k.id);
    v_mulai := (d->>'jam_mulai')::timestamptz; v_selesai := (d->>'jam_selesai')::timestamptz;
    if v_mulai is null or v_selesai is null or v_selesai < v_mulai or v_selesai - v_mulai > interval '16 hours' then
      raise exception 'Jam mulai dan selesai tidak sesuai.';
    end if;
    insert into public.p_hasil as h (sesi_id, jam_mulai, jam_selesai, menit_istirahat, menit_bersih, total_output, jumlah_mp, spv_id, kemas_rusak, alasan_rusak, catatan_selisih)
    values (s.id, v_mulai, v_selesai, coalesce((d->>'istirahat')::int,0),
      greatest(0, extract(epoch from v_selesai-v_mulai)::int/60 - coalesce((d->>'istirahat')::int,0)),
      coalesce((d->>'total')::numeric,0), coalesce((d->>'mp')::int,0), (d->>'spv_id')::bigint,
      coalesce((d->>'rusak')::numeric,0), nullif(trim(d->>'alasan_rusak'),''), nullif(trim(d->>'catatan_selisih'),''))
    on conflict (sesi_id) do update set jam_mulai=excluded.jam_mulai, jam_selesai=excluded.jam_selesai, menit_istirahat=excluded.menit_istirahat,
      menit_bersih=excluded.menit_bersih, total_output=excluded.total_output, jumlah_mp=excluded.jumlah_mp, spv_id=excluded.spv_id,
      kemas_rusak=excluded.kemas_rusak, alasan_rusak=excluded.alasan_rusak, catatan_selisih=excluded.catatan_selisih;
    perform rahasia.hitung_ulang(s.id);

  when 'ubah_sesi' then
    s := rahasia.sesi_milik(v_sesi, k.id);
    v_no := rahasia.rapikan_batch(d->>'no_batch'); v_lama := s.batch_id;
    if abs((d->>'tanggal')::date - (s.mulai at time zone 'Asia/Jakarta')::date) > 1 then
      raise exception 'Tanggal produksi tidak sesuai dengan jam mulai.';
    end if;
    v_batch := rahasia.siapkan_batch(v_no, d->>'item_id', (d->>'mesin_id')::bigint);
    if v_batch <> v_lama and exists (select 1 from public.q_uji where batch_id=v_lama) then
      raise exception 'Ruahan ini sudah diuji QC, no batch dan varian tidak bisa diubah.';
    end if;
    -- Ruahan diperiksa lagi hanya bila nomornya diganti.
    if (select proses in ('Press','Filling') from public.m_mesin where id=(d->>'mesin_id')::bigint) then
      v_ruahan := coalesce(nullif(rahasia.rapikan_batch(d->>'ruahan_no'),''), v_no);
      v_mutu := case when v_ruahan = s.ruahan_no then s.ruahan_mutu else rahasia.cek_ruahan(v_ruahan) end;
    end if;
    update public.p_sesi set ruahan_no=v_ruahan, ruahan_mutu=v_mutu, no_batch=v_no, item_id=d->>'item_id', mesin_id=(d->>'mesin_id')::bigint, batch_id=v_batch,
      shift=(d->>'shift')::smallint, tanggal_produksi=(d->>'tanggal')::date where id=s.id;
    -- Palette yang bukan isi produk baru tidak ikut terbawa.
    update public.b_pemakaian p set dihapus=true where p.sesi_id=s.id and not p.dihapus
      and not exists (select 1 from public.m_komposisi m where m.produk_id=d->>'item_id' and m.isi_id=p.item_id);
    perform rahasia.jumlah_batch(v_lama); perform rahasia.hitung_ulang(s.id);

  when 'batal_sesi' then
    s := rahasia.sesi_milik(v_sesi, k.id);
    if exists (select 1 from public.q_uji where batch_id=s.batch_id) then raise exception 'Ruahan ini sudah diuji QC, pekerjaan tidak bisa dibatalkan.'; end if;
    update public.p_sesi set status='BATAL' where id=s.id;
    perform rahasia.jumlah_batch(s.batch_id);

  when 'pakai' then
    s := rahasia.sesi_milik(v_sesi, k.id);
    perform rahasia.simpan_pakai(s.id, d);

  when 'hapus_pakai' then
    s := rahasia.sesi_milik(v_sesi, k.id);
    update public.b_pemakaian set dihapus=true where id=(d->>'id')::uuid and sesi_id=s.id;

  when 'qc' then
    select p.* into s from public.p_sesi p join public.b_batch b on b.id=p.batch_id
     where p.id=v_sesi and p.status<>'BATAL' and b.status='AKTIF' for share;
    if not found then raise exception 'Pekerjaan tidak ditemukan atau batch sudah ditutup.'; end if;
    insert into public.p_qc_proses as q (id, sesi_id, waktu, status_monitoring, reject_pcs, reproses_kg, jenis_cacat_id, catatan, qc_id)
    values ((d->>'qc_id')::uuid, s.id, rahasia.jam_wajar((d->>'waktu')::timestamptz), d->>'status', coalesce((d->>'reject')::numeric,0),
      coalesce((d->>'reproses')::numeric,0), (d->>'cacat_id')::bigint, nullif(trim(d->>'catatan'),''), k.id)
    on conflict (id) do update set status_monitoring=excluded.status_monitoring, reject_pcs=excluded.reject_pcs, reproses_kg=excluded.reproses_kg,
      jenis_cacat_id=excluded.jenis_cacat_id, catatan=excluded.catatan where q.qc_id=k.id;
    if not found then raise exception 'Catatan QC milik orang lain.'; end if;

  when 'tutup_batch' then
    v_no := rahasia.rapikan_batch(d->>'no_batch');
    -- Kunci dulu supaya operator tidak menulis bersamaan.
    perform 1 from public.b_batch where no_batch=v_no and status='AKTIF' for update;
    if not found then raise exception 'Batch % tidak ditemukan atau sudah ditutup.', v_no; end if;
    if not coalesce((d->>'paksa')::boolean, false) and exists (select 1 from public.b_batch where no_batch=v_no and proses_asal='Mixing' and status_mutu not in ('RELEASE','REJECT','BELUM DIUJI')) then
      raise exception 'Ruahan batch % belum release QC.', v_no;
    end if;
    if exists (select 1 from public.p_sesi where no_batch=v_no and status='BERJALAN') then
      if not coalesce((d->>'paksa')::boolean, false) then
        raise exception 'Batch % masih berjalan. Minta operator menyelesaikan dulu.', v_no;
      end if;
      update public.p_sesi set status='HASIL_BELUM' where no_batch=v_no and status='BERJALAN';
    end if;
    update public.b_batch set status='CLOSED', ditutup_pada=now(), ditutup_oleh=k.id where no_batch=v_no;

  when 'uji_mulai', 'uji_isi', 'uji_ajukan', 'uji_putus' then
    perform rahasia.kirim_uji(k, p_aksi, d);

  else raise exception 'Aksi tidak dikenal.';
  end case;
  return jsonb_build_object('ok', true);
exception
  when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range
    or not_null_violation or check_violation or foreign_key_violation then
    raise exception 'Data tidak lengkap atau tidak sesuai.';
end $$;

-- ---------------------------------------------------------------------
-- UNTUK ADMIN, hanya bisa dipakai dari SQL Editor
-- ---------------------------------------------------------------------
create or replace function rahasia.tambah_karyawan(p_nama text, p_peran text, p_pin text) returns text
language plpgsql set search_path = '' as $$
begin
  if p_pin !~ '^[0-9]{6}$' then raise exception 'PIN V4 harus 6 angka.'; end if;
  insert into public.m_karyawan (nama, peran, pin_hash) values (trim(p_nama), p_peran, rahasia.acak('pin:' || p_pin));
  return 'Tersimpan: ' || p_nama;
exception when unique_violation then raise exception 'PIN itu sudah dipakai. Pilih PIN lain.';
end $$;

create or replace function rahasia.ganti_pin(p_id bigint, p_pin text) returns text
language plpgsql set search_path = '' as $$
begin
  if p_pin !~ '^[0-9]{6}$' then raise exception 'PIN V4 harus 6 angka.'; end if;
  update public.m_karyawan set pin_hash = rahasia.acak('pin:' || p_pin) where id = p_id;
  if not found then raise exception 'Karyawan tidak ditemukan.'; end if;
  delete from rahasia.token where karyawan_id = p_id;
  return 'PIN diganti';
exception when unique_violation then raise exception 'PIN itu sudah dipakai. Pilih PIN lain.';
end $$;

-- Isi status mutu untuk batch Mixing yang sudah ada.
do $$ begin perform rahasia.jumlah_batch(id) from public.b_batch where proses_asal='Mixing'; end $$;

-- ---------------------------------------------------------------------
-- HAK AKSES
-- ---------------------------------------------------------------------
revoke all on all functions in schema rahasia from public;
revoke all on function public.v4_masuk(text), public.v4_master(text), public.v4_data(text), public.v4_kirim(text,uuid,text,jsonb) from public, authenticated;
grant execute on function public.v4_masuk(text), public.v4_master(text), public.v4_data(text), public.v4_kirim(text,uuid,text,jsonb) to anon;

commit;
