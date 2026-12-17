/**
 * Apps Script 模擬器（只供本機測試與 dev-server 用）：用記憶體模擬試算表、雲端硬碟、寄信等服務，
 * 把 shared/ 與 gas/ 載入同一個 vm 環境，就能在 node 跑完整流程。只實作本專案用到的 API。
 * 登入：idToken 寫成 'dev:<email>' 即視為該 Email 已登入。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
// shared 檔案載入順序：被依賴的先載
const SHARED = ['errors', 'dates', 'space', 'auth', 'reg', 'task', 'change', 'items', 'mail', 'migrate', 'record', 'portal'];
const GAS_FIRST = ['Schema', 'Config'];

function createSim(opts) {
  const o = opts || {};
  let seq = 0;
  const newId = (p) => p + (++seq).toString(36).padStart(6, '0');
  const files = {}; // id -> file / folder / spreadsheet
  const mails = [];
  const props = {};
  const cache = {};

  // ---------- 試算表 ----------
  function makeRange(sheet, r, c, nr, nc) {
    const range = {
      getValues() {
        const out = [];
        for (let i = 0; i < nr; i++) {
          const row = [];
          for (let j = 0; j < nc; j++) {
            const v = (sheet._data[r - 1 + i] || [])[c - 1 + j];
            row.push(v === undefined || v === null ? '' : v);
          }
          out.push(row);
        }
        return out;
      },
      setValues(vals) {
        if (vals.length !== nr || vals.some((x) => x.length !== nc)) throw new Error('setValues 大小不符');
        for (let i = 0; i < nr; i++) {
          while (sheet._data.length < r + i) sheet._data.push([]);
          for (let j = 0; j < nc; j++) sheet._data[r - 1 + i][c - 1 + j] = vals[i][j];
        }
        if (sheet._max < r + nr - 1) sheet._max = r + nr - 1;
        return range;
      },
      setValue(v) { return range.setValues([[v]]); },
      clearContent() {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (sheet._data[r - 1 + i]) sheet._data[r - 1 + i][c - 1 + j] = '';
        return range;
      },
      getFontLines() {
        const out = [];
        for (let i = 0; i < nr; i++) {
          const row = [];
          for (let j = 0; j < nc; j++) row.push(((sheet._lines[r - 1 + i] || [])[c - 1 + j]) || 'none');
          out.push(row);
        }
        return out;
      },
      setNumberFormat() { return range; }, setFontWeight() { return range; }, setBackground() { return range; },
    };
    return range;
  }
  function makeSheet(ss, name) {
    const sheet = {
      _data: [], _lines: [], _max: 1000, _name: name,
      getName: () => sheet._name, getParent: () => ss,
      getLastRow() {
        for (let i = sheet._data.length - 1; i >= 0; i--) if ((sheet._data[i] || []).some((v) => v !== '' && v !== undefined && v !== null)) return i + 1;
        return 0;
      },
      getLastColumn() { return sheet._data.reduce((m, row) => { let k = 0; (row || []).forEach((v, j) => { if (v !== '' && v !== undefined && v !== null) k = j + 1; }); return Math.max(m, k); }, 0); },
      getMaxRows: () => sheet._max,
      insertRowsAfter(after, n) { sheet._max += n; },
      getRange(r, c, nr, nc) { return makeRange(sheet, r, c, nr || 1, nc || 1); },
      getDataRange() { return makeRange(sheet, 1, 1, Math.max(sheet.getLastRow(), 1), Math.max(sheet.getLastColumn(), 1)); },
      setFrozenRows() {},
    };
    return sheet;
  }
  function makeSpreadsheet(name) {
    const ss = { _id: newId('ss'), _name: name, _sheets: [], _trashed: false, _kind: 'sheet' };
    Object.assign(ss, {
      getId: () => ss._id, getName: () => ss._name, getSheets: () => ss._sheets.slice(),
      getSheetByName: (n) => ss._sheets.find((s) => s._name === n) || null,
      insertSheet(n) { const s = makeSheet(ss, n); ss._sheets.push(s); return s; },
      deleteSheet(s) { ss._sheets = ss._sheets.filter((x) => x !== s); },
      // 雲端硬碟檔案介面
      isTrashed: () => ss._trashed, getMimeType: () => 'application/vnd.google-apps.spreadsheet',
      moveTo(folder) { ss._parent = folder; }, setTrashed(t) { ss._trashed = t; },
    });
    ss.insertSheet('工作表1');
    files[ss._id] = ss;
    return ss;
  }

  // ---------- 雲端硬碟 ----------
  function iter(list) { let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] }; }
  function makeFolder(name, parent) {
    const f = { _id: newId('fd'), _name: name, _parent: parent, _trashed: false, _kind: 'folder' };
    Object.assign(f, {
      getId: () => f._id, getName: () => f._name, isTrashed: () => f._trashed,
      getFoldersByName: (n) => iter(Object.values(files).filter((x) => x._kind === 'folder' && x._parent === f && x._name === n)),
      getFilesByName: (n) => iter(Object.values(files).filter((x) => x._kind !== 'folder' && x._parent === f && (x._name === n))),
      createFolder: (n) => makeFolder(n, f),
      createFile(blob) {
        const file = { _id: newId('fl'), _name: blob.getName(), _parent: f, _trashed: false, _kind: 'file', _blob: blob };
        Object.assign(file, { getId: () => file._id, getName: () => file._name, isTrashed: () => file._trashed,
          setTrashed: (t) => { file._trashed = t; }, getBlob: () => file._blob, getMimeType: () => file._blob.getContentType() });
        files[file._id] = file;
        return file;
      },
    });
    files[f._id] = f;
    return f;
  }
  const rootFolder = makeFolder('我的雲端硬碟', null);
  const get = (id) => { const x = files[id]; if (!x) throw new Error('找不到 ' + id); return x; };

  function formatDate(date, tz, fmt) {
    const parts = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(date).forEach((p) => { parts[p.type] = p.value; });
    return fmt.replace('yyyy', parts.year).replace('MM', parts.month).replace('dd', parts.day)
      .replace('HH', parts.hour).replace('mm', parts.minute).replace('ss', parts.second);
  }
  const blob = (bytes, mime, name) => ({ getBytes: () => bytes, getContentType: () => mime, getName: () => name });

  const sandbox = {
    console: o.quiet ? { log() {}, warn() {}, error() {} } : console,
    Logger: { log: o.quiet ? () => {} : (m) => console.log(m) },
    SpreadsheetApp: { openById: (id) => get(id), create: (n) => makeSpreadsheet(n), getActive: () => null },
    MimeType: { GOOGLE_SHEETS: 'application/vnd.google-apps.spreadsheet' },
    DriveApp: { getRootFolder: () => rootFolder, getFolderById: (id) => get(id), getFileById: (id) => get(id) },
    Utilities: {
      formatDate, DigestAlgorithm: { MD5: 'md5' },
      computeDigest: (alg, text) => Array.from(crypto.createHash('md5').update(String(text)).digest()).map((b) => (b > 127 ? b - 256 : b)),
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')),
      base64Encode: (bytes) => Buffer.from(bytes.map((b) => b & 0xff)).toString('base64'),
      newBlob: blob, getUuid: () => crypto.randomUUID(),
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); },
      getProperties: () => Object.assign({}, props),
    }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; },
      removeAll: (ks) => { ks.forEach((k) => { delete cache[k]; }); },
    }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    MailApp: { sendEmail: (m) => { mails.push(m); }, getRemainingDailyQuota: () => 1000 },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'unit@gmail.com' }) },
    ScriptApp: { getProjectTriggers: () => [] },
    ContentService: { createTextOutput: (t) => ({ setMimeType: () => t }), MimeType: { JSON: 'json' } },
    UrlFetchApp: { fetch: () => { throw new Error('模擬器不連網'); } },
    HtmlService: { createHtmlOutputFromFile: (name) => {
      const f = path.join(ROOT, 'gas', name + '.html');
      if (!fs.existsSync(f)) throw new Error('沒有 ' + name + '.html');
      return { getContent: () => fs.readFileSync(f, 'utf8') };
    } },
  };
  vm.createContext(sandbox);
  const load = (file) => vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
  SHARED.forEach((n) => load(path.join(ROOT, 'shared', n + '.js')));
  GAS_FIRST.forEach((n) => load(path.join(ROOT, 'gas', n + '.js')));
  // gas/shared_*.js 是 deploy.sh 複製進去的舊版本，一律用 shared/ 的
  fs.readdirSync(path.join(ROOT, 'gas')).filter((f) => f.endsWith('.js') && f.indexOf('shared_') !== 0 && GAS_FIRST.indexOf(f.slice(0, -3)) === -1)
    .sort().forEach((f) => load(path.join(ROOT, 'gas', f)));
  // 登入改成 dev:<email>
  vm.runInContext(`verifyIdToken_ = function (t) {
    const m = /^dev:(.+)$/.exec(String(t || ''));
    if (!m) throw new AppError('UNAUTHENTICATED', '登入已失效，請重新登入');
    return { email: normalizeEmail(m[1]), name: '' };
  };`, sandbox);

  const sim = {
    ctx: sandbox, mails, props, files,
    run(code) { return vm.runInContext(code, sandbox); },
    /** 呼叫 API；回傳 { ok, data } 或 { ok:false, error }（同前端看到的）。 */
    call(action, payload, email) {
      const req = { action, payload: payload || {}, idToken: email ? 'dev:' + email : undefined };
      sandbox.__req = JSON.stringify(req);
      return JSON.parse(vm.runInContext('doPost({ postData: { contents: __req } })', sandbox));
    },
    /** 直接讀某分頁（物件陣列）。 */
    rows(book, sheet) {
      sandbox.__a = book; sandbox.__b = sheet;
      return JSON.parse(vm.runInContext('JSON.stringify(readRowsRaw_(sheet_(__a, __b)))', sandbox));
    },
    /** 直接改某分頁的列（測試準備資料用）。 */
    patch(book, sheet, keyField, key, changes) {
      sandbox.__p = JSON.stringify({ book, sheet, keyField, key, changes });
      vm.runInContext(`(function(){ const p = JSON.parse(__p); const sh = sheet_(p.book, p.sheet);
        updateRowsWhere_(sh, function (r) { return r[p.keyField] === p.key ? p.changes : null; }); clearMemo_(); })()`, sandbox);
    },
    /** 建一份假的舊表（values 二維陣列；struckRows：有刪除線的列號，從 1 起算），回傳 ID。 */
    legacySheet(tab, values, struckRows) {
      const ss = makeSpreadsheet('門禁設定');
      const sh = ss.insertSheet(tab);
      sh._data = values.map((r) => r.slice());
      sh._lines = values.map((r, i) => r.map(() => ((struckRows || []).indexOf(i + 1) !== -1 ? 'line-through' : 'none')));
      return ss.getId();
    },
  };
  sim.run('setup()');
  return sim;
}

module.exports = { createSim };
