var FONNTE_TOKEN = "nsWgt78eeg71MhdAPkkT";
var SPREADSHEET_ID = "14G5xLi7_v-DZzk6yyPEZGZJZFne_Lw68CbS-9MU8LME";
var DEFAULT_BOT_NUMBER = ""; 
function authorizeAndInit() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  ensureSystemSetup(ss);
  setupJadwalLaporanOtomatis();
  var props = PropertiesService.getScriptProperties();
  var bot = getBotWhatsAppNumber(props);
  Logger.log("Inisialisasi & Otorisasi Berhasil! Bot WA: " + (bot || "Belum terdeteksi"));
}

function jsonResponse(obj, p) {
  var jsonStr = JSON.stringify(obj);
  if (p && p.callback) {
    var safeCb = String(p.callback).replace(/[^a-zA-Z0-9_$.]/g, '');
    return ContentService.createTextOutput(safeCb + "(" + jsonStr + ");")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(jsonStr)
    .setMimeType(ContentService.MimeType.JSON);
}

function ensureSystemSetup(ss) {
  var statusSheet = ss.getSheetByName("Status_Alat");
  if (!statusSheet) {
    statusSheet = ss.insertSheet("Status_Alat");
    statusSheet.appendRow([
      "Update Terakhir", "Status Koneksi", "Suhu (°C)", "Kelembapan (%)", 
      "VPD (kPa)", "Tekanan (hPa)", "Baterai (V)", "Arus (mA)", 
      "Kebisingan (dB)", "Status AI / Hama", "Status Radar", 
      "Lampu UV", "Speaker", "Mode Kontrol", "HST / Tanam", "Heartbeat Epoch"
    ]);
    statusSheet.getRange("A1:P1").setFontWeight("bold").setBackground("#1f2937").setFontColor("white");
    statusSheet.appendRow([
      "-", "DISCONNECTED", "-", "-", "-", "-", "-", "-", "-", "Aman", "AMAN", "OFF", "OFF", "AUTO", "-", "0"
    ]);
  }

  var secSheet = ss.getSheetByName("Security_Config");
  if (!secSheet) {
    secSheet = ss.insertSheet("Security_Config");
    secSheet.appendRow(["Key", "Value", "Updated At"]);
    secSheet.getRange("A1:C1").setFontWeight("bold").setBackground("#1f2937").setFontColor("white");
    var initTs = Utilities.formatDate(new Date(), "GMT+7", "dd/MM/yyyy HH:mm:ss");
    secSheet.appendRow(["AUTH_CODE", "GENTA2026", initTs]);
    secSheet.appendRow(["AUTH_VERSION", "1", initTs]);
    secSheet.appendRow(["DEV_USER", "developer", initTs]);
    secSheet.appendRow(["DEV_PASS", "gentadev2026", initTs]);
  }

  var devSheet = ss.getSheetByName("Authorized_Devices");
  if (!devSheet) {
    devSheet = ss.insertSheet("Authorized_Devices");
    devSheet.appendRow(["Device ID", "User / Nama", "Device Info", "Auth Version", "First Verified", "Last Seen", "Status"]);
    devSheet.getRange("A1:G1").setFontWeight("bold").setBackground("#1f2937").setFontColor("white");
  } else {
    var col2Header = String(devSheet.getRange(1, 2).getDisplayValue() || "").trim();
    if (col2Header === "Device Info") {
      devSheet.insertColumnAfter(1);
      devSheet.getRange(1, 2).setValue("User / Nama").setFontWeight("bold").setBackground("#1f2937").setFontColor("white");
    }
  }
}

function getSecurityConfig(ss) {
  ensureSystemSetup(ss);
  var secSheet = ss.getSheetByName("Security_Config");
  var lastRow = secSheet.getLastRow();
  var map = {};
  if (lastRow >= 2) {
    var rows = secSheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
    for (var i = 0; i < rows.length; i++) {
      var k = String(rows[i][0] || "").trim();
      if (k) map[k] = String(rows[i][1] || "");
    }
  }
  return {
    authCode: map.AUTH_CODE || "GENTA2026",
    authVersion: map.AUTH_VERSION || "1",
    devUser: map.DEV_USER || "developer",
    devPass: map.DEV_PASS || "gentadev2026"
  };
}

function setSecurityConfigValue(ss, key, val) {
  ensureSystemSetup(ss);
  var secSheet = ss.getSheetByName("Security_Config");
  var lastRow = secSheet.getLastRow();
  var ts = Utilities.formatDate(new Date(), "GMT+7", "dd/MM/yyyy HH:mm:ss");
  if (lastRow >= 2) {
    var keys = secSheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0] || "").trim() === key) {
        secSheet.getRange(i + 2, 2, 1, 2).setValues([[String(val), ts]]);
        return;
      }
    }
  }
  secSheet.appendRow([key, String(val), ts]);
}

function findAuthorizedDeviceRow(devSheet, deviceId) {
  var lastRow = devSheet.getLastRow();
  if (lastRow < 2 || !deviceId) return -1;
  var ids = devSheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || "").trim() === deviceId) {
      return i + 2;
    }
  }
  return -1;
}

function upsertAuthorizedDevice(ss, deviceId, userName, deviceInfo, authVersion) {
  ensureSystemSetup(ss);
  var devSheet = ss.getSheetByName("Authorized_Devices");
  var ts = Utilities.formatDate(new Date(), "GMT+7", "dd/MM/yyyy HH:mm:ss");
  var rowIdx = findAuthorizedDeviceRow(devSheet, deviceId);
  var safeUser = String(userName || "Pengguna").trim().slice(0, 60) || "Pengguna";
  var safeInfo = String(deviceInfo || "Unknown Device").slice(0, 120);
  if (rowIdx !== -1) {
    var firstTs = devSheet.getRange(rowIdx, 5).getDisplayValue() || ts;
    devSheet.getRange(rowIdx, 2, 1, 6).setValues([[safeUser, safeInfo, String(authVersion), firstTs, ts, "ACTIVE"]]);
  } else {
    devSheet.appendRow([deviceId, safeUser, safeInfo, String(authVersion), ts, ts, "ACTIVE"]);
  }
}

function isDeviceAuthorizedServer(ss, deviceId, clientAuthVersion) {
  if (!deviceId) return { authorized: false, userName: "" };
  var cfg = getSecurityConfig(ss);
  var devSheet = ss.getSheetByName("Authorized_Devices");
  var rowIdx = findAuthorizedDeviceRow(devSheet, deviceId);
  if (rowIdx === -1) return { authorized: false, userName: "" };
  var row = devSheet.getRange(rowIdx, 1, 1, 7).getDisplayValues()[0];
  var rowUser = String(row[1] || "").trim();
  var rowVersion = String(row[3] || "").trim();
  var rowStatus = String(row[6] || "").trim().toUpperCase();
  if (rowStatus === "ACTIVE" && rowVersion === String(cfg.authVersion)) {
    var ts = Utilities.formatDate(new Date(), "GMT+7", "dd/MM/yyyy HH:mm:ss");
    devSheet.getRange(rowIdx, 6).setValue(ts);
    return { authorized: true, userName: rowUser };
  }
  return { authorized: false, userName: "" };
}

function countActiveAuthorizedDevices(ss, authVersion) {
  var devSheet = ss.getSheetByName("Authorized_Devices");
  var lastRow = devSheet.getLastRow();
  if (lastRow < 2) return 0;
  var rows = devSheet.getRange(2, 4, lastRow - 1, 4).getDisplayValues();
  var count = 0;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0] || "").trim() === String(authVersion) &&
        String(rows[i][3] || "").trim().toUpperCase() === "ACTIVE") {
      count++;
    }
  }
  return count;
}

function getAuthorizedDevicesList(ss, currentAuthVersion) {
  ensureSystemSetup(ss);
  var devSheet = ss.getSheetByName("Authorized_Devices");
  var lastRow = devSheet.getLastRow();
  if (lastRow < 2) return [];
  var rows = devSheet.getRange(2, 1, lastRow - 1, 7).getDisplayValues();
  var list = [];
  for (var i = rows.length - 1; i >= 0; i--) {
    var r = rows[i];
    if (!r[0]) continue;
    list.push({
      deviceId: String(r[0] || ""),
      userName: String(r[1] || "Pengguna") || "Pengguna",
      deviceInfo: String(r[2] || "-"),
      authVersion: String(r[3] || ""),
      firstVerified: String(r[4] || "-"),
      lastSeen: String(r[5] || "-"),
      status: String(r[6] || "ACTIVE").toUpperCase(),
      isCurrentVersion: String(r[3] || "") === String(currentAuthVersion)
    });
  }
  return list;
}

function revokeAllAuthorizedDevices(ss) {
  var devSheet = ss.getSheetByName("Authorized_Devices");
  var lastRow = devSheet.getLastRow();
  if (lastRow >= 2) {
    var statuses = [];
    for (var i = 2; i <= lastRow; i++) statuses.push(["REVOKED"]);
    devSheet.getRange(2, 7, lastRow - 1, 1).setValues(statuses);
  }
}

function setupJadwalLaporanOtomatis() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "kirimLaporan12Jam") {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  // Jadwal Otomatis Pagi 06:00 WIB
  ScriptApp.newTrigger("kirimLaporan12Jam")
    .timeBased()
    .everyDays(1)
    .atHour(6)
    .nearMinute(0)
    .inTimezone("Asia/Jakarta")
    .create();

  // Jadwal Otomatis Sore 18:00 WIB
  ScriptApp.newTrigger("kirimLaporan12Jam")
    .timeBased()
    .everyDays(1)
    .atHour(18)
    .nearMinute(0)
    .inTimezone("Asia/Jakarta")
    .create();
}

function getBotWhatsAppNumber(props) {
  var botNo = props.getProperty("BOT_WA_NUMBER") || DEFAULT_BOT_NUMBER;
  if (botNo) return String(botNo).replace(/[^0-9]/g, '');

  try {
    var res = UrlFetchApp.fetch("https://api.fonnte.com/device", {
      "method": "post",
      "headers": { "Authorization": FONNTE_TOKEN },
      "muteHttpExceptions": true
    });
    var json = JSON.parse(res.getContentText());
    var detected = json.device || (json.data && json.data.device) || "";
    detected = String(detected).replace(/[^0-9]/g, '');
    if (detected.indexOf("0") === 0) detected = "62" + detected.substring(1);
    if (detected && detected.length >= 10) {
      props.setProperty("BOT_WA_NUMBER", detected);
      return detected;
    }
  } catch (e) {}
  return "";
}

function buildCurrentStatusReport(ss) {
  var st = getLiveSystemState(ss);
  var teks = "📊 *STATUS & KONDISI LAHAN TERKINI*\n\n";
  teks += "🔌 *Koneksi Alat:* " + st.connLabel + "\n";
  teks += "🕒 *Update Terakhir:* " + st.updatedAt + "\n";
  if (st.hst && st.hst !== "-") teks += "🌱 *Fase Tanam:* " + st.hst + " HST\n";
  teks += "\n";

  var vpdVal = parseFloat(st.vpd);
  var vpdInfo = st.vpd + " kPa";
  if (!isNaN(vpdVal)) {
    var kondisiLingkungan = "Optimal";
    if (vpdVal < 0.4) kondisiLingkungan = "Terlalu Lembap (Risiko Jamur)";
    else if (vpdVal > 1.6) kondisiLingkungan = "Kering / Stres Panas";
    vpdInfo = st.vpd + " kPa (" + kondisiLingkungan + ")";
  }

  // Selalu tampilkan data semua sensor walaupun perangkat sedang DISCONNECTED
  teks += "📡 *Data Seluruh Sensor:*\n";
  teks += "🌡️ *Suhu Udara:* " + st.temp + " °C\n";
  teks += "💧 *Kelembapan:* " + st.hum + " %\n";
  teks += "🌿 *VPD & Lingkungan:* " + vpdInfo + "\n";
  teks += "🌬️ *Tekanan Udara:* " + st.press + " hPa\n";
  teks += "🔋 *Tegangan Baterai:* " + st.batt + " V (" + st.current + " mA)\n";
  teks += "🔊 *Kebisingan Lahan:* " + st.sound + " dB\n";
  teks += "🦅 *Deteksi Hama (AI):* " + st.ai + "\n";
  teks += "📡 *Status Radar 360°:* " + st.radar + "\n";

  if (!st.connected) {
    teks += "_⚠️ Perangkat sedang offline (menampilkan data terakhir di database)._\n";
  }
  teks += "\n";

  teks += "⚙️ *Status Aktuator & Mode:*\n";
  teks += "• Mode Kontrol: *" + st.mode + "*\n";
  teks += "• Lampu UV Perangkap: *" + st.uv + "*\n";
  teks += "• Speaker Pengusir: *" + st.spk + "*";

  return teks;
}

function buildCommandMenuText(ss) {
  var st = getLiveSystemState(ss);

  var menu = "\n\n⚡ *MENU KONTROL CEPAT (BALAS ANGKA)*\n";
  menu += "Mode Aktif: *" + st.mode + "* | Laporan Auto: *06:00 & 18:00 WIB*\n";

  menu += "\n📊 *Minta Informasi Sewaktu-waktu:*\n";
  menu += "*1* — Cek Status & Semua Sensor\n";
  menu += "*2* — Minta Laporan Rangkuman Sekarang\n";

  menu += "\n🎛️ *Kontrol Aktuator & Mode:*\n";
  menu += "*3* — 💡 Lampu UV ON\n";
  menu += "*4* — 🌑 Lampu UV OFF\n";
  menu += "*5* — 🔊 Speaker ON\n";
  menu += "*6* — 🔇 Speaker OFF\n";
  menu += "*7* — 🛠️ Mode Manual\n";
  menu += "*8* — 🤖 Mode Otomatis\n\n";

  menu += "_Ketik angka *1 - 8* lalu kirim._";
  return menu;
}

function getLiveSystemState(ss) {
  ensureSystemSetup(ss);
  var statusSheet = ss.getSheetByName("Status_Alat");
  var row = statusSheet.getRange(2, 1, 1, 16).getDisplayValues()[0];
  var rawEpoch = Number(statusSheet.getRange(2, 16).getValue()) || 0;
  var nowMs = Date.now();
  
  var isConnected = (rawEpoch > 0) && ((nowMs - rawEpoch) <= 65000);
  var connText = isConnected ? "CONNECTED" : "DISCONNECTED";
  
  if (row[1] !== connText) {
    statusSheet.getRange(2, 2).setValue(connText);
  }
  
  return {
    updatedAt: row[0],
    connected: isConnected,
    connLabel: isConnected ? "CONNECTED" : "DISCONNECTED",
    temp: row[2],
    hum: row[3],
    vpd: row[4],
    press: row[5],
    batt: row[6],
    current: row[7],
    sound: row[8],
    ai: row[9],
    radar: row[10],
    uv: row[11],
    spk: row[12],
    mode: row[13],
    hst: row[14],
    lastEpoch: rawEpoch
  };
}

function updateLiveSystemState(ss, p, saveToHistory) {
  ensureSystemSetup(ss);
  var statusSheet = ss.getSheetByName("Status_Alat");
  var cur = statusSheet.getRange(2, 1, 1, 16).getDisplayValues()[0];
  var now = new Date();
  var timestamp = Utilities.formatDate(now, "GMT+7", "dd/MM/yyyy HH:mm:ss");
  var nowMs = now.getTime();

  var connStatus = (p.conn === "DISCONNECTED") ? "DISCONNECTED" : "CONNECTED";
  var epochToSave = (connStatus === "CONNECTED") ? nowMs : (Number(cur[15]) || 0);

  function pickVal(incoming, fallback) {
    if (incoming !== undefined && incoming !== null && incoming !== "" && incoming !== "--" && incoming !== "-") {
      return String(incoming);
    }
    return fallback;
  }

  var temp = pickVal(p.temp, cur[2]);
  var hum = pickVal(p.hum, cur[3]);
  var vpd = pickVal(p.vpd, cur[4]);
  var press = pickVal(p.press, cur[5]);
  var batt = pickVal(p.batt, cur[6]);
  var current = pickVal(p.current, cur[7]);
  var sound = pickVal(p.sound, cur[8]);
  var ai = pickVal(p.fan || p.hama || p.ai, cur[9]);
  var radar = (p.radar !== undefined) ? (p.radar == "1" || String(p.radar).toUpperCase() == "TERDETEKSI" ? "TERDETEKSI" : "AMAN") : cur[10];
  var uv = (p.uv !== undefined) ? (p.uv == "1" || String(p.uv).toUpperCase() == "ON" ? "ON" : "OFF") : cur[11];
  var spk = (p.spk !== undefined) ? (p.spk == "1" || String(p.spk).toUpperCase() == "ON" ? "ON" : "OFF") : cur[12];
  var mode = (p.manual !== undefined) ? (p.manual == "1" || String(p.manual).toUpperCase() == "MANUAL" ? "MANUAL" : "AUTO") : cur[13];
  var hst = pickVal(p.hst, cur[14]);

  statusSheet.getRange(2, 1, 1, 16).setValues([[
    timestamp, connStatus, temp, hum, vpd, press, batt, current, sound, ai, radar, uv, spk, mode, hst, epochToSave
  ]]);

  var isForcePush = (p.force == "1");
  if (saveToHistory && ((connStatus === "CONNECTED" && temp !== "-") || isForcePush)) {
    var sheet = ss.getSheetByName("Log_Sensor");
    if (!sheet) {
      sheet = ss.insertSheet("Log_Sensor");
      sheet.appendRow([
        "Timestamp", "Suhu (°C)", "Kelembapan (%)", "VPD (kPa)", "Tekanan (hPa)", 
        "Baterai (V)", "Arus (mA)", "Kebisingan (dB)", "Status AI / Hama", "Status Radar", "Status Koneksi"
      ]);
      sheet.getRange("A1:K1").setFontWeight("bold").setBackground("#3563e9").setFontColor("white");
    }
    sheet.appendRow([
      timestamp, temp, hum, vpd, press, batt, current, sound, ai, radar, connStatus
    ]);
  }
}

function doGet(e) {
  var p = (e && e.parameter) ? e.parameter : {};
  try {
    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    ensureSystemSetup(ss);
    var cmd = p.cmd;
    var props = PropertiesService.getScriptProperties();

    if (cmd == "log" || cmd == "log_sensor") {
      updateLiveSystemState(ss, p, true);
      return jsonResponse({ status: "ok", action: "log" }, p);
    }
    else if (cmd == "sync_state" || cmd == "status_conn") {
      updateLiveSystemState(ss, p, false);
      return jsonResponse({ status: "ok", action: "sync_state" }, p);
    }
    else if (cmd == "save_config") {
      if (p.plantDate !== undefined) props.setProperty("PLANT_DATE", String(p.plantDate));
      if (p.hst !== undefined) updateLiveSystemState(ss, { hst: p.hst, conn: p.conn || "CONNECTED" }, false);
      return jsonResponse({ status: "ok", plantDate: props.getProperty("PLANT_DATE") || "" }, p);
    }
    else if (cmd == "get_config") {
      var st = getLiveSystemState(ss);
      return jsonResponse({
        status: "ok",
        plantDate: props.getProperty("PLANT_DATE") || "",
        uv: st.uv,
        spk: st.spk,
        mode: st.mode,
        connected: st.connected
      }, p);
    }
    else if (cmd == "send_wa") {
      var msg = p.msg || "Notifikasi Genta-IoT";
      var resWa = kirimWhatsAppFonnte(ss, msg);
      return jsonResponse({ status: "ok", fonnte: resWa }, p);
    }
    else if (cmd == "get_cmd") {
      var pendingEsp = props.getProperty("PENDING_CMD_ESP") || "NONE";
      props.setProperty("PENDING_CMD_ESP", "NONE");
      return ContentService.createTextOutput(pendingEsp);
    }
    else if (cmd == "get_cmd_web") {
      var pendingWeb = props.getProperty("PENDING_CMD_WEB") || "NONE";
      props.setProperty("PENDING_CMD_WEB", "NONE");
      return jsonResponse({ status: "ok", cmd: pendingWeb }, p);
    }
    else if (cmd == "set_wa") {
      var newNo = String(p.no || "").replace(/[^0-9]/g, '');
      if (newNo.indexOf("0") === 0) newNo = "62" + newNo.substring(1);

      if (p.conn !== undefined) {
        updateLiveSystemState(ss, p, false);
      }

      var stored = props.getProperty("WA_NUMBERS");
      var arr = stored ? JSON.parse(stored) : [];
      if (newNo && arr.indexOf(newNo) === -1) { arr.push(newNo); }
      props.setProperty("WA_NUMBERS", JSON.stringify(arr));

      // Pesan 1: Sambutan & Verifikasi Pendaftaran
      var pesanSambutan = "🌾 *SELAMAT DATANG DI GENTA-IOT*\n" +
        "✅ *Verifikasi Nomor Berhasil!*\n\n" +
        "Halo! Nomor Anda (*" + newNo + "*) telah terdaftar sebagai penerima resmi sistem pemantauan & pengendalian hama pertanian otomatis *GentaDash*.\n\n" +
        "📌 *Layanan yang Aktif untuk Nomor Ini:*\n" +
        "• 🚨 Peringatan dini otomatis saat hama terdeteksi Radar 360° / AI\n" +
        "• 🕕 Laporan rangkuman lahan otomatis setiap pukul *06:00 & 18:00 WIB*\n" +
        "• ⚡ Permintaan status *real-time* & kontrol aktuator jarak jauh\n\n" +
        "_Berikut kami kirimkan kondisi lahan terkini beserta menu kontrol Anda:_";

      var resWelcome = kirimWhatsAppFonnteRaw(ss, newNo, pesanSambutan);
      Utilities.sleep(1000);

      // Pesan 2: Laporan Status Terkini + Menu Kontrol Angka (1 - 8)
      var pesanStatusTerkini = buildCurrentStatusReport(ss);
      var resStatus = kirimWhatsAppFonnteSingle(ss, newNo, pesanStatusTerkini);

      var waSent = true;
      var waReason = "OK";
      try {
        var parsed1 = JSON.parse(resWelcome);
        var parsed2 = JSON.parse(resStatus);
        if (parsed1.status === false || parsed2.status === false) {
          waSent = false;
          waReason = parsed1.reason || parsed2.reason || "Fonnte menolak pengiriman";
        }
      } catch (errParse) {}

      return jsonResponse({
        status: "ok",
        numbers: arr,
        waSent: waSent,
        waReason: waReason
      }, p);
    }
    else if (cmd == "del_wa") {
      var delNo = String(p.no || "").replace(/[^0-9]/g, '');
      var stored = props.getProperty("WA_NUMBERS");
      var arr = stored ? JSON.parse(stored) : [];
      var idx = arr.indexOf(delNo);
      if (idx !== -1) { arr.splice(idx, 1); }
      props.setProperty("WA_NUMBERS", JSON.stringify(arr));
      return jsonResponse({ status: "ok", numbers: arr }, p);
    }
    else if (cmd == "get_wa") {
      var stored = props.getProperty("WA_NUMBERS");
      var list = stored ? JSON.parse(stored) : [];
      return jsonResponse(list, p);
    }
    else if (cmd == "test_report" || cmd == "send_report_now") {
      var resReport = kirimLaporan12Jam("Permintaan Manual Dashboard");
      return jsonResponse({ status: "ok", fonnte: resReport }, p);
    }
    else if (cmd == "setup_schedule") {
      setupJadwalLaporanOtomatis();
      return jsonResponse({ status: "ok", schedule: "06:00 & 18:00 WIB" }, p);
    }
    else if (cmd == "verify_auth") {
      var cfgAuth = getSecurityConfig(ss);
      var inputCode = String(p.code || "").trim();
      var devId = String(p.deviceId || "").trim();
      var userName = String(p.userName || "Pengguna").trim();
      var devInfo = String(p.deviceInfo || "Browser").trim();
      if (!inputCode || inputCode !== cfgAuth.authCode) {
        return jsonResponse({ status: "ok", authorized: false, message: "Kode auth salah!" }, p);
      }
      if (devId) {
        upsertAuthorizedDevice(ss, devId, userName, devInfo, cfgAuth.authVersion);
      }
      return jsonResponse({
        status: "ok",
        authorized: true,
        userName: userName,
        authVersion: cfgAuth.authVersion
      }, p);
    }
    else if (cmd == "check_auth") {
      var cfgCheck = getSecurityConfig(ss);
      var chkDevId = String(p.deviceId || "").trim();
      var chkRes = isDeviceAuthorizedServer(ss, chkDevId, p.authVersion);
      return jsonResponse({
        status: "ok",
        authorized: chkRes.authorized,
        userName: chkRes.userName || "",
        authVersion: chkRes.authorized ? cfgCheck.authVersion : ""
      }, p);
    }
    else if (cmd == "revoke_device") {
      var revId = String(p.deviceId || "").trim();
      if (revId) {
        var devSheetRev = ss.getSheetByName("Authorized_Devices");
        var rIdx = findAuthorizedDeviceRow(devSheetRev, revId);
        if (rIdx !== -1) devSheetRev.getRange(rIdx, 7).setValue("REVOKED");
      }
      return jsonResponse({ status: "ok", revoked: true }, p);
    }
    else if (cmd == "dev_login") {
      var cfgDev = getSecurityConfig(ss);
      var u = String(p.user || "").trim();
      var pw = String(p.pass || "");
      if (u !== cfgDev.devUser || pw !== cfgDev.devPass) {
        return jsonResponse({ status: "ok", devAuthenticated: false, message: "Username atau password developer salah!" }, p);
      }
      return jsonResponse({
        status: "ok",
        devAuthenticated: true,
        authCode: cfgDev.authCode,
        authVersion: cfgDev.authVersion,
        devUser: cfgDev.devUser,
        activeDevices: countActiveAuthorizedDevices(ss, cfgDev.authVersion),
        devices: getAuthorizedDevicesList(ss, cfgDev.authVersion)
      }, p);
    }
    else if (cmd == "get_devices") {
      var cfgList = getSecurityConfig(ss);
      if (String(p.devUser || "").trim() !== cfgList.devUser || String(p.devPass || "") !== cfgList.devPass) {
        return jsonResponse({ status: "ok", authorized: false, message: "Otorisasi developer gagal." }, p);
      }
      return jsonResponse({
        status: "ok",
        authorized: true,
        activeDevices: countActiveAuthorizedDevices(ss, cfgList.authVersion),
        devices: getAuthorizedDevicesList(ss, cfgList.authVersion)
      }, p);
    }
    else if (cmd == "revoke_device_admin") {
      var cfgRevAdm = getSecurityConfig(ss);
      if (String(p.devUser || "").trim() !== cfgRevAdm.devUser || String(p.devPass || "") !== cfgRevAdm.devPass) {
        return jsonResponse({ status: "ok", updated: false, message: "Otorisasi developer gagal." }, p);
      }
      var targetId = String(p.targetDeviceId || "").trim();
      if (targetId) {
        var devSheetAdm = ss.getSheetByName("Authorized_Devices");
        var admIdx = findAuthorizedDeviceRow(devSheetAdm, targetId);
        if (admIdx !== -1) devSheetAdm.getRange(admIdx, 7).setValue("REVOKED");
      }
      return jsonResponse({
        status: "ok",
        updated: true,
        activeDevices: countActiveAuthorizedDevices(ss, cfgRevAdm.authVersion),
        devices: getAuthorizedDevicesList(ss, cfgRevAdm.authVersion)
      }, p);
    }
    else if (cmd == "update_auth_code") {
      var cfgUpd = getSecurityConfig(ss);
      var dUser = String(p.devUser || "").trim();
      var dPass = String(p.devPass || "");
      if (dUser !== cfgUpd.devUser || dPass !== cfgUpd.devPass) {
        return jsonResponse({ status: "ok", updated: false, message: "Otorisasi developer gagal." }, p);
      }
      var newCode = String(p.newAuthCode || "").trim();
      if (newCode.length < 4) {
        return jsonResponse({ status: "ok", updated: false, message: "Kode auth minimal 4 karakter." }, p);
      }
      var nextVer = String((parseInt(cfgUpd.authVersion, 10) || 1) + 1);
      setSecurityConfigValue(ss, "AUTH_CODE", newCode);
      setSecurityConfigValue(ss, "AUTH_VERSION", nextVer);
      if (p.keepDevices !== "1") {
        revokeAllAuthorizedDevices(ss);
      }
      return jsonResponse({
        status: "ok",
        updated: true,
        authVersion: nextVer,
        activeDevices: countActiveAuthorizedDevices(ss, nextVer)
      }, p);
    }
    else if (cmd == "update_dev_creds") {
      var cfgCred = getSecurityConfig(ss);
      var curU = String(p.devUser || "").trim();
      var curP = String(p.devPass || "");
      if (curU !== cfgCred.devUser || curP !== cfgCred.devPass) {
        return jsonResponse({ status: "ok", updated: false, message: "Password developer saat ini salah." }, p);
      }
      var newU = String(p.newDevUser || "").trim();
      var newP = String(p.newDevPass || "");
      if (newU.length < 3 || newP.length < 4) {
        return jsonResponse({ status: "ok", updated: false, message: "Username min 3 karakter & password min 4 karakter." }, p);
      }
      setSecurityConfigValue(ss, "DEV_USER", newU);
      setSecurityConfigValue(ss, "DEV_PASS", newP);
      return jsonResponse({ status: "ok", updated: true, devUser: newU }, p);
    }
    else if (cmd == "revoke_all_devices") {
      var cfgRevAll = getSecurityConfig(ss);
      if (String(p.devUser || "").trim() !== cfgRevAll.devUser || String(p.devPass || "") !== cfgRevAll.devPass) {
        return jsonResponse({ status: "ok", updated: false, message: "Otorisasi developer gagal." }, p);
      }
      var nextVerAll = String((parseInt(cfgRevAll.authVersion, 10) || 1) + 1);
      setSecurityConfigValue(ss, "AUTH_VERSION", nextVerAll);
      revokeAllAuthorizedDevices(ss);
      return jsonResponse({ status: "ok", updated: true, authVersion: nextVerAll, activeDevices: 0 }, p);
    }

    return jsonResponse({ status: "ok", message: "Genta-IoT Webhook Active" }, p);
  } catch (err) {
    return jsonResponse({ status: "error", message: err.message }, p);
  }
}

function doPost(e) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  ensureSystemSetup(ss);
  var props = PropertiesService.getScriptProperties();
  var timestamp = Utilities.formatDate(new Date(), "GMT+7", "dd/MM/yyyy HH:mm:ss");
  
  try {
    var pesanMsk = "";
    var sender = "";
    var deviceNo = "";
    
    if (e.postData && e.postData.contents) {
      try {
        var data = JSON.parse(e.postData.contents);
        pesanMsk = data.message || data.text || data.button_id || "";
        sender = data.sender || "";
        deviceNo = data.device || "";
      } catch (err) {
        pesanMsk = (e.parameter && (e.parameter.message || e.parameter.text)) || "";
        sender = (e.parameter && e.parameter.sender) || "";
        deviceNo = (e.parameter && e.parameter.device) || "";
      }
    } else if (e.parameter) {
      pesanMsk = e.parameter.message || e.parameter.text || "";
      sender = e.parameter.sender || "";
      deviceNo = e.parameter.device || "";
    }

    deviceNo = String(deviceNo).replace(/[^0-9]/g, '');
    if (deviceNo && deviceNo.length >= 10) {
      props.setProperty("BOT_WA_NUMBER", deviceNo);
    }
    
    var cmdText = String(pesanMsk).toUpperCase().trim();
    sender = String(sender).replace(/[^0-9]/g, '');
    
    catatWebhookLog(ss, timestamp, sender, cmdText, "DITERIMA");
    
    if (!sender || !cmdText) {
      return ContentService.createTextOutput(JSON.stringify({"status": true})).setMimeType(ContentService.MimeType.JSON);
    }

    var st = getLiveSystemState(ss);
    
    if (cmdText == "1" || cmdText == "STATUS" || cmdText.indexOf("CEK STATUS") !== -1) {
      kirimWhatsAppFonnteSingle(ss, sender, buildCurrentStatusReport(ss));
    } 
    else if (cmdText == "2" || cmdText == "LAPORAN" || cmdText.indexOf("LAPORAN") !== -1) {
      var laporanText = generateLaporan12JamText(ss, "Permintaan Manual via WhatsApp");
      kirimWhatsAppFonnteSingle(ss, sender, laporanText);
    }
    else if (cmdText == "3" || cmdText == "LAMPU ON" || cmdText == "UV ON") {
      props.setProperty("PENDING_CMD_ESP", "UV_ON");
      props.setProperty("PENDING_CMD_WEB", "UV_ON");
      updateLiveSystemState(ss, { uv: "ON", manual: "MANUAL", conn: st.connected ? "CONNECTED" : "DISCONNECTED" }, false);
      
      var msgUvOn = "💡 *LAMPU UV: ON* (Mode: *MANUAL*)\nPerintah menyalakan Lampu UV telah dikirim.";
      if (!st.connected) msgUvOn += "\n⚠️ _Alat sedang DISCONNECTED, perintah masuk antrean._";
      kirimWhatsAppFonnteSingle(ss, sender, msgUvOn);
    } 
    else if (cmdText == "4" || cmdText == "LAMPU OFF" || cmdText == "UV OFF") {
      props.setProperty("PENDING_CMD_ESP", "UV_OFF");
      props.setProperty("PENDING_CMD_WEB", "UV_OFF");
      updateLiveSystemState(ss, { uv: "OFF", manual: "MANUAL", conn: st.connected ? "CONNECTED" : "DISCONNECTED" }, false);
      
      var msgUvOff = "🌑 *LAMPU UV: OFF* (Mode: *MANUAL*)\nPerintah mematikan Lampu UV telah dikirim.";
      if (!st.connected) msgUvOff += "\n⚠️ _Alat sedang DISCONNECTED, perintah masuk antrean._";
      kirimWhatsAppFonnteSingle(ss, sender, msgUvOff);
    } 
    else if (cmdText == "5" || cmdText == "SPEAKER ON" || cmdText == "SUARA ON") {
      props.setProperty("PENDING_CMD_ESP", "SPK_ON");
      props.setProperty("PENDING_CMD_WEB", "SPK_ON");
      updateLiveSystemState(ss, { spk: "ON", manual: "MANUAL", conn: st.connected ? "CONNECTED" : "DISCONNECTED" }, false);
      
      var msgSpkOn = "🔊 *SPEAKER AKUSTIK: ON* (Mode: *MANUAL*)\nSpeaker pengusir hama diaktifkan selama 1 menit.";
      if (!st.connected) msgSpkOn += "\n⚠️ _Alat sedang DISCONNECTED, perintah masuk antrean._";
      kirimWhatsAppFonnteSingle(ss, sender, msgSpkOn);
    } 
    else if (cmdText == "6" || cmdText == "SPEAKER OFF" || cmdText == "SUARA OFF") {
      props.setProperty("PENDING_CMD_ESP", "SPK_OFF");
      props.setProperty("PENDING_CMD_WEB", "SPK_OFF");
      updateLiveSystemState(ss, { spk: "OFF", conn: st.connected ? "CONNECTED" : "DISCONNECTED" }, false);
      
      var msgSpkOff = "🔇 *SPEAKER AKUSTIK: OFF*\nPerintah mematikan Speaker pengusir hama telah dikirim.";
      if (!st.connected) msgSpkOff += "\n⚠️ _Alat sedang DISCONNECTED, perintah masuk antrean._";
      kirimWhatsAppFonnteSingle(ss, sender, msgSpkOff);
    }
    else if (cmdText == "7" || cmdText == "MANUAL" || cmdText == "MODE MANUAL") {
      props.setProperty("PENDING_CMD_ESP", "MODE_MANUAL");
      props.setProperty("PENDING_CMD_WEB", "MODE_MANUAL");
      updateLiveSystemState(ss, { manual: "MANUAL", conn: st.connected ? "CONNECTED" : "DISCONNECTED" }, false);
      kirimWhatsAppFonnteSingle(ss, sender, "🛠️ *MODE MANUAL AKTIF*\nKendali aktuator diambil alih oleh pengguna.");
    }
    else if (cmdText == "8" || cmdText == "AUTO" || cmdText == "MODE AUTO" || cmdText == "OTOMATIS") {
      props.setProperty("PENDING_CMD_ESP", "MODE_AUTO");
      props.setProperty("PENDING_CMD_WEB", "MODE_AUTO");
      updateLiveSystemState(ss, { manual: "AUTO", conn: st.connected ? "CONNECTED" : "DISCONNECTED" }, false);
      kirimWhatsAppFonnteSingle(ss, sender, "🤖 *MODE OTOMATIS AKTIF*\nSistem kembali ke kendali otonom Sensor Fusion AI & jadwal UV malam.");
    }
    else if (cmdText == "0" || cmdText == "MENU" || cmdText == "HELP" || cmdText == "TES" || cmdText == "HI" || cmdText == "HALO") {
      kirimWhatsAppFonnteSingle(ss, sender, "👋 Halo! *GentaBot* aktif.\n🔌 *Status Alat:* " + st.connLabel);
    }

    return ContentService.createTextOutput(JSON.stringify({"status": true})).setMimeType(ContentService.MimeType.JSON);
    
  } catch (err) {
    catatWebhookLog(ss, timestamp, "ERROR", err.message, "GAGAL");
    return ContentService.createTextOutput(JSON.stringify({"status": false, "error": err.message})).setMimeType(ContentService.MimeType.JSON);
  }
}

// =======================================================================
// LAPORAN RANGKUMAN OTOMATIS (06:00 & 18:00 WIB) & SEWAKTU-WAKTU
// =======================================================================
function parseIndoTimestamp(tsStr) {
  if (tsStr instanceof Date) return tsStr.getTime();
  var s = String(tsStr).trim();
  var m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})$/);
  if (m) {
    var iso = m[3] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[1]).slice(-2) + "T" +
              ("0" + m[4]).slice(-2) + ":" + m[5] + ":" + m[6] + "+07:00";
    return new Date(iso).getTime();
  }
  var parsed = Date.parse(s);
  return isNaN(parsed) ? 0 : parsed;
}

function generateLaporan12JamText(ss, triggerSource) {
  var st = getLiveSystemState(ss);
  var sheet = ss.getSheetByName("Log_Sensor");
  var now = new Date();
  var jamSekarang = Number(Utilities.formatDate(now, "GMT+7", "H"));
  var sesiLabel = triggerSource
    ? triggerSource
    : ((jamSekarang >= 5 && jamSekarang < 12)
        ? "Laporan Terjadwal Pagi (Sesi Malam 18:00 – 06:00 WIB)"
        : "Laporan Terjadwal Sore (Sesi Siang 06:00 – 18:00 WIB)");
  var waktuLaporan = Utilities.formatDate(now, "GMT+7", "dd/MM/yyyy HH:mm") + " WIB";

  var teks = "📋 *LAPORAN MONITORING LAHAN GENTA-IOT*\n";
  teks += "🗓️ *" + sesiLabel + "*\n";
  teks += "🕒 *Waktu:* " + waktuLaporan + "\n";
  teks += "🔌 *Status Alat:* " + st.connLabel + " | *Mode:* " + st.mode + "\n";
  if (st.hst && st.hst !== "-") teks += "🌱 *Fase Pertumbuhan:* " + st.hst + " HST\n";
  teks += "\n";

  if (!sheet || sheet.getLastRow() <= 1) {
    teks += "⚠️ Belum ada riwayat data sensor yang tercatat dalam 12 jam terakhir.";
    return teks;
  }

  var lastRow = sheet.getLastRow();
  var values = sheet.getRange(2, 1, lastRow - 1, 10).getDisplayValues();
  var cutoffMs = now.getTime() - (12 * 60 * 60 * 1000);

  var temps = [], hums = [], vpds = [], batts = [], currs = [], sounds = [];
  var countBurung = 0, countTikus = 0, countRadar = 0, totalLogs = 0;

  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var rowMs = parseIndoTimestamp(r[0]);
    if (rowMs >= cutoffMs) {
      totalLogs++;
      var t = parseFloat(r[1]); if (!isNaN(t)) temps.push(t);
      var h = parseFloat(r[2]); if (!isNaN(h)) hums.push(h);
      var v = parseFloat(r[3]); if (!isNaN(v)) vpds.push(v);
      var b = parseFloat(r[5]); if (!isNaN(b)) batts.push(b);
      var c = parseFloat(r[6]); if (!isNaN(c)) currs.push(c);
      var s = parseFloat(r[7]); if (!isNaN(s)) sounds.push(s);

      var aiTxt = String(r[8]).toUpperCase();
      if (aiTxt.indexOf("BURUNG") !== -1) countBurung++;
      if (aiTxt.indexOf("TIKUS") !== -1 || aiTxt.indexOf("HEWAN") !== -1) countTikus++;
      if (String(r[9]).toUpperCase() === "TERDETEKSI") countRadar++;
    }
  }

  if (totalLogs === 0) {
    teks += "⚠️ Tidak ada sampel log dalam 12 jam terakhir.\n";
    teks += "• Pembacaan Terakhir (" + st.updatedAt + "): Suhu " + st.temp + "°C, Kelembapan " + st.hum + "%, Baterai " + st.batt + "V.";
    return teks;
  }

  function stats(arr, dec) {
    if (arr.length === 0) return { avg: "-", min: "-", max: "-" };
    var sum = 0, mn = arr[0], mx = arr[0];
    for (var j = 0; j < arr.length; j++) {
      sum += arr[j];
      if (arr[j] < mn) mn = arr[j];
      if (arr[j] > mx) mx = arr[j];
    }
    return {
      avg: (sum / arr.length).toFixed(dec),
      min: mn.toFixed(dec),
      max: mx.toFixed(dec)
    };
  }

  var sTemp = stats(temps, 1);
  var sHum = stats(hums, 1);
  var sVpd = stats(vpds, 2);
  var sBatt = stats(batts, 2);
  var sCurr = stats(currs, 1);
  var sSnd = stats(sounds, 1);

  teks += "📊 *Ringkasan Mikroklimat (" + totalLogs + " sampel):*\n";
  teks += "• 🌡️ Suhu: Rata-rata *" + sTemp.avg + " °C* (Min " + sTemp.min + "° / Maks " + sTemp.max + "°)\n";
  teks += "• 💧 Kelembapan: Rata-rata *" + sHum.avg + " %* (Min " + sHum.min + "% / Maks " + sHum.max + "%)\n";
  teks += "• 🌿 VPD Rata-rata: *" + sVpd.avg + " kPa*\n\n";

  teks += "🔋 *Kesehatan Energi & Baterai:*\n";
  if (batts.length > 0) {
    teks += "• Tegangan: *" + batts[0].toFixed(2) + " V* ➔ *" + batts[batts.length - 1].toFixed(2) + " V* (Min " + sBatt.min + " V)\n";
  }
  teks += "• Arus Rata-rata: *" + sCurr.avg + " mA*\n\n";

  teks += "🛡️ *Aktivitas Hama & Akustik (12 Jam):*\n";
  teks += "• 🔊 Kebisingan: Rata-rata *" + sSnd.avg + " dB* (Puncak *" + sSnd.max + " dB*)\n";
  teks += "• 🦅 Deteksi AI Burung: *" + countBurung + "x*\n";
  teks += "• 🐀 Deteksi AI Tikus/Hewan: *" + countTikus + "x*\n";
  teks += "• 📡 Pemicuan Radar 360°: *" + countRadar + "x*\n";
  teks += "• ⚙️ Aktuator: UV *" + st.uv + "* | Speaker *" + st.spk + "*";

  return teks;
}

function kirimLaporan12Jam(triggerSource) {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var laporan = generateLaporan12JamText(ss, triggerSource || "");
  return kirimWhatsAppFonnte(ss, laporan);
}

// =======================================================================
// LOG & PENGIRIMAN WHATSAPP VIA FONNTE
// =======================================================================
function catatWebhookLog(ss, time, sender, msg, status) {
  var logSheet = ss.getSheetByName("Webhook_Log");
  if (!logSheet) {
    logSheet = ss.insertSheet("Webhook_Log");
    logSheet.appendRow(["Waktu", "Pengirim", "Pesan Masuk", "Status"]);
  }
  logSheet.appendRow([time, sender, msg, status]);
}

function kirimWhatsAppFonnteRaw(ss, number, messageText) {
  var res = UrlFetchApp.fetch("https://api.fonnte.com/send", {
    "method": "post",
    "headers": { "Authorization": FONNTE_TOKEN },
    "payload": { "target": number, "message": messageText },
    "muteHttpExceptions": true
  });
  var body = res.getContentText();
  var ts = Utilities.formatDate(new Date(), "GMT+7", "dd/MM/yyyy HH:mm:ss");
  catatWebhookLog(ss, ts, number, "FONNTE_WELCOME", body);
  return body;
}

function kirimWhatsAppFonnteSingle(ss, number, text) {
  var fullMessage = text + buildCommandMenuText(ss);
  var res = UrlFetchApp.fetch("https://api.fonnte.com/send", {
    "method": "post",
    "headers": { "Authorization": FONNTE_TOKEN },
    "payload": { "target": number, "message": fullMessage },
    "muteHttpExceptions": true
  });
  var body = res.getContentText();
  var ts = Utilities.formatDate(new Date(), "GMT+7", "dd/MM/yyyy HH:mm:ss");
  catatWebhookLog(ss, ts, number, "FONNTE_TX", body);
  return body;
}

function kirimWhatsAppFonnte(ss, text) {
  var stored = PropertiesService.getScriptProperties().getProperty("WA_NUMBERS");
  var arr = stored ? JSON.parse(stored) : [];
  if (arr.length === 0) return "NO_RECIPIENTS";

  var fullMessage = text + buildCommandMenuText(ss);
  var res = UrlFetchApp.fetch("https://api.fonnte.com/send", {
    "method": "post",
    "headers": { "Authorization": FONNTE_TOKEN },
    "payload": { "target": arr.join(","), "message": fullMessage },
    "muteHttpExceptions": true
  });
  var body = res.getContentText();
  var ts = Utilities.formatDate(new Date(), "GMT+7", "dd/MM/yyyy HH:mm:ss");
  catatWebhookLog(ss, ts, arr.join(","), "FONNTE_BROADCAST", body);
  return body;
}