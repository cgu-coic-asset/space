/**
 * 統一入口（https://cgu-coic-asset.github.io/portal/）的入口清單規則（純邏輯，前後端共用）。
 * 清單存在空間門禁系統後端「入口」分頁；Admin、Super 在入口頁編輯。
 * 狀態：開放（可以點）、限登入（用 Google 登入後才看得到，例：還在測試的系統）、暫停（灰色＋暫停說明，不能點）、隱藏（不顯示）。
 * 限登入只是不顯示連結，那個系統本身的網址仍然公開。
 */

var PORTAL_OPEN = '開放';
var PORTAL_PAUSED = '暫停';
var PORTAL_HIDDEN = '隱藏';
var PORTAL_LOGIN = '限登入';
var PORTAL_STATES = [PORTAL_OPEN, PORTAL_LOGIN, PORTAL_PAUSED, PORTAL_HIDDEN];

var PORTAL_FIELDS = ['代碼', '排序', '名稱', '英文名稱', '說明', '英文說明', '網址', '圖示', '狀態', '暫停說明', '暫停說明英文', '標籤', '英文標籤'];

/** 預設入口（第一次建立時寫入；後端連不上時入口頁也用這份）。 */
var DEFAULT_PORTAL = [
  { '代碼': 'asset', '名稱': '資產管理', '英文名稱': 'Asset Management', '說明': '財產與保管品查詢、借用設備、盤點',
    '英文說明': 'Assets, equipment loans and inventory', '網址': 'https://cgu-coic-asset.github.io/', '圖示': '📦', '狀態': PORTAL_OPEN },
  { '代碼': 'space', '名稱': '研究空間門禁申請', '英文名稱': 'Research Space Access', '說明': '申請研究空間門禁、查詢進度、換卡',
    '英文說明': 'Apply for research space access, check status, replace card', '網址': 'https://cgu-coic-asset.github.io/space/', '圖示': '🚪', '狀態': PORTAL_OPEN },
];

/** 網址只接受 http(s)。 */
function portalUrlOk(url) {
  return /^https?:\/\/[^\s]+$/i.test(String(url || '').trim());
}

/**
 * 檢查並整理整份入口清單（編輯時整份送出）。回傳 { ok, errors, rows }（rows 依陣列順序重新給排序）。
 */
function validatePortal(list) {
  const errors = [];
  const seen = {};
  const rows = (list || []).map(function (e, i) {
    const r = {};
    PORTAL_FIELDS.forEach(function (f) { r[f] = String(e[f] === undefined || e[f] === null ? '' : e[f]).trim(); });
    const label = '第 ' + (i + 1) + ' 個入口';
    if (!r['代碼']) r['代碼'] = 'e' + (i + 1);
    r['代碼'] = r['代碼'].toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30) || 'e' + (i + 1);
    if (seen[r['代碼']]) errors.push(label + '：代碼 ' + r['代碼'] + ' 重複');
    seen[r['代碼']] = true;
    if (!r['名稱']) errors.push(label + '：請填名稱');
    if (!portalUrlOk(r['網址'])) errors.push(label + '（' + (r['名稱'] || '未命名') + '）：網址要是 http:// 或 https:// 開頭');
    if (PORTAL_STATES.indexOf(r['狀態']) === -1) r['狀態'] = PORTAL_OPEN;
    if (r['圖示'].length > 8) errors.push(label + '：圖示請用一個 emoji 或很短的字');
    ['名稱', '英文名稱'].forEach(function (f) { if (r[f].length > 40) errors.push(label + '：' + f + '最多 40 字'); });
    ['說明', '英文說明', '暫停說明', '暫停說明英文'].forEach(function (f) { if (r[f].length > 200) errors.push(label + '：' + f + '最多 200 字'); });
    r['排序'] = String(i + 1);
    return r;
  });
  if (rows.length > 50) errors.push('入口最多 50 個');
  return { ok: errors.length === 0, errors: errors, rows: rows };
}

/** 給訪客看的：不含隱藏；限登入的只給已登入的人。依排序。 */
function publicPortal(rows, loggedIn) {
  return (rows || []).filter(function (r) { return r['狀態'] !== PORTAL_HIDDEN && (r['狀態'] !== PORTAL_LOGIN || loggedIn); })
    .sort(function (a, b) { return (parseInt(a['排序'], 10) || 99) - (parseInt(b['排序'], 10) || 99); });
}

if (typeof module !== 'undefined') {
  module.exports = { PORTAL_OPEN, PORTAL_PAUSED, PORTAL_HIDDEN, PORTAL_LOGIN, PORTAL_STATES, PORTAL_FIELDS, DEFAULT_PORTAL, portalUrlOk, validatePortal, publicPortal };
}
