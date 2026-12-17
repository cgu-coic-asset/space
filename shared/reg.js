/**
 * 登記單（新申請）規則（純邏輯，前後端共用）：單號、申請檢查、狀態、名額與座位、卡號、到期與遮蔽。
 * 流程：待交簽名表 → 待核可 → 待讀卡 → 待錄卡 → 使用中 → 待刪卡 → 已結束；
 * 另有終止狀態：已作廢（逾期未交、取消）、未核可（退件）。見 docs/規格書.md 第 6.1 節。
 */

if (typeof module !== 'undefined' && typeof normalizeDate === 'undefined') {
  var normalizeDate = require('./dates.js').normalizeDate;
  var addDays = require('./dates.js').addDays;
  var addMonthsInclusive = require('./dates.js').addMonthsInclusive;
  var addYears = require('./dates.js').addYears;
  var daysBetween = require('./dates.js').daysBetween;
  var maxMonths = require('./space.js').maxMonths;
  var remindDays = require('./space.js').remindDays;
  var parseSeats = require('./space.js').parseSeats;
  var settingInt = require('./space.js').settingInt;
  var settingYes = require('./space.js').settingYes;
}

var REG_WAIT_FORM = '待交簽名表';
var REG_WAIT_APPROVE = '待核可';
var REG_WAIT_READ = '待讀卡';
var REG_WAIT_RECORD = '待錄卡';
var REG_ACTIVE = '使用中';
var REG_WAIT_DELETE = '待刪卡';
var REG_ENDED = '已結束';
var REG_VOID = '已作廢';
var REG_REJECTED = '未核可';
var REG_STATES = [REG_WAIT_FORM, REG_WAIT_APPROVE, REG_WAIT_READ, REG_WAIT_RECORD, REG_ACTIVE, REG_WAIT_DELETE,
  REG_ENDED, REG_VOID, REG_REJECTED];
var REG_FINAL_STATES = [REG_ENDED, REG_VOID, REG_REJECTED];
/** 占名額與座位：核可後到刪卡完成前。 */
var REG_OCCUPY_STATES = [REG_WAIT_READ, REG_WAIT_RECORD, REG_ACTIVE, REG_WAIT_DELETE];

var REG_STATE_EN = {
  '待交簽名表': 'Awaiting signed form', '待核可': 'Awaiting approval', '待讀卡': 'Approved – bring your student ID card',
  '待錄卡': 'Card being set up', '使用中': 'Active', '待刪卡': 'Ending – card being removed', '已結束': 'Ended',
  '已作廢': 'Voided', '未核可': 'Not approved',
};

var IDENTITIES = ['碩士生 Master', '博士生 PhD', 'TEEP', 'IIPP', '短期交換學生 Exchange', '專任助理/教師 Staff/Faculty'];

/**
 * 候補順位：正整數，數字越小越前面；同一順位內依簽名表交齊先後。
 * 規則分兩組：順位 1 用研究生規則（空間的最長使用月數，預設不自動延長）；順位 2 以上用「交換生及其他」規則
 * （第二順位最長使用月數、預設無人候補自動延長）。
 * 「身分順位」分頁可以改；沒列到的身分算順位 2。
 */
var DEFAULT_TIERS = { '碩士生 Master': '1', '博士生 PhD': '1' };
var MAX_TIER = 99;

function normalizeTier(v) {
  const n = parseInt(v, 10);
  return n >= 1 && n <= MAX_TIER ? String(n) : '';
}

function tierOf(identity, tierMap) {
  const map = tierMap && Object.keys(tierMap).length ? tierMap : DEFAULT_TIERS;
  return normalizeTier(map[identity]) || '2';
}

function regTier(r) {
  return normalizeTier((r || {})['順位']) || '1';
}

/** 順位 1 以外都套用「交換生及其他」那組規則。 */
function isOtherTier(tier) {
  return String(tier) !== '1';
}

function tierLabel(tier) {
  return '第 ' + tier + ' 順位' + (String(tier) === '1' ? '（研究生規則）' : '');
}

/** 還沒有學號的人（交換生等）由系統給臨時編號：X＋年份＋三位流水號，例 X2026001。 */
function nextTempSid(existingSids, year) {
  const head = 'X' + year;
  let max = 0;
  (existingSids || []).forEach(function (s) {
    const m = new RegExp('^' + head + '(\\d{3,})$').exec(String(s || ''));
    if (m && +m[1] > max) max = +m[1];
  });
  return head + ('00' + (max + 1)).slice(-3);
}

function isTempSid(sid) {
  return /^X\d{7,}$/.test(String(sid || ''));
}

/** 申請表欄位與長度上限（登記單分頁的欄名）。 */
var APPLY_FIELDS = [
  { name: '姓名', max: 60, required: true },
  { name: '學號', max: 20, required: true },
  { name: '系所', max: 60, required: true },
  // 手機選填：沒有手機的人查詢、換卡改用 Email 核對
  { name: '手機', max: 20, required: false },
  { name: 'Email', max: 100, required: true },
  { name: '指導教授', max: 60, required: true },
  { name: '國籍', max: 40, required: true },
  { name: '身分', max: 30, required: true },
  { name: '入學期程', max: 60, required: false },
  { name: '預計起始日', max: 10, required: true },
  { name: '預計結束日', max: 10, required: true },
  { name: '研究內容', max: 500, required: true },
];

var MASK = '（已遮蔽）';

/** 防機器人與頻率限制（比照 cgu-coic-asset）。 */
var APPLY_LIMITS = { minFillSeconds: 8, perContactPerHour: 3, globalPerHour: 60 };

function botCheck(meta) {
  const m = meta || {};
  if (String(m.hp || '').trim()) return '無法送出，請重新整理後再試 / Unable to submit, please reload and try again';
  const t = Number(m.elapsed);
  if (!isFinite(t)) return '無法送出，請重新整理後再試 / Unable to submit, please reload and try again';
  if (t < APPLY_LIMITS.minFillSeconds) return '請確認資料後再按一次送出 / Please check your entries and submit again';
  return '';
}

/** counts：{ contact（同學號或手機近一小時張數）, global（近一小時全部張數） }。 */
function rateCheck(counts) {
  const c = counts || {};
  if ((c.global || 0) >= APPLY_LIMITS.globalPerHour) return '目前申請太多，請稍後再試 / Too many requests, please try again later';
  if ((c.contact || 0) >= APPLY_LIMITS.perContactPerHour) return '一小時內最多送出 ' + APPLY_LIMITS.perContactPerHour + ' 次 / At most ' + APPLY_LIMITS.perContactPerHour + ' submissions per hour';
  return '';
}

/** 下一個單號：前綴＋yyyyMMdd＋「-」＋兩位序號（同一天接續，超過 99 變三位）。 */
function nextId(prefix, existingIds, dateText) {
  const head = prefix + String(dateText).replace(/-/g, '') + '-';
  let max = 0;
  (existingIds || []).forEach(function (id) {
    const s = String(id || '');
    if (s.indexOf(head) !== 0) return;
    const n = parseInt(s.slice(head.length), 10);
    if (n > max) max = n;
  });
  const n = max + 1;
  return head + (n < 100 ? ('0' + n).slice(-2) : String(n));
}

function normalizeStudentId(v) {
  return String(v || '').trim().toUpperCase();
}

function phoneDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

/**
 * 申請人自己查詢、報換卡時的身分核對：輸入的是手機或 Email 其中一個，和單子上登記的比對。
 * 有 @ 就當 Email（不分大小寫）；否則比手機數字。單子上沒登記的那一項永遠對不上。
 */
function contactMatches(rec, input) {
  const v = String(input || '').trim();
  if (!v) return false;
  if (v.indexOf('@') !== -1) {
    const mine = String(rec['Email'] || '').trim().toLowerCase();
    return !!mine && mine === v.toLowerCase();
  }
  const d = phoneDigits(v);
  return d.length >= 8 && phoneDigits(rec['手機']) === d;
}

/**
 * 卡片內碼：讀卡機讀出 8 位數字；舊式 10 位且尾數 00 的取前 8 位。
 * 回傳 { ok, card, error }。
 */
function normalizeCard(raw) {
  const s = String(raw || '').replace(/\s/g, '');
  if (/^\d{10}$/.test(s) && /00$/.test(s)) return { ok: true, card: s.slice(0, 8) };
  if (/^\d{8}$/.test(s)) return { ok: true, card: s };
  return { ok: false, card: '', error: '卡號要是 8 位數字（目前：' + (s || '空白') + '）' };
}

/**
 * 這個人之前登記過的內碼（同一學號、最近一張有卡號的單；已遮蔽的不算）。核可新的單時沿用，不必再讀卡。
 * 回傳 { card, from（單號） } 或 null。
 */
function knownCard(regs, studentId, exceptId) {
  const sid = normalizeStudentId(studentId);
  if (!sid) return null;
  const mine = (regs || []).filter(function (r) {
    return r['單號'] !== exceptId && normalizeStudentId(r['學號']) === sid && r['卡號'] && r['卡號'] !== MASK && r['已遮蔽'] !== '是';
  }).sort(function (a, b) {
    const ta = String(a['讀卡時間'] || a['開通時間'] || a['申請時間'] || ''), tb = String(b['讀卡時間'] || b['開通時間'] || b['申請時間'] || '');
    return tb.localeCompare(ta);
  });
  return mine.length ? { card: mine[0]['卡號'], from: mine[0]['單號'] } : null;
}

/** 機上卡號欄：逗號分隔的卡號清單（目前設在卡機上的卡）。 */
function machineCards(reg) {
  return String((reg || {})['機上卡號'] || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
}

function withMachineCard(reg, card, present) {
  const list = machineCards(reg).filter(function (c) { return c !== card; });
  if (present) list.push(card);
  return list.join(',');
}

function isFinal(reg) {
  return REG_FINAL_STATES.indexOf(reg['狀態']) !== -1;
}

/** 同一學號在同一空間還沒結束的登記單（不能重複申請）。 */
function openRegFor(regs, studentId, spaceCode) {
  const sid = normalizeStudentId(studentId);
  return (regs || []).find(function (r) {
    return normalizeStudentId(r['學號']) === sid && r['空間'] === spaceCode && !isFinal(r);
  }) || null;
}

/**
 * 檢查申請內容。payload 用申請表欄名；另有 空間、同意。
 * 回傳 { ok, errors, data }（data 已整理好，可直接寫入）。
 */
function validateApplication(payload, space, today, settings, tier) {
  const p = payload || {};
  const errors = [];
  const data = {};
  APPLY_FIELDS.forEach(function (f) {
    const v = String(p[f.name] === undefined || p[f.name] === null ? '' : p[f.name]).trim();
    if (f.required && !v) errors.push('請填' + f.name);
    if (v.length > f.max) errors.push(f.name + '最多 ' + f.max + ' 字');
    data[f.name] = v;
  });
  if (!space) errors.push('找不到申請的空間');
  else if (String(space['開放申請']) !== '是') errors.push('這個空間目前不開放申請');
  data['學號'] = normalizeStudentId(data['學號']);
  if (p['無學號']) {
    // 交換生等還沒有學號：系統之後給臨時編號
    data['學號'] = '';
    const i = errors.indexOf('請填學號');
    if (i !== -1) errors.splice(i, 1);
  } else if (data['學號'] && !/^[A-Z0-9]{4,20}$/.test(data['學號'])) errors.push('學號只能是英文字母與數字');
  else if (isTempSid(data['學號'])) errors.push('X 開頭加年份的編號是系統給的臨時編號，不能自己填；還沒有學號請勾「我還沒有學號」');
  if (data['手機'] && !/^\d{8,15}$/.test(phoneDigits(data['手機']))) errors.push('手機號碼格式不對');
  if (data['Email'] && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data['Email'])) errors.push('Email 格式不對');
  if (data['身分'] && IDENTITIES.indexOf(data['身分']) === -1) errors.push('請從清單選身分');
  const start = normalizeDate(data['預計起始日']);
  const end = normalizeDate(data['預計結束日']);
  if (data['預計起始日'] && !start) errors.push('起始日格式不對');
  if (data['預計結束日'] && !end) errors.push('結束日格式不對');
  if (start && end) {
    if (start < today) errors.push('起始日不能早於今天');
    if (end < start) errors.push('結束日不能早於起始日');
    const months = maxMonths(space, settings, tier);
    const limit = addMonthsInclusive(start, months);
    if (end > limit) errors.push('使用期間最長 ' + months + ' 個月（結束日最晚 ' + limit + '）');
  }
  data['預計起始日'] = start || data['預計起始日'];
  data['預計結束日'] = end || data['預計結束日'];
  if (!p['同意']) errors.push('請勾選同意使用規範');
  return { ok: errors.length === 0, errors: errors, data: data };
}

/** 簽名表繳交期限。 */
function formDeadline(today, settings) {
  return addDays(today, settingInt(settings, '簽名表繳交天數'));
}

/** 這個空間占名額的登記單（可排除某一張）。 */
function occupying(regs, spaceCode, exceptId) {
  return (regs || []).filter(function (r) {
    return r['空間'] === spaceCode && REG_OCCUPY_STATES.indexOf(r['狀態']) !== -1 && r['單號'] !== exceptId;
  });
}

/** 名額與座位：{ capacity, used, seats, usedSeats, freeSeats }。 */
function occupancy(regs, space, exceptId) {
  const occ = occupying(regs, space['空間代碼'], exceptId);
  const seats = parseSeats(space['座位編號']);
  const usedSeats = occ.map(function (r) { return String(r['座位'] || '').toUpperCase(); }).filter(Boolean);
  return {
    capacity: parseInt(space['人數上限'], 10) || 0,
    used: occ.length,
    seats: seats,
    usedSeats: usedSeats,
    freeSeats: seats.filter(function (s) { return usedSeats.indexOf(s) === -1; }),
  };
}

/**
 * 候補排序：這個空間待核可的單。依「排序」（數字，交齊時排到最後；核可人可以調整）；沒有排序的依簽名表交齊時間。
 */
function approvalQueue(regs, spaceCode) {
  const key = function (r) { const n = parseFloat(r['排序']); return isNaN(n) ? Infinity : n; };
  return (regs || []).filter(function (r) { return r['空間'] === spaceCode && r['狀態'] === REG_WAIT_APPROVE; })
    .sort(function (a, b) {
      return (Number(regTier(a)) - Number(regTier(b))) || (key(a) - key(b)) || String(a['簽名表交齊時間']).localeCompare(String(b['簽名表交齊時間'])) ||
        String(a['單號']).localeCompare(String(b['單號']));
    });
}

/** 新進候補的排序值：排在目前最後一位之後。 */
function nextQueueOrder(regs, spaceCode) {
  let max = 0;
  approvalQueue(regs, spaceCode).forEach(function (r) { const n = parseFloat(r['排序']); if (n > max) max = n; });
  return String(max + 1);
}

/**
 * 把某張單移到第 toPos 位（從 1 起算）。回傳 { order（移動後的單號順序）, changes: { 單號: { 排序, 順位? } } }，
 * 沒變的單不列在 changes 裡。跨順位移動時，被移動的單改成新位置那一段的順位（例：第二順位的臨時人員移到最前面就算第一順位）。
 * 找不到這張單回傳 null。
 */
function moveInQueue(regs, spaceCode, id, toPos) {
  const ids = approvalQueue(regs, spaceCode).map(function (r) { return r['單號']; });
  const from = ids.indexOf(id);
  if (from === -1) return null;
  const to = Math.max(0, Math.min(ids.length - 1, (parseInt(toPos, 10) || 1) - 1));
  ids.splice(from, 1);
  ids.splice(to, 0, id);
  const byId = {};
  (regs || []).forEach(function (r) { byId[r['單號']] = r; });
  const neighbor = ids[to + 1] || ids[to - 1];
  const newTier = neighbor ? regTier(byId[neighbor]) : regTier(byId[id]);
  const changes = {};
  ids.forEach(function (x, i) {
    const ch = {};
    if (String(byId[x]['排序']) !== String(i + 1)) ch['排序'] = String(i + 1);
    if (x === id && regTier(byId[x]) !== newTier) ch['順位'] = newTier;
    if (Object.keys(ch).length) changes[x] = ch;
  });
  return { order: ids, changes: changes };
}

/** 申請人看的候補情況：只說是否滿員，不給名次（避免被調整排序時引起誤會）。 */
function applicantQueueStatus(reg, regs, space) {
  if (reg['狀態'] !== REG_WAIT_APPROVE) return '';
  const occ = occupancy(regs, space, reg['單號']);
  return occ.used >= occ.capacity ? 'full' : 'reviewing';
}

/**
 * 核可檢查。input：{ seat, start, end }。回傳 { errors, fields }。
 */
function approveCheck(reg, space, regs, input, settings) {
  const errors = [];
  if (reg['狀態'] !== REG_WAIT_APPROVE) errors.push('這張單不在待核可狀態（目前：' + reg['狀態'] + '）');
  const occ = occupancy(regs, space, reg['單號']);
  if (occ.used >= occ.capacity) errors.push('名額已滿（' + occ.used + '／' + occ.capacity + '），請先提高人數上限或等有人結束');
  const queue = approvalQueue(regs, space['空間代碼']);
  if (queue.length && queue[0]['單號'] !== reg['單號'] && reg['狀態'] === REG_WAIT_APPROVE) {
    errors.push('請依候補排序核可（目前第一位是 ' + queue[0]['單號'] + ' ' + queue[0]['姓名'] + '）；要先核可這位，請先調整排序並填原因');
  }
  const seat = String(input.seat || '').trim().toUpperCase();
  if (occ.seats.length) {
    if (!seat) errors.push('請指定座位');
    else if (occ.seats.indexOf(seat) === -1) errors.push('座位 ' + seat + ' 不在這個空間的座位清單裡');
    else if (occ.usedSeats.indexOf(seat) !== -1) errors.push('座位 ' + seat + ' 已有人使用');
  }
  const start = normalizeDate(input.start || reg['預計起始日']);
  const end = normalizeDate(input.end || reg['預計結束日']);
  if (!start || !end) errors.push('核准起訖日格式不對');
  else {
    if (end < start) errors.push('核准結束日不能早於起始日');
    const months = maxMonths(space, settings, regTier(reg));
    const limit = addMonthsInclusive(start, months);
    if (end > limit) errors.push('使用期間最長 ' + months + ' 個月（結束日最晚 ' + limit + '）');
  }
  return { errors: errors, fields: { '座位': seat, '核准起始日': start, '核准結束日': end } };
}

/**
 * 卡號是否已被別人使用：其他學號還在占名額的登記單（卡號或機上卡號），以及進行中的換卡單新卡號。
 * 回傳占用的人 { 學號, 姓名, 單號 } 或 null。同一個人在別的空間用同一張卡沒問題。
 */
function cardConflict(regs, changes, card, studentId) {
  const sid = normalizeStudentId(studentId);
  const r = (regs || []).find(function (x) {
    if (normalizeStudentId(x['學號']) === sid) return false;
    if (REG_OCCUPY_STATES.indexOf(x['狀態']) === -1) return false;
    return x['卡號'] === card || machineCards(x).indexOf(card) !== -1;
  });
  if (r) return { '學號': r['學號'], '姓名': r['姓名'], '單號': r['單號'] };
  const c = (changes || []).find(function (x) {
    return normalizeStudentId(x['學號']) !== sid && x['新卡號'] === card && ['待錄卡'].indexOf(x['狀態']) !== -1;
  });
  return c ? { '學號': c['學號'], '姓名': c['姓名'], '單號': c['單號'] } : null;
}

/**
 * 每日排程要做的事。回傳 { voids（逾期未交簽名表）, reminds（寄到期提醒）, expires（到期轉待刪卡） }，都是登記單陣列。
 */
function dailyPlan(regs, spacesByCode, today, settings) {
  const voids = [], reminds = [], expires = [], readReminds = [], readTimeouts = [];
  const keep = settingInt(settings, '讀卡保留天數');
  (regs || []).forEach(function (r) {
    if (r['狀態'] === REG_WAIT_FORM && r['簽名表期限'] && today > r['簽名表期限']) voids.push(r);
    if (r['狀態'] === REG_WAIT_READ && r['核可時間']) {
      const waited = daysBetween(String(r['核可時間']).slice(0, 10), today);
      if (waited > keep) readTimeouts.push(r);
      else if (waited >= keep - 2 && r['讀卡提醒'] !== 'Y') readReminds.push(r);
    }
    if (r['狀態'] !== REG_ACTIVE) return;
    const end = normalizeDate(r['核准結束日']);
    if (!end) return;
    if (today > end) { expires.push(r); return; }
    const left = daysBetween(today, end);
    const space = spacesByCode[r['空間']];
    if (left <= remindDays(space, settings) && r['到期提醒'] !== end) reminds.push(r);
  });
  return { voids: voids, reminds: reminds, expires: expires, readReminds: readReminds, readTimeouts: readTimeouts };
}

/** 讀卡保留期限：核可日＋讀卡保留天數。 */
function readDeadline(reg, settings) {
  return reg['核可時間'] ? addDays(String(reg['核可時間']).slice(0, 10), settingInt(settings, '讀卡保留天數')) : '';
}

/**
 * 到期時無人候補要不要自動延長；要的話回傳新結束日（再一期，依順位的最長期間），否則 ''。
 */
function autoExtendEnd(reg, space, queueLength, settings) {
  const tier = regTier(reg);
  if (queueLength > 0 || !settingYes(settings, isOtherTier(tier) ? '第二順位無人候補自動延長' : '第一順位無人候補自動延長')) return '';
  const end = normalizeDate(reg['核准結束日']);
  return end ? addMonthsInclusive(addDays(end, 1), maxMonths(space, settings, tier)) : '';
}

/** 這個月的使用確認期別（yyyy-MM）；今天不是使用確認日回傳 ''。 */
function confirmPeriodToday(today, settings) {
  return parseInt(today.slice(8, 10), 10) === settingInt(settings, '使用確認日') ? today.slice(0, 7) : '';
}

/** 這期要寄使用確認的：使用中、這期還沒寄過、開通超過 14 天（剛開通的不必問）。 */
function confirmTargets(regs, period, today) {
  return (regs || []).filter(function (r) {
    if (r['狀態'] !== REG_ACTIVE || r['確認期別'] === period) return false;
    const opened = String(r['開通時間'] || '').slice(0, 10);
    return !opened || daysBetween(opened, today) > 14;
  });
}

/** 使用確認過了回覆期限還沒回覆的（使用中）。 */
function unconfirmed(regs, today) {
  return (regs || []).filter(function (r) {
    return r['狀態'] === REG_ACTIVE && r['確認期限'] && today > r['確認期限'] && !r['確認結果'];
  });
}

/** 終止滿保留年限、還沒遮蔽的單（登記單或換卡單都可用，看「終止時間」）。 */
function maskTargets(rows, finalStates, today, settings) {
  const years = settingInt(settings, '個資保留年數');
  return (rows || []).filter(function (r) {
    if (r['已遮蔽'] === '是' || finalStates.indexOf(r['狀態']) === -1) return false;
    const d = normalizeDate(r['終止時間']);
    return !!d && addYears(d, years) <= today;
  });
}

var REG_MASK_FIELDS = ['姓名', '學號', '舊學號', '系所', '手機', 'Email', '國籍', '入學期程', '研究內容', '卡號', '機上卡號', '確認碼'];

function maskedChanges(row, fields) {
  const ch = { '已遮蔽': '是' };
  fields.forEach(function (f) { if (row[f]) ch[f] = MASK; });
  return ch;
}

/** 卡號只露後 4 碼。 */
function maskCard(card) {
  const s = String(card || '');
  return s.length > 4 ? '****' + s.slice(-4) : s;
}

/** 申請人用「單號＋手機」查詢時看得到的欄位。 */
function regForApplicant(reg) {
  const keep = ['單號', '狀態', '空間', '姓名', '學號', '系所', '手機', 'Email', '指導教授', '國籍', '身分', '入學期程',
    '預計起始日', '預計結束日', '研究內容', '同意時間', '申請時間', '簽名表期限', '核准起始日', '核准結束日', '座位', '未核可原因'];
  const out = {};
  keep.forEach(function (k) { out[k] = reg[k] || ''; });
  out['卡號'] = maskCard(reg['卡號']);
  return out;
}

if (typeof module !== 'undefined') {
  module.exports = {
    REG_WAIT_FORM, REG_WAIT_APPROVE, REG_WAIT_READ, REG_WAIT_RECORD, REG_ACTIVE, REG_WAIT_DELETE, REG_ENDED, REG_VOID,
    REG_REJECTED, REG_STATES, REG_FINAL_STATES, REG_OCCUPY_STATES, REG_STATE_EN, IDENTITIES, DEFAULT_TIERS, MAX_TIER, normalizeTier, tierOf, regTier, isOtherTier, tierLabel,
    nextTempSid, isTempSid, readDeadline, autoExtendEnd, confirmPeriodToday, confirmTargets, unconfirmed, APPLY_FIELDS, MASK,
    REG_MASK_FIELDS, APPLY_LIMITS, botCheck, rateCheck, nextId, normalizeStudentId, phoneDigits, contactMatches, normalizeCard, machineCards, withMachineCard, isFinal,
    openRegFor, knownCard, validateApplication, formDeadline, occupying, occupancy, approvalQueue, nextQueueOrder, moveInQueue, applicantQueueStatus, approveCheck, cardConflict,
    dailyPlan, maskTargets, maskedChanges, maskCard, regForApplicant,
  };
}
