/**
 * 角色、權限與空間負責人（純邏輯，前後端共用）。
 * 帳號角色：Guest（申請人，免登入）、Staff（承辦：只做被指定的空間工作＋查詢）、Admin（管理者）、Super（系統管理）。
 * 空間負責人（每個空間各自指定）：核可人、門禁管理人、錄卡人員、物品登記人。Admin、Super 不必被指定也能做。
 */

var ROLE_GUEST = 'Guest';
var ROLE_STAFF = 'Staff';
var ROLE_ADMIN = 'Admin';
var ROLE_SUPER = 'Super';

var ROLE_LABELS = {
  Guest: 'Guest（訪客）',
  Staff: 'Staff（承辦）',
  Admin: 'Admin（管理者）',
  Super: 'Super（系統管理）',
};
var ACCOUNT_LEVELS = [ROLE_SUPER, ROLE_ADMIN, ROLE_STAFF];

var MANAGERS = [ROLE_STAFF, ROLE_ADMIN, ROLE_SUPER];

var PERMISSIONS = {
  'public': [ROLE_GUEST, ROLE_STAFF, ROLE_ADMIN, ROLE_SUPER],
  // 查詢任何人、看清單（只給管理角色）；各步驟另外檢查空間負責人（canDuty）
  'manage.view': MANAGERS,
  'manage.work': MANAGERS,
  'reg.cancel': [ROLE_ADMIN, ROLE_SUPER],
  // 補／改卡號（舊表複製、沒過卡、卡號有誤）
  'card.edit': [ROLE_ADMIN, ROLE_SUPER],
  // 直接修改登記單資料（不經流程，要填原因、記 LOG）
  'data.edit': [ROLE_SUPER],
  'space.edit': [ROLE_ADMIN, ROLE_SUPER],
  'settings.edit': [ROLE_ADMIN, ROLE_SUPER],
  'user.manage': [ROLE_ADMIN, ROLE_SUPER],
  'admin.manage': [ROLE_SUPER],
  'migrate': [ROLE_SUPER],
  'log.view': [ROLE_SUPER],
};

var DUTY_APPROVER = '核可人';
var DUTY_GATE = '門禁管理人';
var DUTY_RECORDER = '錄卡人員';
var DUTY_ITEMS = '物品登記人';
var DUTIES = [DUTY_APPROVER, DUTY_GATE, DUTY_RECORDER, DUTY_ITEMS];

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

/** 負責人欄可填多個 Email（逗號、頓號、分號、空白或換行分隔）；回傳去重、轉小寫的陣列，第一位是主要負責人。 */
function parseEmails(text) {
  const out = [];
  String(text || '').split(/[\s,，、;；]+/).forEach(function (e) {
    const v = normalizeEmail(e);
    if (v && out.indexOf(v) === -1) out.push(v);
  });
  return out;
}

function normalizeLevel(level) {
  const v = String(level || '').trim().toLowerCase();
  if (v === 'super') return ROLE_SUPER;
  if (v === 'admin') return ROLE_ADMIN;
  if (v === 'staff') return ROLE_STAFF;
  return '';
}

/** 依管理者名單判斷角色；只有「啟用」的列算數。 */
function resolveRole(email, accountRows) {
  const target = normalizeEmail(email);
  if (!target) return ROLE_GUEST;
  const row = (accountRows || []).find(function (r) {
    return normalizeEmail(r['Email']) === target && r['狀態'] === '啟用';
  });
  if (!row) return ROLE_GUEST;
  return normalizeLevel(row['等級']) || ROLE_GUEST;
}

function can(role, permission) {
  const allowed = PERMISSIONS[permission];
  return !!allowed && allowed.indexOf(role) !== -1;
}

/**
 * 能不能在這個空間做某項負責人工作。duties 可以是一項或多項（任一項符合即可）。
 * actor：{ email, role }；space：空間列（負責人欄位為 Email 清單文字）。
 */
function canDuty(actor, space, duties) {
  if (!actor) return false;
  if (actor.role === ROLE_ADMIN || actor.role === ROLE_SUPER) return true;
  if (actor.role !== ROLE_STAFF || !space) return false;
  const me = normalizeEmail(actor.email);
  return [].concat(duties).some(function (d) { return parseEmails(space[d]).indexOf(me) !== -1; });
}

/** 這個人在各空間被指定的工作：{ 空間代碼: [工作…] }。 */
function myDuties(email, spaces) {
  const me = normalizeEmail(email);
  const out = {};
  (spaces || []).forEach(function (s) {
    const list = DUTIES.filter(function (d) { return parseEmails(s[d]).indexOf(me) !== -1; });
    if (list.length) out[s['空間代碼']] = list;
  });
  return out;
}

/** Admin 只能管 Staff；Super 管全部。 */
function canManageLevel(actorRole, level) {
  if (actorRole === ROLE_SUPER) return ACCOUNT_LEVELS.indexOf(level) !== -1;
  if (actorRole === ROLE_ADMIN) return level === ROLE_STAFF;
  return false;
}

if (typeof module !== 'undefined') {
  module.exports = {
    ROLE_GUEST, ROLE_STAFF, ROLE_ADMIN, ROLE_SUPER, ROLE_LABELS, ACCOUNT_LEVELS, PERMISSIONS,
    DUTY_APPROVER, DUTY_GATE, DUTY_RECORDER, DUTY_ITEMS, DUTIES,
    normalizeEmail, parseEmails, normalizeLevel, resolveRole, can, canDuty, myDuties, canManageLevel,
  };
}
