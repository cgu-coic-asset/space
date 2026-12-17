/**
 * 一鍵初始化：在 Apps Script 編輯器選 setup → 執行。
 * 建立（或沿用）資料夾、試算表、分頁與欄位，並把 ID 記到指令碼屬性。
 * 可重複執行：已存在的東西一律沿用，只補缺少的部分，不刪任何資料。
 */

function setup() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    const report = [];

    const folders = { ROOT: ensureRootFolder_(props, report) };
    FOLDERS.forEach(function (f) {
      folders[f.key] = ensureChildFolder_(folders[f.parent], f.name, report);
    });
    Object.keys(folders).forEach(function (key) {
      props.setProperty('FOLDER_' + key, folders[key].getId());
    });

    const books = {};
    Object.keys(SCHEMA).forEach(function (key) {
      books[key] = ensureSpreadsheet_(props, 'SHEET_' + key, SCHEMA[key].name, folders.DATA, report);
      ensureSheets_(books[key], SCHEMA[key].sheets, report);
    });

    const logName = 'LOG_' + Utilities.formatDate(new Date(), TZ, 'yyyy');
    const logBook = ensureSpreadsheet_(props, 'SHEET_' + logName, logName, folders.DATA, report);
    ensureSheets_(logBook, { 'LOG': LOG_COLUMNS }, report);

    const sys = books.SYSTEM;
    seedSettings_(sys.getSheetByName('設定'), report);
    seedFirstAdmin_(sys.getSheetByName('管理者'), report);
    seedSpaces_(sys.getSheetByName('空間'), report);
    seedList_(sys.getSheetByName('指導教授'), '中文', DEFAULT_ADVISORS.map(function (a, i) {
      return { '中文': a[0], '英文': a[1], '狀態': '啟用', '排序': String(i + 1) };
    }), report);
    seedList_(sys.getSheetByName('物品類別'), '代碼', DEFAULT_CATEGORIES.map(function (c, i) {
      return { '代碼': c.code, '名稱': c.name, '狀態': '啟用', '排序': String(i + 1) };
    }), report);
    seedList_(sys.getSheetByName('入口'), '代碼', DEFAULT_PORTAL.map(function (e, i) { return Object.assign({ '排序': String(i + 1) }, e); }), report);
    seedList_(sys.getSheetByName('身分順位'), '身分', IDENTITIES.map(function (x) { return { '身分': x, '順位': tierOf(x) }; }), report);

    appendRow_(logBook.getSheetByName('LOG'), {
      '時間': now_(), '操作者Email': Session.getEffectiveUser().getEmail(), '操作者姓名': '系統', '動作': '系統初始化',
      '對象類型': '系統', '改後': report.join('\n').slice(0, 45000), '來源': '系統',
    });

    Logger.log('初始化完成：\n' + report.join('\n'));
    return report;
  } finally {
    lock.releaseLock();
  }
}

/**
 * 授權：新增功能用到新權限時，在編輯器執行一次，授權畫面請全部勾選。
 * 權限清單在 appsscript.json 的 oauthScopes。
 */
function authorize() {
  DriveApp.getRootFolder();
  SpreadsheetApp.getActive();
  UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true });
  Logger.log('授權完成，今日剩餘寄信額度：' + MailApp.getRemainingDailyQuota());
}

/** 列出目前記錄的資料夾與試算表，確認 setup 結果用。 */
function showSetup() {
  const props = PropertiesService.getScriptProperties().getProperties();
  Object.keys(props).sort().forEach(function (k) {
    if (k.indexOf('FOLDER_') !== 0 && k.indexOf('SHEET_') !== 0) return;
    let name;
    try {
      name = DriveApp.getFileById(props[k]).getName();
    } catch (e) {
      try { name = DriveApp.getFolderById(props[k]).getName(); } catch (e2) { name = '（找不到）'; }
    }
    Logger.log(k + '：' + name + '（' + props[k] + '）');
  });
}

/**
 * 安裝排程（在編輯器以存放帳號執行一次；重跑不會重複安裝）。
 * dailyJob：每天早上 7 點：逾期未交作廢、到期提醒、到期轉待刪卡、個資遮蔽、寄待辦彙整。
 */
function installTriggers() {
  const want = [
    { fn: 'dailyJob', text: '每天 7 點', make: function (b) { return b.everyDays(1).atHour(7); } },
  ];
  const have = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  const report = [];
  want.forEach(function (w) {
    if (have.indexOf(w.fn) !== -1) { report.push('沿用 ' + w.fn); return; }
    w.make(ScriptApp.newTrigger(w.fn).timeBased()).inTimezone(TZ).create();
    report.push('安裝 ' + w.fn + '（' + w.text + '）');
  });
  console.log(report.join('\n'));
  return report;
}

function ensureRootFolder_(props, report) {
  const id = props.getProperty('FOLDER_ROOT');
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) { report.push('沿用 資料夾 ' + ROOT_FOLDER_NAME); return f; }
    } catch (e) { /* 被刪掉了，往下重找或重建 */ }
  }
  return ensureChildFolder_(DriveApp.getRootFolder(), ROOT_FOLDER_NAME, report);
}

function ensureChildFolder_(parent, name, report) {
  const it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) { report.push('沿用 資料夾 ' + name); return f; }
  }
  report.push('建立 資料夾 ' + name);
  return parent.createFolder(name);
}

function ensureSpreadsheet_(props, propKey, name, folder, report) {
  const id = props.getProperty(propKey);
  if (id) {
    try {
      if (!DriveApp.getFileById(id).isTrashed()) {
        report.push('沿用 試算表 ' + name);
        return SpreadsheetApp.openById(id);
      }
    } catch (e) { /* 被刪掉了，往下重找或重建 */ }
  }
  const it = folder.getFilesByName(name);
  while (it.hasNext()) {
    const file = it.next();
    if (!file.isTrashed() && file.getMimeType() === MimeType.GOOGLE_SHEETS) {
      props.setProperty(propKey, file.getId());
      report.push('沿用 試算表 ' + name);
      return SpreadsheetApp.openById(file.getId());
    }
  }
  const ss = SpreadsheetApp.create(name);
  DriveApp.getFileById(ss.getId()).moveTo(folder);
  props.setProperty(propKey, ss.getId());
  report.push('建立 試算表 ' + name);
  return ss;
}

function ensureSheets_(ss, sheetDefs, report) {
  Object.keys(sheetDefs).forEach(function (title) {
    let sh = ss.getSheetByName(title);
    if (!sh) {
      sh = ss.insertSheet(title);
      report.push('建立 分頁 ' + ss.getName() + '／' + title);
    }
    ensureHeaders_(sh, sheetDefs[title], report);
  });
  // 刪掉新試算表附帶的空白預設分頁
  ss.getSheets().forEach(function (sh) {
    const n = sh.getName();
    if (!sheetDefs[n] && ss.getSheets().length > 1 && sh.getLastRow() === 0 && /^(工作表|Sheet)\s?1$/.test(n)) {
      ss.deleteSheet(sh);
    }
  });
}

function ensureHeaders_(sh, headers, report) {
  const lastCol = sh.getLastColumn();
  const existing = lastCol ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
  const missing = headers.filter(function (h) { return existing.indexOf(h) === -1; });
  if (missing.length) {
    sh.getRange(1, existing.length + 1, 1, missing.length).setValues([missing]);
    report.push((existing.length ? '補欄位 ' : '寫入欄位 ') + sh.getParent().getName() + '／' + sh.getName() + '：' + missing.join('、'));
  }
  const total = existing.length + missing.length;
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, total).setFontWeight('bold').setBackground('#eef2f7');
  // 全部存成純文字，避免學號、卡號開頭的 0 或日期被試算表自動轉換
  if (sh.getMaxRows() > 1) sh.getRange(2, 1, sh.getMaxRows() - 1, total).setNumberFormat('@');
}

var SETTING_NOTES = {
  '預設最長使用月數': '空間沒設「最長使用月數」時用（一學期約 6 個月）',
  '預設到期提醒天數': '空間沒設「到期提醒天數」時用',
  '簽名表繳交天數': '申請後幾天內要交簽名表，逾期自動作廢',
  '個資保留年數': '單子終止後保留幾年，之後遮蔽個資、刪除掃描檔',
  '系統網址': '信件裡的連結；空白用 ' + DEFAULT_SITE_URL,
  '預設第二順位最長使用月數': '順位 2 以上（交換生及其他）的最長使用月數；空間沒設「第二順位最長使用月數」時用',
  '讀卡保留天數': '核可後幾天內要來讀卡，逾期自動作廢、釋出名額（前 2 天寄提醒）',
  '使用確認日': '每月幾號寄「仍在使用嗎？」確認信',
  '使用確認回覆天數': '確認信寄出後幾天內要回覆，沒回覆列入「未確認使用」',
  '第一順位無人候補自動延長': '是／否：順位 1 到期時沒有人候補就自動再延一期',
  '第二順位無人候補自動延長': '是／否：順位 2 以上到期時沒有人候補就自動再延一期',
};

function seedSettings_(sh, report) {
  const have = {};
  readRows_(sh).forEach(function (r) { have[r['鍵']] = true; });
  const defaults = Object.assign({}, DEFAULT_SETTINGS, { '系統網址': DEFAULT_SITE_URL });
  Object.keys(defaults).forEach(function (k) {
    if (have[k]) return;
    appendRow_(sh, { '鍵': k, '值': defaults[k], '說明': SETTING_NOTES[k] || '', '修改時間': now_(), '修改者': '系統初始化' });
    report.push('預設設定 ' + k + '＝' + defaults[k]);
  });
}

function seedFirstAdmin_(sh, report) {
  const hasTop = readRows_(sh).some(function (r) { return normalizeLevel(r['等級']) === ROLE_SUPER && r['狀態'] === '啟用'; });
  if (hasTop) { report.push('沿用 Super'); return; }
  appendRow_(sh, { 'Email': INITIAL_ADMIN_EMAIL, '等級': ROLE_SUPER, '狀態': '啟用', '備註': '系統初始化建立', '建立時間': now_() });
  report.push('建立 Super ' + INITIAL_ADMIN_EMAIL);
}

function seedSpaces_(sh, report) {
  if (readRows_(sh).length) { report.push('沿用 空間設定'); return; }
  const base = {
    '最長使用月數': '', '到期提醒天數': '', '簽核欄位': DEFAULT_SIGNERS, '使用規範': DEFAULT_TERMS_ZH,
    '使用規範英文': DEFAULT_TERMS_EN, '聯絡電話': '(03)211-8800 分機 2503', '修改時間': now_(), '修改者': '系統初始化',
  };
  appendRow_(sh, Object.assign({}, base, {
    '空間代碼': 'Lab0306', '名稱': '臨時研究空間 Lab0306', '英文名稱': 'Temporary Research Space Lab0306', '開放申請': '是',
    '人數上限': '24', '座位編號': '1-24', '排序': '1',
  }));
  appendRow_(sh, Object.assign({}, base, {
    '空間代碼': 'Lab0307', '名稱': 'Lab0307 教室', '英文名稱': 'Classroom Lab0307', '開放申請': '否', '人數上限': '1', '座位編號': '',
    '排序': '2',
  }));
  report.push('建立 空間 Lab0306（開放）、Lab0307（不開放）；負責人與聯絡信箱請到空間設定填');
}

function seedList_(sh, keyField, rows, report) {
  if (readRows_(sh).length) { report.push('沿用 ' + sh.getName()); return; }
  appendRows_(sh, rows);
  report.push('建立 ' + sh.getName() + ' ' + rows.length + ' 筆');
}
