// =========================================================================
// 🔗 SILAKAN TEMPEL URL WEB APP APPS SCRIPT BERAKHIRAN /exec DI SINI
// =========================================================================
const WEB_APP_URL = "https://script.google.com/macros/s/AKfycbzcfVJRdI75U-64wMcxeqzxfxiyHDFKUvaFkMu2eVJFzrA-8kCyAxMOk6LtbJou1S4dsw/exec";

// Pindah ke V4 bila HP ini sedang login di V4.
const V4_AKTIF = !!(window.SHOPFLOOR_CONFIG && window.SHOPFLOOR_CONFIG.SUPABASE_URL && window.SHOPFLOOR_CONFIG.SUPABASE_KEY);
if (V4_AKTIF && localStorage.getItem('v4_akun')) location.replace('v4.html');

// Supaya nama batch/mesin yang berisi tanda < atau " tidak merusak tampilan.
function esc(teks) {
  return String(teks == null ? "" : teks).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let userActive = { nama: "", role: "" };
let selectedMeta = { batch: "", subbrand: "", mesin: "", noMesin: "", statusSICAktif: "", statusQCAktif: "AWAL", statusMaintAktif: "MULAI" };

function hitungTotalWaktuOperasional(jamMulai, jamSelesai) {
  if(!jamMulai || !jamSelesai) return "—";
  const [h1, m1] = jamMulai.split(':').map(Number);
  const [h2, m2] = jamSelesai.split(':').map(Number);
  let t1 = (h1 * 60) + m1, t2 = (h2 * 60) + m2;
  if (t2 < t1) t2 += 24 * 60;
  let diff = t2 - t1;
  return `${Math.floor(diff / 60)} Jam ${diff % 60} Menit`;
}

function cekPINPanjangKarakter() {
  const pinVal = document.getElementById('input-pin').value;
  if(pinVal.length === 4) {
    document.getElementById('input-pin').blur();
    verifikasiPINKeBackend();
  }
}

// =========================================================================
// 🔓 SAKELAR AKTIVASI PIN TRIAL (HARDCODED CONTROL)
// =========================================================================
// SAKELAR UTAMA: Ubah menjadi false untuk MENGUNCI, ubah menjadi true jika ingin MENGAKTIFKAN KEMBALI
const APAPUN_PIN_TRIAL_AKTIF = false; 

// Daftar PIN trial/demo sesuai data di Google Sheets Anda
const DAFTAR_PIN_TRIAL_HARDCODED = ["0011", "4455", "5566", "7788"];


// =========================================================================
// 🔐 1. VERIFIKASI PIN & INPUT VALIDATION (WITH HARDCODED TRIAL LOCK)
// =========================================================================
function verifikasiPINKeBackend() {
  const pin = document.getElementById('input-pin').value.trim();
  if(pin.length < 4) return;

  // 🚀 KUNCI PERBAIKAN: Proteksi Hardcoded PIN Trial
  if (DAFTAR_PIN_TRIAL_HARDCODED.includes(pin) && !APAPUN_PIN_TRIAL_AKTIF) {
    alert("❌ Akses Ditolak! PIN Trial/Demo ini telah dinonaktifkan secara permanen. Silakan gunakan PIN resmi pribadi Anda untuk masuk.");
    document.getElementById('input-pin').value = "";
    return; // Blokir paksa di sini, jangan biarkan sistem memproses fetch ke server
  }

  document.getElementById('btn-login-submit').style.display = 'none';
  document.getElementById('txt-login-loading').style.display = 'block';

  fetch(`${WEB_APP_URL}?action=login&pin=${pin}`)
    .then(res => res.json())
    .then(data => {
      if (data.success) {
        // Langsung suntik nama ter-update dari server ke objek aktif
        userActive.nama = data.nama;
        
        // Langsung paksa timpa localStorage dengan nama terbaru dari server
        localStorage.setItem('ss_nama', data.nama);
        
        if (data.role === 'SIC' || data.role === 'OEE') {
          document.getElementById('sec-login').style.display = 'none';
          document.getElementById('sec-role-selector').style.display = 'block';
          
          document.getElementById('btn-login-submit').style.display = 'block';
          document.getElementById('txt-login-loading').style.display = 'none';
          document.getElementById('input-pin').value = "";
        } else {
          userActive.role = data.role;
          localStorage.setItem('ss_role', userActive.role);
          muatMasterDropdownDariServer();
        }
      } else {
        alert("❌ PIN Karyawan Tidak Terdaftar di DB_KARYAWAN!");
        document.getElementById('input-pin').value = "";
        document.getElementById('btn-login-submit').style.display = 'block';
        document.getElementById('txt-login-loading').style.display = 'none';
      }
    })
    .catch(err => {
      alert("⚠️ Hambatan jaringan server Sheets.");
      document.getElementById('btn-login-submit').style.display = 'block';
      document.getElementById('txt-login-loading').style.display = 'none';
    });
}

function pilihAksesRoleKerja(roleTerpilih) {
  userActive.role = roleTerpilih;
  localStorage.setItem('ss_nama', userActive.nama);
  localStorage.setItem('ss_role', userActive.role);
  document.getElementById('sec-role-selector').style.display = 'none';
  muatMasterDropdownDariServer();
}
function logoutAplikasi() { 
  localStorage.removeItem('ss_nama'); 
  localStorage.removeItem('ss_role'); 
  location.reload(); 
}

window.onload = function() {
  bersihkanLogLama();
  if (V4_AKTIF) document.getElementById('link-v4').style.display = 'block';
  const sNama = localStorage.getItem('ss_nama');
  const sRole = localStorage.getItem('ss_role');
  if(sNama && sRole) { userActive.nama = sNama; userActive.role = sRole; muatMasterDropdownDariServer(); }
}

function muatMasterDropdownDariServer() {
  document.getElementById('sec-login').style.display = 'none';
  document.getElementById('sec-filter').style.display = 'block';
  document.getElementById('btn-logout').style.display = 'block';
  document.getElementById('txt-app-title').innerText = `${userActive.nama} — TIM ${userActive.role}`;
  
  document.getElementById('select-batch').value = "";
  document.getElementById('select-subbrand').value = "";
  document.getElementById('select-mesin').value = "";
  document.getElementById('select-no-mesin').value = "";

  renderHistoryTable();

  fetch(`${WEB_APP_URL}?action=get_master_data&role=${userActive.role}`)
    .then(res => res.json())
    .then(data => {
      document.getElementById('list-batch-aktif').innerHTML = data.batch_list.map(b => `<option value="${esc(b)}"></option>`).join('');

      if (userActive.role === 'SPV') {
        document.getElementById('txt-app-subtitle').innerText = "Menu Otoritas Penutupan (Close Out) Batch Selesai.";
        document.getElementById('block-staff-filter-options').style.display = 'none';
        document.getElementById('btn-gate-universal').style.display = 'none';
        document.getElementById('gate-sic').style.display = 'none';
        document.getElementById('block-spv-resume-view').style.display = 'block';
        document.getElementById('btn-gate-spv-close').style.display = 'block';
      } else {
        document.getElementById('txt-app-subtitle').innerText = "Lengkapi metadata monitoring di bawah.";
        document.getElementById('block-staff-filter-options').style.display = 'block';
        document.getElementById('block-spv-resume-view').style.display = 'none';
        document.getElementById('btn-gate-spv-close').style.display = 'none';

        document.getElementById('list-subbrand-aktif').innerHTML = data.subbrand_list.map(s => `<option value="${esc(s)}"></option>`).join('');
        
        const uniqueMesinList = [...new Set(data.mesin_list[userActive.role])];
        document.getElementById('list-mesin-universal').innerHTML = uniqueMesinList.map(m => `<option value="${esc(m)}"></option>`).join('');
        
        document.getElementById('block-mixing-generator').style.display = (userActive.role === 'SIC') ? 'block' : 'none';
        document.getElementById('block-oee-extra-filter').style.display = (userActive.role === 'OEE') ? 'block' : 'none';
        
        if(userActive.role === 'OEE') {
          document.getElementById('oee-spv').innerHTML = data.spv_list.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('');
          document.getElementById('oee-area').innerHTML = data.area_list.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
          document.getElementById('list-varian-oee').innerHTML = data.varian_list.map(v => `<option value="${esc(v)}"></option>`).join('');
          document.getElementById('oee-varian').value = ""; 
        }

        if(userActive.role === 'MAINTENANCE') {
          document.getElementById('block-brand-and-machine-selectors').style.display = 'none';
          document.getElementById('list-mesin-maintenance').innerHTML = uniqueMesinList.map(m => `<option value="${esc(m)}"></option>`).join('');
        } else {
          document.getElementById('block-brand-and-machine-selectors').style.display = 'block';
        }

        if(userActive.role === 'SIC') {
          document.getElementById('gate-sic').style.display = 'block';
          document.getElementById('btn-gate-universal').style.display = 'none';
        } else {
          document.getElementById('gate-sic').style.display = 'none';
          document.getElementById('btn-gate-universal').style.display = 'block';
        }
        evaluasiKondisiTampilanUniversal();
      }
    })
    .catch(err => {
      alert("⚠️ Gagal memuat data master dari server.");
    });
}

function evaluasiKondisiTampilanUniversal() {
  if(userActive.role === 'SPV') { triggerFetchResumeSPVServer(); return; }

  const batchTerpilih = document.getElementById('select-batch').value.trim();
  const mesinTerpilih = document.getElementById('select-mesin').value.trim();

  const isEyeshadow = batchTerpilih.toUpperCase().startsWith("ES");
  const isMesinPress = mesinTerpilih.toLowerCase().includes("press");

  if (isEyeshadow && isMesinPress && userActive.role !== 'MAINTENANCE') {
    document.getElementById('block-conditional-eyeshadow-kit').style.display = 'block';
    kalkulasiLivePreviewSplitBatch();
  } else {
    document.getElementById('block-conditional-eyeshadow-kit').style.display = 'none';
  }
}

function kalkulasiLivePreviewSplitBatch() {
  const batchAsli = document.getElementById('select-batch').value.trim();
  const digitKit = document.getElementById('input-eyeshadow-kit-digit').value.trim();
  const lblPreview = document.getElementById('lbl-preview-split-batch');
  lblPreview.innerText = digitKit ? `${batchAsli}${digitKit}` : "—";
}

function generateBatchBaru() {
  const bBaru = document.getElementById('input-batch-baru').value.trim().toUpperCase();
  if(!bBaru) return;
  
  const dl = document.getElementById('list-batch-aktif');
  dl.innerHTML = `<option value="${esc(bBaru)}"></option>` + dl.innerHTML;
  document.getElementById('select-batch').value = bBaru;
  document.getElementById('input-batch-baru').value = "";
  evaluasiKondisiTampilanUniversal();
  alert(`✓ Batch hulu ${bBaru} siap digunakan di baris pengisian.`);
}

function triggerFetchResumeSPVServer() {
  if (userActive.role !== 'SPV') return;
  const batchTerpilih = document.getElementById('select-batch').value.trim();
  if(!batchTerpilih) return;

  document.getElementById('res-tgl').innerText = "Memuat...";
  document.getElementById('res-output').innerText = "Memuat...";

  fetch(`${WEB_APP_URL}?action=get_batch_resume&batch=${batchTerpilih}`)
    .then(res => res.json())
    .then(data => {
      document.getElementById('res-tgl').innerText = data.tanggal_mulai || "—";
      document.getElementById('res-varian').innerText = data.varian || "—";
      document.getElementById('res-output').innerText = `${data.total_output || 0} Pcs`;
      document.getElementById('res-reject').innerText = `${data.total_reject || 0} Pcs`;
      document.getElementById('res-repro').innerText = `${data.total_reproses || 0} Kg`;
      document.getElementById('res-waktu-kerja').innerText = data.jam_mulai || "—"; 
    });
}

function setMaintenanceStatus(statusMaint) {
  selectedMeta.statusMaintAktif = statusMaint;
  document.getElementById('btn-maint-mulai').className = 'toggle-btn' + (statusMaint === 'MULAI' ? ' active' : '');
  document.getElementById('btn-maint-selesai').className = 'toggle-btn' + (statusMaint === 'SELESAI' ? ' active' : '');
  document.getElementById('block-maint-conditional-selesai').style.display = (statusMaint === 'SELESAI') ? 'block' : 'none';
}

function setQCStatus(statusQc) {
  selectedMeta.statusQCAktif = statusQc;
  document.getElementById('btn-qc-status-awal').className = 'toggle-btn' + (statusQc === 'AWAL' ? ' active' : '');
  document.getElementById('btn-qc-status-akhir').className = 'toggle-btn' + (statusQc === 'AKHIR' ? ' active' : '');
}

function bukaFormDenganStatus(statusClick) {
  selectedMeta.batch = document.getElementById('select-batch').value.trim();
  selectedMeta.subbrand = userActive.role !== 'SPV' ? document.getElementById('select-subbrand').value.trim() : "—";
  selectedMeta.mesin = userActive.role !== 'SPV' ? document.getElementById('select-mesin').value.trim() : "—";
  selectedMeta.noMesin = (userActive.role !== 'SPV' && userActive.role !== 'MAINTENANCE') ? document.getElementById('select-no-mesin').value.trim() : "—";
  selectedMeta.statusSICAktif = statusClick;

  if(!selectedMeta.batch) { alert("⚠️ Kolom Nomor Batch wajib diisi!"); return; }
  if(userActive.role !== 'SPV' && userActive.role !== 'MAINTENANCE') {
    if(!selectedMeta.subbrand || !selectedMeta.mesin || !selectedMeta.noMesin) { alert("⚠️ Mohon lengkapi Subbrand, Nama Mesin, dan Nomor Line!"); return; }
  }

  if (userActive.role === 'SIC' && (statusClick === 'ISTIRAHAT' || statusClick === 'SANITASI')) {
    if (confirm(`Setor status istirahat/sanitasi untuk mesin jam ini?`)) {
      let batchKirim = selectedMeta.batch;
      const digitKit = document.getElementById('input-eyeshadow-kit-digit').value.trim();
      if (batchKirim.toUpperCase().startsWith("ES") && selectedMeta.mesin.toLowerCase().includes("press") && digitKit) {
        batchKirim = `${selectedMeta.batch}${digitKit}`;
      }
      let payload = { action: "submit_form", timestamp: new Date().toLocaleString("id-ID"), operator: userActive.nama, role: userActive.role, metadata: { batch: batchKirim, subbrand: selectedMeta.subbrand, mesin: selectedMeta.mesin, noMesin: selectedMeta.noMesin, statusSICAktif: statusClick }, form_data: { output_pcs: "0", alasan_khusus: `Status Non-Produksi: ${statusClick}` } };
      
      postDataKeServer(payload, () => {
        catatKeHistoryLogLokal(batchKirim, selectedMeta.mesin, selectedMeta.noMesin, statusClick, "0", "-");
        alert("✓ Status Berhasil Disetor!");
      });
    }
    return; 
  }

  document.getElementById('sec-filter').style.display = 'none';
  document.getElementById('sec-form').style.display = 'block';
  document.getElementById('form-sic').style.display = 'none';
  document.getElementById('form-qc').style.display = 'none';
  document.getElementById('form-oee').style.display = 'none';
  document.getElementById('form-maintenance').style.display = 'none';

  if(userActive.role === 'SIC') {
    document.getElementById('form-sic').style.display = 'block';
    document.getElementById('txt-status-sic-badge').innerText = `Status Pengisian: ${statusClick}`;
  } else if(userActive.role === 'QC') {
    document.getElementById('form-qc').style.display = 'block';
  } else if(userActive.role === 'OEE') {
    document.getElementById('form-oee').style.display = 'block';
  } else if(userActive.role === 'MAINTENANCE') {
    document.getElementById('form-maintenance').style.display = 'block';
    setMaintenanceStatus('MULAI'); 
  }
}

// =========================================================================
// 🔀 2. FUNGSI BACK NAVIGASI (KEMBALI KE MENU UTAMA / PILIHAN FORM)
// =========================================================================
function kembaliKeFilter() {
  document.getElementById('sec-form').style.display = 'none';
  
  if (userActive.role === 'SIC' || userActive.role === 'OEE') {
    document.getElementById('sec-filter').style.display = 'none';
    document.getElementById('sec-role-selector').style.display = 'block';
    userActive.role = "";
    localStorage.removeItem('ss_role');
  } else {
    document.getElementById('sec-filter').style.display = 'block';
  }
}

// =========================================================================
// 🚀 4. FUNGSI SUBMIT FORM UTAMA (DENGAN PUTAR BALIK ELEMEN AUTOMATIC)
// =========================================================================
function kirimDataKeSpreadsheetServer() {
  let labelStatusLog = "NORMAL";
  let valOut = "0", infoLogStr = "-";
  
  let finalBatchNumber = selectedMeta.batch;
  const digitKit = document.getElementById('input-eyeshadow-kit-digit').value.trim();
  const isEyeshadow = selectedMeta.batch.toUpperCase().startsWith("ES");
  const isMesinPress = selectedMeta.mesin.toLowerCase().includes("press");

  if (isEyeshadow && isMesinPress && digitKit && userActive.role !== 'MAINTENANCE') {
    finalBatchNumber = `${selectedMeta.batch}${digitKit}`;
  }

  let payload = { action: "submit_form", timestamp: new Date().toLocaleString("id-ID"), operator: userActive.nama, role: userActive.role, metadata: { batch: finalBatchNumber, subbrand: selectedMeta.subbrand, mesin: selectedMeta.mesin, noMesin: selectedMeta.noMesin, statusSICAktif: selectedMeta.statusSICAktif }, form_data: {} };
  // Tanpa ini kolom status di LOG_DOWNTIME tidak pernah terisi.
  if (userActive.role === 'MAINTENANCE') payload.metadata.statusMaintAktif = selectedMeta.statusMaintAktif;

  if(userActive.role === 'SIC') {
    valOut = document.getElementById('sic-output').value || "0";
    payload.form_data = { output_pcs: valOut, alasan_khusus: document.getElementById('sic-alasan').value };
    labelStatusLog = selectedMeta.statusSICAktif;
  } else if(userActive.role === 'QC') {
    const rjc = document.getElementById('qc-reject').value || "0";
    const rpr = document.getElementById('qc-repro').value || "0";
    payload.form_data = { status_monitoring: selectedMeta.statusQCAktif, reject_pcs: rjc, repro_kg: rpr, alasan_reject_repro: document.getElementById('qc-alasan').value };
    labelStatusLog = selectedMeta.statusQCAktif;
  } else if(userActive.role === 'OEE') {
    valOut = document.getElementById('oee-capaian').value || "0";
    
    const jmMulai = document.getElementById('oee-jam-mulai').value;
    const jmSelesai = document.getElementById('oee-jam-selesai').value;
    const istirahat = Number(document.getElementById('oee-istirahat').value || 0);
    
    let durasiMenitBersih = 0;
    if (jmMulai && jmSelesai) {
      let [h1, m1] = jmMulai.split(':').map(Number);
      let [h2, m2] = jmSelesai.split(':').map(Number);
      let t1 = (h1 * 60) + m1, t2 = (h2 * 60) + m2;
      if (t2 < t1) t2 += 24 * 60;
      durasiMenitBersih = (t2 - t1) - istirahat;
      if(durasiMenitBersih < 0) durasiMenitBersih = 0;
    }

    payload.form_data = { 
      spv: document.getElementById('oee-spv').value,
      tanggal: document.getElementById('oee-tanggal').value,
      area: document.getElementById('oee-area').value,
      varian: document.getElementById('oee-varian').value,
      jam_mulai: jmMulai,
      jam_selesai: jmSelesai,
      istirahat_menit: istirahat.toString(),
      capaian_pcs: valOut,
      mp_orang: document.getElementById('oee-mp').value || "0",
      kemas_rusak: document.getElementById('oee-rusak').value || "0",
      alasan_rusak: document.getElementById('oee-alasan-rusak').value,
      durasi_bersih_menit: durasiMenitBersih.toString(),
      mesin: selectedMeta.mesin, 
      no_mesin: selectedMeta.noMesin 
    };
    labelStatusLog = "REKAP SHIFT";
  } else if(userActive.role === 'MAINTENANCE') {
    selectedMeta.mesin = document.getElementById('maint-search-mesin').value.trim() || "Mesin-Unspecified";
    selectedMeta.noMesin = document.getElementById('maint-input-no-mesin').value.trim() || "No-ID";
    
    payload.metadata.mesin = selectedMeta.mesin;
    payload.metadata.noMesin = selectedMeta.noMesin;
    
    const jenisKerusakan = document.getElementById('maint-jenis-rusak').value;
    const hasilKerja = selectedMeta.statusMaintAktif === 'SELESAI' ? document.getElementById('maint-hasil').value : "Mulai Perbaikan";
    
    payload.form_data = { jenis_kerusakan: jenisKerusakan, hasil_pengerjaan: hasilKerja, rekomendasi_solusi: document.getElementById('maint-rekomendasi').value };
    
    labelStatusLog = selectedMeta.statusMaintAktif;
    infoLogStr = `[${hasilKerja}] ${jenisKerusakan}`;
  }

  postDataKeServer(payload, () => {
    catatKeHistoryLogLokal(finalBatchNumber, selectedMeta.mesin, selectedMeta.noMesin, labelStatusLog, valOut, infoLogStr);
    alert("🚀 Sukses! Data berhasil dikirim ke Google Sheets.");
    
    // Kosongkan isian agar angka lama tidak ikut terkirim di laporan berikutnya.
    ['sic-output', 'sic-alasan', 'qc-alasan', 'oee-jam-mulai', 'oee-jam-selesai', 'oee-istirahat', 'oee-capaian',
     'oee-mp', 'oee-rusak', 'oee-alasan-rusak', 'oee-varian'].forEach(id => { document.getElementById(id).value = ""; });
    document.getElementById('qc-reject').value = "";
    document.getElementById('qc-repro').value = "";
    document.getElementById('maint-search-mesin').value = "";
    document.getElementById('maint-input-no-mesin').value = "";
    document.getElementById('maint-jenis-rusak').value = "";
    document.getElementById('maint-rekomendasi').value = "";
    document.getElementById('input-eyeshadow-kit-digit').value = "";
    
    document.getElementById('sec-form').style.display = 'none';
    
    if (userActive.role === 'SIC' || userActive.role === 'OEE') {
      document.getElementById('sec-filter').style.display = 'none';
      document.getElementById('sec-role-selector').style.display = 'block';
      userActive.role = "";
      localStorage.removeItem('ss_role');
    } else {
      document.getElementById('sec-filter').style.display = 'block';
      muatMasterDropdownDariServer();
    }
  });
}

function eksekusiLockCloseOutSPVServer() {
  const batchTarget = document.getElementById('select-batch').value.trim();
  if (!batchTarget || batchTarget === "") return;
  
  if (confirm(`⚠️ LOCK CLOSE OUT BATCH:\nApakah Anda yakin rekap performa batch ${batchTarget} sudah benar?\nSetelah dikunci, batch ini akan hilang dari seluruh sistem.`)) {
    let payload = { action: "close_out_batch", timestamp: new Date().toLocaleString("id-ID"), operator: userActive.nama, role: userActive.role, batch: batchTarget };
    
    postDataKeServer(payload, () => {
      catatKeHistoryLogLokal(batchTarget, "ALL PROCESS", "FINAL CLOSE", "CLOSED", "0", "Locked");
      alert(`🔒 Sukses! Batch ${batchTarget} resmi ditutup.`);
      muatMasterDropdownDariServer();
    });
  }
}

// Data dikirim sebagai teks biasa supaya balasan server bisa dibaca. Sebelumnya (mode "no-cors")
// pesan "Sukses" tetap muncul walaupun server gagal menyimpan.
let sedangMengirim = false;
let kirimanGagalTerakhir = null;

function buatIdKiriman() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

function postDataKeServer(payload, successCallback) {
  if (sedangMengirim) return; // tombol ditekan dua kali
  if (!navigator.onLine) { alert("Sinyal Terputus! Periksa koneksi internet."); return; }

  // Data yang sama dikirim ulang setelah gagal memakai nomor yang sama, sehingga server tidak mencatat dua kali.
  const sidik = JSON.stringify({ ...payload, timestamp: "" });
  if (kirimanGagalTerakhir && kirimanGagalTerakhir.sidik === sidik) payload = kirimanGagalTerakhir.payload;
  else payload.id = buatIdKiriman();

  aturStatusMengirim(true);
  fetch(WEB_APP_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(payload) })
    .then(res => res.json())
    .then(hasil => {
      if (!hasil || !hasil.success) throw new Error((hasil && hasil.pesan) || "Server menolak data");
      kirimanGagalTerakhir = null;
      aturStatusMengirim(false);
      successCallback();
    })
    .catch(err => {
      if (!sedangMengirim) { console.error(err); return; } // data sudah tersimpan, hanya tampilan yang gagal
      kirimanGagalTerakhir = { sidik: sidik, payload: payload };
      aturStatusMengirim(false);
      alert("⚠️ Data BELUM dipastikan tersimpan. Isian Anda masih ada, silakan tekan Kirim sekali lagi.");
    });
}

function aturStatusMengirim(aktif) {
  sedangMengirim = aktif;
  document.querySelectorAll('#sec-form button, #sec-filter button').forEach(b => { b.disabled = aktif; });
  const tombol = document.getElementById('btn-kirim');
  tombol.innerText = aktif ? "⏳ Mengirim..." : "🚀 Kirim Data Ke Server";
}

// =========================================================================
// 📝 3. FUNGSI PENCATATAN DATA LOKAL BROWSER (SINKRON VARIABEL GANDA)
// =========================================================================
function catatKeHistoryLogLokal(batch, mesin, noMesin, status, out, customInfo) {
  let logs = JSON.parse(localStorage.getItem('ss_table_logs')) || [];
  const mesinNoStr = `${mesin} (${noMesin})`;
  const jamSkrg = new Date().toLocaleTimeString("id-ID", { hour: '2-digit', minute: '2-digit' });

  let infoDinamisStr = "-";
  if (userActive.role === 'SIC') {
    const hitungSama = logs.filter(l => (l.noBatch === batch || l.batch === batch) && l.mesin_no === mesinNoStr && l.role === 'SIC' && l.operator === userActive.nama).length;
    // Tetap simpan penanda Cyc di teks info untuk pencatatan internal jika dibutuhkan
    infoDinamisStr = `Cyc ${hitungSama + 1}`;
  } else if (userActive.role === 'QC') {
    const rjc = document.getElementById('qc-reject')?.value || "0";
    const rpr = document.getElementById('qc-repro')?.value || "0";
    infoDinamisStr = (status === "AWAL") ? "Start Mon" : `${rjc} Pcs / ${rpr} Kg`;
  } else if (userActive.role === 'OEE' || userActive.role === 'SPV') {
    infoDinamisStr = status === "CLOSED" ? "Locked" : `${out} Pcs`;
  } else if (userActive.role === 'MAINTENANCE') {
    infoDinamisStr = customInfo;
  }

  // 🚀 PERBAIKAN STRUKTUR: Tambahkan properti 'outputPcs' khusus agar tersimpan bersih berupa angka + Pcs
  logs.unshift({ 
    ts: Date.now(),
    jam: jamSkrg, 
    batch: batch,
    noBatch: batch,
    subbrand: selectedMeta.subbrand || "—",
    mesin_no: mesinNoStr,
    mesinLine: mesinNoStr,
    info: infoDinamisStr, 
    outputPcs: out ? `${out} Pcs` : "0 Pcs", // <-- Menyimpan nominal asli input (misal: "150 Pcs")
    status: status,
    role: userActive.role,
    operator: userActive.nama 
  });
  
  localStorage.setItem('ss_table_logs', JSON.stringify(logs));
  renderHistoryTable();
}

// =========================================================================
// 📊 5. RENDERING VISUAL TABEL LOG RIWAYAT (DIVERSIFIKASI LAYOUT)
// =========================================================================
function gambarHeadProduksi(headTabel, jumlahKolom) {
  let kolom = "";
  for (let i = 1; i <= jumlahKolom; i++) kolom += `<th style="text-align:center; font-size:11px; padding:6px 2px;">${i}</th>`;
  headTabel.innerHTML = `
    <tr>
      <th style="font-size:11px; padding:6px 2px;">No Batch / Mesin</th>
      ${kolom}
      <th style="text-align:center; font-size:11px; padding:6px 2px; background:#e6f7ff; color:#0050b3;">OEE</th>
    </tr>`;
}

function renderHistoryTable() {
  const tBody = document.getElementById('history-table-body');
  const logs = JSON.parse(localStorage.getItem('ss_table_logs')) || [];
  
  const containerTabel = document.getElementById('sec-history');
  const headTabel = containerTabel.querySelector('thead');

  // =========================================================================
  // 🧪 KONDISI KHUSUS PERBAIKAN: TIM QC (MATRIKS HORIZONTAL ANTI-OVERWRITE)
  // =========================================================================
  if (userActive && userActive.role === 'QC') {
    if (headTabel) {
      headTabel.innerHTML = `
        <tr>
          <th style="width: 25%;">No Batch</th>
          <th style="width: 35%;">Mesin / Line</th>
          <th style="width: 20%; text-align: center;">QC AWAL</th>
          <th style="width: 20%; text-align: center;">QC AKHIR</th>
        </tr>
      `;
    }

    const qcLogs = logs.filter(l => l.operator === userActive.nama);
    if(qcLogs.length === 0) {
      tBody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:#aaa; font-style:italic;">Belum ada riwayat pemeriksaan QC shift ini.</td></tr>`;
      return;
    }

    const grupQC = {};
    for (let i = qcLogs.length - 1; i >= 0; i--) {
      const l = qcLogs[i];
      
      // Ambil string nama mesin yang valid
      const namaMesinFix = l.mesinLine || l.mesin_no || `${selectedMeta.mesin} (${selectedMeta.noMesin})` || "—";
      
      // 🚀 KUNCI PERBAIKAN: Gabungkan Batch dan Mesin sebagai Key Grup unik!
      // Ini mencegah data Press 4 tertimpa oleh Press 5 meskipun nomor batch-nya sama.
      const kunciGrupQC = `${l.noBatch || l.batch}_${namaMesinFix}`;

      if (!grupQC[kunciGrupQC]) {
        grupQC[kunciGrupQC] = {
          noBatch: l.noBatch || l.batch,
          mesinLine: namaMesinFix,
          awal: { detail: "Belum", ada: false },
          akhir: { detail: "Belum", ada: false }
        };
      }
      
      // Isi detail jam berdasarkan status monitoring QC
      if (l.status === "AWAL") { 
        grupQC[kunciGrupQC].awal = { detail: l.jam, ada: true }; 
      } else if (l.status === "AKHIR") { 
        grupQC[kunciGrupQC].akhir = { detail: l.jam, ada: true }; 
      }
    }

    const arrGrup = Object.values(grupQC).reverse();
    tBody.innerHTML = arrGrup.map(g => {
      const badgeAwal = g.awal.ada 
        ? `<span class="status-badge" style="background:#389e0d; display:block; padding:4px 0; font-size:10px; color:#fff; font-weight:700; border-radius:4px;">✓ ${g.awal.detail}</span>` 
        : `<span class="status-badge" style="background:#bfbfbf; display:block; padding:4px 0; font-size:10px; color:#fff; border-radius:4px;">Belum</span>`;
      const badgeAkhir = g.akhir.ada 
        ? `<span class="status-badge" style="background:#cf1322; display:block; padding:4px 0; font-size:10px; color:#fff; font-weight:700; border-radius:4px;">✓ ${g.akhir.detail}</span>` 
        : `<span class="status-badge" style="background:#bfbfbf; display:block; padding:4px 0; font-size:10px; color:#fff; border-radius:4px;">Belum</span>`;

      return `<tr>
        <td style="font-weight:600; vertical-align:middle; padding:10px 4px;">${esc(g.noBatch)}</td>
        <td style="color:#262626; font-size:11px; vertical-align:middle; padding:10px 4px; font-weight:500;">${esc(g.mesinLine)}</td>
        <td style="text-align:center; vertical-align:middle; padding:10px 4px;">${badgeAwal}</td>
        <td style="text-align:center; vertical-align:middle; padding:10px 4px;">${badgeAkhir}</td>
      </tr>`;
    }).join('');
    return; 
  }

  // =========================================================================
  // 📊 KONDISI BARU: TIM SIC & OEE (MATRIKS HORIZONTAL CHECKLIST TRACKER)
  // =========================================================================
  if (userActive && (userActive.role === 'SIC' || userActive.role === 'OEE')) {
    if (headTabel) {
      gambarHeadProduksi(headTabel, 8);
    }

    // Filter log data khusus untuk operator aktif saat ini
    const prodLogs = logs.filter(l => l.operator === userActive.nama);
    if(prodLogs.length === 0) {
      tBody.innerHTML = `<tr><td colspan="10" style="text-align:center; color:#aaa; font-style:italic;">Belum ada log aktivitas produksi shift ini.</td></tr>`;
      return;
    }

    // Mengelompokkan log secara horizontal berbasis kombinasi Batch & Mesin
    // Mengelompokkan log secara horizontal berbasis kombinasi Batch & Mesin
    const matriksData = {};
    
    for (let i = prodLogs.length - 1; i >= 0; i--) {
      const l = prodLogs[i];
      const kunciGrup = `${l.noBatch || l.batch}_${l.mesinLine || l.mesin_no}`;

      if (!matriksData[kunciGrup]) {
        matriksData[kunciGrup] = {
          batch: l.noBatch || l.batch,
          mesin: l.mesinLine || l.mesin_no,
          cycles: [], 
          oeeData: null,
          sudahSelesai: false
        };
      }

      if (l.role === 'SIC') {
        // 🚀 KUNCI PERBAIKAN: Ambil dari l.outputPcs, jika kosong atau log lama baru fallback ke l.info
        const teksOutputTampil = l.outputPcs || l.info || "0 Pcs";
        
        matriksData[kunciGrup].cycles.push({ 
          jam: l.jam, 
          output: teksOutputTampil 
        });
        
        if (l.status === 'SELESAI') {
          matriksData[kunciGrup].sudahSelesai = true;
        }
      } else if (l.role === 'OEE' || l.status === 'REKAP SHIFT') {
        matriksData[kunciGrup].oeeData = { jam: l.jam, total: l.outputPcs || l.info };
      }
    }
    const arrMatriks = Object.values(matriksData).reverse(); // Batch terbaru berada paling atas

    // Minimal 8 kolom, bertambah bila ada pekerjaan yang lebih dari 8 kali input.
    const jumlahKolom = Math.max(8, ...arrMatriks.map(r => r.cycles.length));
    if (headTabel) gambarHeadProduksi(headTabel, jumlahKolom);
    
    tBody.innerHTML = arrMatriks.map(row => {
      let tdCyclesHtml = "";
      
      // Menggambar Kolom Siklus Jam 1 sampai 8
      for (let slot = 0; slot < jumlahKolom; slot++) {
        const itemLog = row.cycles[slot];
        
        if (itemLog) {
          // Ekstrak string angka murni dari info (contoh 'Cyc 1' diubah atau dibaca langsung)
          const infoOutput = itemLog.output; 
          
          tdCyclesHtml += `
            <td style="text-align:center; vertical-align:middle; padding:4px 2px; background:#f6ffed; border:1px solid #b7eb8f;">
              <div style="font-size:11px; font-weight:700; color:#389e0d;">${esc(infoOutput)}</div>
              <div style="font-size:9px; color:#73d13d; margin-top:2px;">${itemLog.jam}</div>
            </td>
          `;
        } else {
          // Jika proses sudah dinyatakan SELESAI, kolom sisa ditutup tanda strip (-)
          // Jika masih PROSES, kolom sisa diberikan tanda tanya (?) sebagai pengingat bolong
          const tandaKosong = row.sudahSelesai ? "—" : "?";
          const warnaTeks = row.sudahSelesai ? "#bfbfbf" : "#ff4d4f";
          const warnaBg = row.sudahSelesai ? "#fafafa" : "#fff1f0";

          tdCyclesHtml += `
            <td style="text-align:center; vertical-align:middle; padding:6px 2px; color:${warnaTeks}; background:${warnaBg}; font-weight:bold; font-size:11px;">
              ${tandaKosong}
            </td>
          `;
        }
      }

      // Menggambar Kolom Status OEE di Ujung Kanan Matriks
      let tdOeeHtml = "";
      if (row.oeeData) {
        tdOeeHtml = `
          <td style="text-align:center; vertical-align:middle; padding:4px 2px; background:#e6f7ff; border:1px solid #91d5ff;">
            <div style="font-size:11px; font-weight:700; color:#0050b3;">${esc(row.oeeData.total)}</div>
            <div style="font-size:9px; color:#40a9ff; margin-top:2px;">${row.oeeData.jam}</div>
          </td>
        `;
      } else {
        // Jika SIC belum diisi tombol "SELESAI", OEE bertanda tangguh (Tunggu SIC)
        const labelOee = row.sudahSelesai ? "Isi OEE" : "Wait SIC";
        const bgOee = row.sudahSelesai ? "#fffbe6" : "#fafafa";
        const colorOee = row.sudahSelesai ? "#d46b08" : "#bfbfbf";
        
        tdOeeHtml = `
          <td style="text-align:center; vertical-align:middle; padding:6px 2px; background:${bgOee}; color:${colorOee}; font-size:10px; font-weight:700;">
            ${labelOee}
          </td>
        `;
      }

      return `
        <tr>
          <td style="padding:6px 4px; vertical-align:middle;">
            <div style="font-weight:700; font-size:11px; color:#262626;">${esc(row.batch)}</div>
            <div style="font-size:9px; color:#8c8c8c; margin-top:2px;">${esc(row.mesin)}</div>
          </td>
          ${tdCyclesHtml}
          ${tdOeeHtml}
        </tr>
      `;
    }).join('');
    return;
  }

  // =========================================================================
  // ⚙️ KONDISI REGULER: TIM MAINTENANCE (VERTIKAL REGULER)
  // =========================================================================
  if (headTabel) {
    headTabel.innerHTML = `
      <tr>
        <th style="width: 15%;">Jam</th>
        <th style="width: 25%;">No Batch</th>
        <th style="width: 25%;">Mesin / Line</th>
        <th style="width: 22%;">Info</th>
        <th style="width: 13%; text-align: center;">Status</th>
      </tr>
    `;
  }

  const filteredMaint = logs.filter(l => l.role === userActive.role && l.operator === userActive.nama);
  if(filteredMaint.length === 0) {
    tBody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:#aaa; font-style:italic;">Belum ada riwayat input maintenance shift ini.</td></tr>`;
    return;
  }

  tBody.innerHTML = filteredMaint.map(l => {
    let colorBadge = "#096dd9";
    if (l.status === "MULAI") colorBadge = "#389e0d";
    if (l.status === "SELESAI") colorBadge = "#cf1322";

    return `<tr>
      <td style="padding:8px 4px;">${l.jam}</td>
      <td style="font-weight:600; padding:8px 4px;">${esc(l.noBatch || l.batch)}</td>
      <td style="padding:8px 4px;">${esc(l.mesinLine || l.mesin_no || "—")}</td>
      <td style="color:#666; font-size:10px; padding:8px 4px;">${esc(l.info)}</td>
      <td style="text-align:center; padding:8px 4px;"><span class="status-badge" style="background:${colorBadge}; color:#fff; padding:3px 6px; border-radius:4px; font-size:10px; font-weight:700;">${l.status}</span></td>
    </tr>`;
  }).join('');
}

// Log di HP yang lebih tua dari 3 hari dibuang (data di server tidak terpengaruh).
function bersihkanLogLama() {
  const batas = Date.now() - 3 * 24 * 60 * 60 * 1000;
  let logs = [];
  try { logs = JSON.parse(localStorage.getItem('ss_table_logs')) || []; } catch (e) { logs = []; }
  logs.forEach(l => { if (!l.ts) l.ts = Date.now(); });
  localStorage.setItem('ss_table_logs', JSON.stringify(logs.filter(l => l.ts > batas)));
}

function clearHistoryLokal() {
  if (!confirm("Hapus riwayat di HP ini? Data yang sudah terkirim ke server tidak ikut terhapus.")) return;
  localStorage.removeItem('ss_table_logs'); renderHistoryTable(); }

// =========================================================================
// 🔄 AUTO-REFRESH & VALIDASI DATA KARYAWAN SAAT BROWSER DIBUKA KEMBALI
// =========================================================================
document.addEventListener("visibilitychange", function () {
  if (document.visibilityState === "visible") {
    const namaLokal = localStorage.getItem('ss_nama');

    if (!namaLokal) return;

    console.log("🔄 Browser mendeteksi tab dibuka kembali. Mengecek validitas akun...");

    // 🚀 DAFTAR BLACKLIST AKUN TRIAL: Sesuaikan dengan nama demo di Google Sheets Anda
    const namaUpper = namaLokal.toUpperCase();
    const isAkunTrial = 
      namaUpper === "AAAA" || 
      namaUpper === "BBBB" || 
      namaUpper === "CCCC" || 
      namaUpper === "DDDD" || 
      namaUpper === "EEEE" || 
      namaUpper.includes("DEMO") || 
      namaUpper.includes("TRIAL");

    if (isAkunTrial) {
      console.log("🧹 Menyapu bersih akun demo/trial usang yang tersangkut...");
      
      // Hapus data sesi login lama di browser HP operator
      localStorage.removeItem('ss_nama');
      localStorage.removeItem('ss_role');
      
      // Kosongkan variabel state javascript aktif
      userActive = { nama: "", role: "" };
      
      alert("🔄 Sesi uji coba/demo telah disegarkan. Silakan masukkan PIN resmi Anda kembali.");
      window.location.reload();
      return;
    }

    // Jika yang login adalah user asli (Bukan trial), cukup segarkan master data dari server
    // Jangan muat ulang bila operator sedang mengisi, karena isiannya akan terhapus.
    const filterTerbuka = document.getElementById('sec-filter').style.display === 'block';
    const sudahDiisi = ['select-batch', 'select-subbrand', 'select-mesin', 'select-no-mesin'].some(id => document.getElementById(id).value.trim());
    if (userActive.nama && userActive.role && filterTerbuka && !sudahDiisi && !sedangMengirim) {
      muatMasterDropdownDariServer();
    }
  }
});
