/**
 * 常用資料的讀取與小工具：設定、空間、指導教授、物品類別、單號查找、卡機工作建立。
 */

/** 「設定」分頁的鍵值（同一次執行記住）。 */
function settings_() {
  if (SETTINGS_) return SETTINGS_;
  const out = {};
  readRows_(settingSheet_()).forEach(function (r) { out[r['鍵']] = r['值']; });
  SETTINGS_ = out;
  return out;
}

function siteUrl_() {
  const u = String(settings_()['系統網址'] || '').trim() || DEFAULT_SITE_URL;
  return u.charAt(u.length - 1) === '/' ? u : u + '/';
}

function adminUrl_(hash) {
  return siteUrl_() + '#/' + hash;
}

function today_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

function spaces_() {
  return readRows_(spaceSheet_()).sort(function (a, b) { return (parseInt(a['排序'], 10) || 99) - (parseInt(b['排序'], 10) || 99); });
}

function spacesByCode_() {
  const out = {};
  spaces_().forEach(function (s) { out[s['空間代碼']] = s; });
  return out;
}

function space_(code) {
  const s = spacesByCode_()[code];
  if (!s) throw new AppError('NOT_FOUND', '找不到空間 ' + code);
  return s;
}

function activeList_(sh) {
  return readRows_(sh).filter(function (r) { return r['狀態'] === '啟用'; })
    .sort(function (a, b) { return (parseInt(a['排序'], 10) || 999) - (parseInt(b['排序'], 10) || 999); });
}

function advisors_() {
  return activeList_(advisorSheet_()).map(function (r) { return { zh: r['中文'], en: r['英文'] }; });
}

function categories_() {
  return activeList_(categorySheet_()).map(function (r) { return { code: r['代碼'], name: r['名稱'] }; });
}

/** 身分 → 順位對照（「身分順位」分頁；空白用預設）。 */
function tierMap_() {
  const out = {};
  readRows_(tierSheet_()).forEach(function (r) { if (r['身分']) out[r['身分']] = String(r['順位']) === '1' ? '1' : '2'; });
  return out;
}

function findReg_(id) {
  const r = findRow_(regSheet_(), '單號', String(id || '').trim().toUpperCase());
  if (!r) throw new AppError('NOT_FOUND', '找不到登記單 ' + id);
  return r;
}

function findChange_(id) {
  const r = findRow_(changeSheet_(), '單號', String(id || '').trim().toUpperCase());
  if (!r) throw new AppError('NOT_FOUND', '找不到換卡單 ' + id);
  return r;
}

/** 改一列：changes 只放要改的欄位；寫回並回傳 { row, before, after }。 */
function updateRow_(sh, row, changes, actor) {
  const before = {}, after = {};
  const next = Object.assign({}, row);
  Object.keys(changes).forEach(function (k) {
    const v = changes[k] === undefined || changes[k] === null ? '' : String(changes[k]);
    if (String(row[k] || '') === v) return;
    before[k] = row[k] || '';
    after[k] = v;
    next[k] = v;
  });
  if (Object.keys(after).length) {
    if ('修改時間' in row) { next['修改時間'] = now_(); next['修改者'] = actor.email || actor.name || '系統'; }
    writeRow_(sh, row._row, next);
  }
  return { row: next, before: before, after: after };
}

/** 新增卡機工作（多筆一次寫入），回傳建立的工作。base：{ 類型, 空間, 卡號, 學號, 姓名, 座位, 登記單號, 來源單號 } 陣列。 */
function createTasks_(list) {
  if (!list.length) return [];
  const sh = taskSheet_();
  const ids = readRows_(sh).map(function (t) { return t['工作編號']; });
  const time = now_();
  const rows = list.map(function (t) {
    const id = nextTaskId(ids);
    ids.push(id);
    return Object.assign({ '工作編號': id, '狀態': TASK_PENDING, '建立時間': time }, t);
  });
  appendRows_(sh, rows);
  return rows;
}

/** 依空間分組寄卡機工作通知。 */
function notifyTasks_(tasks) {
  const bySpace = {};
  tasks.forEach(function (t) { (bySpace[t['空間']] = bySpace[t['空間']] || []).push(t); });
  Object.keys(bySpace).forEach(function (code) {
    const space = spacesByCode_()[code] || { '空間代碼': code, '名稱': code };
    sendMail_(dutyEmails_(space, [DUTY_GATE, DUTY_RECORDER]), mailTasks(bySpace[code], space, adminUrl_('tasks')));
  });
}
