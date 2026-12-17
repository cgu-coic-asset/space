/**
 * 空間設定（純邏輯，前後端共用）：座位清單、期間上限、預設值、設定檢查。
 */

/** 系統預設值（「設定」分頁沒填時用）。 */
var DEFAULT_SETTINGS = {
  '預設最長使用月數': '6',
  '預設第二順位最長使用月數': '3',
  '預設到期提醒天數': '14',
  '簽名表繳交天數': '14',
  '個資保留年數': '9',
  '讀卡保留天數': '7',
  '使用確認日': '1',
  '使用確認回覆天數': '14',
  '第一順位無人候補自動延長': '否',
  '第二順位無人候補自動延長': '是',
};

/** 設定值是「是／否」的鍵（其他都是正整數或網址）。 */
var YES_NO_SETTINGS = ['第一順位無人候補自動延長', '第二順位無人候補自動延長'];

/** 空間分頁的欄位（不含系統欄位）。負責人欄位名稱同 shared/auth.js 的 DUTIES。 */
var SPACE_FIELDS = [
  '空間代碼', '名稱', '英文名稱', '開放申請', '人數上限', '座位編號', '最長使用月數', '到期提醒天數', '簽核欄位',
  '使用規範', '使用規範英文', '報到說明', '報到說明英文', '開通說明', '開通說明英文', '聯絡信箱', '聯絡電話',
  '核可人', '門禁管理人', '錄卡人員', '物品登記人', '排序', '第二順位最長使用月數',
];

var DEFAULT_SIGNERS = '指導教授 Advisor、系主任 Department Chair、院長（空間管理委員會）Dean (Space Committee)';

function settingInt(settings, key) {
  const n = parseInt((settings || {})[key], 10);
  if (n > 0) return n;
  return parseInt(DEFAULT_SETTINGS[key], 10);
}

/** 空間自己有填就用空間的，否則用系統預設。 */
function spaceInt(space, field, settings, settingKey) {
  const n = parseInt((space || {})[field], 10);
  return n > 0 ? n : settingInt(settings, settingKey);
}

/** 最長使用期間（月）；順位 2 以上（交換生等）另有較短的上限。 */
function maxMonths(space, settings, tier) {
  if (tier && String(tier) !== '1') return spaceInt(space, '第二順位最長使用月數', settings, '預設第二順位最長使用月數');
  return spaceInt(space, '最長使用月數', settings, '預設最長使用月數');
}

function settingYes(settings, key) {
  const v = String((settings || {})[key] === undefined ? DEFAULT_SETTINGS[key] : settings[key]).trim();
  return v === '是';
}

function remindDays(space, settings) {
  return spaceInt(space, '到期提醒天數', settings, '預設到期提醒天數');
}

/**
 * 座位清單：逗號、頓號或換行分隔；數字範圍可寫「1-24」，也可以有前綴「A1-A10」。保留原本順序、去重。
 */
function parseSeats(text) {
  const out = [];
  const push = function (s) { if (s && out.indexOf(s) === -1) out.push(s); };
  String(text || '').split(/[,，、;；\n\r]+/).forEach(function (part) {
    const p = part.trim().toUpperCase();
    if (!p) return;
    const m = /^([A-Z]*)(\d+)\s*[-~～]\s*\1?(\d+)$/.exec(p);
    if (m && +m[3] >= +m[2] && +m[3] - +m[2] <= 500) {
      for (let i = +m[2]; i <= +m[3]; i++) push(m[1] + i);
    } else {
      push(p.replace(/\s+/g, ''));
    }
  });
  return out;
}

/** 簽名表上的簽名欄（依序）；沒填用預設三格。 */
function signerList(space) {
  const list = String((space || {})['簽核欄位'] || '').split(/[、,，\n]+/).map(function (s) { return s.trim(); }).filter(Boolean);
  return list.length ? list : DEFAULT_SIGNERS.split('、');
}

function isOpen(space) {
  return String((space || {})['開放申請']) === '是';
}

/** 檢查空間設定；回傳錯誤訊息陣列。 */
function validateSpace(space, existingCodes) {
  const errors = [];
  const code = String(space['空間代碼'] || '').trim();
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(code)) errors.push('空間代碼只能用英數字、底線、連字號（最多 20 字）');
  if ((existingCodes || []).indexOf(code) !== -1) errors.push('空間代碼 ' + code + ' 已存在');
  if (!String(space['名稱'] || '').trim()) errors.push('請填名稱');
  if (['是', '否'].indexOf(String(space['開放申請'])) === -1) errors.push('開放申請只能是「是」或「否」');
  const cap = parseInt(space['人數上限'], 10);
  if (!(cap > 0)) errors.push('人數上限要是正整數');
  const seats = parseSeats(space['座位編號']);
  if (seats.length && cap > seats.length) errors.push('人數上限（' + cap + '）不能多於座位數（' + seats.length + '）');
  ['最長使用月數', '到期提醒天數', '第二順位最長使用月數'].forEach(function (f) {
    const v = String(space[f] || '').trim();
    if (v && !(parseInt(v, 10) > 0)) errors.push(f + '要是正整數或留空（用系統預設）');
  });
  const mail = String(space['聯絡信箱'] || '').trim();
  if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) errors.push('聯絡信箱格式不對');
  return errors;
}

if (typeof module !== 'undefined') {
  module.exports = {
    DEFAULT_SETTINGS, YES_NO_SETTINGS, SPACE_FIELDS, DEFAULT_SIGNERS, settingInt, settingYes, maxMonths, remindDays, parseSeats, signerList, isOpen,
    validateSpace,
  };
}
