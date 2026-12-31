# Panduan pemasangan Shopfloor V4 (tahap 1)

Urutan ini penting. V3 tetap berjalan seperti biasa sampai langkah 5 selesai.

## A. Perbaikan V3
1. **Apps Script lebih dulu.** Simpan salinan `Code.gs` yang sekarang, tempel isi `apps-script/Code.gs`, lalu
   **Deploy > Manage deployments > Edit > New version**. Jangan membuat deployment baru, karena alamatnya akan berubah.
2. Setelah itu baru gabungkan branch ini ke `main`. Kirim satu isian SIC, QC, dan OEE dari HP, lalu cocokkan dengan Sheets.

## B. Database V4 (Supabase > SQL Editor)
3. **Sudah dijalankan pada 29 Desember 2026, jangan diulang.** Isinya: `supabase/01_skema_v4.sql`,
   `02_fungsi_v4.sql`, `03_mesin.sql`, dan `04_master_barang.sql` (tidak disimpan di repo publik).
4. Daftarkan peserta uji coba. PIN V4 harus 6 angka. Jangan simpan perintah ini di repo.
   ```sql
   select rahasia.tambah_karyawan('Nama', 'OPERATOR', '......');  -- OPERATOR, QC, atau SPV
   select rahasia.ganti_pin(1, '......');                          -- 1 = id di m_karyawan
   update m_karyawan set aktif = false where id = 1;               -- menonaktifkan
   ```

## C. Mengaktifkan V4
5. Isi `SUPABASE_URL` dan `SUPABASE_KEY` di `js/config.js`. Pakai **publishable key** saja, jangan secret key.
   Tautan "Peserta uji coba V4" lalu muncul di halaman login.

Untuk mematikan V4, kosongkan lagi dua nilai itu.

## Aturan selama uji coba
- Satu orang memakai satu versi saja dalam satu shift.
- QC hanya melihat pekerjaan yang dimulai di V4.
- Penimbangan dan Maintenance tetap di V3 (belum ada di tahap 1).
- Data V4 belum masuk ke dashboard.

## Release QC ruahan
- Urutan pasang di Supabase: `05_release_qc.sql`, lalu jalankan ulang `02_fungsi_v4.sql`. Setelah itu baru tayangkan form.
- Alur: hasil akhir Mixing diisi > QC menguji Fisika, Kimia, Biologi > SPV QC > Manager QC > release.
- Peran baru: `SPV_QC` dan `MANAGER_QC`, didaftarkan dengan `rahasia.tambah_karyawan` seperti peran lain.
- Press dan Filling menolak ruahan yang tercatat di V4 tetapi belum release. Ruahan dari V3 tidak tercatat di V4, jadi hanya muncul peringatan.
- Hammer dan TR tidak berubah.
