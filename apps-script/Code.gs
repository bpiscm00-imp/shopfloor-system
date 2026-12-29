// =========================================================================
// 🚀 BACKEND ENGINE CORE: CENTRAL SHOPFLOOR DATA PIPELINE (Code.gs)
// =========================================================================

function doGet(e) {
  const action = e.parameter.action;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  
  // -----------------------------------------------------------------------
  // JALUR 1: OTENTIKASI PIN LOGIN REAL-TIME
  // -----------------------------------------------------------------------
  if (action === "login") {
    const pinInput = e.parameter.pin;
    const sheetKaryawan = ss.getSheetByName("DB_KARYAWAN");
    const data = sheetKaryawan.getDataRange().getValues();
    
    for (let i = 1; i < data.length; i++) {
      if (data[i][0].toString() === pinInput) {
        return ContentService.createTextOutput(JSON.stringify({
          success: true,
          nama: data[i][1],
          role: data[i][2]
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }
    return ContentService.createTextOutput(JSON.stringify({ success: false }))
                         .setMimeType(ContentService.MimeType.JSON);
  }
  
  // -----------------------------------------------------------------------
  // JALUR 2: DISTRIBUSI MASTER DATA DROPDOWN (SEARCHABLE SINKRONISASI)
  // -----------------------------------------------------------------------
  if (action === "get_master_data") {
    const userRole = e.parameter.role;
    
    // 1. Tarik Nomor Batch Aktif dari DB_BATCH_AKTIF (Hanya yang != CLOSED)
    const sheetBatch = ss.getSheetByName("DB_BATCH_AKTIF");
    let batchList = [];
    if (sheetBatch) {
      const dataBatch = sheetBatch.getDataRange().getValues();
      for (let i = 1; i < dataBatch.length; i++) {
        if (dataBatch[i][0] && dataBatch[i][4] !== "CLOSED") {
          batchList.push(dataBatch[i][0].toString());
        }
      }
    }
    
    // 2. Tarik Daftar Subbrand DAN Varian Unik dari DB_SUBBRAND
    const sheetSubbrand = ss.getSheetByName("DB_SUBBRAND");
    let subbrandList = [];
    let varianList = [];
    if (sheetSubbrand) {
      const dataSubbrand = sheetSubbrand.getDataRange().getValues();
      for (let i = 1; i < dataSubbrand.length; i++) {
        if (dataSubbrand[i][0] && !subbrandList.includes(dataSubbrand[i][0].toString())) {
          subbrandList.push(dataSubbrand[i][0].toString());
        }
        if (dataSubbrand[i][1] && !varianList.includes(dataSubbrand[i][1].toString())) {
          varianList.push(dataSubbrand[i][1].toString());
        }
      }
    }
    
    // 3. Tarik Daftar Mesin DAN Area Kerja Unik dari DB_MESIN
    const sheetMesin = ss.getSheetByName("DB_MESIN");
    let filteredMesin = [];
    let areaList = [];
    if (sheetMesin) {
      const dataMesin = sheetMesin.getDataRange().getValues();
      for (let i = 1; i < dataMesin.length; i++) {
        if (dataMesin[i][0]) {
          filteredMesin.push(dataMesin[i][0].toString());
        }
        if (dataMesin[i][2] && !areaList.includes(dataMesin[i][2].toString().trim())) {
          areaList.push(dataMesin[i][2].toString().trim());
        }
      }
    }
    
    let mesinObjectMap = { SIC: filteredMesin, QC: filteredMesin, OEE: filteredMesin, MAINTENANCE: filteredMesin };
    
    // 4. Tarik Nama-Nama SPV dari DB_KARYAWAN
    const sheetKaryawan = ss.getSheetByName("DB_KARYAWAN");
    let spvList = [];
    if (sheetKaryawan) {
      const dataKaryawan = sheetKaryawan.getDataRange().getValues();
      for (let i = 1; i < dataKaryawan.length; i++) {
        if (dataKaryawan[i][2] === "SPV" && !spvList.includes(dataKaryawan[i][1].toString())) {
          spvList.push(dataKaryawan[i][1].toString());
        }
      }
    }

    return ContentService.createTextOutput(JSON.stringify({
      batch_list: batchList,
      subbrand_list: subbrandList,
      varian_list: varianList,
      spv_list: spvList,
      area_list: areaList,
      mesin_list: mesinObjectMap
    })).setMimeType(ContentService.MimeType.JSON);
  }
  
  // -----------------------------------------------------------------------
  // JALUR 3: GET RESUME KUMULATIF BATCH SERVER (DASHBOARD SPV)
  // -----------------------------------------------------------------------
  if (action === "get_batch_resume") {
    const batchTarget = e.parameter.batch;
    
    let tanggalMulai = "—";
    let varianDeteksi = "—";
    let totalOutput = 0;
    let totalReject = 0;
    let totalReproses = 0;
    let jamMulaiStr = "—";
    
    // 1. Tanggal Mulai Diambil dari Laporan Pertama LOG_SIC di Hulu
    const sheetSIC = ss.getSheetByName("LOG_SIC");
    if (sheetSIC) {
      const dataSIC = sheetSIC.getDataRange().getValues();
      for (let i = 1; i < dataSIC.length; i++) {
        let currentBatch = dataSIC[i][2].toString();
        if (batchCocok(currentBatch, batchTarget)) {
          if (tanggalMulai === "—") tanggalMulai = dataSIC[i][0].toString().split(',')[0];
        }
      }
    }
    
    // 2. Total Reject & Reproses Diambil dari LOG_QC (Hanya Status AKHIR)
    const sheetQC = ss.getSheetByName("LOG_QC");
    if (sheetQC) {
      const dataQC = sheetQC.getDataRange().getValues();
      for (let i = 1; i < dataQC.length; i++) {
        let currentBatch = dataQC[i][2].toString();
        if ((batchCocok(currentBatch, batchTarget)) && dataQC[i][6] === "AKHIR") {
          totalReject += Number(dataQC[i][7] || 0);
          totalReproses += Number(dataQC[i][8] || 0);
        }
      }
    }
    
    // 3. AMBIL DATA OUTPUT, VARIAN, DAN WAKTU SEKALIGUS DARI REKAP LOG_OEE
    const sheetOEE = ss.getSheetByName("LOG_OEE");
    if (sheetOEE) {
      const dataOEE = sheetOEE.getDataRange().getValues();
      let totalMenitKolektif = 0;
      
      for (let i = 1; i < dataOEE.length; i++) {
        let currentBatch = dataOEE[i][2].toString();
        if (batchCocok(currentBatch, batchTarget)) {
          varianDeteksi = dataOEE[i][6] || "—";
          
          // Ambil Output dari OEE: Kolom K (Index ke-10) -> CAPAIAN_PRODUKSI_PCS
          totalOutput += Number(dataOEE[i][10] || 0);
          
          // Ambil Durasi Bersih Menit dari OEE: Kolom O (Index ke-14) -> DURASI_BERSIH_MENIT
          let menitBaris = Number(dataOEE[i][14] || 0);
          totalMenitKolektif += menitBaris;
        }
      }
      
      // Konversi total menit dari OEE menjadi format Jam & Menit untuk Frontend SPV
      if (totalMenitKolektif > 0) {
        let jam = Math.floor(totalMenitKolektif / 60);
        let menit = totalMenitKolektif % 60;
        jamMulaiStr = `${jam} Jam ${menit} Menit`;
      }
    }
    
    return ContentService.createTextOutput(JSON.stringify({
      tanggal_mulai: tanggalMulai,
      varian: varianDeteksi,
      total_output: totalOutput,
      total_reject: totalReject,
      total_reproses: totalReproses,
      jam_mulai: jamMulaiStr,
      jam_selesai: "READY"
    })).setMimeType(ContentService.MimeType.JSON);
  }
}

// -------------------------------------------------------------------------
// JALUR POST: MENERIMA SETORAN FORM RESPONS LAPANGAN & LOCK CLOSE OUT
// -------------------------------------------------------------------------
function doPost(e) {
  // Satu kiriman diproses sampai selesai sebelum kiriman berikutnya. Tanpa ini, dua operator
  // yang mengirim bersamaan bisa mendapat nomor cycle yang sama atau mendaftarkan batch dua kali.
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
  } catch (err) {
    return balasJson({ success: false, pesan: "Server sibuk" });
  }

  try {
    const jsonInput = JSON.parse(e.postData.contents);

    // Nomor kiriman diingat 6 jam. Kiriman ulang dibalas sukses tanpa dicatat lagi.
    const cache = CacheService.getScriptCache();
    const kunci = jsonInput.id ? "kirim_" + String(jsonInput.id).slice(0, 100) : "";
    if (kunci && cache.get(kunci)) return balasJson({ success: true, ulang: true });

    const hasil = prosesKiriman(jsonInput);
    SpreadsheetApp.flush();
    if (kunci) cache.put(kunci, "1", 21600);
    return hasil;
  } catch (err) {
    console.error(err);
    return balasJson({ success: false, pesan: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function balasJson(isi) {
  return ContentService.createTextOutput(JSON.stringify(isi)).setMimeType(ContentService.MimeType.JSON);
}

// Batch yang sama persis, atau sub-batch kit (batch + satu angka di belakang).
function batchCocok(batchBaris, batchTarget) {
  const b = String(batchBaris), t = String(batchTarget);
  if (!t) return false;
  return b === t || (b.length === t.length + 1 && b.indexOf(t) === 0 && /[0-9]$/.test(b));
}

function prosesKiriman(jsonInput) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  
  if (jsonInput.action === "submit_form") {
    
    // ---------------------------------------------------------------------
    // A. TIM SIC DATA MANAGEMENT
    // ---------------------------------------------------------------------
    if (jsonInput.role === "SIC") {
      const sh = ss.getSheetByName("LOG_SIC");
      // Hanya kolom C-F (batch, subbrand, mesin, nomor) yang dibaca supaya tetap cepat.
      const barisSIC = sh.getLastRow();
      const valuesSIC = barisSIC > 1 ? sh.getRange(2, 3, barisSIC - 1, 4).getValues() : [];
      const batchSkg = jsonInput.metadata.batch; 
      const mesinNoSkg = `${jsonInput.metadata.mesin} (${jsonInput.metadata.noMesin})`;
      
      // Hitung Cycle secara otomatis berdasarkan kesamaan No_Batch + Mesin + Line
      let totalSiklusLama = 0;
      for (let i = 0; i < valuesSIC.length; i++) {
        if (valuesSIC[i][0].toString() === batchSkg && `${valuesSIC[i][2]} (${valuesSIC[i][3]})` === mesinNoSkg) {
          totalSiklusLama++;
        }
      }
      
      sh.appendRow([
        jsonInput.timestamp,
        jsonInput.operator,
        batchSkg,
        jsonInput.metadata.subbrand,
        jsonInput.metadata.mesin,
        jsonInput.metadata.noMesin,
        (totalSiklusLama + 1), // Kolom G: CYCLE
        jsonInput.metadata.statusSICAktif,
        jsonInput.form_data.output_pcs || "0",
        jsonInput.form_data.alasan_khusus || ""
      ]);
      
      // AUTO REGISTER BATCH BARU KE TABEL UTAMA SIKLUS HIDUP
      
      // REVISI LOGIKA MULTI-MIXING: Gunakan .includes() agar fleksibel terhadap variasi nama mesin mixing
    // ===================================================================
      // REVISI AUTO REGISTER BATCH BARU KE DB_BATCH_AKTIF
      // ===================================================================
      const namaMesinLower = jsonInput.metadata.mesin.toLowerCase();
      
      if (namaMesinLower.includes("mixing") && jsonInput.metadata.statusSICAktif === "MULAI") {
        const sheetBAct = ss.getSheetByName("DB_BATCH_AKTIF");
        const actValues = sheetBAct.getDataRange().getValues();
        let batchExist = false;
        
        for (let k = 1; k < actValues.length; k++) {
          if (actValues[k][0].toString() === batchSkg) { 
            batchExist = true; 
            break; 
          }
        }
        
        if (!batchExist) {
          // 1. FORMAT TANGGAL: Mengubah string timestamp menjadi Objek Tanggal murni (tanpa jam)
          const tanggalObjek = new Date();
          
          // 2. FORMAT GABUNGAN: Menggabungkan Nama Mesin dan Nomor Mesin -> Contoh: Mixing Serbuk (5)
          const namaDanNomorMesin = `${jsonInput.metadata.mesin} - ${jsonInput.metadata.noMesin}`;
          
          // Tambahkan baris baru ke DB_BATCH_AKTIF
          sheetBAct.appendRow([
            batchSkg, 
            tanggalObjek,       // Masuk sebagai objek Date asli di Google Sheets
            namaDanNomorMesin,  // Masuk sebagai gabungan teks: Nama Mesin (No Mesin)
            jsonInput.metadata.subbrand, 
            "Aktif"
          ]);
          
          // Memastikan format sel pada Kolom B di baris terakhir otomatis menjadi format tanggal standar
          const lastRow = sheetBAct.getLastRow();
          sheetBAct.getRange(lastRow, 2).setNumberFormat("dd/mm/yyyy");
        }
      }
    } 
    // ---------------------------------------------------------------------
    // B. TIM QC DATA MANAGEMENT
    // ---------------------------------------------------------------------
    else if (jsonInput.role === "QC") {
      const sh = ss.getSheetByName("LOG_QC");
      sh.appendRow([
        jsonInput.timestamp,
        jsonInput.operator,
        jsonInput.metadata.batch,
        jsonInput.metadata.subbrand,
        jsonInput.metadata.mesin,
        jsonInput.metadata.noMesin,
        jsonInput.form_data.status_monitoring,
        jsonInput.form_data.reject_pcs || "0",
        jsonInput.form_data.repro_kg || "0",
        jsonInput.form_data.alasan_reject_repro || ""
      ]);
    } 
    // ---------------------------------------------------------------------
    // C. TIM OEE STAFF DATA MANAGEMENT
    // ---------------------------------------------------------------------
    else if (jsonInput.role === "OEE") {
      const sh = ss.getSheetByName("LOG_OEE");
      
      // Logika penggabungan format untuk kolom Mesin Full
      const namaMesin = jsonInput.form_data.mesin || "—";
      const nomorMesin = jsonInput.form_data.no_mesin || "—";
      const mesinFullFormat = `${namaMesin} - ${nomorMesin}`;
      
      sh.appendRow([
        jsonInput.timestamp,
        jsonInput.operator,
        jsonInput.metadata.batch,
        jsonInput.form_data.spv,
        jsonInput.form_data.tanggal,
        jsonInput.form_data.area,
        jsonInput.form_data.varian,
        jsonInput.form_data.jam_mulai,
        jsonInput.form_data.jam_selesai,
        jsonInput.form_data.istirahat_menit || "0",
        jsonInput.form_data.capaian_pcs || "0",
        jsonInput.form_data.mp_orang || "0",
        jsonInput.form_data.kemas_rusak || "0",
        jsonInput.form_data.alasan_rusak || "",
        jsonInput.form_data.durasi_bersih_menit,
        
        // TAMBAHKAN DUA KOLOM BARU DI BAWAH DURASI BERSIH:
        namaMesin,        // Kolom 16: Proses (Nama Mesin)
        mesinFullFormat   // Kolom 17: Mesin Full (Nama Mesin - Nomor Mesin)
      ]);
    }
    // ---------------------------------------------------------------------
    // D. TIM MAINTENANCE DATA MANAGEMENT (LOG_DOWNTIME)
    // ---------------------------------------------------------------------
    else if (jsonInput.role === "MAINTENANCE") {
      const sh = ss.getSheetByName("LOG_DOWNTIME");
      sh.appendRow([
        jsonInput.timestamp,
        jsonInput.operator,
        jsonInput.metadata.statusMaintAktif,
        jsonInput.metadata.batch,
        jsonInput.metadata.mesin,
        jsonInput.metadata.noMesin, 
        jsonInput.form_data.jenis_kerusakan || "",
        jsonInput.metadata.statusMaintAktif === "SELESAI" ? jsonInput.form_data.hasil_pengerjaan : "Sedang Diperbaiki",
        jsonInput.metadata.statusMaintAktif === "SELESAI" ? jsonInput.form_data.rekomendasi_solusi : "Menunggu Selesai"
      ]);
    }
    
    return ContentService.createTextOutput(JSON.stringify({ success: true })).setMimeType(ContentService.MimeType.JSON);
  }
  
  // -----------------------------------------------------------------------
  // JALUR KHUSUS SPV: LOCK & MENGARSIPKAN FINAL CLOSE OUT BATCH
  // -----------------------------------------------------------------------
  if (jsonInput.action === "close_out_batch") {
    const batchTarget = jsonInput.batch;
    
    // 1. Ubah Kolom Status di DB_BATCH_AKTIF menjadi CLOSED
    const sheetBatch = ss.getSheetByName("DB_BATCH_AKTIF");
    const rangeB = sheetBatch.getDataRange();
    const valuesB = rangeB.getValues();
    for (let i = 1; i < valuesB.length; i++) {
      if (valuesB[i][0].toString() === batchTarget) {
        sheetBatch.getRange(i + 1, 5).setValue("CLOSED"); 
        break;
      }
    }
    
    // 2. Tarik Rekapitulasi Akhir untuk Diabadikan ke LOG_CLOSE_OUT_BATCH
    let tglMulai = "—", varDeteksi = "—", outKml = 0, rjcKml = 0, rprKml = 0, totalMenitKerja = 0;
    
    const dataSIC = ss.getSheetByName("LOG_SIC").getDataRange().getValues();
    for (let i = 1; i < dataSIC.length; i++) {
      if (batchCocok(dataSIC[i][2], batchTarget)) {
        if (tglMulai === "—") tglMulai = dataSIC[i][0].toString().split(',')[0];
      }
    }
    const dataQC = ss.getSheetByName("LOG_QC").getDataRange().getValues();
    for (let i = 1; i < dataQC.length; i++) {
      if ((batchCocok(dataQC[i][2], batchTarget)) && dataQC[i][6] === "AKHIR") {
        rjcKml += Number(dataQC[i][7] || 0);
        rprKml += Number(dataQC[i][8] || 0);
      }
    }
    const dataOEE = ss.getSheetByName("LOG_OEE").getDataRange().getValues();
    for (let i = 1; i < dataOEE.length; i++) {
      if (batchCocok(dataOEE[i][2], batchTarget)) {
        varDeteksi = dataOEE[i][6] || "—";
        outKml += Number(dataOEE[i][10] || 0);
        totalMenitKerja += Number(dataOEE[i][14] || 0);
      }
    }
    
    let jamKerjaString = "—";
    if (totalMenitKerja > 0) {
      jamKerjaString = `${Math.floor(totalMenitKerja / 60)} Jam ${totalMenitKerja % 60} Menit`;
    }

    // 3. Cetak Baris Arsip Permanen ke LOG_CLOSE_OUT_BATCH
    const sheetCloseLog = ss.getSheetByName("LOG_CLOSE_OUT_BATCH");
    sheetCloseLog.appendRow([
      jsonInput.timestamp,
      jsonInput.operator,
      batchTarget,
      varDeteksi,
      outKml,
      rjcKml,
      rprKml,
      jamKerjaString,
      "Batch Sukses Diverifikasi dan Dikunci Permanen oleh Level Supervisor."
    ]);
    
    return ContentService.createTextOutput(JSON.stringify({ success: true })).setMimeType(ContentService.MimeType.JSON);
  }

  return balasJson({ success: false, pesan: "Aksi tidak dikenal" });
}
