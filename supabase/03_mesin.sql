-- =====================================================================
-- SHOPFLOOR V4 - TAHAP 1: DAFTAR MESIN
-- Menyalin 67 mesin dari t_plan_mesin (hanya dibaca), lalu menambah dua mesin
-- yang sering muncul di log tetapi belum terdaftar. Aman dijalankan ulang.
-- =====================================================================
begin;

insert into public.m_mesin (proses, nama, nomor, satuan, urutan, aktif)
select proses, trim(regexp_replace(mesin, '\s-\s[^-]*$', '')), trim(substring(mesin from '\s-\s([^-]*)$')),
       case when proses in ('Mixing','TR','Hammer') then 'Kg' else 'Pcs' end, urutan, aktif
from public.t_plan_mesin
on conflict (nama, nomor) do nothing;

insert into public.m_mesin (proses, nama, nomor, satuan, urutan) values
  ('Filling','Filling Manual','29','Pcs',32),
  ('Filling','Filling Manual','34','Pcs',33)
on conflict (nama, nomor) do nothing;

commit;
