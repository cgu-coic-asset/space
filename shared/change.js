/**
 * 換卡單規則（純邏輯，前後端共用）。換卡不改授權，所以不重簽：
 * 送出就立刻刪舊卡（每個使用中的空間各一筆卡機工作）→ 核可人一鍵核可 → 本人帶新卡讀卡 → 錄卡 → 已完成。
 * 見 docs/規格書.md 第 6.2 節。
 */

if (typeof module !== 'undefined' && typeof normalizeStudentId === 'undefined') {
  var reg_ = require('./reg.js');
  var normalizeStudentId = reg_.normalizeStudentId;
  var contactMatches = reg_.contactMatches;
  var REG_ACTIVE = reg_.REG_ACTIVE;
  var task_ = require('./task.js');
  var TASK_ADD = task_.TASK_ADD;
  var TASK_PENDING = task_.TASK_PENDING;
  var TASK_DONE = task_.TASK_DONE;
}

var CHG_WAIT_APPROVE = '待核可';
var CHG_WAIT_READ = '待讀卡';
var CHG_WAIT_RECORD = '待錄卡';
var CHG_DONE = '已完成';
var CHG_REJECTED = '未核可';
var CHG_CANCELLED = '已取消';
var CHG_STATES = [CHG_WAIT_APPROVE, CHG_WAIT_READ, CHG_WAIT_RECORD, CHG_DONE, CHG_REJECTED, CHG_CANCELLED];
var CHG_FINAL_STATES = [CHG_DONE, CHG_REJECTED, CHG_CANCELLED];

var CHG_STATE_EN = {
  '待核可': 'Awaiting approval', '待讀卡': 'Approved – bring your new card', '待錄卡': 'New card being set up',
  '已完成': 'Completed', '未核可': 'Not approved', '已取消': 'Cancelled',
};

var CHANGE_REASONS = ['遺失 Lost', '毀損 Damaged', '換新證 New student ID'];

var CHG_MASK_FIELDS = ['學號', '姓名', '手機', 'Email', '舊卡號', '新卡號', '說明'];

/** 這個學號目前可以換卡的登記單（使用中）。 */
function changeableRegs(regs, studentId) {
  const sid = normalizeStudentId(studentId);
  return (regs || []).filter(function (r) { return normalizeStudentId(r['學號']) === sid && r['狀態'] === REG_ACTIVE; });
}

function openChangeFor(changes, studentId) {
  const sid = normalizeStudentId(studentId);
  return (changes || []).find(function (c) {
    return normalizeStudentId(c['學號']) === sid && CHG_FINAL_STATES.indexOf(c['狀態']) === -1;
  }) || null;
}

/**
 * 檢查換卡申請。payload：{ 學號, 聯絡（手機或 Email）, 原因, 說明 }；舊版欄位「手機」也接受。byStaff：管理者代填時不核對。
 * 回傳 { ok, errors, regs（要換卡的登記單）, data }。
 */
function validateChangeRequest(payload, regs, changes, byStaff) {
  const p = payload || {};
  const errors = [];
  const sid = normalizeStudentId(p['學號']);
  const reason = String(p['原因'] || '').trim();
  const note = String(p['說明'] || '').trim();
  if (!sid) errors.push('請填學號');
  if (CHANGE_REASONS.indexOf(reason) === -1) errors.push('請選換卡原因');
  if (note.length > 300) errors.push('說明最多 300 字');
  let list = changeableRegs(regs, sid);
  if (!byStaff) {
    const contact = p['聯絡'] || p['手機'];
    list = list.filter(function (r) { return contactMatches(r, contact); });
  }
  if (sid && !list.length) errors.push('找不到這個學號（與手機或 Email）的使用中登記；延期或換空間請改填新申請 / No active registration found for this student ID and mobile/email');
  if (sid && openChangeFor(changes, sid)) errors.push('這個學號已有處理中的換卡單（' + openChangeFor(changes, sid)['單號'] + '）');
  const first = list[0] || {};
  return {
    ok: errors.length === 0,
    errors: errors,
    regs: list,
    data: {
      '學號': sid, '姓名': first['姓名'] || '', '手機': first['手機'] || '', 'Email': first['Email'] || '',
      '原因': reason, '說明': note, '舊卡號': first['卡號'] || '',
      '登記單號': list.map(function (r) { return r['單號']; }).join(','),
    },
  };
}

/**
 * 換卡單在待錄卡時，看它的工作（來源單號＝換卡單號）是否都處理完：
 * 全部不在待處理 → 有完成的新增卡號就「已完成」，否則（新增都被取消，例如登記單同時到期）「已取消」。還沒處理完回傳 ''。
 */
function changeOutcome(change, tasks) {
  if (change['狀態'] !== CHG_WAIT_RECORD) return '';
  const mine = (tasks || []).filter(function (t) { return t['來源單號'] === change['單號']; });
  if (mine.some(function (t) { return t['狀態'] === TASK_PENDING; })) return '';
  return mine.some(function (t) { return t['類型'] === TASK_ADD && t['狀態'] === TASK_DONE; }) ? CHG_DONE : CHG_CANCELLED;
}

function changeRegIds(change) {
  return String(change['登記單號'] || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
}

if (typeof module !== 'undefined') {
  module.exports = {
    CHG_WAIT_APPROVE, CHG_WAIT_READ, CHG_WAIT_RECORD, CHG_DONE, CHG_REJECTED, CHG_CANCELLED, CHG_STATES, CHG_FINAL_STATES,
    CHG_STATE_EN, CHANGE_REASONS, CHG_MASK_FIELDS, changeableRegs, openChangeFor, validateChangeRequest, changeOutcome,
    changeRegIds,
  };
}
