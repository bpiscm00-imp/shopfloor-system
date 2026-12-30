// =========================================================================
// SINKRONISASI RINGAN: mengirim baris-baris terakhir saja ke Supabase.
// Pasang sebagai FILE BARU di project Apps Script yang sama dengan
// syncAllSheetsToSupabase(). File ini memakai SUPABASE_URL, SUPABASE_KEY,
// parseIsoDate(), dan map...Row() yang sudah ada di sana.
//
// Sinkronisasi penuh setiap pagi TETAP dipakai sebagai pengaman.
// =========================================================================
const SYNC_BARIS_TERAKHIR = 1500; // sekitar 5 hari kerja untuk LOG_SIC
const SYNC_JEDA_MENIT = 60;       // baris baru ditahan dulu supaya masih sempat dikoreksi di Sheets

function syncTerbaruToSupabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const kunci = "?on_conflict=timestamp,nama_mesin,no_batch";
  const daftar = [
    ["LOG_OEE", "/rest/v1/t_oee_logs" + kunci, mapOEERow],
    ["LOG_SIC", "/rest/v1/t_sic_logs" + kunci, mapSICRow],
    ["LOG_QC", "/rest/v1/t_qc_logs" + kunci, mapQCRow]
  ];

  // Satu sheet yang gagal tidak menghentikan sheet lainnya.
  const galat = [];
  daftar.forEach(function (d) {
    try {
      kirimBarisTerbaru(ss.getSheetByName(d[0]), d[0], d[1], d[2]);
    } catch (err) {
      galat.push(d[0] + ": " + (err && err.message || err));
    }
  });

  // Sengaja digagalkan supaya Google mengirim email pemberitahuan ke pemilik pemicu.
  if (galat.length) throw new Error("Sinkronisasi gagal. " + galat.join(" | "));
}

function kirimBarisTerbaru(sheet, nama, endpoint, petakan) {
  if (!sheet) throw new Error("sheet tidak ditemukan");
  const akhir = sheet.getLastRow();
  if (akhir <= 1) return;

  const kolom = sheet.getLastColumn();
  const awal = Math.max(2, akhir - SYNC_BARIS_TERAKHIR + 1);
  const headers = sheet.getRange(1, 1, 1, kolom).getValues()[0].map(function (h) { return String(h).trim(); });
  const batas = Date.now() - SYNC_JEDA_MENIT * 60000;

  const siap = sheet.getRange(awal, 1, akhir - awal + 1, kolom).getValues()
    .map(function (baris) { return petakan(baris, headers); })
    .filter(function (o) { return o && new Date(o.timestamp).getTime() <= batas; });

  for (let i = 0; i < siap.length; i += 500) {
    const balasan = UrlFetchApp.fetch(SUPABASE_URL + endpoint, {
      method: "post",
      contentType: "application/json",
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: "Bearer " + SUPABASE_KEY,
        Prefer: "resolution=ignore-duplicates"
      },
      payload: JSON.stringify(siap.slice(i, i + 500)),
      muteHttpExceptions: true
    });
    const kode = balasan.getResponseCode();
    if (kode < 200 || kode > 299) throw new Error("status " + kode + " " + balasan.getContentText().slice(0, 200));
  }
  Logger.log(nama + ": " + siap.length + " baris diperiksa Supabase, yang sudah ada diabaikan.");
}
