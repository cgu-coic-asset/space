/**
 * 舊「門禁設定」試算表的複製規則（純邏輯）。只讀舊表、只複製，不搬。見 docs/規格書.md 第 13 節。
 * 要複製的列：座位欄是這個空間座位清單裡的編號（Lab0306 為 1～24），而且該列沒有任何一格有刪除線。
 */

if (typeof module !== 'undefined' && typeof normalizeStudentId === 'undefined') {
  var normalizeStudentId = require('./reg.js').normalizeStudentId;
}

/** 舊表 Lab0306 分頁的欄位（第 1 列標題，依序）。標題對不上就停下，不猜欄位。 */
var LEGACY_HEADERS = ['Seat No', 'ID', 'Name', 'Advisor', 'CARD ID Number', 'RSVP status', 'Notes', '學生email', '國籍',
  '身分', '入學', '備註', '桌子', '椅子', 'Locker'];

/** 舊表卡號：數字被試算表吃掉前導 0，1～8 位補到 8 位；10 位尾數 00 取前 8 位。 */
function legacyCard(raw) {
  let s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  if (!s) return { card: '', warn: '' };
  if (/^\d{10}$/.test(s) && /00$/.test(s)) return { card: s.slice(0, 8), warn: '' };
  if (/^\d{1,8}$/.test(s)) return { card: ('00000000' + s).slice(-8), warn: '' };
  return { card: '', warn: '卡號認不得（' + s + '），請到系統補讀卡' };
}

function legacyItems(category, raw) {
  let s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  return s.split(/[、,，;；\s]+/).map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean)
    .map(function (code) { return { '類別': category, '編號': code }; });
}

function seatText(raw) {
  let s = String(raw === null || raw === undefined ? '' : raw).trim();
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  return s.toUpperCase();
}

/**
 * values：舊分頁全部值（含標題列）；struck：同大小的布林陣列（儲存格有刪除線）；seats：這個空間的座位清單。
 * 回傳 { error, rows: [{ row（試算表列號）, include, reason, warnings, data, items }] }。
 */
function mapLegacyRows(values, struck, seats) {
  const header = (values[0] || []).map(function (h) { return String(h || '').trim(); });
  const mismatch = LEGACY_HEADERS.filter(function (h, i) { return header[i] !== h; });
  if (mismatch.length) {
    return { error: '舊表標題列和預期不同（' + mismatch.join('、') + '），已停止，請確認是不是正確的分頁', rows: [] };
  }
  const rows = [];
  const seen = {};
  for (let i = 1; i < values.length; i++) {
    const v = values[i] || [];
    if (!v.some(function (c) { return String(c === null || c === undefined ? '' : c).trim(); })) continue;
    const seat = seatText(v[0]);
    const strike = (struck[i] || []).some(Boolean);
    const out = { row: i + 1, include: false, reason: '', warnings: [], data: {}, items: [] };
    const cardInfo = legacyCard(v[4]);
    let notes = [v[6], v[11]].map(function (x) { return String(x || '').trim(); }).filter(Boolean).join('；');
    out.items = [].concat(legacyItems('DESK', v[12]), legacyItems('CHAIR', v[13]), legacyItems('LOCKER', v[14]));
    const ext = /延長線\s*([A-Za-z0-9-]+)/.exec(notes);
    if (ext) {
      out.items.push({ '類別': 'EXT', '編號': ext[1].toUpperCase() });
      notes = notes.replace(ext[0], '').replace(/^；|；$/g, '').trim();
    }
    out.data = {
      '座位': seat, '學號': normalizeStudentId(v[1]), '姓名': String(v[2] || '').trim(), '指導教授': String(v[3] || '').trim(),
      '卡號': cardInfo.card, '舊表狀態': String(v[5] || '').trim(), 'Email': String(v[7] || '').trim(),
      '國籍': String(v[8] || '').trim(), '身分': String(v[9] || '').trim(), '入學期程': String(v[10] || '').trim(), '備註': notes,
    };
    if (strike) out.reason = '有刪除線';
    else if (!seat) out.reason = '座位欄空白';
    else if ((seats || []).indexOf(seat) === -1) out.reason = '座位不是 ' + (seats.length ? seats[0] + '～' + seats[seats.length - 1] : '座位清單') + ' 的編號';
    else if (seen[seat]) out.reason = '座位 ' + seat + ' 重複（第 ' + seen[seat] + ' 列已複製）';
    else {
      out.include = true;
      seen[seat] = out.row;
      if (cardInfo.warn) out.warnings.push(cardInfo.warn);
      if (!cardInfo.card && !cardInfo.warn) out.warnings.push('沒有卡號');
      if (!out.data['學號']) out.warnings.push('沒有學號');
      if (!out.data['姓名']) out.warnings.push('沒有姓名');
      out.warnings.push('沒有結束日，請補（補之前不會自動到期）');
    }
    rows.push(out);
  }
  return { error: '', rows: rows };
}

if (typeof module !== 'undefined') {
  module.exports = { LEGACY_HEADERS, legacyCard, legacyItems, mapLegacyRows };
}
