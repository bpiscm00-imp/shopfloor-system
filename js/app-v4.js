// =========================================================================
// SHOPFLOOR V4 - PRODUKSI DAN RELEASE QC
//
// Cara kerja singkat:
// 1. Setiap isian langsung disimpan di HP ("antrean"), lalu dikirim ke Supabase.
//    Bila sinyal putus, isian menunggu dan dikirim sendiri saat sinyal kembali.
// 2. Setiap kiriman punya nomor unik, jadi kiriman ulang tidak tercatat dua kali.
// 3. Tampilan = data terakhir dari server + isian di antrean yang belum terkirim.
// =========================================================================
(function () {
'use strict';
const KONFIG = window.SHOPFLOOR_CONFIG || {};
const BATAS_SELISIH = 5;       // persen
const MENIT_PENGINGAT = 75;    // peringatan bila belum mengisi selama ini

// ---------- Alat bantu ----------
const $ = id => document.getElementById(id);
const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const angka = n => Number(n || 0).toLocaleString('id-ID');
const baca = (k, bawaan) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? bawaan : v; } catch (e) { return bawaan; } };
const tulis = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const rapiBatch = t => String(t || '').replace(/\s+/g, '').toUpperCase();
function uuid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = b[6] & 15 | 64; b[8] = b[8] & 63 | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
// Semua jam memakai WIB, tidak bergantung pengaturan zona waktu HP.
const WIB = 7 * 3600e3;
const wib = w => new Date(new Date(w).getTime() + WIB).toISOString();
const jam = w => wib(w).slice(11, 16);
const tanggalPendek = t => { const [y, m, d] = String(t).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
// Shift 1 06-14, shift 2 14-22, shift 3 22-06. Shift 3 memakai tanggal mulai shift.
function shiftDari(w) {
  const h = Number(wib(w).slice(11, 13));
  return { shift: h < 6 || h >= 22 ? 3 : h < 14 ? 1 : 2, tanggal: wib(h < 6 ? new Date(w).getTime() - 864e5 : w).slice(0, 10) };
}
function selisih(a, b) { const m = Math.max(a, b); return m ? Math.abs(a - b) * 100 / m : null; }
let pewaktuPesan;
function beriTahu(t) { $('pesan').textContent = t; $('pesan').hidden = false; clearTimeout(pewaktuPesan); pewaktuPesan = setTimeout(() => { $('pesan').hidden = true; }, 4000); }

// ---------- Keadaan aplikasi ----------
let akun = baca('v4_akun', null);
let master = baca('v4_master', null);
let dataServer = akun ? baca('v4_data_' + akun.id, {}) : {};
let antrean = baca('v4_antrean', []);   // {id, aksi, data, oleh, galat}
let tampilan = { nama: 'beranda' };
let form = {};                          // isian formulir yang sedang dibuka
let mengirim = false, sesiHabis = false;

// Isian yang saling bergantung: satu pekerjaan, atau satu uji ruahan.
const kunciIsian = o => o.data.sesi_id || o.data.uji_id;
const milikSaya = () => antrean.filter(o => akun && o.oleh === akun.id);
const simpanAntrean = () => tulis('v4_antrean', antrean);
const item = id => (master.item.find(i => i.id === id) || { id, nama: id });
const mesin = id => (master.mesin.find(m => m.id === Number(id)) || { nama: '?', nomor: '', proses: '', satuan: '' });
const namaMesin = id => `${mesin(id).nama} - ${mesin(id).nomor}`;
const isiKit = id => master.komposisi.filter(k => k[0] === id).map(k => k[1]);

// ---------- Hubungan ke server ----------
async function panggil(fungsi, isi) {
  const batas = new AbortController(); const t = setTimeout(() => batas.abort(), 20000);
  try {
    const r = await fetch(`${KONFIG.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/${fungsi}`, {
      method: 'POST', signal: batas.signal, body: JSON.stringify(isi),
      headers: { 'Content-Type': 'application/json', apikey: KONFIG.SUPABASE_KEY }
    });
    const teks = await r.text(); let hasil; try { hasil = JSON.parse(teks); } catch (e) { hasil = {}; }
    if (!r.ok) { const g = new Error(hasil.message || 'Server bermasalah'); g.kode = hasil.code; throw g; }
    return hasil;
  } finally { clearTimeout(t); }
}

// Hanya penolakan resmi dari server (P0001) yang dianggap salah isi. Selain itu dicoba lagi.
async function kirimAntrean() {
  if (mengirim || !akun || sesiHabis) return;
  mengirim = true; let adaTerkirim = false;
  try {
    for (;;) {
      const tertahan = new Set(milikSaya().filter(o => o.galat).map(kunciIsian).filter(Boolean));
      const o = milikSaya().find(x => !x.galat && !tertahan.has(kunciIsian(x)));
      if (!o) break;
      try {
        await panggil('v4_kirim', { p_token: akun.token, p_id: o.id, p_aksi: o.aksi, p_data: o.data });
        dataServer = terapkan(dataServer, o);       // sudah pasti tersimpan
        tulis('v4_data_' + akun.id, dataServer);
        antrean = antrean.filter(x => x.id !== o.id); adaTerkirim = true;
      } catch (g) {
        if (g.message === 'SESI_HABIS') { sesiHabis = true; break; }
        if (g.kode !== 'P0001') break;              // sinyal atau server: tunggu, coba lagi nanti
        o.galat = g.message;
      }
      simpanAntrean(); gambarStatus();
    }
  } finally { mengirim = false; }
  if (adaTerkirim) await segarkan(); else gambarStatus();
}

async function segarkan() {
  if (!akun || sesiHabis) return;
  const sebelum = akun.id, jumlahAntrean = antrean.length;
  try {
    const d = await panggil('v4_data', { p_token: akun.token });
    // Bila ada isian baru selama menunggu, hasil ini sudah basi.
    if (!akun || akun.id !== sebelum || antrean.length < jumlahAntrean) return;
    dataServer = d; tulis('v4_data_' + akun.id, d);
  } catch (g) { if (g.message === 'SESI_HABIS') sesiHabis = true; }
  gambarStatus(); gambarBilaAman();
}

async function muatMaster() {
  try { master = await panggil('v4_master', { p_token: akun.token }); tulis('v4_master', master); }
  catch (g) { if (g.message === 'SESI_HABIS') sesiHabis = true; }
}

function catat(aksi, data) {
  antrean.push({ id: uuid(), aksi, data, oleh: akun.id });
  simpanAntrean(); gambarStatus(); kirimAntrean();
}

// ---------- Terapkan satu isian pada data ----------
function statusSesi(s) { return !s.log.some(l => l.status === 'SELESAI') ? 'BERJALAN' : s.hasil && Number(s.hasil.total_output) > 0 ? 'SELESAI' : 'HASIL_BELUM'; }
function terapkan(asal, o) {
  const d = JSON.parse(JSON.stringify(asal || {})), x = o.data;
  if (o.aksi === 'qc') {
    d.qc = (d.qc || []).filter(q => q.id !== x.qc_id);
    d.qc.unshift({ id: x.qc_id, sesi_id: x.sesi_id, waktu: x.waktu, status: x.status, reject: x.reject, reproses: x.reproses, cacat_id: x.cacat_id, catatan: x.catatan });
    return d;
  }
  if (o.aksi.startsWith('uji_')) return terapkanUji(d, o.aksi, x);
  if (o.aksi === 'tutup_batch') { d.batch = (d.batch || []).filter(b => b.no_batch !== x.no_batch); return d; }
  d.sesi = d.sesi || [];
  if (o.aksi === 'mulai') {
    if (!d.sesi.some(s => s.id === x.sesi_id)) d.sesi.unshift({ id: x.sesi_id, tanggal: x.tanggal, shift: x.shift, mesin_id: x.mesin_id, item_id: x.item_id, item_nama: item(x.item_id).nama, no_batch: x.no_batch, ruahan_no: x.ruahan_no,
      status: 'BERJALAN', mulai: x.waktu, selesai: null, tutup: false, log: [{ id: x.log_id, waktu: x.waktu, status: 'MULAI', output: 0 }], pakai: x.pakai || [], hasil: null });
    return d;
  }
  const s = d.sesi.find(v => v.id === x.sesi_id); if (!s) return d;
  if (o.aksi === 'log') { if (!s.log.some(l => l.id === x.log_id)) s.log.push({ id: x.log_id, waktu: x.waktu, status: x.status, output: x.output, alasan: x.alasan }); }
  else if (o.aksi === 'ubah_log') { const l = s.log.find(v => v.id === x.log_id); if (l) { l.output = x.output; l.alasan = x.alasan; } }
  else if (o.aksi === 'hapus_log') s.log = s.log.filter(l => l.id !== x.log_id);
  else if (o.aksi === 'hasil') s.hasil = { jam_mulai: x.jam_mulai, jam_selesai: x.jam_selesai, menit_istirahat: x.istirahat, total_output: x.total, jumlah_mp: x.mp, spv_id: x.spv_id, kemas_rusak: x.rusak, alasan_rusak: x.alasan_rusak, catatan_selisih: x.catatan_selisih };
  else if (o.aksi === 'ubah_sesi') {
    Object.assign(s, { mesin_id: x.mesin_id, item_id: x.item_id, item_nama: item(x.item_id).nama, no_batch: x.no_batch, ruahan_no: x.ruahan_no, shift: x.shift, tanggal: x.tanggal });
    const isi = isiKit(x.item_id); s.pakai = s.pakai.filter(p => isi.includes(p.item_id));
  }
  else if (o.aksi === 'batal_sesi') d.sesi = d.sesi.filter(v => v.id !== s.id);
  else if (o.aksi === 'pakai') { if (!s.pakai.some(p => p.item_id === x.item_id && p.no_batch === x.no_batch)) s.pakai.push({ id: x.id, item_id: x.item_id, no_batch: x.no_batch }); }
  else if (o.aksi === 'hapus_pakai') s.pakai = s.pakai.filter(p => p.id !== x.id);
  s.log.sort((a, b) => new Date(a.waktu) - new Date(b.waktu)); s.status = statusSesi(s);
  return d;
}
const data = () => milikSaya().filter(o => !o.galat).reduce(terapkan, dataServer);
const cariSesi = id => (data().sesi || []).find(s => s.id === id);
// Mesin Kg (Mixing, TR, Hammer): angka tiap jam adalah berat batch yang sama, jadi dipakai angka terakhir, bukan dijumlahkan.
const beratTetap = s => mesin(s.mesin_id).satuan === 'Kg';
const totalJam = s => beratTetap(s) ? Number((s.log.filter(l => Number(l.output) > 0).pop() || {}).output || 0) : s.log.reduce((n, l) => n + Number(l.output || 0), 0);

// ---------- Kepala dan status kiriman ----------
function gambarStatus() {
  $('kepala').innerHTML = akun
    ? `<div><b>${esc(akun.nama)}</b><small>${{ OPERATOR: 'Operator', QC: 'QC', SPV: 'SPV', SPV_QC: 'SPV QC', MANAGER_QC: 'Manager QC' }[akun.peran]} · V4 uji coba</small></div><button data-aksi="keluar">Keluar</button>`
    : `<div><b>Shopfloor V4</b><small>Uji coba</small></div>`;
  const el = $('status-kirim'); el.className = ''; el.innerHTML = '';
  if (!akun) return;
  const m = milikSaya(), gagal = m.filter(o => o.galat);
  if (sesiHabis) { el.className = 'galat'; el.innerHTML = `<span>Masa login habis.${m.length ? ` ${m.length} isian menunggu dan tidak hilang.` : ''}</span><button data-aksi="masuk-lagi">Masuk lagi</button>`; }
  else if (gagal.length) { el.className = 'galat'; el.innerHTML = `<span>${gagal.length} isian ditolak server</span><button data-aksi="lihat-gagal">Lihat</button>`; }
  else if (m.length) el.innerHTML = `<span>${m.length} isian belum terkirim. Akan dikirim otomatis.</span><button data-aksi="kirim">Kirim sekarang</button>`;
}
const LAYAR_AMAN = ['beranda', 'sesi', 'batch', 'uji'];
function gambarBilaAman() { if (LAYAR_AMAN.includes(tampilan.nama) && $('lapisan').hidden && !(document.activeElement && document.activeElement.id === 'cari-qc')) gambar(); }
function buka(nama, lain) { tampilan = { nama, ...lain }; tutupLembar(); gambar(); window.scrollTo(0, 0); }
function gambar() {
  gambarStatus();
  if (!akun) return layarMasuk();
  if (!master) { $('layar').innerHTML = '<p class="redup">Memuat daftar mesin dan varian…</p><button class="tombol" style="margin-top:16px" data-aksi="muat-ulang">Coba lagi</button>'; return; }
  ({ beranda: akun.peran === 'QC' ? layarQC : akun.peran === 'SPV' ? layarSPV : PENYETUJU[akun.peran] ? layarPersetujuan : layarBeranda, uji: layarUji, mulai: layarMulai, sesi: layarSesi, hasil: layarHasil, batch: layarBatch }[tampilan.nama] || layarBeranda)();
}

// ---------- Layar: masuk ----------
function layarMasuk() {
  $('layar').innerHTML = `<h1>Masuk</h1><label for="pin">PIN V4 (6 angka)</label>
    <input id="pin" class="besar" type="password" inputmode="numeric" maxlength="6" autocomplete="off">
    <p id="info-masuk" class="redup" style="margin:10px 0"></p>
    <button class="tombol utama" data-aksi="masuk">Masuk</button>
    <a class="tombol" style="text-decoration:none;color:inherit;margin-top:10px" href="index.html">Kembali ke form lama (V3)</a>`;
  $('pin').focus();
}
let sedangMasuk = false;
async function masuk() {
  const pin = $('pin').value.trim(); if (!/^\d{6}$/.test(pin)) { $('info-masuk').textContent = 'PIN harus 6 angka.'; return; }
  if (sedangMasuk) return; sedangMasuk = true; $('info-masuk').textContent = 'Memeriksa…';
  try {
    const r = await panggil('v4_masuk', { p_pin: pin });
    if (!r.berhasil) { $('info-masuk').textContent = r.pesan; $('pin').value = ''; return; }
    akun = { token: r.token, id: r.id, nama: r.nama, peran: r.peran }; tulis('v4_akun', akun); sesiHabis = false;
    dataServer = baca('v4_data_' + akun.id, {}); tampilan = { nama: 'beranda' }; gambar();
    await muatMaster(); gambar(); await kirimAntrean(); await segarkan();
  } catch (e) { const i = $('info-masuk'); if (i) i.textContent = 'Server tidak bisa dihubungi. Periksa sinyal lalu coba lagi.'; }
  finally { sedangMasuk = false; }
}
function keluar() {
  const n = milikSaya().length;
  if (n && !confirm(`${n} isian belum terkirim. Isian tetap tersimpan di HP ini dan baru dikirim setelah Anda masuk lagi di HP ini. Tetap keluar?`)) return;
  if (!n && !confirm('Keluar dari V4?')) return;
  akun = null; localStorage.removeItem('v4_akun'); sesiHabis = false; dataServer = {}; tutupLembar(); location.href = 'index.html';
}

// ---------- Layar: beranda operator ----------
function kartuSesi(s) {
  const terakhir = s.log[s.log.length - 1], menit = terakhir ? Math.floor((Date.now() - new Date(terakhir.waktu)) / 60000) : 0;
  const cap = s.tutup ? ['abu', 'Ditutup SPV'] : { BERJALAN: ['', 'Berjalan'], HASIL_BELUM: ['kuning', 'Hasil belum diisi'], SELESAI: ['hijau', 'Selesai'] }[s.status];
  const telat = s.status === 'BERJALAN' && !s.tutup && menit >= MENIT_PENGINGAT;
  return `<button class="kartu" data-aksi="buka-sesi" data-id="${esc(s.id)}"><span class="atas"><b>${esc(s.item_nama)}</b><span class="cap ${cap[0]}">${cap[1]}</span></span>
    <span class="redup">${esc(s.no_batch)} · ${esc(namaMesin(s.mesin_id))} · Shift ${s.shift}, ${tanggalPendek(s.tanggal)}</span><br>
    <span class="redup">${beratTetap(s) ? 'Berat batch' : 'Total per jam'}: <b>${angka(totalJam(s))} ${esc(mesin(s.mesin_id).satuan)}</b></span>
    ${telat ? `<span class="catatan" style="display:block;margin:10px 0 0">Terakhir diisi ${Math.floor(menit / 60)} jam ${menit % 60} menit lalu</span>` : ''}</button>`;
}
function layarBeranda() {
  const sesi = (data().sesi || []), grup = (judul, isi) => isi.length ? `<h2>${judul}</h2>${isi.map(kartuSesi).join('')}` : '';
  const buka = sesi.filter(s => !s.tutup), beres = sesi.filter(s => s.tutup || s.status === 'SELESAI');
  $('layar').innerHTML = `<button class="tombol utama" data-aksi="mulai-baru">+ Mulai pekerjaan</button>
    ${grup('Sedang berjalan', buka.filter(s => s.status === 'BERJALAN'))}${grup('Hasil belum diisi', buka.filter(s => s.status === 'HASIL_BELUM'))}
    ${grup('Sudah selesai', beres.slice(0, tampilan.semua ? 999 : 5))}
    ${beres.length > 5 && !tampilan.semua ? '<button class="tombol" data-aksi="lihat-semua">Lihat semua yang selesai</button>' : ''}
    ${sesi.length ? '' : '<p class="redup" style="margin-top:20px">Belum ada pekerjaan. Tekan tombol di atas untuk memulai.</p>'}`;
}

// ---------- Layar: mulai / ubah pekerjaan ----------
// Kit dipilih hanya saat Packing. Palette, pigmen, dan komponen dipilih di proses sebelumnya.
function itemUntuk(proses) {
  const kit = new Set(master.komposisi.map(k => k[0]));
  const boleh = proses === 'Packing' || proses === 'Blister' ? i => i.jenis === 'produk' : i => !kit.has(i.id);
  const utama = ['Press', 'TR', 'Hammer'].includes(proses) ? ['palette', 'komponen'] : [];
  return master.item.filter(boleh).sort((a, b) => utama.includes(b.jenis) - utama.includes(a.jenis));
}
const sbDari = i => i.subbrand || 'Tanpa subbrand';
// TR umumnya menggiling pigmen, jadi subbrand pigmen langsung terpilih. Masih bisa diganti.
function sbAwal(proses) { const i = proses === 'TR' && master.item.find(x => x.jenis === 'pigmen'); return i ? sbDari(i) : null; }
const LABEL_JENIS = { palette: 'Palette', pigmen: 'Pigmen', komponen: 'Komponen', ruahan: 'Ruahan', produk: '' };
const urutanProses = ['Mixing', 'TR', 'Hammer', 'Press', 'Filling', 'Packing', 'Blister'];
function mulaiBaru() { form = { ...shiftDari(new Date()), pakai: [] }; buka('mulai'); }
function ubahSesi(s) { form = { ubah: s.id, mulaiAsli: s.mulai, proses: mesin(s.mesin_id).proses, mesin_id: s.mesin_id, item_id: s.item_id, subbrand: sbDari(item(s.item_id)), no_batch: s.no_batch, ruahan_no: s.ruahan_no && s.ruahan_no !== s.no_batch ? s.ruahan_no : '', shift: s.shift, tanggal: String(s.tanggal).slice(0, 10), pakai: [] }; buka('mulai'); }
function layarMulai() {
  const ada = [...new Set(master.mesin.map(m => m.proses))].sort((a, b) => (urutanProses.indexOf(a) + 99) % 99 - (urutanProses.indexOf(b) + 99) % 99);
  const kit = form.item_id && !form.ubah && mesin(form.mesin_id).proses === 'Packing' ? isiKit(form.item_id) : [];
  $('layar').innerHTML = `<h1>${form.ubah ? 'Ubah data pekerjaan' : 'Mulai pekerjaan'}</h1>
    <div class="label">Proses</div><div class="keping">${ada.map(p => `<button data-aksi="set-proses" data-id="${esc(p)}" class="${form.proses === p ? 'aktif' : ''}">${esc(p)}</button>`).join('')}</div>
    ${form.proses ? `<div class="label">Mesin / line</div><button class="pilih ${form.mesin_id ? '' : 'kosong'}" data-aksi="pilih-mesin">${form.mesin_id ? esc(namaMesin(form.mesin_id)) : 'Pilih mesin'}</button>
    <div class="label">Subbrand</div><button class="pilih ${form.subbrand ? '' : 'kosong'}" data-aksi="pilih-subbrand">${form.subbrand ? esc(form.subbrand) : 'Pilih subbrand'}</button>
    ${form.subbrand ? `<div class="label">${form.proses === 'TR' && form.subbrand === sbAwal('TR') ? 'Warna pigmen' : form.proses === 'Press' ? 'Palette / varian <small>(palette dipilih per warna, bukan per kit)</small>' : 'Varian'}</div>
    <button class="pilih ${form.item_id ? '' : 'kosong'}" data-aksi="pilih-item">${form.item_id ? esc(item(form.item_id).nama) : 'Pilih varian'}</button>` : ''}
    <label for="no-batch">No batch</label><input id="no-batch" autocomplete="off" autocapitalize="characters" value="${esc(form.no_batch || '')}" placeholder="Ketik sesuai label batch">
    ${PAKAI_RUAHAN.includes(form.proses) ? `<label for="no-ruahan">No batch ruahan <small>(isi hanya bila berbeda dengan no batch di atas)</small></label><input id="no-ruahan" autocomplete="off" autocapitalize="characters" value="${esc(form.ruahan_no || '')}" placeholder="Sama dengan no batch"><div id="info-ruahan"></div>` : ''}` : ''}
    ${kit.length ? `<h2>Batch palette yang dipakai</h2><p class="redup" style="margin-bottom:8px">Boleh dilengkapi nanti di tengah proses.</p>${kit.map(i => blokPalette(i, form.pakai, true)).join('')}` : ''}
    <div class="label">Shift dan tanggal produksi</div><div class="keping">${[1, 2, 3].map(n => `<button data-aksi="set-shift" data-id="${n}" class="${form.shift === n ? 'aktif' : ''}">Shift ${n}</button>`).join('')}</div>
    <input id="tanggal" type="date" value="${esc(form.tanggal)}" style="margin-top:8px" aria-label="Tanggal produksi"><p class="redup" style="margin-top:6px">Shift 3 memakai tanggal mulai shift (jam 22.00).</p>
    <button class="tombol utama" style="margin-top:20px" data-aksi="simpan-mulai">${form.ubah ? 'Simpan perubahan' : 'Mulai'}</button><button class="tombol" data-aksi="${form.ubah ? 'kembali-sesi' : 'beranda'}" data-id="${esc(form.ubah || '')}">Kembali</button>`;
  cekRuahan();
}
// Press dan Filling memakai ruahan dari Mixing. Ruahan yang tercatat di V4 wajib sudah release QC.
const PAKAI_RUAHAN = ['Press', 'Filling'];
function statusRuahan(no) {
  const d = data(), r = (d.ruahan || []).filter(x => x.no_batch === no), baru = (d.sesi || []).some(s => s.no_batch === no && mesin(s.mesin_id).proses === 'Mixing' && s.status !== 'SELESAI');
  if (baru) return { status: 'MASIH DIPROSES' };
  return r.find(x => x.status !== 'RELEASE') || r[0] || null;
}
function cekRuahan() {
  if (!$('info-ruahan')) return;
  const no = rapiBatch($('no-ruahan').value) || rapiBatch($('no-batch').value), r = no && statusRuahan(no);
  $('info-ruahan').innerHTML = !no || (form.ubah && no === (cariSesi(form.ubah) || {}).ruahan_no) ? '' : !r ? `<div class="catatan">Ruahan ${esc(no)} belum tercatat di V4. Boleh dilanjutkan bila ruahan dibuat di V3 dan sudah release.</div>`
    : r.status === 'RELEASE' ? `<div class="catatan baik">Ruahan ${esc(no)} sudah release QC${r.nama ? ': ' + esc(r.nama) : ''}.</div>` : `<div class="catatan larang">Ruahan ${esc(no)} belum release QC (${esc(r.status.toLowerCase())}). Belum boleh dipakai.</div>`;
}
function ambilFormMulai() { if ($('no-batch')) form.no_batch = $('no-batch').value; if ($('no-ruahan')) form.ruahan_no = $('no-ruahan').value; if ($('tanggal')) form.tanggal = $('tanggal').value; }
function blokPalette(itemId, pakai, bolehUbah) {
  const p = pakai.filter(x => x.item_id === itemId);
  return `<div class="palette"><b>${esc(item(itemId).nama)}</b><ul>${p.map(x => `<li><span>${esc(x.no_batch)}</span>${bolehUbah ? `<button data-aksi="hapus-palette" data-id="${esc(x.id)}">Hapus</button>` : ''}</li>`).join('')}</ul>
    ${bolehUbah ? `<button class="tautan" data-aksi="tambah-palette" data-id="${esc(itemId)}">+ ${p.length ? 'Tambah batch lain' : 'Pilih batch'}</button>` : p.length ? '' : '<span class="redup">Belum diisi</span>'}</div>`;
}
function simpanMulai() {
  ambilFormMulai(); const no = rapiBatch(form.no_batch);
  const kurang = !form.proses ? 'proses' : !form.mesin_id ? 'mesin' : !form.subbrand ? 'subbrand' : !form.item_id ? 'varian' : !no ? 'no batch' : !form.tanggal ? 'tanggal' : '';
  if (kurang) return beriTahu(`Isi ${kurang} terlebih dahulu.`);
  const acuan = form.mulaiAsli || new Date();
  if (Math.abs(new Date(form.tanggal) - new Date(wib(acuan).slice(0, 10))) > 864e5) return beriTahu('Tanggal produksi terlalu jauh dari jam mulai.');
  const isi = { mesin_id: form.mesin_id, item_id: form.item_id, no_batch: no, shift: form.shift, tanggal: form.tanggal };
  if (PAKAI_RUAHAN.includes(form.proses)) {
    isi.ruahan_no = rapiBatch(form.ruahan_no) || no; const r = statusRuahan(isi.ruahan_no), tetap = form.ubah && isi.ruahan_no === (cariSesi(form.ubah) || {}).ruahan_no;
    if (r && r.status !== 'RELEASE' && !tetap) return beriTahu(`Ruahan ${isi.ruahan_no} belum release QC, belum boleh dipakai.`);
  }
  if (form.ubah) { catat('ubah_sesi', { sesi_id: form.ubah, ...isi }); return buka('sesi', { id: form.ubah }); }
  const sama = (data().sesi || []).find(s => s.status === 'BERJALAN' && s.no_batch === no && s.mesin_id === form.mesin_id && s.item_id === form.item_id);
  if (sama && !confirm('Pekerjaan dengan batch dan mesin yang sama masih berjalan. Tetap buat baru?')) return buka('sesi', { id: sama.id });
  const w = new Date().toISOString(), id = uuid();
  catat('mulai', { sesi_id: id, log_id: uuid(), waktu: w, ...isi, pakai: form.pakai.map(p => ({ ...p, waktu: w })) });
  buka('sesi', { id });
}

// ---------- Layar: satu pekerjaan ----------
function layarSesi() {
  const s = cariSesi(tampilan.id); if (!s) return buka('beranda');
  const sat = mesin(s.mesin_id).satuan, boleh = !s.tutup, kit = mesin(s.mesin_id).proses === 'Packing' ? isiKit(s.item_id) : [], t = totalJam(s), h = s.hasil, p = h ? selisih(t, Number(h.total_output)) : null;
  const jalan = s.status === 'BERJALAN' && boleh; let ke = 0;
  $('layar').innerHTML = `<button class="tautan" data-aksi="beranda">‹ Daftar pekerjaan</button><h1>${esc(s.item_nama)}</h1>
    <p class="redup">${esc(s.no_batch)} · ${esc(namaMesin(s.mesin_id))} · Shift ${s.shift}, ${tanggalPendek(s.tanggal)}${s.ruahan_no && s.ruahan_no !== s.no_batch ? ' · Ruahan ' + esc(s.ruahan_no) : ''}</p>
    ${s.tutup ? '<div class="catatan">Batch ini sudah ditutup SPV dan tidak bisa diubah.</div>' : ''}
    <div class="angka"><div><small>Mulai</small><b>${jam(s.mulai)}</b></div><div><small>${beratTetap(s) ? 'Berat batch' : 'Total per jam'}</small><b>${angka(t)}</b></div><div><small>Hasil akhir</small><b>${h ? angka(h.total_output) : '-'}</b></div></div>
    ${jalan ? `<button class="tombol utama" data-aksi="isi-log" data-id="SEDANG PROSES">${beratTetap(s) ? 'Isi catatan jam ini' : 'Isi output jam ini'}</button>
      <div class="baris" style="margin-top:10px"><button class="tombol" data-aksi="isi-log" data-id="ISTIRAHAT">Istirahat</button><button class="tombol" data-aksi="isi-log" data-id="SANITASI">Sanitasi</button></div>
      <button class="tombol" style="margin-top:10px" data-aksi="isi-log" data-id="SELESAI">Selesai</button>` : ''}
    ${s.status !== 'BERJALAN' ? `${s.status === 'HASIL_BELUM' ? '<div class="catatan">Hasil belum diisi.</div>' : p > BATAS_SELISIH ? `<div class="catatan">Hasil akhir berbeda ${p.toFixed(1).replace('.', ',')}% dari ${beratTetap(s) ? 'berat batch' : 'total per jam'} (batas ${BATAS_SELISIH}%). Periksa kembali angkanya.</div>` : `<div class="catatan baik">Hasil akhir sesuai dengan ${beratTetap(s) ? 'berat batch' : 'total per jam'}.</div>`}
      ${boleh ? `<button class="tombol ${s.status === 'HASIL_BELUM' ? 'utama' : ''}" data-aksi="isi-hasil">${h ? 'Ubah hasil akhir' : 'Isi hasil akhir'}</button>` : ''}` : ''}
    <h2>Catatan per jam (${esc(sat)})${boleh ? ' · tekan untuk mengubah' : ''}</h2><div class="jam">${s.log.map(l => {
      const henti = l.status === 'ISTIRAHAT' || l.status === 'SANITASI', awal = l.status === 'MULAI'; if (!henti && !awal) ke++;
      return `<button ${boleh && !awal ? `data-aksi="ubah-log" data-id="${esc(l.id)}"` : 'disabled'} class="${henti ? 'henti' : l.status === 'SELESAI' ? 'akhir' : ''}"><small>${jam(l.waktu)}</small><b>${awal ? 'Mulai' : henti ? (l.status === 'ISTIRAHAT' ? 'Istirahat' : 'Sanitasi') : angka(l.output)}</b><small>${awal || henti ? '' : l.status === 'SELESAI' ? 'Selesai' : 'ke-' + ke}</small></button>`; }).join('')}</div>
    ${kit.length ? `<h2>Batch palette yang dipakai</h2>${kit.map(i => blokPalette(i, s.pakai, boleh)).join('')}` : ''}
    ${boleh ? '<h2>Lainnya</h2><div class="baris"><button class="tombol" data-aksi="ubah-sesi">Ubah data</button><button class="tombol bahaya" data-aksi="batal-sesi">Batalkan</button></div>' : ''}`;
}
function lembarLog(status, log) {
  const s = cariSesi(tampilan.id), henti = status === 'ISTIRAHAT' || status === 'SANITASI', tetap = beratTetap(s), isi = log ? log.output : tetap ? totalJam(s) || '' : '', nama = { 'SEDANG PROSES': tetap ? 'Catatan jam ini' : 'Output jam ini', ISTIRAHAT: 'Istirahat', SANITASI: 'Sanitasi', SELESAI: 'Selesai' }[status];
  lembar(`<h3>${log ? 'Ubah catatan ' + jam(log.waktu) : nama}</h3>
    ${henti ? '' : `<label for="output">${tetap ? 'Berat batch' : status === 'SELESAI' ? 'Output jam terakhir' : 'Output'} (${esc(mesin(s.mesin_id).satuan)}) <small>${tetap ? 'berat yang sedang diproses, tidak dijumlahkan' : 'hanya untuk jam ini, bukan total'}</small></label><input id="output" class="besar" type="text" inputmode="decimal" autocomplete="off" value="${esc(String(isi).replace('.', ','))}" placeholder="0">`}
    <label for="alasan">Keterangan <small>(boleh kosong)</small></label><textarea id="alasan">${log ? esc(log.alasan || '') : ''}</textarea>
    <button class="tombol utama" data-aksi="simpan-log" data-id="${esc(status)}" data-log="${log ? esc(log.id) : ''}">Simpan</button>${log ? `<button class="tombol bahaya" data-aksi="hapus-log" data-id="${esc(log.id)}">Hapus catatan ini</button>` : ''}
    <button class="tombol" data-aksi="tutup">Kembali</button>`); if ($('output')) $('output').focus();
}
// "1.500" = seribu lima ratus, "12,5" = dua belas koma lima.
function bacaAngka(t) {
  t = String(t || '').trim(); if (t === '') return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '');
  t = t.replace(',', '.'); return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}
function simpanLog(status, logId) {
  const s = cariSesi(tampilan.id), henti = status === 'ISTIRAHAT' || status === 'SANITASI', n = henti ? 0 : bacaAngka($('output').value);
  if (n === null && status !== 'SELESAI') return beriTahu('Isi jumlah output. Tulis 0 bila tidak ada.');
  if (Number.isNaN(n) || n > 1e7) return beriTahu('Angka output tidak sesuai.');
  const isi = { sesi_id: s.id, output: n || 0, alasan: $('alasan').value.trim() };
  if (logId) catat('ubah_log', { ...isi, log_id: logId });
  else {
    const akhir = s.log[s.log.length - 1];
    if (!henti && !beratTetap(s) && n && akhir && Number(akhir.output) === n && Date.now() - new Date(akhir.waktu) < 120000 && !confirm('Angka yang sama baru saja disimpan. Simpan lagi?')) return;
    catat('log', { ...isi, log_id: uuid(), waktu: new Date().toISOString(), status });
  }
  if (status === 'SELESAI' && !logId) return bukaHasil(s.id);
  tutupLembar(); gambar(); beriTahu('Tersimpan');
}

// ---------- Layar: hasil akhir ----------
function bukaHasil(id) { buka('hasil', { id }); }
function layarHasil() {
  const s = cariSesi(tampilan.id); if (!s) return buka('beranda');
  const h = s.hasil || {}, sat = mesin(s.mesin_id).satuan, akhir = s.log.filter(l => l.status === 'SELESAI').pop(), v = (x, b = '') => esc(x == null ? b : String(x).replace('.', ','));
  $('layar').innerHTML = `<h1>Hasil akhir</h1><p class="redup">${esc(s.item_nama)} · ${esc(s.no_batch)}</p>
    <label for="h-total">${beratTetap(s) ? 'Berat hasil akhir' : 'Total hasil 1 shift'} (${esc(sat)})</label><input id="h-total" class="besar" type="text" inputmode="decimal" autocomplete="off" value="${v(h.total_output)}" placeholder="0">
    <div id="info-selisih"></div><div id="blok-selisih" hidden><label for="h-catatan">Penyebab selisih <small>(boleh kosong)</small></label><input id="h-catatan" value="${esc(h.catatan_selisih || '')}"></div>
    <div class="baris"><div><label for="h-mulai">Jam mulai</label><input id="h-mulai" type="time" value="${jam(h.jam_mulai || s.mulai)}"></div><div><label for="h-selesai">Jam selesai</label><input id="h-selesai" type="time" value="${jam(h.jam_selesai || (akhir ? akhir.waktu : new Date()))}"></div></div>
    <div class="baris"><div><label for="h-istirahat">Istirahat (menit)</label><input id="h-istirahat" type="text" inputmode="numeric" value="${v(h.menit_istirahat)}" placeholder="0"></div><div><label for="h-mp">Jumlah orang</label><input id="h-mp" type="text" inputmode="numeric" value="${v(h.jumlah_mp)}" placeholder="0"></div></div>
    <label for="h-spv">SPV</label><select id="h-spv"><option value="">Pilih SPV</option>${master.spv.map(x => `<option value="${x.id}" ${Number(h.spv_id) === x.id ? 'selected' : ''}>${esc(x.nama)}</option>`).join('')}</select>
    <label for="h-rusak">Bahan kemas rusak</label><input id="h-rusak" type="text" inputmode="decimal" value="${v(h.kemas_rusak)}" placeholder="0"><label for="h-alasan">Penyebab bahan kemas rusak <small>(boleh kosong)</small></label><input id="h-alasan" value="${esc(h.alasan_rusak || '')}">
    <button class="tombol utama" style="margin-top:20px" data-aksi="simpan-hasil">Simpan hasil</button><button class="tombol" data-aksi="kembali-sesi" data-id="${esc(s.id)}">${s.hasil ? 'Kembali' : 'Isi nanti'}</button>`;
  cekSelisih();
}
function cekSelisih() {
  const s = cariSesi(tampilan.id), t = totalJam(s), n = bacaAngka($('h-total').value), sat = esc(mesin(s.mesin_id).satuan), p = n ? selisih(t, n) : null, lebih = p > BATAS_SELISIH;
  $('info-selisih').innerHTML = `<div class="catatan ${n && !lebih ? 'baik' : ''}">${beratTetap(s) ? 'Berat batch di catatan' : 'Total dari catatan'} per jam: <b>${angka(t)} ${sat}</b>${n ? (lebih ? `. Berbeda ${p.toFixed(1).replace('.', ',')}%, periksa kembali.` : '. Sesuai.') : ''}</div>`;
  $('blok-selisih').hidden = !lebih;
}
// Jam diketik tanpa tanggal, jadi tanggalnya dicari yang terdekat dengan jam mulai pekerjaan.
function waktuDekat(teks, acuan) {
  const dasar = new Date(wib(acuan).slice(0, 10) + 'T' + teks + ':00.000Z').getTime() - WIB;
  return [-864e5, 0, 864e5].map(g => dasar + g).sort((a, b) => Math.abs(a - new Date(acuan)) - Math.abs(b - new Date(acuan)))[0];
}
function simpanHasil() {
  const s = cariSesi(tampilan.id), total = bacaAngka($('h-total').value), [ist, mp, rusak] = ['h-istirahat', 'h-mp', 'h-rusak'].map(i => bacaAngka($(i).value) || 0), bulat = x => /^\d*$/.test($(x).value.trim());
  if (total === null || Number.isNaN(total)) return beriTahu('Isi total hasil dengan angka.');
  if (!bulat('h-istirahat') || !bulat('h-mp') || Number.isNaN(bacaAngka($('h-rusak').value))) return beriTahu('Istirahat, jumlah orang, dan bahan kemas harus angka.');
  if (ist > 720 || mp > 500) return beriTahu('Menit istirahat atau jumlah orang terlalu besar.');
  if (!$('h-mulai').value || !$('h-selesai').value) return beriTahu('Isi jam mulai dan selesai.');
  if (!$('h-spv').value && master.spv.length) return beriTahu('Pilih SPV.');
  const m = waktuDekat($('h-mulai').value, s.mulai); let e = waktuDekat($('h-selesai').value, m); while (e < m) e += 864e5;
  if (e - m > 16 * 3600e3) return beriTahu('Jam selesai lebih awal dari jam mulai. Periksa kembali.');
  if (ist && ist * 60000 >= e - m) return beriTahu('Istirahat lebih lama dari waktu kerja. Periksa kembali.');
  catat('hasil', { sesi_id: s.id, jam_mulai: new Date(m).toISOString(), jam_selesai: new Date(e).toISOString(), istirahat: ist, total, mp, spv_id: Number($('h-spv').value) || null, rusak, alasan_rusak: $('h-alasan').value.trim(), catatan_selisih: $('blok-selisih').hidden ? '' : $('h-catatan').value.trim() });
  buka('sesi', { id: s.id }); beriTahu(total ? 'Hasil tersimpan' : 'Total 0: pekerjaan tetap berstatus hasil belum diisi');
}

// ---------- Layar: QC ----------
function layarQC() {
  const d = data(), cari = (tampilan.cari || '').toLowerCase();
  const uji = (d.ruahan || []).filter(x => ['MENUNGGU UJI', 'SEDANG DIUJI', 'PERLU ADJUST'].includes(x.status)).length;
  const tab = `<div class="keping" style="margin-bottom:16px"><button data-aksi="tab-qc" data-id="proses" class="${tampilan.tab === 'ruahan' ? '' : 'aktif'}">Pemeriksaan proses</button><button data-aksi="tab-qc" data-id="ruahan" class="${tampilan.tab === 'ruahan' ? 'aktif' : ''}">Uji ruahan${uji ? ` (${uji})` : ''}</button></div>`;
  if (tampilan.tab === 'ruahan') { $('layar').innerHTML = tab + daftarUji(); return; }
  $('layar').innerHTML = `${tab}<h1>Pemeriksaan QC</h1><input id="cari-qc" style="margin-top:12px" placeholder="Cari batch, varian, atau mesin" value="${esc(tampilan.cari || '')}" autocomplete="off"><div id="daftar-qc" style="margin-top:12px"></div>`;
  gambarDaftarQC(d, cari);
}
function gambarDaftarQC(d, cari) {
  const isi = (d.sesi || []).filter(s => `${s.no_batch} ${s.item_nama} ${namaMesin(s.mesin_id)}`.toLowerCase().includes(cari));
  $('daftar-qc').innerHTML = isi.map(s => { const q = (d.qc || []).filter(x => x.sesi_id === s.id), c = n => { const a = q.find(x => x.status === n); return `<span class="cap ${a ? 'hijau' : 'abu'}">${n === 'AWAL' ? 'Awal' : 'Akhir'} ${a ? jam(a.waktu) : 'belum'}</span>`; };
    return `<button class="kartu" data-aksi="buka-qc" data-id="${esc(s.id)}"><b>${esc(s.item_nama)}</b><br><span class="redup">${esc(s.no_batch)} · ${esc(namaMesin(s.mesin_id))} · ${esc(s.operator)}</span><br><span style="display:inline-flex;gap:6px;margin-top:8px">${c('AWAL')}${c('AKHIR')}</span></button>`; }).join('') || '<p class="redup">Tidak ada pekerjaan V4 dalam 2 hari terakhir.</p>';
}
function lembarQC(sesiId, qcId) {
  const d = data(), s = d.sesi.find(x => x.id === sesiId), ada = (d.qc || []).filter(q => q.sesi_id === sesiId), q = ada.find(x => x.id === qcId) || {};
  form = { sesi_id: sesiId, qc_id: qcId || uuid(), waktu: q.waktu || new Date().toISOString(), status: q.status || (ada.some(x => x.status === 'AWAL') ? 'AKHIR' : 'AWAL') };
  const v = x => x == null ? '' : esc(String(x).replace('.', ','));
  lembar(`<h3>${esc(s.item_nama)}</h3><p class="redup">${esc(s.no_batch)} · ${esc(namaMesin(s.mesin_id))}</p>
    ${!qcId && ada.length ? `<div class="daftar">${ada.map(x => `<button data-aksi="ubah-qc" data-id="${esc(x.id)}">${x.status === 'AWAL' ? 'Awal' : 'Akhir'} ${jam(x.waktu)} · reject ${angka(x.reject)} Pcs, reproses ${angka(x.reproses)} Kg · <u>ubah</u></button>`).join('')}</div>` : ''}
    <div class="label">Status</div><div class="keping"><button data-aksi="set-qc" data-id="AWAL" class="${form.status === 'AWAL' ? 'aktif' : ''}">Awal</button><button data-aksi="set-qc" data-id="AKHIR" class="${form.status === 'AKHIR' ? 'aktif' : ''}">Akhir</button></div>
    <div class="baris"><div><label for="q-reject">Reject (Pcs)</label><input id="q-reject" type="text" inputmode="decimal" value="${v(q.reject)}" placeholder="0"></div><div><label for="q-repro">Reproses (Kg)</label><input id="q-repro" type="text" inputmode="decimal" value="${v(q.reproses)}" placeholder="0"></div></div>
    ${master.cacat.length ? `<label for="q-cacat">Jenis cacat</label><select id="q-cacat"><option value="">Tidak ada</option>${master.cacat.map(c => `<option value="${c.id}" ${Number(q.cacat_id) === c.id ? 'selected' : ''}>${esc(c.nama)}</option>`).join('')}</select>` : ''}
    <label for="q-catatan">Penyebab / catatan</label><textarea id="q-catatan">${esc(q.catatan || '')}</textarea><button class="tombol utama" data-aksi="simpan-qc">Simpan</button><button class="tombol" data-aksi="tutup">Kembali</button>`);
}
function simpanQC() {
  const r = bacaAngka($('q-reject').value), p = bacaAngka($('q-repro').value), c = $('q-catatan').value.trim(), cacat = $('q-cacat') ? Number($('q-cacat').value) || null : null;
  if (Number.isNaN(r) || Number.isNaN(p)) return beriTahu('Reject dan reproses harus angka.');
  if ((r || p) && !c && !cacat) return beriTahu('Tulis penyebab reject atau reproses.');
  if (cacat && !c && (master.cacat.find(x => x.id === cacat) || {}).nama === 'Lainnya') return beriTahu('Jenis cacat "Lainnya" perlu dijelaskan di catatan.');
  catat('qc', { sesi_id: form.sesi_id, qc_id: form.qc_id, waktu: form.waktu, status: form.status, reject: r || 0, reproses: p || 0, cacat_id: cacat, catatan: c });
  tutupLembar(); gambar(); beriTahu('Tersimpan');
}

// ---------- Release QC ruahan ----------
const PENYETUJU = { SPV_QC: 'MENUNGGU SPV QC', MANAGER_QC: 'MENUNGGU MANAGER QC' };
const KELOMPOK = { FISIKA: 'Fisika', KIMIA: 'Kimia', BIOLOGI: 'Biologi' };
const HASIL_UJI = { 'LULUS': ['Lulus Uji', 'hijau'], 'LULUS DENGAN CATATAN': ['Lulus Uji dengan Catatan', 'kuning'], 'TIDAK LULUS': ['Tidak Lulus Uji', 'merah'] };
const USULAN = { RELEASE: 'Release', ADJUST: 'Adjust lalu uji ulang', REJECT: 'Reject' };
const TUJUAN = { 'LANGSUNG PRODUKSI': 'Langsung produksi', 'GUDANG RUAHAN': 'Gudang ruahan' };
const CAP_MUTU = { 'MENUNGGU UJI': 'kuning', 'SEDANG DIUJI': '', 'MENUNGGU SPV QC': 'kuning', 'MENUNGGU MANAGER QC': 'kuning', 'RELEASE': 'hijau', 'PERLU ADJUST': 'merah', 'REJECT': 'merah' };
const waktuPendek = w => `${wib(w).slice(8, 10)}/${wib(w).slice(5, 7)} ${jam(w)}`;
function lamaTunggu(a, b) { const j = Math.max(0, Math.floor((new Date(b || Date.now()) - new Date(a)) / 36e5)); return j >= 24 ? `${Math.floor(j / 24)} hari ${j % 24} jam` : `${j} jam`; }
const cariRuahan = id => (data().ruahan || []).find(r => r.id === id);
const ujiAkhir = r => (r.uji || [])[(r.uji || []).length - 1];
function terapkanUji(d, aksi, x) {
  const r = (d.ruahan || []).find(v => aksi === 'uji_mulai' ? v.id === x.batch_id : (v.uji || []).some(u => u.id === x.uji_id)); if (!r) return d;
  if (aksi === 'uji_mulai') { r.uji = r.uji || []; if (!r.uji.some(u => u.id === x.uji_id)) r.uji.push({ id: x.uji_id, putaran: r.uji.length + 1, status: 'SEDANG DIUJI', mulai: x.waktu, mulai_oleh: akun.nama, ajuan: 0, hasil: {}, persetujuan: [] }); r.status = 'SEDANG DIUJI'; return d; }
  const u = r.uji.find(v => v.id === x.uji_id);
  if (aksi === 'uji_isi') u.hasil[x.kelompok] = { hasil: x.hasil, catatan: x.catatan, waktu: x.waktu, oleh: akun.nama };
  else if (aksi === 'uji_ajukan') { if (u.status === 'SEDANG DIUJI') { Object.assign(u, { usulan: x.usulan, tujuan: x.tujuan, catatan: x.catatan, diajukan_pada: x.waktu, diajukan_oleh: akun.nama, ajuan: u.ajuan + 1 }); u.status = r.status = 'MENUNGGU SPV QC'; } }
  else if (!u.persetujuan.some(p => p.id === x.putus_id) && u.status === PENYETUJU[akun.peran]) {
    u.persetujuan.push({ id: x.putus_id, tingkat: akun.peran, keputusan: x.keputusan, catatan: x.catatan, waktu: x.waktu, oleh: akun.nama });
    u.status = r.status = x.keputusan === 'KEMBALIKAN' ? 'SEDANG DIUJI' : akun.peran === 'SPV_QC' ? 'MENUNGGU MANAGER QC' : u.usulan === 'ADJUST' ? 'PERLU ADJUST' : u.usulan;
    if (x.keputusan === 'SETUJU' && akun.peran === 'MANAGER_QC') u.selesai = x.waktu;
  }
  return d;
}
function kartuRuahan(r) {
  const u = ujiAkhir(r), beres = ['RELEASE', 'REJECT'].includes(r.status) && u;
  return `<button class="kartu" data-aksi="buka-uji" data-id="${esc(r.id)}"><span class="atas"><b>${esc(r.item_nama)}</b><span class="cap ${CAP_MUTU[r.status] || ''}">${esc(r.status)}</span></span>
    <span class="redup">${esc(r.no_batch)} · ${angka(r.jumlah)} Kg${u && u.putaran > 1 ? ' · Uji ke-' + u.putaran : ''}</span><br><span class="redup">${beres ? `${waktuPendek(u.selesai)}${u.tujuan && r.status === 'RELEASE' ? ' · ' + TUJUAN[u.tujuan] : ''} · total ${lamaTunggu(r.siap, u.selesai)}` : `Sudah ${lamaTunggu(r.siap)} sejak Mixing selesai`}</span></button>`;
}
function grupRuahan(judul, status) { const x = (data().ruahan || []).filter(r => status.includes(r.status)); return x.length ? `<h2>${judul} (${x.length})</h2>${x.map(kartuRuahan).join('')}` : ''; }
function daftarUji() {
  return `<h1>Uji ruahan</h1>${grupRuahan('Belum diuji', ['MENUNGGU UJI', 'PERLU ADJUST']) + grupRuahan('Sedang diuji', ['SEDANG DIUJI']) + grupRuahan('Menunggu persetujuan', Object.values(PENYETUJU)) + grupRuahan('Selesai 14 hari terakhir', ['RELEASE', 'REJECT'])
    || '<p class="redup" style="margin-top:12px">Belum ada ruahan. Ruahan muncul di sini setelah hasil akhir Mixing diisi.</p>'}`;
}
function layarPersetujuan() {
  const lain = Object.values(PENYETUJU).filter(x => x !== PENYETUJU[akun.peran]);
  $('layar').innerHTML = `<h1>Persetujuan release</h1>${grupRuahan('Menunggu Anda', [PENYETUJU[akun.peran]]) || '<p class="redup" style="margin-top:12px">Tidak ada yang menunggu persetujuan Anda.</p>'}
    ${grupRuahan(akun.peran === 'SPV_QC' ? 'Menunggu Manager QC' : 'Menunggu SPV QC', lain)}${grupRuahan('Belum selesai diuji', ['MENUNGGU UJI', 'SEDANG DIUJI', 'PERLU ADJUST'])}${grupRuahan('Selesai 14 hari terakhir', ['RELEASE', 'REJECT'])}`;
}
function kartuHasil(u, ubah) {
  return Object.keys(KELOMPOK).map(g => { const h = (u.hasil || {})[g];
    return `<button class="kartu" ${ubah ? `data-aksi="isi-uji" data-id="${g}"` : 'disabled'}><span class="atas"><b>${KELOMPOK[g]}</b><span class="cap ${h ? HASIL_UJI[h.hasil][1] : 'abu'}">${h ? HASIL_UJI[h.hasil][0] : 'Belum diisi'}</span></span>
      <span class="redup">${h ? `${waktuPendek(h.waktu)} · ${esc(h.oleh)}${h.catatan ? '<br>' + esc(h.catatan) : ''}` : ubah ? 'Tekan untuk mengisi' : ''}</span></button>`; }).join('');
}
function jejakUji(u) {
  const p = (u.persetujuan || []).map(x => `<li><span>${waktuPendek(x.waktu)} · ${x.tingkat === 'SPV_QC' ? 'SPV QC' : 'Manager QC'} ${esc(x.oleh)} ${x.keputusan === 'SETUJU' ? 'menyetujui' : 'mengembalikan'}${x.catatan ? ': ' + esc(x.catatan) : ''}</span></li>`).join('');
  return `${u.usulan ? `<div class="palette"><b>${u.selesai ? 'Keputusan' : u.status === 'SEDANG DIUJI' ? 'Usulan sebelumnya' : 'Usulan QC'}: ${USULAN[u.usulan]}</b><p class="redup">${[u.tujuan && 'Tujuan: ' + TUJUAN[u.tujuan], `Diajukan ${waktuPendek(u.diajukan_pada)} oleh ${esc(u.diajukan_oleh)}`, u.catatan && esc(u.catatan)].filter(Boolean).join(' · ')}</p></div>` : ''}${p ? `<div class="palette"><ul>${p}</ul></div>` : ''}`;
}
function layarUji() {
  const r = cariRuahan(tampilan.id); if (!r) return buka('beranda', { tab: 'ruahan' });
  const semua = r.uji || [], u = ujiAkhir(r), perluMulai = ['MENUNGGU UJI', 'PERLU ADJUST'].includes(r.status), kini = perluMulai ? null : u, lalu = perluMulai ? semua : semua.slice(0, -1), qc = akun.peran === 'QC';
  const isi = kini ? Object.keys(KELOMPOK).filter(g => kini.hasil[g]).length : 0, gagal = kini && Object.values(kini.hasil).some(h => h.hasil === 'TIDAK LULUS'), akhir = kini && kini.persetujuan[kini.persetujuan.length - 1];
  $('layar').innerHTML = `<button class="tautan" data-aksi="tab-qc" data-id="ruahan">‹ Daftar ruahan</button><h1>${esc(r.item_nama)}</h1><p class="redup">${esc(r.no_batch)} · ${angka(r.jumlah)} Kg${kini ? ' · Uji ke-' + kini.putaran : ''}</p>
    <div class="angka"><div><small>Mixing selesai</small><b>${waktuPendek(r.siap)}</b></div><div><small>Mulai uji</small><b>${kini ? waktuPendek(kini.mulai) : '-'}</b></div><div><small>${kini && kini.selesai ? 'Total tunggu' : 'Sudah menunggu'}</small><b>${lamaTunggu(r.siap, kini && kini.selesai)}</b></div></div>
    <span class="cap ${CAP_MUTU[r.status] || ''}">${esc(r.status)}</span>
    ${perluMulai && r.status === 'PERLU ADJUST' ? '<div class="catatan">Ruahan perlu adjust. Mulai uji ulang setelah adjust selesai.</div>' : ''}
    ${perluMulai && qc ? `<button class="tombol utama" style="margin-top:14px" data-aksi="mulai-uji">${semua.length ? 'Mulai uji ulang' : 'Mulai uji'}</button>` : ''}
    ${kini ? `${kini.status === 'SEDANG DIUJI' && akhir && akhir.keputusan === 'KEMBALIKAN' ? `<div class="catatan">Dikembalikan ${akhir.tingkat === 'SPV_QC' ? 'SPV QC' : 'Manager QC'}: ${esc(akhir.catatan)}</div>` : ''}<h2>Hasil uji${qc && kini.status === 'SEDANG DIUJI' ? ' · tekan untuk mengisi atau mengubah' : ''}</h2>${kartuHasil(kini, qc && kini.status === 'SEDANG DIUJI')}
      ${qc && kini.status === 'SEDANG DIUJI' ? (isi === 3 || gagal ? '<button class="tombol utama" data-aksi="ajukan-uji">Ajukan keputusan</button>' : `<div class="catatan">${3 - isi} uji belum diisi. Keputusan bisa diajukan setelah semuanya terisi, atau langsung bila ada yang tidak lulus.</div>`) : ''}
      ${jejakUji(kini)}${kini.status === PENYETUJU[akun.peran] ? `<button class="tombol utama" data-aksi="setujui-uji">Setujui ${USULAN[kini.usulan]}</button><button class="tombol bahaya" data-aksi="kembalikan-uji">Kembalikan ke QC</button>` : ''}` : ''}
    ${lalu.slice().reverse().map(x => `<h2>Uji ke-${x.putaran}</h2>${kartuHasil(x)}${jejakUji(x)}`).join('')}`;
}
const kepingPilih = (id, isi, aktif) => `<div class="keping" id="${id}">${isi.map(([v, n, mati]) => `<button data-aksi="pilih-keping" data-id="${v}" class="${v === aktif ? 'aktif' : ''}" ${mati ? 'disabled' : ''}>${n}</button>`).join('')}</div>`;
const nilaiKeping = id => { const a = $(id) && $(id).querySelector('.aktif'); return a ? a.dataset.id : ''; };
function lembarHasilUji(g) {
  const h = ujiAkhir(cariRuahan(tampilan.id)).hasil[g] || {}; form = { kelompok: g };
  lembar(`<h3>Uji ${KELOMPOK[g]}</h3><div class="label">Hasil</div>${kepingPilih('u-hasil', Object.keys(HASIL_UJI).map(k => [k, HASIL_UJI[k][0]]), h.hasil)}
    <label for="u-catatan">Catatan <small>(wajib bila lulus dengan catatan atau tidak lulus)</small></label><textarea id="u-catatan">${esc(h.catatan || '')}</textarea><button class="tombol utama" data-aksi="simpan-uji">Simpan</button><button class="tombol" data-aksi="tutup">Kembali</button>`);
}
function simpanUji() {
  const h = nilaiKeping('u-hasil'), c = $('u-catatan').value.trim(); if (!h) return beriTahu('Pilih hasil uji.'); if (h !== 'LULUS' && !c) return beriTahu('Tulis catatannya.');
  catat('uji_isi', { uji_id: ujiAkhir(cariRuahan(tampilan.id)).id, kelompok: form.kelompok, hasil: h, catatan: c, waktu: new Date().toISOString() }); tutupLembar(); gambar(); beriTahu('Tersimpan');
}
function lembarAjukan() {
  const gagal = Object.values(ujiAkhir(cariRuahan(tampilan.id)).hasil).some(h => h.hasil === 'TIDAK LULUS');
  lembar(`<h3>Ajukan keputusan</h3>${gagal ? '<div class="catatan">Ada uji yang tidak lulus, jadi Release tidak bisa dipilih.</div>' : ''}<div class="label">Keputusan</div>${kepingPilih('u-usulan', Object.keys(USULAN).map(k => [k, USULAN[k], gagal && k === 'RELEASE']), gagal ? '' : 'RELEASE')}
    <div id="u-blok-tujuan" ${gagal ? 'hidden' : ''}><div class="label">Tujuan ruahan</div>${kepingPilih('u-tujuan', Object.entries(TUJUAN))}</div><label for="u-catatan">Catatan <small>(wajib untuk Adjust dan Reject)</small></label><textarea id="u-catatan"></textarea>
    <button class="tombol utama" data-aksi="kirim-ajuan">Kirim ke SPV QC</button><button class="tombol" data-aksi="tutup">Kembali</button>`);
}
function kirimAjuan() {
  const k = nilaiKeping('u-usulan'), t = nilaiKeping('u-tujuan'), c = $('u-catatan').value.trim(); if (!k) return beriTahu('Pilih keputusan.'); if (k === 'RELEASE' && !t) return beriTahu('Pilih tujuan ruahan.'); if (k !== 'RELEASE' && !c) return beriTahu('Tulis alasannya.');
  catat('uji_ajukan', { uji_id: ujiAkhir(cariRuahan(tampilan.id)).id, usulan: k, tujuan: k === 'RELEASE' ? t : null, catatan: c, waktu: new Date().toISOString() }); tutupLembar(); gambar(); beriTahu('Diajukan ke SPV QC');
}
function putusUji(keputusan, catatan) {
  const u = ujiAkhir(cariRuahan(tampilan.id)); catat('uji_putus', { uji_id: u.id, putus_id: uuid(), ajuan: u.ajuan, keputusan, catatan, waktu: new Date().toISOString() });
  buka('beranda'); beriTahu(keputusan === 'SETUJU' ? 'Disetujui' : 'Dikembalikan ke QC');
}

// ---------- Layar: SPV ----------
function layarSPV() {
  const b = data().batch || [];
  $('layar').innerHTML = `<h1>Batch yang belum ditutup</h1><div style="margin-top:12px">${b.map(x => `<button class="kartu" data-aksi="buka-batch" data-id="${esc(x.no_batch)}"><span class="atas"><b>${esc(x.no_batch)}</b>${x.berjalan ? `<span class="cap">${x.berjalan} berjalan</span>` : x.hasil_belum ? `<span class="cap kuning">${x.hasil_belum} hasil belum diisi</span>` : x.mutu ? '<span class="cap kuning">Belum release QC</span>' : '<span class="cap hijau">Siap ditutup</span>'}</span><span class="redup">${esc([...new Set(x.rincian.map(r => r.item))].join(', '))}</span></button>`).join('') || '<p class="redup">Belum ada batch.</p>'}</div>`;
}
function layarBatch() {
  const b = (data().batch || []).find(x => x.no_batch === tampilan.id); if (!b) return buka('beranda');
  $('layar').innerHTML = `<button class="tautan" data-aksi="beranda">‹ Daftar batch</button><h1>${esc(b.no_batch)}</h1>${b.rincian.map(r => `<div class="kartu" style="margin-top:10px"><span class="atas"><b>${esc(r.item)}</b><span class="cap ${r.status === 'SELESAI' ? 'hijau' : r.status === 'BERJALAN' ? '' : 'kuning'}">${{ SELESAI: 'Selesai', BERJALAN: 'Berjalan', HASIL_BELUM: 'Hasil belum diisi' }[r.status]}</span></span>
    <span class="redup">${esc(r.mesin)} · Shift ${r.shift}, ${tanggalPendek(r.tanggal)} · ${esc(r.operator)}</span>
    <div class="angka" style="margin-bottom:0"><div><small>Hasil (${esc(r.satuan)})</small><b>${r.total == null ? '-' : angka(r.total)}</b></div><div><small>Reject (Pcs)</small><b>${angka(r.reject)}</b></div><div><small>Reproses (Kg)</small><b>${angka(r.reproses)}</b></div></div>
    ${r.menit != null ? `<p class="redup" style="margin-top:8px">Waktu kerja ${Math.floor(r.menit / 60)} jam ${r.menit % 60} menit</p>` : ''}
    ${r.selisih > BATAS_SELISIH ? `<div class="catatan" style="margin-bottom:0">Selisih dengan catatan per jam ${String(r.selisih).replace('.', ',')}%${r.catatan_selisih ? ': ' + esc(r.catatan_selisih) : ''}</div>` : ''}</div>`).join('')}
    <button class="tombol bahaya" style="margin-top:20px" data-aksi="tutup-batch">Tutup batch ini</button>`;
}
function tutupBatch() {
  const b = data().batch.find(x => x.no_batch === tampilan.id);
  const mutu = b.mutu ? `Ruahan batch ini BELUM RELEASE QC (${b.mutu.toLowerCase()}) dan tidak bisa dipakai lagi setelah ditutup. ` : '';
  const awas = mutu + (b.berjalan ? `${b.berjalan} pekerjaan MASIH BERJALAN dan tidak bisa diisi lagi. ` : b.hasil_belum ? `${b.hasil_belum} pekerjaan belum diisi hasilnya. ` : '');
  if (!confirm(`${awas}Setelah ditutup, data batch ${b.no_batch} tidak bisa diubah. Tutup batch?`)) return;
  catat('tutup_batch', { no_batch: b.no_batch, paksa: b.berjalan > 0 || !!b.mutu }); buka('beranda');
}

// ---------- Lembar dari bawah layar dan pencarian ----------
let pencarian = null;
function lembar(html) { $('lapisan').innerHTML = `<div class="lembar" role="dialog" aria-modal="true">${html}</div>`; $('lapisan').hidden = false; }
function tutupLembar() { $('lapisan').hidden = true; $('lapisan').innerHTML = ''; pencarian = null; }
function cariDaftar(judul, daftar, selesai, manual) {
  lembar(`<h3>${esc(judul)}</h3><input id="cari" placeholder="Ketik untuk mencari" autocomplete="off"><div class="daftar" id="hasil-cari"></div>${manual ? '<button class="tombol" data-aksi="pakai-manual">Pakai no batch yang diketik</button>' : ''}<button class="tombol" data-aksi="tutup">Kembali</button>`);
  pencarian = { daftar, selesai, manual }; gambarCari();
}
function gambarCari() {
  const kata = $('cari').value.toLowerCase().split(/\s+/).filter(Boolean), cocok = pencarian.daftar.filter(x => kata.every(k => (x.nama + ' ' + (x.ket || '')).toLowerCase().includes(k)));
  $('hasil-cari').innerHTML = cocok.slice(0, 60).map(x => `<button data-aksi="pilih-hasil" data-id="${esc(x.id)}">${esc(x.nama)}${x.ket ? `<br><span class="redup">${esc(x.ket)}</span>` : ''}</button>`).join('') + (cocok.length > 60 ? '<p class="redup" style="padding:10px 0">Ketik lebih lengkap untuk mempersempit.</p>' : cocok.length ? '' : '<p class="redup" style="padding:10px 0">Tidak ditemukan.</p>');
}
function tambahPalette(itemId) {
  const diSesi = tampilan.nama === 'sesi'; if (!diSesi) ambilFormMulai();
  const d = data(), sendiri = (d.sesi || []).filter(s => s.item_id === itemId && mesin(s.mesin_id).proses !== 'Mixing').map(s => ({ no_batch: s.no_batch, tanggal: s.mulai })), unik = new Map();
  [...(d.batch_isi || []).filter(b => b.item_id === itemId), ...sendiri].forEach(b => { if (!unik.has(b.no_batch)) unik.set(b.no_batch, { id: b.no_batch, nama: b.no_batch, ket: 'Dibuat ' + tanggalPendek(wib(b.tanggal)) }); });
  cariDaftar('Batch ' + item(itemId).nama, [...unik.values()], no => {
    no = rapiBatch(no); if (!no) return beriTahu('Ketik no batch di kolom pencarian.');
    const p = { id: uuid(), item_id: itemId, no_batch: no };
    if (diSesi) catat('pakai', { ...p, sesi_id: tampilan.id, waktu: new Date().toISOString() });
    else if (!form.pakai.some(x => x.item_id === itemId && x.no_batch === no)) form.pakai.push(p);
    tutupLembar(); gambar();
  }, true);
}
const NAMA_AKSI = { mulai: 'Mulai pekerjaan', log: 'Catatan per jam', ubah_log: 'Ubah catatan', hapus_log: 'Hapus catatan', hasil: 'Hasil akhir', ubah_sesi: 'Ubah data', batal_sesi: 'Batalkan pekerjaan', pakai: 'Batch palette', hapus_pakai: 'Hapus batch palette', qc: 'Pemeriksaan QC', tutup_batch: 'Tutup batch', uji_mulai: 'Mulai uji ruahan', uji_isi: 'Hasil uji ruahan', uji_ajukan: 'Ajukan keputusan', uji_putus: 'Persetujuan release' };
function ringkasIsian(o) {
  const s = o.data.sesi_id && [...milikSaya().filter(x => x.aksi === 'mulai' && x.data.sesi_id === o.data.sesi_id).map(x => x.data), ...(dataServer.sesi || []).filter(x => x.id === o.data.sesi_id)][0];
  const ru = o.data.uji_id && (dataServer.ruahan || []).find(v => v.id === o.data.batch_id || (v.uji || []).some(u => u.id === o.data.uji_id));
  return [o.data.no_batch || (s && s.no_batch) || (ru && ru.no_batch), KELOMPOK[o.data.kelompok], o.data.waktu && jam(o.data.waktu), o.data.output != null && 'output ' + angka(o.data.output), o.data.total != null && 'total ' + angka(o.data.total)].filter(Boolean).join(' · ');
}
function lembarGagal() {
  const g = milikSaya().filter(o => o.galat); if (!g.length) return tutupLembar();
  lembar(`<h3>Isian yang ditolak</h3><p class="redup">Isian lain pada pekerjaan yang sama ikut menunggu sampai ini dibereskan.</p>${g.map(o => `<div class="kartu" style="margin-top:10px"><b>${NAMA_AKSI[o.aksi]}</b><br><span class="redup">${esc(ringkasIsian(o))}</span><div class="catatan">${esc(o.galat)}</div><div class="baris"><button class="tombol" data-aksi="ulang-kirim" data-id="${esc(o.id)}">Coba lagi</button><button class="tombol bahaya" data-aksi="buang-kiriman" data-id="${esc(o.id)}">Buang</button></div></div>`).join('')}<button class="tombol" data-aksi="tutup">Kembali</button>`);
}

// ---------- Semua tombol ----------
const AKSI = {
  masuk, keluar, 'masuk-lagi': () => { akun = null; localStorage.removeItem('v4_akun'); tutupLembar(); gambar(); },
  kirim: kirimAntrean, 'lihat-gagal': lembarGagal, tutup: tutupLembar, beranda: () => buka('beranda'), 'lihat-semua': () => buka('beranda', { semua: true }),
  'muat-ulang': async () => { await muatMaster(); gambar(); }, 'mulai-baru': mulaiBaru, 'buka-sesi': id => buka('sesi', { id }), 'kembali-sesi': id => buka('sesi', { id }),
  'set-proses': id => { ambilFormMulai(); if (form.proses !== id) { form.proses = id; form.mesin_id = null; if (form.item_id && !itemUntuk(id).some(i => i.id === form.item_id)) { form.item_id = null; form.pakai = []; } if (!form.item_id) form.subbrand = sbAwal(id); } gambar(); },
  'set-shift': id => { ambilFormMulai(); form.shift = Number(id); gambar(); },
  'pilih-mesin': () => { ambilFormMulai(); cariDaftar('Pilih mesin', master.mesin.filter(m => m.proses === form.proses).map(m => ({ id: m.id, nama: `${m.nama} - ${m.nomor}` })), id => { form.mesin_id = Number(id); tutupLembar(); gambar(); }); },
  'pilih-subbrand': () => {
    ambilFormMulai(); const jumlah = new Map(); itemUntuk(form.proses).forEach(i => jumlah.set(sbDari(i), (jumlah.get(sbDari(i)) || 0) + 1));
    cariDaftar('Pilih subbrand', [...jumlah].sort((a, b) => a[0].localeCompare(b[0])).map(([n, j]) => ({ id: n, nama: n, ket: j + ' varian' })), n => {
      if (form.subbrand !== n) { const isi = itemUntuk(form.proses).filter(i => sbDari(i) === n); form.subbrand = n; form.item_id = isi.length === 1 ? isi[0].id : null; form.pakai = []; }
      tutupLembar(); gambar();
    });
  },
  'pilih-item': () => { ambilFormMulai(); cariDaftar('Pilih varian', itemUntuk(form.proses).filter(i => sbDari(i) === form.subbrand).map(i => ({ id: i.id, nama: i.nama, ket: LABEL_JENIS[i.jenis] })), id => { if (form.item_id !== id) form.pakai = []; form.item_id = id; tutupLembar(); gambar(); }); },
  'pilih-hasil': id => pencarian.selesai(id), 'pakai-manual': () => pencarian.selesai($('cari').value), 'simpan-mulai': simpanMulai, 'tambah-palette': tambahPalette,
  'hapus-palette': id => { if (tampilan.nama === 'sesi') { if (!confirm('Hapus batch palette ini?')) return; catat('hapus_pakai', { id, sesi_id: tampilan.id }); } else { ambilFormMulai(); form.pakai = form.pakai.filter(p => p.id !== id); } gambar(); },
  'isi-log': id => lembarLog(id), 'ubah-log': id => { const l = cariSesi(tampilan.id).log.find(x => x.id === id); lembarLog(l.status, l); }, 'simpan-log': (id, el) => simpanLog(id, el.dataset.log),
  'hapus-log': id => { if (!confirm('Hapus catatan ini?')) return; catat('hapus_log', { sesi_id: tampilan.id, log_id: id }); tutupLembar(); gambar(); },
  'isi-hasil': () => bukaHasil(tampilan.id), 'simpan-hasil': simpanHasil, 'ubah-sesi': () => ubahSesi(cariSesi(tampilan.id)),
  'batal-sesi': () => { if (!confirm('Batalkan pekerjaan ini? Semua catatannya tidak dihitung.')) return; catat('batal_sesi', { sesi_id: tampilan.id }); buka('beranda'); },
  'buka-qc': id => lembarQC(id), 'ubah-qc': id => lembarQC(form.sesi_id, id), 'simpan-qc': simpanQC,
  'set-qc': (id, el) => { form.status = id; [...el.parentNode.children].forEach(b => b.classList.toggle('aktif', b === el)); },
  'tab-qc': id => buka('beranda', { tab: id }), 'buka-uji': id => buka('uji', { id }),
  'mulai-uji': () => { catat('uji_mulai', { uji_id: uuid(), batch_id: tampilan.id, waktu: new Date().toISOString() }); gambar(); },
  'isi-uji': lembarHasilUji, 'simpan-uji': simpanUji, 'ajukan-uji': lembarAjukan, 'kirim-ajuan': kirimAjuan,
  'pilih-keping': (id, el) => { [...el.parentNode.children].forEach(b => b.classList.toggle('aktif', b === el)); if (el.parentNode.id === 'u-usulan') $('u-blok-tujuan').hidden = id !== 'RELEASE'; },
  'setujui-uji': () => { const u = ujiAkhir(cariRuahan(tampilan.id)); if (confirm(`Setujui ${USULAN[u.usulan]} untuk ruahan ini?`)) putusUji('SETUJU', ''); },
  'kembalikan-uji': () => lembar('<h3>Kembalikan ke QC</h3><label for="u-catatan">Alasan</label><textarea id="u-catatan"></textarea><button class="tombol utama" data-aksi="kirim-kembali">Kembalikan</button><button class="tombol" data-aksi="tutup">Kembali</button>'),
  'kirim-kembali': () => { const c = $('u-catatan').value.trim(); if (!c) return beriTahu('Tulis alasannya.'); putusUji('KEMBALIKAN', c); },
  'buka-batch': id => buka('batch', { id }), 'tutup-batch': tutupBatch,
  'ulang-kirim': id => { const o = antrean.find(x => x.id === id); delete o.galat; simpanAntrean(); tutupLembar(); kirimAntrean(); },
  'buang-kiriman': id => {
    const o = antrean.find(x => x.id === id), ikut = ['mulai', 'uji_mulai'].includes(o.aksi) ? milikSaya().filter(x => kunciIsian(x) === kunciIsian(o)) : [o];
    if (!confirm(ikut.length > 1 ? `Buang ${o.aksi === 'mulai' ? 'pekerjaan' : 'uji'} ini beserta ${ikut.length - 1} isian di dalamnya?` : 'Buang isian ini?')) return;
    antrean = antrean.filter(x => !ikut.includes(x)); simpanAntrean(); tutupLembar(); gambar(); kirimAntrean();
  }
};
document.addEventListener('click', e => {
  if (e.target === $('lapisan')) return tutupLembar();
  const el = e.target.closest('[data-aksi]'); if (el && AKSI[el.dataset.aksi]) AKSI[el.dataset.aksi](el.dataset.id, el);
});
document.addEventListener('input', e => {
  if (e.target.id === 'cari') gambarCari(); else if (e.target.id === 'h-total') cekSelisih();
  else if (e.target.id === 'no-batch' || e.target.id === 'no-ruahan') cekRuahan();
  else if (e.target.id === 'cari-qc') { tampilan.cari = e.target.value; gambarDaftarQC(data(), e.target.value.toLowerCase()); }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'pin') masuk(); if (e.key === 'Escape' && !$('lapisan').hidden) tutupLembar(); });

// ---------- Jalan ----------
window.addEventListener('online', kirimAntrean);
// Bila V4 terbuka di dua tab, antrean disamakan supaya isian tidak saling menimpa.
window.addEventListener('storage', e => { if (e.key === 'v4_antrean') { antrean = baca('v4_antrean', []); gambarStatus(); } if (e.key === 'v4_akun' && !e.newValue !== !akun) location.reload(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && akun) kirimAntrean().then(segarkan); });
setInterval(() => { if (!akun || document.hidden) return; if (milikSaya().some(o => !o.galat)) kirimAntrean(); else gambarBilaAman(); }, 30000);
setInterval(() => { if (akun && !document.hidden) segarkan(); }, 180000);

if (!KONFIG.SUPABASE_URL || !KONFIG.SUPABASE_KEY) {
  $('kepala').innerHTML = '<div><b>Shopfloor V4</b></div>';
  $('layar').innerHTML = '<h1>V4 belum aktif</h1><p class="redup" style="margin:10px 0 20px">Alamat Supabase belum diisi di js/config.js.</p><a class="tombol" style="text-decoration:none;color:inherit" href="index.html">Buka form V3</a>';
} else {
  gambar();
  if (akun) muatMaster().then(() => { gambarBilaAman(); return kirimAntrean(); }).then(segarkan);
}
})();
