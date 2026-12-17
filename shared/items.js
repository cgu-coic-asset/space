/**
 * 借用物品登記（純邏輯，前後端共用）：開通後由物品登記人登記借出的東西（類別＋編號），到期收回。
 * 之後物品編號統一，改開 cgu-coic-asset 的借用單；「外部借用單號」欄位備用。見 docs/規格書.md 第 8 節。
 */

var ITEM_OUT = '借用中';
var ITEM_RETURNED = '已歸還';

var DEFAULT_CATEGORIES = [
  { code: 'LOCKER', name: '置物櫃 Locker' },
  { code: 'CHAIR', name: '椅子 Chair' },
  { code: 'DESK', name: '桌子 Desk' },
  { code: 'EXT', name: '延長線 Extension cord' },
  { code: 'DRAWER', name: '桌邊櫃（含鑰匙）Drawer' },
  { code: 'OTHER', name: '其他 Other' },
];

/** 編號：英數字與連字號（例 3F-L056、152），存大寫。回傳 { ok, code, error }。 */
function normalizeItemCode(raw) {
  const code = String(raw || '').trim().toUpperCase();
  if (!code) return { ok: false, code: '', error: '請填編號' };
  if (!/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(code) || code.length > 30) {
    return { ok: false, code: code, error: '編號只能用英文字母、數字與連字號（例 3F-L056、152）' };
  }
  return { ok: true, code: code };
}

function normalizeCategory(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
}

function nextItemId(existingIds) {
  let max = 0;
  (existingIds || []).forEach(function (id) {
    const m = /^B(\d+)$/.exec(String(id || ''));
    if (m && +m[1] > max) max = +m[1];
  });
  return 'B' + ('0000' + (max + 1)).slice(-5);
}

/** 同一類別＋編號正在借給別人時回傳那一筆，否則 null。 */
function itemConflict(items, category, code) {
  return (items || []).find(function (i) {
    return i['狀態'] === ITEM_OUT && i['類別'] === category && i['編號'] === code;
  }) || null;
}

function itemsOfReg(items, regId, onlyOut) {
  return (items || []).filter(function (i) { return i['登記單號'] === regId && (!onlyOut || i['狀態'] === ITEM_OUT); });
}

/** 「LOCKER 3F-L056、CHAIR 152」 */
function itemsText(items) {
  return (items || []).map(function (i) { return i['類別'] + ' ' + i['編號']; }).join('、');
}

if (typeof module !== 'undefined') {
  module.exports = {
    ITEM_OUT, ITEM_RETURNED, DEFAULT_CATEGORIES, normalizeItemCode, normalizeCategory, nextItemId, itemConflict, itemsOfReg,
    itemsText,
  };
}
