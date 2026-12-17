/**
 * 空間門禁申請系統前端（單頁、hash 路由）。
 * 申請人頁面（申請、查詢、換卡、簽名表）中英並呈、免登入；管理頁中文、Google 登入。
 * 後端：Apps Script（web/config.json 的 apiUrl）；本機開發用 tools/dev-server.js（config 的 dev: true 改用 Email 登入）。
 */

const TOKEN_KEY = 'space.idToken';
const LANG_KEY = 'space.lang';
const QRCODE_URL = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';

const state = { config: {}, token: '', me: { loggedIn: false, role: 'Guest' }, init: null, lang: 'zh' };

// ---------- 小工具 ----------

const $ = (sel, root) => (root || document).querySelector(sel);
const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
function esc(v) {
  return String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/** 依目前語言回傳中文或英文（已跳脫 HTML）。申請人頁面用；管理頁只用中文。 */
function L(zh, en) { return esc(state.lang === 'en' && en ? en : zh); }
function store(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) { /* 私密模式 */ } }
function load(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
function isManager() { return ['Staff', 'Admin', 'Super'].indexOf(state.me.role) !== -1; }
function isAdmin() { return state.me.role === 'Admin' || state.me.role === 'Super'; }

let toastTimer;
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, bad ? 6000 : 3000);
}

const STATE_CHIP = {
  '待交簽名表': 'warn', '待核可': 'warn', '待讀卡': 'accent', '待錄卡': 'accent', '使用中': 'ok', '待刪卡': 'bad',
  '已結束': '', '已作廢': '', '未核可': '', '已完成': 'ok', '已取消': '', '待處理': 'warn', '借用中': 'accent', '已歸還': '',
};
function chip(text) { return '<span class="chip ' + (STATE_CHIP[text] || '') + '">' + esc(text) + '</span>'; }

// ---------- API ----------

async function api(action, payload) {
  let res;
  try {
    const r = await fetch(state.config.apiUrl, {
      method: 'POST',
      // text/plain：避免跨網域預檢（Apps Script 不回應 OPTIONS）
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, idToken: state.token || undefined, payload: payload || {} }),
    });
    res = await r.json();
  } catch (e) {
    throw new Error('連線失敗，請檢查網路後再試 / Connection failed, please try again.');
  }
  if (!res.ok) {
    if (res.error.code === 'UNAUTHENTICATED' && state.token) { signedOut(); }
    const err = new Error(res.error.message);
    err.code = res.error.code;
    throw err;
  }
  return res.data;
}

/** 按鈕送出時：停用按鈕、成功提示、失敗顯示錯誤。回傳結果（失敗回傳 null）。 */
async function act(btn, action, payload, okMsg) {
  if (btn) btn.disabled = true;
  try {
    const data = await api(action, payload);
    if (okMsg) toast(okMsg);
    return data;
  } catch (e) {
    toast(e.message, true);
    return null;
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------- 對話框 ----------

/** 開對話框，fieldsHtml 為表單內容；回傳按下的值與表單資料（按取消或 Esc 回傳 null）。 */
function openDialog(title, fieldsHtml, okText, danger) {
  const dlg = $('#dialog');
  const form = $('#dialogForm');
  form.innerHTML = '<h1 id="dialogTitle">' + esc(title) + '</h1>' + (fieldsHtml || '') +
    '<div class="row end" style="margin-top:16px"><button value="" formnovalidate autofocus>' + ($('#langBtn').hidden ? '取消' : L('取消', 'Cancel')) + '</button>' +
    '<button value="ok" class="' + (danger ? 'danger' : 'primary') + '">' + esc(okText || '確定') + '</button></div>';
  dlg.returnValue = '';
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => {
      const v = dlg.returnValue;
      dlg.returnValue = '';
      resolve(v === 'ok' ? Object.fromEntries(new FormData(form)) : null);
    }, { once: true });
    dlg.showModal();
  });
}
const confirmDlg = (title, text, okText, danger) => openDialog(title, text ? '<p>' + esc(text) + '</p>' : '', okText, danger);
const reasonDlg = (title, label, okText) => openDialog(title,
  '<div class="field"><label for="dlgReason">' + esc(label) + '</label><textarea id="dlgReason" name="reason" required maxlength="300"></textarea></div>',
  okText, true);

// ---------- 表單錯誤的無障礙同步（:user-invalid 與 aria-invalid、aria-describedby） ----------

function linkError(el, shown) {
  const id = el.dataset.error;
  if (!id) return;
  const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => x && x !== id);
  if (shown) ids.push(id);
  if (ids.length) el.setAttribute('aria-describedby', ids.join(' ')); else el.removeAttribute('aria-describedby');
}
function syncAria(el) {
  if (!el.matches || !el.matches('input, select, textarea')) return;
  let invalid;
  try { invalid = el.matches(':user-invalid'); } catch (e) { invalid = el.classList.contains('user-invalid-fallback'); }
  el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
  linkError(el, invalid);
}
document.addEventListener('blur', (e) => syncAria(e.target), true);
document.addEventListener('input', (e) => { if (e.target.hasAttribute && e.target.hasAttribute('aria-invalid')) syncAria(e.target); });
document.addEventListener('change', (e) => syncAria(e.target), true);
document.addEventListener('invalid', (e) => { e.target.classList.add('user-invalid-fallback'); syncAria(e.target); }, true);
document.addEventListener('input', (e) => { if (e.target.classList && e.target.validity && e.target.validity.valid) e.target.classList.remove('user-invalid-fallback'); });

/** 一個欄位（中英標籤、提示、錯誤訊息）。attrs 直接放進 input。 */
/** 一個欄位（標籤、提示、錯誤訊息）；label、hint、error 都是已跳脫的文字（用 L()）。 */
function field(id, label, input, opts) {
  const o = opts || {};
  return '<div class="field"><label for="' + id + '">' + label + (o.required ? ' <span class="req" aria-hidden="true">*</span>' : '') + '</label>' +
    (o.hint ? '<span class="hint" id="' + id + '-hint">' + o.hint + '</span>' : '') + input +
    (o.error ? '<div class="error-msg" id="' + id + '-err">' + L('錯誤：', 'Error: ') + o.error + '</div>' : '') + '</div>';
}
function inputAttrs(id, name, o) {
  return 'id="' + id + '" name="' + esc(name) + '"' + (o && o.hint ? ' aria-describedby="' + id + '-hint"' : '') +
    (o && o.error ? ' data-error="' + id + '-err"' : '') + ' aria-invalid="false"';
}

// ---------- 登入 ----------

function initGoogle() {
  if (state.config.dev) return renderWho();
  if (!window.google || !google.accounts) return setTimeout(initGoogle, 150);
  google.accounts.id.initialize({ client_id: state.config.clientId, callback: onCredential, auto_select: true, cancel_on_tap_outside: true });
  renderWho();
}

async function onCredential(resp) {
  state.token = resp.credential;
  store(TOKEN_KEY, state.token);
  await refreshMe();
  render();
}

async function refreshMe() {
  if (!state.token) { state.me = { loggedIn: false, role: 'Guest' }; renderWho(); return; }
  try {
    state.me = await api('whoami');
  } catch (e) {
    state.me = { loggedIn: false, role: 'Guest' };
  }
  renderWho();
}

function signedOut() {
  state.token = '';
  store(TOKEN_KEY, '');
  state.me = { loggedIn: false, role: 'Guest' };
  renderWho();
}

function renderLang() {
  const b = $('#langBtn');
  b.textContent = state.lang === 'en' ? '中文' : 'English';
  b.lang = state.lang === 'en' ? 'zh-Hant' : 'en';
  b.setAttribute('aria-label', state.lang === 'en' ? '切換成中文' : 'Switch to English');
  document.documentElement.lang = state.lang === 'en' ? 'en' : 'zh-Hant';
}

function renderWho() {
  const box = $('#who');
  const me = state.me;
  if (me.loggedIn) {
    box.innerHTML = '<span>' + esc(me.name || me.email) + '</span>' + (me.role !== 'Guest' ? '<span class="chip">' + esc(me.role) + '</span>' : '') +
      '<button type="button" id="signOut">登出</button>';
    $('#signOut').onclick = () => {
      if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
      signedOut();
      location.hash = '#/';
      render();
    };
  } else if (state.config.dev) {
    box.innerHTML = '<label class="visually-hidden" for="devEmail">開發登入 Email</label><input id="devEmail" type="email" placeholder="開發登入 Email" list="devEmails">' +
      '<datalist id="devEmails"><option>super@example.edu</option><option>sec@example.edu</option><option>gate@example.edu</option><option>worker@example.edu</option><option>office@example.edu</option></datalist>' +
      '<button type="button" id="devLogin">登入</button>';
    $('#devLogin').onclick = () => onCredential({ credential: 'dev:' + $('#devEmail').value.trim() });
  } else {
    box.innerHTML = '<div id="gisButton"></div>';
    if (window.google && google.accounts) google.accounts.id.renderButton($('#gisButton'), { theme: 'outline', size: 'medium', text: 'signin', shape: 'pill' });
  }
  renderNav();
}

// ---------- 路由 ----------

const NAV = [
  ['#/admin', '首頁'], ['#/tasks', '卡機工作'], ['#/search', '查詢'], ['#/regs', '登記單'], ['#/changes', '換卡單'],
  ['#/spaces', '空間設定'], ['#/settings', '系統設定', 'admin'], ['#/admins', '帳號', 'admin'], ['#/migrate', '舊表複製', 'super'], ['#/log', 'LOG', 'super'],
];

function renderNav() {
  const nav = $('#nav');
  if (!isManager()) { nav.hidden = true; return; }
  const hash = location.hash || '#/';
  nav.hidden = false;
  nav.innerHTML = NAV.filter((n) => !n[2] || (n[2] === 'admin' ? isAdmin() : state.me.role === 'Super')).map((n) => {
    const cur = hash === n[0] || hash.indexOf(n[0] + '/') === 0;
    return '<a href="' + n[0] + '"' + (cur ? ' aria-current="page"' : '') + '>' + esc(n[1]) + '</a>';
  }).join('') + '<a href="#/">申請人頁面</a><a href="#/manual"' + (hash === '#/manual' ? ' aria-current="page"' : '') + '>使用說明</a>';
}

const ROUTES = [
  [/^#?\/?$/, viewHome],
  [/^#\/apply\/([\w-]+)$/, viewApply],
  [/^#\/lookup$/, viewLookup],
  [/^#\/change$/, viewChangeApply],
  [/^#\/confirm\/([0-9a-f]+)$/, viewConfirm],
  [/^#\/admin$/, viewDashboard, true],
  [/^#\/tasks$/, viewTasks, true],
  [/^#\/search(?:\?.*)?$/, viewSearch, true],
  [/^#\/regs$/, viewRegs, true],
  [/^#\/reg\/([\w-]+)$/, viewReg, true],
  [/^#\/changes$/, viewChanges, true],
  [/^#\/change\/([\w-]+)$/, viewChange, true],
  [/^#\/overview\/([\w-]+)$/, viewOverview, true],
  [/^#\/spaces$/, viewSpaces, true],
  [/^#\/space\/([\w-]*)$/, viewSpaceEdit, true],
  [/^#\/settings$/, viewSettings, true],
  [/^#\/admins$/, viewAdmins, true],
  [/^#\/migrate$/, viewMigrate, true],
  [/^#\/log$/, viewLog, true],
  [/^#\/manual$/, viewManual, true],
];

async function render() {
  renderNav();
  const hash = location.hash || '#/';
  // 每次換頁換一個新的內容區：上一頁還在載入、晚一步完成時，只會寫進已經拿掉的舊區塊，不會蓋掉這一頁
  const old = $('#view');
  const view = old.cloneNode(false);
  old.replaceWith(view);
  for (const [re, fn, needLogin] of ROUTES) {
    const m = re.exec(hash);
    if (!m) continue;
    $('#langBtn').hidden = !!needLogin;
    if (needLogin && !isManager()) {
      view.innerHTML = '<div class="card"><h1>請先登入</h1><p class="muted">管理功能需要用學院登記的 Google 帳號登入（右上角）。</p>' +
        (state.me.loggedIn ? '<p class="notice warn">這個帳號（' + esc(state.me.email) + '）不在管理者名單上，請洽系統管理者。</p>' : '') + '</div>';
      return;
    }
    view.innerHTML = '<p class="muted">' + L('載入中…', 'Loading…') + '</p>';
    try {
      await fn(view, m[1] ? decodeURIComponent(m[1]) : undefined);
    } catch (e) {
      view.innerHTML = '<div class="card notice bad"><p>' + esc(e.message) + '</p><button type="button" onclick="render()">' + L('重試', 'Retry') + '</button></div>';
    }
    const h = $('h1', view);
    if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    return;
  }
  view.innerHTML = '<div class="card"><h1>' + L('找不到這個頁面', 'Page not found') + '</h1><a href="#/">' + L('回首頁', 'Home') + '</a></div>';
}

async function publicInit() {
  if (!state.init) state.init = await api('public.init');
  return state.init;
}

// ======================================================================
// 申請人頁面（依選的語言顯示中文或英文；使用規範一律中英並列；簽名表一律中英並呈）
// ======================================================================

async function viewHome(view) {
  const init = await publicInit();
  const open = init.spaces.filter((s) => s.open);
  view.innerHTML = '<h1>' + L('研究空間門禁申請', 'Research Space Access') + '</h1>' +
    (isManager() ? '<p class="notice">您已登入管理帳號：<a href="#/admin">前往管理首頁</a></p>' : '') +
    '<div class="grid">' +
    open.map((s) => '<a class="big-link" href="#/apply/' + esc(s.code) + '"><div class="card"><h2>' + L('申請 ' + s.name, 'Apply for ' + (s.nameEn || s.name)) + '</h2>' +
      '<p class="muted small">' + L('線上填寫後列印簽名表，請 ' + s.signers.join('、') + ' 簽名後交到系辦。最長 ' + s.maxMonths + ' 個月。',
        'Fill in online, print the form, have it signed by ' + s.signers.join(', ') + ', then hand it in to the department office. Up to ' + s.maxMonths + ' months.') + '</p></div></a>').join('') +
    (open.length ? '' : '<div class="card"><p>' + L('目前沒有開放申請的空間。', 'No space is open for application at the moment.') + '</p></div>') +
    '<a class="big-link" href="#/lookup"><div class="card"><h2>' + L('查詢申請進度', 'Check application status') + '</h2><p class="muted small">' +
      L('用單號與手機查詢，也可以重印簽名表。', 'Use your application No. and mobile number. You can also reprint the form.') + '</p></div></a>' +
    '<a class="big-link" href="#/change"><div class="card"><h2>' + L('換卡（遺失、毀損、換新證）', 'Replace access card (lost, damaged, new ID)') + '</h2><p class="muted small">' +
      L('不必重新簽核。送出後舊卡會立即停用。', 'No new signatures needed. Your old card will be disabled right away.') + '</p></div></a>' +
    '<a class="big-link" href="guide/"><div class="card"><h2>' + L('使用規定與使用說明', 'Rules and user guide') + '</h2><p class="muted small">' +
      L('申請前請先閱讀：規定、步驟圖解、常見問題。', 'Please read before applying: rules, illustrated steps and FAQ.') + '</p></div></a>' +
    '</div>';
}

async function viewApply(view, code) {
  const init = await publicInit();
  const s = init.spaces.find((x) => x.code === code);
  if (!s || !s.open) { view.innerHTML = '<div class="card notice warn">' + L('這個空間目前不開放申請。', 'This space is not open for application.') + ' <a href="#/">' + L('回首頁', 'Home') + '</a></div>'; return; }
  const today = init.today;
  const shown = Date.now();
  const sel = (id, name, list) => '<select ' + inputAttrs(id, name, { error: 1 }) + ' required><option value="">' + L('請選擇', 'Select') + '</option>' +
    list.map((x) => '<option value="' + esc(x.v) + '">' + esc(x.t) + '</option>').join('') + '</select>';
  view.innerHTML = '<h1>' + L('申請 ' + s.name, 'Apply for ' + (s.nameEn || s.name)) + '</h1>' +
    '<form id="applyForm" class="card" autocomplete="on">' +
    '<p class="muted small">' + L('標 * 為必填。', 'Fields marked * are required.') + '</p>' +
    '<div class="fields">' +
    field('a-name', L('姓名', 'Full name'), '<input ' + inputAttrs('a-name', '姓名', { error: 1 }) + ' required maxlength="60" autocomplete="name">',
      { required: 1, error: L('請填姓名。', 'Please enter your name.') }) +
    field('a-sid', L('學號', 'Student ID'), '<input ' + inputAttrs('a-sid', '學號', { error: 1, hint: 1 }) + ' required maxlength="20" pattern="[A-Za-z0-9]{4,20}" autocapitalize="characters">' +
      '<label class="check small" style="margin-top:4px"><input type="checkbox" id="a-nosid" name="無學號"> <span>' + L('我還沒有學號（交換生等），由系統給臨時編號', 'I do not have a student ID yet (e.g. exchange student); assign me a temporary number') + '</span></label>',
      { required: 1, hint: L('例 M1149028（不是卡片內碼）', 'e.g. M1149028 (not the card number)'), error: L('學號只能是英文字母與數字。', 'Use letters and digits only.') }) +
    field('a-dept', L('系所', 'Department'), '<input ' + inputAttrs('a-dept', '系所', { error: 1 }) + ' required maxlength="60">',
      { required: 1, error: L('請填系所。', 'Please enter your department.') }) +
    field('a-phone', L('手機（選填）', 'Mobile (optional)'), '<input ' + inputAttrs('a-phone', '手機', { error: 1, hint: 1 }) + ' type="tel" maxlength="20" pattern="[0-9\\+\\-\\s\\(\\)]{8,20}" autocomplete="tel">',
      { hint: L('沒有手機可以不填，查詢與換卡改用 Email 核對', 'Leave blank if you have no mobile; your email will be used to look up your application'), error: L('手機號碼格式不對。', 'Please enter a valid mobile number.') }) +
    field('a-email', 'Email', '<input ' + inputAttrs('a-email', 'Email', { error: 1, hint: 1 }) + ' type="email" required maxlength="100" autocomplete="email">',
      { required: 1, hint: L('通知都寄到這裡，建議用學校信箱', 'All notices go here; school email recommended'), error: L('Email 格式不對，例 you@cgu.edu.tw。', 'Enter an email like you@cgu.edu.tw.') }) +
    field('a-adv', L('指導教授', 'Advisor'), sel('a-adv', '指導教授', init.advisors.map((a) => ({ v: a.zh, t: state.lang === 'en' ? (a.en || a.zh) : a.zh }))),
      { required: 1, error: L('請選指導教授。', 'Please select your advisor.') }) +
    field('a-nat', L('國籍', 'Nationality'), '<input ' + inputAttrs('a-nat', '國籍', { error: 1 }) + ' required maxlength="40" autocomplete="country-name">',
      { required: 1, error: L('請填國籍。', 'Please enter your nationality.') }) +
    field('a-id', L('身分', 'Identity'), sel('a-id', '身分', init.identities.map((x) => ({ v: x, t: x }))), { required: 1, error: L('請選身分。', 'Please select your identity.') }) +
    field('a-enr', L('入學學期或交換期程', 'Enrollment / exchange term'), '<input ' + inputAttrs('a-enr', '入學期程', { hint: 1 }) + ' maxlength="60">',
      { hint: L('例 115-1 入學、2027/08/31 結束交換', 'e.g. enrolled 115-1, exchange ends 2027/08/31') }) +
    field('a-start', L('預計起始日', 'Start date'), '<input ' + inputAttrs('a-start', '預計起始日', { error: 1 }) + ' type="date" required min="' + today + '" value="' + today + '">',
      { required: 1, error: L('起始日不能早於今天。', 'Start date cannot be in the past.') }) +
    field('a-end', L('預計結束日', 'End date'), '<input ' + inputAttrs('a-end', '預計結束日', { error: 1, hint: 1 }) + ' type="date" required>',
      { required: 1, hint: '<span id="a-end-hint-text">' + L('最長 ' + s.maxMonths + ' 個月', 'Up to ' + s.maxMonths + ' months') + '</span>', error: L('結束日要在起始日之後、不超過期間上限。', 'End date must be after the start date and within the maximum period.') }) +
    '</div>' +
    field('a-purpose', L('研究內容', 'Purpose of request'), '<textarea ' + inputAttrs('a-purpose', '研究內容', { error: 1 }) + ' required maxlength="500"></textarea>',
      { required: 1, error: L('請填研究內容。', 'Please describe your research.') }) +
    '<h2>使用規範 <span class="en" lang="en">Terms of use</span></h2>' +
    '<pre class="terms" tabindex="0" aria-label="使用規範 Terms of use">' + esc(s.terms) + '\n\n<span lang="en">' + esc(s.termsEn) + '</span></pre>' +
    (s.contactEmail || s.contactPhone ? '<p class="small muted">' + L('空間管理聯絡', 'Space manager contact') + '：' + esc([s.contactEmail, s.contactPhone].filter(Boolean).join('　')) + '</p>' : '') +
    '<div class="field"><label class="check"><input type="checkbox" id="a-agree" name="同意" required data-error="a-agree-err" aria-invalid="false"> <span>' +
      L('本人已閱讀並願意遵守以上使用規範', 'I have read and agree to comply with the above terms of use') + ' <span class="req" aria-hidden="true">*</span></span></label>' +
      '<div class="error-msg" id="a-agree-err">' + L('錯誤：請勾選同意。', 'Error: you must agree to the terms.') + '</div></div>' +
    '<div class="hp" aria-hidden="true"><label for="a-hp">請勿填寫</label><input id="a-hp" name="hp" tabindex="-1" autocomplete="off"></div>' +
    '<div class="row end"><button class="primary" id="applyBtn">' + L('送出申請', 'Submit') + '</button></div>' +
    '</form>';
  const start = $('#a-start'), end = $('#a-end'), ident = $('#a-id');
  // 交換生等（第二順位）期間上限較短，候補排在研究生之後
  const months = () => (isOtherTier(tierOf(ident.value, init.tiers)) ? s.maxMonths2 : s.maxMonths);
  const syncEnd = () => {
    const max = start.value ? addMonthsInclusive(start.value, months()) : '';
    end.min = start.value || today;
    end.max = max;
    if ((!end.value || (max && end.value > max)) && max) end.value = max;
    $('#a-end-hint-text').textContent = isOtherTier(tierOf(ident.value, init.tiers))
      ? (state.lang === 'en' ? 'Up to ' + months() + ' months (exchange students and others are placed after graduate students on the waiting list)' : '最長 ' + months() + ' 個月（交換生及其他身分，候補排在在學研究生之後）')
      : (state.lang === 'en' ? 'Up to ' + months() + ' months' : '最長 ' + months() + ' 個月');
  };
  start.addEventListener('change', syncEnd);
  ident.addEventListener('change', syncEnd);
  syncEnd();
  $('#a-nosid').addEventListener('change', (e) => {
    const sid = $('#a-sid');
    sid.required = !e.target.checked;
    sid.disabled = e.target.checked;
    if (e.target.checked) sid.value = '';
  });
  $('#applyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const payload = Object.assign({}, fd, { '空間': code, '同意': !!fd['同意'], '無學號': !!fd['無學號'], '語言': state.lang, _meta: { hp: fd.hp || '', elapsed: Math.round((Date.now() - shown) / 1000) } });
    delete payload.hp;
    const data = await act($('#applyBtn'), 'reg.apply', payload);
    if (!data) return;
    renderApplied(view, data.reg, data.space, true);
  });
}

/** 送出後與查詢結果：狀態、下一步、列印簽名表。候補中只說滿員、請耐心等待，不給名次。 */
function renderApplied(view, reg, space, fresh) {
  const waitForm = reg['狀態'] === '待交簽名表';
  const en = state.lang === 'en';
  const signers = space ? space.signers : [];
  const statusText = reg['候補'] === 'full' ? (en ? 'On waiting list' : '候補中') : en ? (reg['狀態英文'] || REG_STATE_EN[reg['狀態']] || reg['狀態']) : reg['狀態'];
  view.innerHTML = '<h1>' + (fresh ? L('已送出申請', 'Application submitted') : L('申請進度', 'Application status')) + '</h1>' +
    '<div class="card stack">' +
    '<dl class="kv"><dt>' + L('單號', 'No.') + '</dt><dd class="mono"><strong>' + esc(reg['單號']) + '</strong></dd>' +
    '<dt>' + L('狀態', 'Status') + '</dt><dd><span class="chip ' + (STATE_CHIP[reg['狀態']] || '') + '">' + esc(statusText) + '</span></dd>' +
    '<dt>' + L('空間', 'Space') + '</dt><dd>' + esc(space ? (en ? space.nameEn || space.name : space.name) : reg['空間']) + '</dd>' +
    '<dt>' + L('姓名', 'Name') + '</dt><dd>' + esc(reg['姓名']) + '</dd>' +
    '<dt>' + L('學號', 'Student ID') + '</dt><dd class="mono">' + esc(reg['學號']) + '</dd>' +
    (reg['核准起始日'] ? '<dt>' + L('使用期間', 'Period') + '</dt><dd>' + esc(reg['核准起始日']) + ' ～ ' + esc(reg['核准結束日'] || '') + '</dd>' : '') +
    (reg['座位'] ? '<dt>' + L('座位', 'Seat') + '</dt><dd>' + esc(reg['座位']) + '</dd>' : '') +
    (reg['未核可原因'] ? '<dt>' + L('原因', 'Reason') + '</dt><dd>' + esc(reg['未核可原因']) + '</dd>' : '') +
    '</dl>' +
    (reg['臨時編號'] ? '<div class="notice">' + L('您的臨時編號是 ' + reg['學號'] + '，請記下；查詢、換卡要用。拿到正式學號後請告知系辦更新。',
      'Your temporary number is ' + reg['學號'] + '. Please keep it; you need it to check status or replace your card. Let the department office know once you get your student ID.') + '</div>' : '') +
    (reg['候補'] === 'full' ? '<div class="notice warn">' + L('目前滿員，您的申請已列入候補。有名額時會依序核可，屆時會寄信通知您，請耐心等待。',
      'The space is currently full and your application is on the waiting list. Applications are approved in order as places become available; we will email you once yours is approved. Thank you for your patience.') + '</div>' : '') +
    (reg['候補'] === 'reviewing' ? '<div class="notice">' + L('已收到簽名表，審核中，核可後會寄信通知您。', 'Your signed form has been received and is under review. We will email you once it is approved.') + '</div>' : '') +
    (waitForm ? '<div class="notice warn"><p><strong>' + L('下一步', 'Next step') + '</strong></p><ol>' +
      '<li>' + L('列印簽名表。', 'Print the signature form.') + '</li>' +
      '<li>' + L('依序請 ' + signers.join('、') + ' 簽名。', 'Have it signed by ' + signers.join(', ') + ', in that order.') + '</li>' +
      '<li>' + L('於 ' + reg['簽名表期限'] + ' 前交到系辦，逾期申請自動作廢。', 'Hand it in to the department office by ' + reg['簽名表期限'] + '; otherwise the application is voided.') + '</li>' +
      '</ol><p class="small">' + L('請記下單號；查詢進度要用單號與手機。確認信已寄到您的 Email。', 'Keep your application No.; you need it and your mobile number to check status. A confirmation email has been sent.') + '</p></div>' +
      '<div class="row"><button class="primary" id="printBtn">' + L('列印簽名表', 'Print form') + '</button><span class="small muted">' + L('簽名表為中英對照', 'The form is bilingual (Chinese/English)') + '</span></div>' : '') +
    '</div><p><a href="#/">' + L('回首頁', 'Home') + '</a></p>';
  if (waitForm) $('#printBtn').onclick = () => printForm(reg, space);
}

async function viewLookup(view) {
  view.innerHTML = '<h1>' + L('查詢申請進度', 'Check application status') + '</h1>' +
    '<form id="lkForm" class="card"><div class="fields">' +
    field('lk-id', L('單號', 'Application No.'), '<input ' + inputAttrs('lk-id', 'id', { error: 1, hint: 1 }) + ' required autocapitalize="characters" maxlength="20">',
      { required: 1, hint: L('S 開頭是申請、C 開頭是換卡', 'S… for applications, C… for card replacement'), error: L('請填單號。', 'Please enter the No.') }) +
    field('lk-contact', L('手機或 Email', 'Mobile or email'), '<input ' + inputAttrs('lk-contact', 'contact', { error: 1, hint: 1 }) + ' required autocomplete="email">',
      { required: 1, hint: L('填申請時登記的手機或 Email 其中一個', 'Either the mobile number or the email on your application'), error: L('請填手機或 Email。', 'Please enter your mobile number or email.') }) +
    '</div><div class="row end"><button class="primary" id="lkBtn">' + L('查詢', 'Look up') + '</button></div></form><div id="lkOut"></div>' +
    '<details class="card"><summary>' + L('忘記單號？', 'Forgot your application No.?') + '</summary>' +
    '<p class="small muted">' + L('輸入學號與申請時登記的 Email，系統會把您的單號寄到那個 Email。', 'Enter your student ID and the email on your application. We will email your application numbers to that address.') + '</p>' +
    '<form id="rsForm"><div class="fields">' +
    field('rs-sid', L('學號', 'Student ID'), '<input ' + inputAttrs('rs-sid', '學號', { error: 1 }) + ' required maxlength="20" autocapitalize="characters">', { required: 1, error: L('請填學號。', 'Please enter your student ID.') }) +
    field('rs-email', 'Email', '<input ' + inputAttrs('rs-email', 'Email', { error: 1 }) + ' type="email" required autocomplete="email">', { required: 1, error: L('請填 Email。', 'Please enter your email.') }) +
    '</div><div class="row end"><button class="primary" id="rsBtn">' + L('寄給我', 'Email me') + '</button></div></form><div id="rsOut"></div></details>';
  const rsShown = Date.now();
  $('#rsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const ok = await act($('#rsBtn'), 'lookup.resend', { '學號': fd['學號'], Email: fd.Email, _meta: { elapsed: Math.round((Date.now() - rsShown) / 1000) } });
    if (ok) $('#rsOut').innerHTML = '<p class="notice">' + L('如果學號與 Email 和申請資料相符，單號已寄到這個 Email，請收信（也看看垃圾郵件匣）。',
      'If the student ID and email match an application, your application numbers have been sent to that email. Please check your inbox (and spam folder).') + '</p>';
  });
  $('#lkForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const data = await act($('#lkBtn'), 'lookup', { id: fd.id, contact: fd.contact });
    if (!data) return;
    if (data.kind === 'change') {
      const c = data.change;
      $('#lkOut').innerHTML = '<div class="card"><dl class="kv"><dt>' + L('單號', 'No.') + '</dt><dd class="mono">' + esc(c['單號']) + '</dd>' +
        '<dt>' + L('狀態', 'Status') + '</dt><dd><span class="chip ' + (STATE_CHIP[c['狀態']] || '') + '">' + esc(state.lang === 'en' ? c['狀態英文'] : c['狀態']) + '</span></dd>' +
        '<dt>' + L('原因', 'Reason') + '</dt><dd>' + esc(c['原因']) + '</dd>' +
        (c['未核可原因'] ? '<dt>' + L('未核可原因', 'Reason not approved') + '</dt><dd>' + esc(c['未核可原因']) + '</dd>' : '') + '</dl></div>';
      return;
    }
    renderApplied($('#lkOut'), data.reg, data.space, false);
    if (data.reg['狀態'] === '使用中') {
      $('#lkOut').insertAdjacentHTML('beforeend', '<div class="card"><p>' + L('門禁卡刷不進去？', 'Card not working?') + '</p>' +
        '<p class="small muted">' + L('通知錄卡人員把你的卡再設定一次，設好不另寄信；若已更換學生證，請洽系辦。', 'We will ask the staff to set up your card again. If you have a new student ID card, please contact the department office.') + '</p>' +
        '<button type="button" id="rpBtn">' + L('通知重新設定', 'Ask to set up again') + '</button></div>');
      $('#rpBtn').onclick = async () => {
        const v = await openDialog(state.lang === 'en' ? 'Card not working' : '門禁卡刷不進去',
          '<div class="field"><label for="rpNote">' + L('狀況說明（選填）', 'What happened? (optional)') + '</label><input id="rpNote" name="note" maxlength="200"></div>', L('送出', 'Send'));
        if (!v) return;
        const r = await act($('#rpBtn'), 'card.report', { id: fd.id, contact: fd.contact, note: v.note });
        if (r) toast(r.again ? L('已經通知過了，請稍候', 'Already reported, please wait') : L('已通知錄卡人員重新設定', 'The staff have been asked to set up your card again'));
      };
    }
  });
}

async function viewChangeApply(view) {
  const init = await publicInit();
  const shown = Date.now();
  view.innerHTML = '<h1>' + L('換卡申請', 'Card replacement') + '</h1>' +
    '<div class="notice"><p>' + L('換卡不需要重新簽核。送出後舊卡會立即安排停用；核可後請帶新卡本人找門禁管理人讀卡。',
      'No new signatures are needed. Your old card will be disabled right away; once approved, bring your new card in person to the access manager.') + '</p>' +
    '<p class="small">' + L('要延長使用期間或換空間，請改填新申請。', 'To extend your period or change space, please submit a new application.') + '</p></div>' +
    '<form id="chForm" class="card"><div class="fields">' +
    field('ch-sid', L('學號', 'Student ID'), '<input ' + inputAttrs('ch-sid', '學號', { error: 1 }) + ' required maxlength="20" autocapitalize="characters">',
      { required: 1, error: L('請填學號。', 'Please enter your student ID.') }) +
    field('ch-contact', L('手機或 Email', 'Mobile or email'), '<input ' + inputAttrs('ch-contact', '聯絡', { error: 1, hint: 1 }) + ' required autocomplete="email">',
      { required: 1, hint: L('申請時登記的手機或 Email 其中一個', 'Either the mobile number or the email on your application'), error: L('請填手機或 Email。', 'Please enter your mobile number or email.') }) +
    field('ch-reason', L('原因', 'Reason'), '<select ' + inputAttrs('ch-reason', '原因', { error: 1 }) + ' required><option value="">' + L('請選擇', 'Select') + '</option>' +
      init.reasons.map((r) => '<option>' + esc(r) + '</option>').join('') + '</select>', { required: 1, error: L('請選原因。', 'Please select a reason.') }) +
    '</div>' + field('ch-note', L('說明', 'Note'), '<textarea ' + inputAttrs('ch-note', '說明') + ' maxlength="300"></textarea>') +
    '<div class="hp" aria-hidden="true"><label for="ch-hp">請勿填寫</label><input id="ch-hp" name="hp" tabindex="-1" autocomplete="off"></div>' +
    '<div class="row end"><button class="primary" id="chBtn">' + L('送出', 'Submit') + '</button></div></form>';
  $('#chForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    const payload = Object.assign({}, fd, { '語言': state.lang, _meta: { hp: fd.hp || '', elapsed: Math.round((Date.now() - shown) / 1000) } });
    delete payload.hp;
    const data = await act($('#chBtn'), 'change.apply', payload);
    if (!data) return;
    view.innerHTML = '<h1>' + L('已送出換卡申請', 'Request submitted') + '</h1><div class="card"><dl class="kv"><dt>' + L('單號', 'No.') + '</dt><dd class="mono"><strong>' + esc(data.change['單號']) + '</strong></dd>' +
      '<dt>' + L('狀態', 'Status') + '</dt><dd>' + esc(state.lang === 'en' ? data.change['狀態英文'] : data.change['狀態']) + '</dd></dl>' +
      '<p>' + L('舊卡已安排停用。核可後會寄信通知您帶新卡讀卡。', 'Your old card is being disabled. We will email you once approved.') + '</p></div><p><a href="#/">' + L('回首頁', 'Home') + '</a></p>';
  });
}

/** 每月使用確認（信裡的連結，免登入）。 */
async function viewConfirm(view, code) {
  const d = await api('confirm.get', { code });
  const en = state.lang === 'en';
  const done = d['確認結果'] || (d['狀態'] !== '使用中' ? d['狀態'] : '');
  view.innerHTML = '<h1>' + L('使用確認', 'Usage confirmation') + '</h1><div class="card stack">' +
    '<dl class="kv"><dt>' + L('空間', 'Space') + '</dt><dd>' + esc(en ? d.space.nameEn || d.space.name : d.space.name) + '</dd>' +
    '<dt>' + L('姓名', 'Name') + '</dt><dd>' + esc(d['姓名']) + '</dd>' + (d['座位'] ? '<dt>' + L('座位', 'Seat') + '</dt><dd>' + esc(d['座位']) + '</dd>' : '') +
    '<dt>' + L('使用到', 'Until') + '</dt><dd>' + esc(d['核准結束日']) + '</dd><dt>' + L('回覆期限', 'Reply by') + '</dt><dd>' + esc(d['確認期限']) + '</dd></dl>' +
    (done ? '<p class="notice ok">' + L('已回覆：' + done + '。謝謝！', 'Your reply has been recorded. Thank you!') + '</p>'
      : '<p>' + L('您是否仍在使用這個空間？', 'Are you still using this space?') + '</p><div class="row"><button class="primary" id="cfKeep">' + L('我仍在使用', 'I am still using it') + '</button>' +
        '<button class="danger" id="cfRelease">' + L('我不再使用，釋出座位', 'I no longer need it – release my seat') + '</button></div>') + '</div>';
  if (done) return;
  $('#cfKeep').onclick = async () => { if (await act($('#cfKeep'), 'confirm.answer', { code, answer: 'keep' })) viewConfirm(view, code); };
  $('#cfRelease').onclick = async () => {
    const ok = await confirmDlg(en ? 'Release your seat?' : '確定釋出座位？',
      en ? 'Your access card will be removed and your seat given to the next person. This cannot be undone; to use the space again you will need to apply again.'
        : '會刪除您的門禁、把座位讓給下一位。無法復原，之後要再使用需要重新申請。', en ? 'Release' : '釋出座位', true);
    if (ok && await act(null, 'confirm.answer', { code, answer: 'release' })) viewConfirm(view, code);
  };
}

// ---------- 簽名表（列印） ----------

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
}

async function printForm(reg, space) {
  let qrSvg = '';
  try {
    if (!window.qrcode) await loadScript(QRCODE_URL);
    const qr = qrcode(0, 'M');
    qr.addData((state.config.siteUrl || location.href.split('#')[0]) + '#/reg/' + reg['單號']);
    qr.make();
    qrSvg = qr.createSvgTag({ cellSize: 3, margin: 0, scalable: true });
  } catch (e) { /* QR 載不到也照印，單號還在 */ }
  const row = (zh, en, v) => '<tr><th>' + esc(zh) + ' ' + esc(en) + '</th><td>' + esc(v) + '</td></tr>';
  const signers = space ? space.signers : ['指導教授 Advisor', '系主任 Department Chair', '院長（空間管理委員會）Dean (Space Committee)'];
  $('#printSheet').innerHTML =
    '<div class="head"><div><h1>長庚大學智慧運算學院　研究空間門禁申請單</h1>' +
    '<p class="sub">CGU College of Intelligent Computing — Research Space Access Application</p>' +
    '<p class="sub">' + esc(space ? space.name + ' ' + (space.nameEn || '') : reg['空間']) + '</p></div>' +
    '<div><div class="qr">' + qrSvg + '</div><div class="mono">' + esc(reg['單號']) + '</div></div></div>' +
    '<table>' + row('單號', 'No.', reg['單號']) + row('姓名', 'Name', reg['姓名']) + row('學號', 'Student ID', reg['學號']) +
    row('系所', 'Department', reg['系所']) + row('手機', 'Mobile', reg['手機']) + row('Email', '', reg['Email']) +
    row('指導教授', 'Advisor', reg['指導教授']) + row('國籍', 'Nationality', reg['國籍']) + row('身分', 'Identity', reg['身分']) +
    row('入學學期或交換期程', 'Enrollment', reg['入學期程']) + row('預計使用期間', 'Period', reg['預計起始日'] + ' ～ ' + reg['預計結束日']) +
    row('研究內容', 'Purpose', reg['研究內容']) + row('申請時間', 'Submitted', reg['申請時間']) + row('同意使用規範', 'Agreed to terms', reg['同意時間']) +
    row('簽名表繳交期限', 'Form due', reg['簽名表期限']) + '</table>' +
    '<div class="terms"><strong>使用規範 Terms of Use</strong>\n' + esc(space ? space.terms : '') + '\n' + esc(space ? space.termsEn : '') +
    (space && (space.contactEmail || space.contactPhone) ? '\n聯絡 Contact：' + esc([space.contactEmail, space.contactPhone].filter(Boolean).join('　')) : '') + '</div>' +
    '<div class="signs" style="grid-template-columns:repeat(' + signers.length + ',minmax(0,1fr))">' + signers.map((s) => '<div>' + esc(s) + '<br>簽名 Signature／日期 Date</div>').join('') + '</div>' +
    '<div class="office">系辦收件 Received by department office：收件人 ＿＿＿＿＿＿　日期 ＿＿＿＿＿＿</div>';
  // A4 扣掉上下邊界 12mm 後可印 273mm；留一點餘裕，超過就整張等比縮小，保證一頁
  const sheet = $('#printSheet');
  sheet.style.zoom = '';
  sheet.classList.add('measuring');
  const mm = sheet.getBoundingClientRect().height * 25.4 / 96;
  sheet.classList.remove('measuring');
  if (mm > 266) sheet.style.zoom = String(Math.floor(266 / mm * 100) / 100);
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

// ======================================================================
// 管理頁（中文）
// ======================================================================

function table(cols, rows, empty) {
  if (!rows.length) return '<p class="muted">' + esc(empty || '沒有資料') + '</p>';
  return '<div class="table-wrap" tabindex="0" role="region" aria-label="清單"><table><thead><tr>' + cols.map((c) => '<th scope="col">' + esc(c[0]) + '</th>').join('') +
    '</tr></thead><tbody>' + rows.map((r) => '<tr' + (r._cls ? ' class="' + r._cls + '"' : '') + '>' + cols.map((c) => '<td data-label="' + esc(c[0]) + '">' + c[1](r) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div>';
}
const regLink = (r) => '<a class="mono" href="#/reg/' + esc(r['單號']) + '">' + esc(r['單號']) + '</a>';
const changeLink = (c) => '<a class="mono" href="#/change/' + esc(c['單號']) + '">' + esc(c['單號']) + '</a>';
/** 清單用（非表格）：姓名｜學號，分隔清楚。表格一律分成「姓名」「學號」兩欄。 */
const who = (r) => esc(r['姓名']) + '<span class="muted">｜</span><span class="mono small">' + esc(r['學號']) + '</span>';
const nameCol = ['姓名', (r) => esc(r['姓名'])];
const sidCol = ['學號', (r) => '<span class="mono">' + esc(r['學號']) + '</span>'];

async function viewDashboard(view) {
  const d = await api('dashboard');
  const list = (title, rows, fmt) => rows.length ? '<h3>' + esc(title) + '（' + rows.length + '）</h3><ul>' + rows.map((r) => '<li>' + fmt(r) + '</li>').join('') + '</ul>' : '';
  view.innerHTML = '<h1>管理首頁</h1>' +
    '<form id="qs" class="row" role="search" style="margin-bottom:14px"><label class="visually-hidden" for="qsInput">查詢</label>' +
    '<input id="qsInput" placeholder="查學號、姓名、卡號、座位、物品編號、單號" style="flex:1"><button class="primary">查詢</button></form>' +
    d.spaces.map((s) => {
      const t = s.todo;
      const full = s.used >= s.capacity;
      const queue = s.queue.length ? '<h3>候補排序（' + s.queue.length + '）' + (full ? ' <span class="chip warn">滿員</span>' : s.can.approve ? ' <span class="chip ok">有名額，可核可第一位</span>' : '') + '</h3>' +
        s.queue.map((r, i) => ((i === 0 || s.queue[i - 1]['順位'] !== r['順位']) ? (i ? '</ol>' : '') + '<p class="small muted" style="margin:6px 0 0">' + esc(tierLabel(r['順位'])) + '</p><ol class="queue" start="' + (i + 1) + '">' : '') +
          '<li>' + regLink(r) + ' ' + who(r) + ' <span class="small muted">' + esc(r['身分']) + '</span>' + (r['排序說明'] ? ' <span class="why">※ ' + esc(r['排序說明']) + '</span>' : '') +
          (s.can.approve ? ' <span class="row" style="display:inline-flex;gap:4px">' +
            (i > 0 ? '<button type="button" class="small" data-move="' + esc(r['單號']) + '" data-to="1" aria-label="把 ' + esc(r['姓名']) + ' 移到第一位">移到第一</button>' +
              '<button type="button" class="small" data-move="' + esc(r['單號']) + '" data-to="' + i + '" aria-label="把 ' + esc(r['姓名']) + ' 往前一位">↑</button>' : '') +
            (i < s.queue.length - 1 ? '<button type="button" class="small" data-move="' + esc(r['單號']) + '" data-to="' + (i + 2) + '" aria-label="把 ' + esc(r['姓名']) + ' 往後一位">↓</button>' : '') + '</span>' : '') +
          '</li>').join('') + '</ol>' + (s.can.approve ? '<p class="small muted">調整排序要填原因，會通知所有管理者並記在 LOG；申請人只會知道「滿員候補中」，看不到名次。</p>' : '') : '';
      const todo = queue +
        list('待讀卡', t.waitRead, (r) => regLink(r) + ' ' + who(r) + (r['座位'] ? ' 座位 ' + esc(r['座位']) : '') + ' <span class="small muted">' + esc(r['讀卡期限']) + ' 前，逾期自動作廢</span>') +
        list('使用中但沒有卡號（請補卡號）', t.noCard, (r) => regLink(r) + ' ' + who(r) + (r['座位'] ? ' 座位 ' + esc(r['座位']) : '')) +
        list('未確認使用（過了回覆期限）', t.unconfirmed, (r) => regLink(r) + ' ' + who(r) + (r['座位'] ? ' 座位 ' + esc(r['座位']) : '') + ' <span class="small muted">期限 ' + esc(r['確認期限']) + '</span> ' +
          '<button type="button" class="small" data-remind="' + esc(r['單號']) + '">再寄確認</button>') +
        list('卡機工作', t.tasks, (x) => chip(x['類型']) + ' <span class="mono">' + esc(x['卡號']) + '</span> ' + who(x) + ' <a href="#/tasks">去處理</a>') +
        list('換卡', t.changes, (c) => changeLink(c) + ' ' + who(c) + ' ' + chip(c['狀態']) + ' ' + esc(c['原因'])) +
        list('剛開通、還沒登記物品', t.newlyOpened, (r) => regLink(r) + ' ' + who(r) + ' 座位 ' + esc(r['座位'])) +
        list('待收回物品', t.collect, (r) => regLink(r) + ' ' + who(r) + '：' + esc(r.items)) +
        list('待交簽名表', t.waitForm, (r) => regLink(r) + ' ' + who(r));
      const counts = Object.keys(s.counts).filter((k) => s.counts[k]).map((k) => chip(k) + ' ' + s.counts[k]).join('　');
      return '<section class="card"><div class="row" style="justify-content:space-between"><h2>' + esc(s.name) + ' ' + (s.open ? '<span class="chip ok">開放申請</span>' : '<span class="chip">不開放</span>') + '</h2>' +
        '<a href="#/overview/' + esc(s.code) + '">使用中名單</a></div>' +
        '<p>名額 <strong>' + s.used + '／' + s.capacity + '</strong>' + (s.used >= s.capacity ? '（滿員）' : '　空座位 ' + Math.min(s.freeSeats, s.capacity - s.used)) + (s.duties.length ? '　<span class="muted">我的工作：' + esc(s.duties.join('、')) + '</span>' : '') + '</p>' +
        (counts ? '<p class="small">' + counts + '</p>' : '') +
        (s.confirm.period ? '<p class="small">使用確認（' + esc(s.confirm.period) + '）：寄出 ' + s.confirm.asked + '，仍在使用 ' + s.confirm.kept + '，還沒回覆 ' + s.confirm.waiting + '</p>' : '') +
        (todo || '<p class="muted">沒有要您處理的事。</p>') + '</section>';
    }).join('');
  $('#qs').addEventListener('submit', (e) => { e.preventDefault(); location.hash = '#/search?q=' + encodeURIComponent($('#qsInput').value); });
  view.querySelectorAll('[data-move]').forEach((b) => { b.onclick = () => moveQueue(b.dataset.move, b.dataset.to, () => viewDashboard(view)); });
  view.querySelectorAll('[data-remind]').forEach((b) => { b.onclick = () => act(b, 'reg.remindConfirm', { id: b.dataset.remind }, '已再寄確認信'); });
}

/** 調整候補排序：一定要填原因。 */
async function moveQueue(id, to, after) {
  const v = await openDialog('調整候補排序', '<p>把 ' + esc(id) + ' 移到第 <strong>' + esc(to) + '</strong> 位。原因會通知所有管理者並記在 LOG。</p>' +
    '<div class="field"><label for="mvWhy">原因（例：臨時人員、計畫急需）</label><textarea id="mvWhy" name="reason" required maxlength="200"></textarea></div>', '調整');
  if (v && await act(null, 'reg.move', { id, to: Number(to), reason: v.reason }, '已調整排序，已通知管理者')) after();
}

async function viewSearch(view) {
  const q0 = decodeURIComponent((location.hash.split('?q=')[1] || ''));
  view.innerHTML = '<h1>查詢</h1><form id="sForm" class="row card" role="search"><label class="visually-hidden" for="sq">查詢內容</label>' +
    '<input id="sq" placeholder="學號、姓名、卡號（含舊卡）、座位、物品編號、單號、Email" style="flex:1" value="' + esc(q0) + '"><button class="primary" id="sBtn">查詢</button></form><div id="sOut"></div>';
  const run = async () => {
    const q = $('#sq').value.trim();
    if (!q) return;
    const d = await act($('#sBtn'), 'search', { q });
    if (!d) return;
    $('#sOut').innerHTML = (d.people.length ? '' : '<p class="muted">找不到符合的人。</p>') + d.people.map((p) =>
      '<section class="card"><h2>' + esc(p['姓名']) + ' <span class="mono muted">' + esc(p['學號']) + '</span></h2><p class="small muted">' + esc(p['Email']) + '　' + esc(p['手機']) + '</p>' +
      '<h3>登記單</h3>' + table([['單號', regLink], ['空間', (r) => esc(r['空間'])], ['狀態', (r) => chip(r['狀態'])], ['座位', (r) => esc(r['座位'])],
        ['卡號', (r) => '<span class="mono">' + esc(r['卡號']) + '</span>'], ['期間', (r) => esc(r['核准起始日']) + ' ～ ' + esc(r['核准結束日'])]], p.regs) +
      (p.changes.length ? '<h3>換卡</h3>' + table([['單號', changeLink], ['狀態', (c) => chip(c['狀態'])], ['原因', (c) => esc(c['原因'])],
        ['舊卡→新卡', (c) => '<span class="mono">' + esc(c['舊卡號']) + ' → ' + esc(c['新卡號']) + '</span>'], ['申請時間', (c) => esc(c['申請時間'])]], p.changes) : '') +
      (p.items.length ? '<h3>借用物品</h3>' + table([['物品', (i) => esc(i['類別'] + ' ' + i['編號'])], ['狀態', (i) => chip(i['狀態'])], ['借出', (i) => esc(i['借出時間'])],
        ['歸還', (i) => esc(i['歸還時間'])], ['登記單', (i) => '<a href="#/reg/' + esc(i['登記單號']) + '">' + esc(i['登記單號']) + '</a>']], p.items) : '') + '</section>').join('') +
      (d.more ? '<p class="muted">結果太多，只列前 50 人，請再縮小範圍。</p>' : '');
  };
  $('#sForm').addEventListener('submit', (e) => { e.preventDefault(); history.replaceState(null, '', '#/search?q=' + encodeURIComponent($('#sq').value)); run(); });
  if (q0) run();
}

const STATE_FILTERS = ['待交簽名表', '待核可', '待讀卡', '待錄卡', '使用中', '待刪卡', '已結束', '已作廢', '未核可'];

async function viewRegs(view) {
  const sp = await api('space.list');
  view.innerHTML = '<h1>登記單</h1><div class="card row"><label for="fSpace">空間</label><select id="fSpace" style="width:auto"><option value="">全部</option>' +
    sp.rows.map((s) => '<option>' + esc(s['空間代碼']) + '</option>').join('') + '</select>' +
    '<label for="fState">狀態</label><select id="fState" style="width:auto"><option value="">全部</option>' + STATE_FILTERS.map((s) => '<option>' + s + '</option>').join('') + '</select></div><div id="rOut"></div>';
  const run = async () => {
    const d = await api('reg.list', { space: $('#fSpace').value, states: $('#fState').value ? [$('#fState').value] : [] });
    $('#rOut').innerHTML = table([['單號', regLink], ['空間', (r) => esc(r['空間'])], ['狀態', (r) => chip(r['狀態'])], nameCol, sidCol, ['指導教授', (r) => esc(r['指導教授'])],
      ['座位', (r) => esc(r['座位'])], ['申請時間', (r) => esc(String(r['申請時間']).slice(0, 10))], ['結束日', (r) => esc(r['核准結束日'] || r['預計結束日'])]], d.rows);
  };
  $('#fSpace').onchange = run; $('#fState').onchange = run;
  await run();
}

async function viewReg(view, id) {
  const d = await api('reg.get', { id });
  const r = d.reg, s = d.space, can = d.can;
  const st = r['狀態'];
  const kv = (k, v) => String(v || '').replace(/<[^>]+>/g, '').trim() ? '<dt>' + esc(k) + '</dt><dd>' + v + '</dd>' : '';
  let actions = '';

  if ((st === '待交簽名表' || st === '待核可') && can.approve) {
    const scans = String(r['簽核單'] || '').split(',').filter(Boolean);
    actions += '<section class="card"><h2>簽名表</h2>' +
      (scans.length ? '<p>已上傳 ' + scans.length + ' 個檔案：' + scans.map((f, i) => '<button type="button" class="small" data-scan="' + esc(f) + '">看第 ' + (i + 1) + ' 個</button>').join(' ') + '</p>' : '<p class="muted">還沒上傳。</p>') +
      '<div class="row"><label for="scanFile" class="visually-hidden">簽名表掃描檔</label><input type="file" id="scanFile" accept="application/pdf,image/jpeg,image/png"><button type="button" id="scanUp">上傳掃描檔</button>' +
      '<button type="button" id="printAgain">列印簽名表</button></div>' +
      (st === '待交簽名表' ? '<div class="row" style="margin-top:10px"><button type="button" class="primary" id="signedBtn"' + (scans.length ? '' : ' disabled') + '>✓ 簽名表已交齊</button>' +
        '<button type="button" class="danger" id="rejectBtn">退件</button></div><p class="small muted">簽名表期限 ' + esc(r['簽名表期限']) + '，逾期自動作廢。</p>' : '') + '</section>';
  }
  if (st === '待核可' && can.approve) {
    const occ = d.occupancy;
    actions += '<section class="card"><h2>核可</h2><p>候補排序：第 <strong>' + d.queuePosition + '</strong>／' + d.queueLength + ' 位　名額 ' + occ.used + '／' + occ.capacity +
      (d.queueLength > 1 ? '　<button type="button" class="small" id="moveBtn">調整排序</button>' : '') + '</p>' +
      (r['排序說明'] ? '<p class="small">※ 排序說明：' + esc(r['排序說明']) + '</p>' : '') +
      (d.queuePosition > 1 ? '<p class="notice warn">要依候補排序核可。這位不是第一位；要先核可，請先「調整排序」並填原因。</p>' : '') +
      (occ.used >= occ.capacity ? '<p class="notice bad">名額已滿，要先提高人數上限或等有人結束。</p>' : '') +
      '<form id="apForm"><div class="fields">' +
      (occ.seats.length ? '<div class="field"><label for="apSeat">座位</label><select id="apSeat" name="seat" required>' + occ.freeSeats.map((x) => '<option>' + esc(x) + '</option>').join('') + '</select></div>' : '') +
      '<div class="field"><label for="apStart">核准起始日</label><input type="date" id="apStart" name="start" value="' + esc(r['預計起始日']) + '" required></div>' +
      '<div class="field"><label for="apEnd">核准結束日</label><input type="date" id="apEnd" name="end" value="' + esc(r['預計結束日']) + '" required><span class="hint">最長 ' + s.maxMonths + ' 個月</span></div>' +
      '</div><div class="row"><button class="primary" id="apBtn">核可</button><button type="button" class="danger" id="rejectBtn2">退件</button></div></form></section>';
  }
  if (st === '待讀卡' && can.gate) {
    actions += '<section class="card"><h2>讀卡</h2><form id="rcForm" class="stack">' +
      '<label class="check"><input type="checkbox" name="identityChecked" required> <span>已核對學生證，確認是本人（' + esc(r['姓名']) + '，' + esc(r['學號']) + '）</span></label>' +
      '<div class="field"><label for="rcCard">卡片內碼（讀卡機刷卡，8 位數字）</label><input id="rcCard" name="card" class="card-input" inputmode="numeric" autocomplete="off" required pattern="\\d{8}|\\d{10}" maxlength="10"></div>' +
      '<button class="primary" id="rcBtn">讀入並通知錄卡</button></form></section>';
  }
  const pendingTasks = d.tasks.filter((t) => t['狀態'] === '待處理');
  if (pendingTasks.length && can.record) {
    actions += '<section class="card"><h2>卡機工作</h2>' + pendingTasks.map(taskCard).join('') + '</section>';
  }
  if ((st === '使用中' || st === '待刪卡') && (can.items || d.items.length)) {
    actions += '<section class="card"><h2>借用物品</h2>' +
      table([['物品', (i) => esc(i['類別'] + ' ' + i['編號'])], ['狀態', (i) => chip(i['狀態'])], ['借出', (i) => esc(String(i['借出時間']).slice(0, 16))],
        ['歸還', (i) => esc(String(i['歸還時間']).slice(0, 16))], ['', (i) => i['狀態'] === '借用中' && can.items ? '<button type="button" class="small" data-return="' + esc(i['明細編號']) + '">已歸還</button>' : '']], d.items, '還沒有借用物品') +
      (st === '使用中' && can.items ? '<form id="itForm" class="row" style="margin-top:10px"><label for="itCat" class="visually-hidden">類別</label><select id="itCat" name="category" style="width:auto">' +
        d.categories.map((c) => '<option value="' + esc(c.code) + '">' + esc(c.code + ' ' + c.name) + '</option>').join('') + '</select>' +
        '<label for="itCode" class="visually-hidden">編號</label><input id="itCode" name="code" required placeholder="編號（例 3F-L056、152）" style="flex:1;min-width:10em" pattern="[A-Za-z0-9]+(-[A-Za-z0-9]+)*">' +
        '<button class="primary" id="itBtn">登記借出</button></form>' : '') + '</section>';
  }
  if (['待讀卡', '待錄卡', '使用中'].indexOf(st) !== -1 && (can.approve || can.gate)) {
    actions += '<section class="card"><h2>期間</h2><div class="row">' +
      (can.approve ? '<button type="button" id="setEndBtn">改結束日</button>' : '') +
      (st === '使用中' ? '<button type="button" class="danger" id="endBtn">提前結束（刪卡）</button>' : '') + '</div></section>';
  }
  if ((can.card && ['待錄卡', '使用中'].indexOf(st) !== -1) || can.edit) {
    actions += '<section class="card"><h2>卡號與資料修正</h2>' +
      (st === '使用中' && !r['卡號'] && !r['機上卡號'] ? '<p class="notice warn">這張單使用中但系統沒有內碼，請補上；卡機只認內碼，沒有內碼結束時就沒辦法到卡機刪卡。</p>' : '') +
      '<div class="row">' + (can.card && ['待錄卡', '使用中'].indexOf(st) !== -1 ? '<button type="button" id="cardBtn">補／改卡號</button>' : '') +
      (can.edit ? '<button type="button" id="editBtn">直接修改（Super）</button>' : '') + '</div></section>';
  }
  if (can.cancel && ['已結束', '已作廢', '未核可', '待刪卡'].indexOf(st) === -1) {
    actions += '<p><button type="button" class="danger small" id="cancelBtn">取消這張單（Admin）</button></p>';
  }

  view.innerHTML = '<p><a href="#/regs">← 登記單</a></p><h1>' + esc(r['單號']) + ' ' + chip(st) + ' <span class="chip">' + esc(tierLabel(regTier(r))) + '</span></h1>' +
    (st === '待錄卡' ? '<p class="notice">卡號已讀入，等錄卡人員到卡機設定。</p>' : '') +
    (st === '待刪卡' ? '<p class="notice bad">已結束使用，等錄卡人員到卡機刪卡。</p>' : '') +
    (r['已遮蔽'] === '是' ? '<p class="notice">保留期滿，個資已遮蔽。</p>' : '') +
    actions +
    '<section class="card"><h2>申請資料</h2><dl class="kv">' +
    kv('空間', esc(s.name)) + kv('姓名', esc(r['姓名'])) + kv('學號', '<span class="mono">' + esc(r['學號']) + '</span>' + (isTempSid(r['學號']) ? ' <span class="chip warn">臨時編號</span>' : '') +
      (can.approve && !isFinal(r) ? ' <button type="button" class="small" id="sidBtn">改學號</button>' : '')) + kv('舊學號', esc(r['舊學號'])) + kv('系所', esc(r['系所'])) +
    kv('手機', esc(r['手機'])) + kv('Email', esc(r['Email'])) + kv('指導教授', esc(r['指導教授'])) + kv('國籍', esc(r['國籍'])) + kv('身分', esc(r['身分'])) +
    kv('入學期程', esc(r['入學期程'])) + kv('預計期間', esc(r['預計起始日']) + (r['預計起始日'] ? ' ～ ' : '') + esc(r['預計結束日'])) + kv('研究內容', esc(r['研究內容'])) +
    kv('核准期間', esc(r['核准起始日']) + (r['核准起始日'] || r['核准結束日'] ? ' ～ ' + esc(r['核准結束日'] || '（未填）') : '')) + kv('座位', esc(r['座位'])) +
    kv('卡號', '<span class="mono">' + esc(r['卡號']) + '</span>') + kv('卡機上', '<span class="mono">' + esc(r['機上卡號']) + '</span>') +
    kv('申請時間', esc(r['申請時間'])) + kv('簽名表交齊', esc(r['簽名表交齊時間']) + ' ' + esc(r['簽名表交齊經手'])) + kv('核可', esc(r['核可時間']) + ' ' + esc(r['核可經手'])) +
    kv('讀卡', esc(r['讀卡時間']) + ' ' + esc(r['讀卡經手'])) + kv('開通', esc(r['開通時間'])) + kv('結束原因', esc(r['結束原因'])) + kv('未核可原因', esc(r['未核可原因'])) +
    kv('使用確認', r['確認期別'] ? esc(r['確認期別']) + '：' + esc(r['確認結果'] || '還沒回覆（期限 ' + r['確認期限'] + '）') : '') + kv('最近確認', esc(r['最近確認'])) +
    kv('自動延長', r['延長次數'] ? esc(r['延長次數']) + ' 次' : '') + kv('來源', esc(r['來源'])) + '</dl>' +
    '<form id="noteForm" style="margin-top:12px"><label for="note">管理備註</label><textarea id="note" name="note" maxlength="1000">' + esc(r['管理備註']) + '</textarea>' +
    '<div class="row end"><button class="small" id="noteBtn">存備註</button></div></form></section>' +
    (can.record && ['待錄卡', '使用中'].indexOf(st) !== -1 && r['卡號'] ? '<section class="card"><h2>內碼</h2><p class="cardno mono" style="font-size:1.6rem;font-weight:700;letter-spacing:.12em;margin:0">' + esc(r['卡號']) + '</p>' +
      '<p class="small muted">刷不進去時，按下面的按鈕排一筆同內碼的新增工作，再到卡機設定一次。</p><button type="button" id="redoBtn">重新設定（再顯示一次）</button></section>' : '') +
    (d.tasks.length ? '<section class="card"><h2>卡機工作紀錄</h2>' + table([['工作', (t) => esc(t['工作編號'])], ['類型', (t) => chip(t['類型'])], ['卡號', (t) => '<span class="mono">' + esc(t['卡號']) + '</span>'],
      ['狀態', (t) => chip(t['狀態'])], ['建立', (t) => esc(t['建立時間'])], ['完成', (t) => esc(t['完成時間']) + ' ' + esc(t['完成經手'])]], d.tasks) + '</section>' : '') +
    (d.others.length || d.changes.length ? '<section class="card"><h2>同一人的其他紀錄</h2>' +
      table([['單號', regLink], ['空間', (x) => esc(x['空間'])], ['狀態', (x) => chip(x['狀態'])], ['期間', (x) => esc(x['核准起始日']) + ' ～ ' + esc(x['核准結束日'])]], d.others, '沒有其他登記單') +
      (d.changes.length ? table([['換卡單', changeLink], ['狀態', (c) => chip(c['狀態'])], ['原因', (c) => esc(c['原因'])], ['申請時間', (c) => esc(c['申請時間'])]], d.changes) : '') + '</section>' : '');

  const again = () => viewReg(view, id);
  view.querySelectorAll('[data-scan]').forEach((b) => { b.onclick = () => openScan(id, b.dataset.scan, b); });
  if ($('#printAgain')) $('#printAgain').onclick = () => printForm(r, s);
  if ($('#scanUp')) $('#scanUp').onclick = async () => {
    const f = $('#scanFile').files[0];
    if (!f) return toast('請先選檔案', true);
    if (f.size > 10 * 1024 * 1024) return toast('檔案超過 10 MB', true);
    const data = await fileBase64(f);
    if (await act($('#scanUp'), 'reg.uploadScan', { id, mime: f.type, name: f.name, data }, '已上傳')) again();
  };
  if ($('#signedBtn')) $('#signedBtn').onclick = async () => { if (await act($('#signedBtn'), 'reg.signed', { id }, '已標記簽名表交齊')) again(); };
  ['#rejectBtn', '#rejectBtn2'].forEach((sel) => {
    if (!$(sel)) return;
    $(sel).onclick = async () => {
      const v = await reasonDlg('退件（未核可）', '原因（會寄給申請人）', '退件');
      if (v && await act(null, 'reg.reject', { id, reason: v.reason }, '已退件')) again();
    };
  });
  if ($('#apForm')) $('#apForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    if (await act($('#apBtn'), 'reg.approve', Object.assign({ id }, fd), '已核可，已通知申請人與門禁管理人')) again();
  });
  if ($('#redoBtn')) $('#redoBtn').onclick = async () => {
    const v = await openDialog('重新設定卡號', '<p class="cardno mono" style="font-size:1.8rem;font-weight:700;letter-spacing:.12em;margin:4px 0">' + esc(r['卡號']) + '</p>' +
      '<div class="field"><label for="rdNote">原因</label><input id="rdNote" name="note" placeholder="例：學生反應刷不進去"></div>', '排入卡機工作');
    if (!v) return;
    const res = await act(null, 'task.redo', { id, note: v.note });
    if (res) { toast(res.already ? '已經有一筆待處理的新增工作' : '已排入卡機工作'); again(); }
  };
  if ($('#cardBtn')) $('#cardBtn').onclick = async () => {
    const v = await openDialog('補／改卡號', (r['卡號'] ? '<p class="small">目前卡號：<span class="mono">' + esc(r['卡號']) + '</span>　卡機上：<span class="mono">' + esc(r['機上卡號'] || '（無）') + '</span></p>' : '') +
      '<div class="field"><label for="scCard">內碼（8 碼，可用讀卡機）</label><input id="scCard" name="card" class="card-input" inputmode="numeric" autocomplete="off" required pattern="\\d{8}|\\d{10}"></div>' +
      '<div class="field"><label for="scCard2">再輸入一次（核對）</label><input id="scCard2" name="card2" class="card-input" inputmode="numeric" autocomplete="off" required pattern="\\d{8}|\\d{10}"></div>' +
      '<fieldset class="field"><legend>卡機上的狀況</legend>' +
      '<label class="check"><input type="radio" name="mode" value="onMachine" required> <span>卡機上已經是這個卡號（只更正系統紀錄）</span></label>' +
      '<label class="check"><input type="radio" name="mode" value="toMachine"> <span>要到卡機上設定這個卡號（產生新增卡號工作）</span></label></fieldset>' +
      (r['卡號'] ? '<label class="check"><input type="checkbox" name="removeOld"> <span>舊卡號 ' + esc(r['卡號']) + ' 要從卡機刪除（產生刪除卡號工作）</span></label>' : '') +
      '<div class="field"><label for="scWhy">原因</label><input id="scWhy" name="reason" required placeholder="例：舊表沒填卡號、卡號打錯、已申請還沒過卡"></div>', '儲存');
    if (v && await act(null, 'reg.setCard', { id, card: v.card, card2: v.card2, mode: v.mode, removeOld: !!v.removeOld, reason: v.reason }, '已更新卡號')) again();
  };
  if ($('#editBtn')) $('#editBtn').onclick = async () => {
    const F = ['姓名', 'Email', '手機', '系所', '指導教授', '身分', '國籍', '入學期程', '座位', '核准起始日', '核准結束日', '卡號', '機上卡號', '順位', '管理備註'];
    const v = await openDialog('直接修改（Super）', '<p class="small notice warn">不經流程直接改資料，不會產生卡機工作、不會寄信。要到卡機設定或刪卡，請改用「補／改卡號」或結束流程。</p>' +
      '<div class="fields">' + F.map((f, i) => '<div class="field"><label for="de' + i + '">' + esc(f) + '</label><input id="de' + i + '" name="f_' + esc(f) + '" value="' + esc(r[f]) + '"></div>').join('') + '</div>' +
      '<div class="field"><label for="deWhy">修改原因</label><input id="deWhy" name="reason" required></div>', '儲存');
    if (!v) return;
    const fields = {};
    F.forEach((f) => { if (String(v['f_' + f] || '') !== String(r[f] || '')) fields[f] = v['f_' + f]; });
    if (!Object.keys(fields).length) return toast('沒有任何改變', true);
    if (await act(null, 'reg.adminEdit', { id, fields, reason: v.reason }, '已修改')) again();
  };
  if ($('#sidBtn')) $('#sidBtn').onclick = async () => {
    const v = await openDialog('改學號', '<p class="small">交換生拿到正式學號、或更正打錯的學號。舊的會留在「舊學號」，查詢時新舊都找得到。</p>' +
      '<div class="field"><label for="sidNew">新學號</label><input id="sidNew" name="sid" required pattern="[A-Za-z0-9]{4,20}" autocapitalize="characters"></div>' +
      '<div class="field"><label for="sidWhy">原因</label><input id="sidWhy" name="reason"></div>', '儲存');
    if (v && await act(null, 'reg.setSid', Object.assign({ id }, v), '已改學號')) again();
  };
  if ($('#moveBtn')) $('#moveBtn').onclick = async () => {
    const v = await openDialog('調整候補排序', '<div class="field"><label for="mvTo">移到第幾位（1～' + d.queueLength + '）</label><input id="mvTo" name="to" type="number" min="1" max="' + d.queueLength + '" value="1" required></div>' +
      '<div class="field"><label for="mvWhy2">原因（例：臨時人員、計畫急需）</label><textarea id="mvWhy2" name="reason" required maxlength="200"></textarea></div>', '調整');
    if (v && await act(null, 'reg.move', { id, to: Number(v.to), reason: v.reason }, '已調整排序，已通知管理者')) again();
  };
  if ($('#rcForm')) {
    $('#rcCard').focus();
    $('#rcForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (await act($('#rcBtn'), 'reg.readCard', { id, card: fd.get('card'), identityChecked: !!fd.get('identityChecked') }, '已讀入，已通知錄卡人員')) again();
    });
  }
  bindTaskButtons(view, again);
  if ($('#itForm')) $('#itForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    if (await act($('#itBtn'), 'item.add', Object.assign({ regId: id }, fd), '已登記')) again();
  });
  view.querySelectorAll('[data-return]').forEach((b) => {
    b.onclick = async () => { if (await act(b, 'item.return', { id: b.dataset.return }, '已登記歸還')) again(); };
  });
  if ($('#setEndBtn')) $('#setEndBtn').onclick = async () => {
    const v = await openDialog('改結束日', (r['核准起始日'] ? '' : '<div class="field"><label for="dStart">核准起始日</label><input type="date" id="dStart" name="start" required></div>') +
      '<div class="field"><label for="dEnd">核准結束日</label><input type="date" id="dEnd" name="end" required value="' + esc(r['核准結束日']) + '"><span class="hint">最長 ' + s.maxMonths + ' 個月</span></div>' +
      '<div class="field"><label for="dWhy">原因</label><input id="dWhy" name="reason"></div>', '儲存');
    if (v && await act(null, 'reg.setEnd', Object.assign({ id }, v), '已更新結束日')) again();
  };
  if ($('#endBtn')) $('#endBtn').onclick = async () => {
    const v = await reasonDlg('提前結束', '原因（例：畢業、違規）。會產生刪卡工作。', '結束並刪卡');
    if (v && await act(null, 'reg.end', { id, reason: v.reason }, '已結束，已通知錄卡人員刪卡')) again();
  };
  if ($('#cancelBtn')) $('#cancelBtn').onclick = async () => {
    const v = await reasonDlg('取消這張單', '原因', '取消');
    if (v && await act(null, 'reg.cancel', { id, reason: v.reason }, '已取消')) again();
  };
  $('#noteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    await act($('#noteBtn'), 'reg.note', { id, note: $('#note').value }, '已存備註');
  });
}

function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1]);
    fr.onerror = reject;
    fr.readAsDataURL(file);
  });
}

async function openScan(id, fileId, btn) {
  const d = await act(btn, 'reg.scan', { id, fileId });
  if (!d) return;
  const bytes = Uint8Array.from(atob(d.data), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: d.mime }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function taskCard(t) {
  const del = t['類型'] === '刪除卡號';
  return '<div class="card task" style="border-color:' + (del ? 'var(--bad)' : 'var(--line)') + '">' +
    '<div>' + chip(t['類型']) + '<div class="small muted">' + esc(t['空間']) + '</div></div>' +
    '<div><div class="cardno mono">' + (t['卡號'] ? esc(t['卡號']) : '<span class="chip bad" style="font-size:1rem">需先補內碼</span>') + '</div><div>姓名 ' + esc(t['姓名']) + '　學號 <span class="mono">' + esc(t['學號']) + '</span>' + (t['座位'] ? '　座位 ' + esc(t['座位']) : '') + '</div>' +
    '<div class="small muted">' + esc(t['備註']) + '　來源 <a href="#/' + (String(t['來源單號']).charAt(0) === 'C' ? 'change/' : 'reg/') + esc(t['來源單號']) + '">' + esc(t['來源單號']) + '</a>　建立 ' + esc(String(t['建立時間']).slice(0, 16)) + '</div></div>' +
    (t['狀態'] === '待處理' && !t['卡號'] ? '<div class="row" style="flex-direction:column;align-items:stretch">' +
        (canGate(t['空間']) ? '<button type="button" class="primary" data-fill="' + esc(t['工作編號']) + '">補內碼</button>' : '<span class="small muted">請門禁管理人或 Admin 先補內碼</span>') +
        (isAdmin() ? '<button type="button" class="small" data-never="' + esc(t['工作編號']) + '">從未設卡，取消</button>' : '') + '</div>'
      : t['狀態'] === '待處理' ? '<button type="button" class="primary" data-done="' + esc(t['工作編號']) + '" data-card="' + esc(t['卡號']) + '" data-desc="' + esc(t['類型'] + ' ' + t['卡號'] + '（' + t['姓名'] + (t['座位'] ? '，座位 ' + t['座位'] : '') + '）') + '">已在卡機完成</button>'
      : '<div>' + chip(t['狀態']) + '<div class="small muted">' + esc(t['完成時間']) + '</div></div>') + '</div>';
}

/** 這個人能不能在這個空間補內碼（門禁管理人或 Admin、Super）。 */
function canGate(space) {
  return isAdmin() || ((state.me.duties || {})[space] || []).indexOf('門禁管理人') !== -1;
}

function bindTaskButtons(root, after) {
  root.querySelectorAll('[data-done]').forEach((b) => {
    b.onclick = async () => {
      const v = await openDialog('確認已在卡機上完成', '<p>' + esc(b.dataset.desc) + '</p>' +
        '<p class="cardno mono" style="font-size:1.8rem;font-weight:700;letter-spacing:.12em;margin:4px 0">' + esc(b.dataset.card) + '</p>' +
        '<p class="small muted">之後若刷不進去，申請人可以回報，或在登記單按「重新設定」再設一次。</p>', '已完成');
      if (v && await act(b, 'task.done', { id: b.dataset.done }, '已完成')) after();
    };
  });
  root.querySelectorAll('[data-fill]').forEach((b) => {
    b.onclick = async () => {
      const v = await openDialog('補內碼', '<p class="small">卡機只認 8 碼內碼。請學生帶學生證來用讀卡機讀，或從舊紀錄查到內碼。補上後錄卡人員才能到卡機刪除。</p>' +
        '<div class="field"><label for="fcCard">內碼（8 碼，可用讀卡機）</label><input id="fcCard" name="card" class="card-input" inputmode="numeric" autocomplete="off" required pattern="\\d{8}|\\d{10}"></div>' +
        '<div class="field"><label for="fcCard2">再輸入一次（核對）</label><input id="fcCard2" name="card2" class="card-input" inputmode="numeric" autocomplete="off" required pattern="\\d{8}|\\d{10}"></div>' +
        '<div class="field"><label for="fcWhy">內碼來源</label><input id="fcWhy" name="reason" required placeholder="例：學生帶學生證來讀卡、舊表紀錄"></div>', '儲存');
      if (v && await act(b, 'task.setCard', { id: b.dataset.fill, card: v.card, card2: v.card2, reason: v.reason }, '已補內碼，已通知錄卡人員')) after();
    };
  });
  root.querySelectorAll('[data-never]').forEach((b) => {
    b.onclick = async () => {
      const v = await reasonDlg('從未設卡，取消刪卡工作', '請說明為什麼確定這個人從沒在卡機上設過卡（會記在 LOG）', '取消這筆工作');
      if (v && await act(b, 'task.cancelUnknown', { id: b.dataset.never, reason: v.reason }, '已取消')) after();
    };
  });
}

async function viewTasks(view) {
  const all = location.hash.indexOf('all') !== -1;
  const d = await api('task.list', { scope: all ? 'all' : 'pending' });
  const head = '<h1>卡機工作</h1><p class="row"><span class="muted">' + (all ? '最近 300 筆（含已完成）' : '待處理') + '</span>' +
    '<button type="button" class="small" id="toggleAll">' + (all ? '只看待處理' : '看全部紀錄') + '</button></p>';
  if (all) {
    view.innerHTML = head + (d.rows.length ? d.rows.map(taskCard).join('') : '<div class="card"><p class="muted">沒有紀錄。</p></div>');
  } else {
    const dels = d.rows.filter((t) => t['類型'] === '刪除卡號');
    const adds = d.rows.filter((t) => t['類型'] === '新增卡號');
    const section = (title, list, kind, doneText) => '<section class="card"><div class="row" style="justify-content:space-between"><h2>' + esc(title) + '（' + list.length + '）</h2>' +
      (list.some((t) => t['卡號']) ? '<span class="row"><button type="button" data-print="' + kind + '">列印清單</button>' +
        '<button type="button" class="primary" data-all="' + kind + '">' + esc(doneText) + '</button></span>' : '') + '</div>' +
      (list.length ? list.map(taskCard).join('') : '<p class="muted">沒有。</p>') + '</section>';
    view.innerHTML = head +
      '<p class="small muted">可以拿「列印清單」到卡機一筆一筆輸入內碼，做完回來按「全部已…完畢」；也可以單筆按完成。</p>' +
      section('待刪除（請優先）', dels, 'del', '全部已刪除完畢') + section('待新增', adds, 'add', '全部已設定完畢');
    const pick = (kind) => (kind === 'del' ? dels : adds).filter((t) => t['卡號']);
    view.querySelectorAll('[data-print]').forEach((b) => { b.onclick = () => printTaskList(b.dataset.print === 'del' ? '刪除卡號清單' : '新增卡號清單', pick(b.dataset.print)); });
    view.querySelectorAll('[data-all]').forEach((b) => {
      b.onclick = async () => {
        const list = pick(b.dataset.all);
        const verb = b.dataset.all === 'del' ? '刪除' : '設定';
        const ok = await confirmDlg('確認全部已在卡機' + verb + '完畢？', '共 ' + list.length + ' 筆：' + list.map((t) => t['卡號'] + ' ' + t['姓名']).join('、'), '全部已' + verb + '完畢');
        if (!ok) return;
        const r = await act(b, 'task.doneMany', { ids: list.map((t) => t['工作編號']) });
        if (!r) return;
        toast('已完成 ' + r.done.length + ' 筆' + (r.skipped.length ? '；略過 ' + r.skipped.length + ' 筆：' + r.skipped.map((x) => x.id + ' ' + x.reason).join('、') : ''), !!r.skipped.length);
        viewTasks(view);
      };
    });
  }
  $('#toggleAll').onclick = () => { history.replaceState(null, '', all ? '#/tasks' : '#/tasks?all'); viewTasks(view); };
  bindTaskButtons(view, () => viewTasks(view));
}

/** 列印卡機工作清單：錄卡人員拿著到卡機一筆一筆輸入內碼。 */
function printTaskList(title, list) {
  const now = new Date().toLocaleString('zh-TW', { hour12: false });
  $('#printSheet').innerHTML = '<h1>' + esc(title) + '</h1><p class="sub">列印時間 ' + esc(now) + '　共 ' + list.length + ' 筆　做完請回系統按「全部已完畢」</p>' +
    '<table class="list"><thead><tr><th style="width:6%">✓</th><th style="width:20%">內碼</th><th>姓名</th><th>學號</th><th style="width:9%">座位</th><th style="width:12%">空間</th><th>備註</th></tr></thead><tbody>' +
    list.map((t) => '<tr><td>☐</td><td style="font-family:ui-monospace,Menlo,monospace;font-size:12pt;font-weight:700;letter-spacing:.08em">' + esc(t['卡號']) + '</td><td>' + esc(t['姓名']) + '</td><td>' + esc(t['學號']) + '</td><td>' + esc(t['座位']) + '</td><td>' + esc(t['空間']) + '</td><td>' + esc(t['備註']) + '</td></tr>').join('') +
    '</tbody></table><div class="office">錄卡人員：＿＿＿＿＿＿　完成日期：＿＿＿＿＿＿</div>';
  $('#printSheet').style.zoom = '';
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}
ROUTES.unshift([/^#\/tasks\?all$/, viewTasks, true]);

async function viewChanges(view) {
  const d = await api('change.list', {});
  view.innerHTML = '<h1>換卡單</h1>' + table([['單號', changeLink], ['狀態', (c) => chip(c['狀態'])], nameCol, sidCol, ['原因', (c) => esc(c['原因'])],
    ['舊卡→新卡', (c) => '<span class="mono">' + esc(c['舊卡號']) + ' → ' + esc(c['新卡號']) + '</span>'], ['申請時間', (c) => esc(c['申請時間'])]], d.rows);
}

async function viewChange(view, id) {
  const d = await api('change.get', { id });
  const c = d.change, can = d.can;
  let actions = '';
  if (c['狀態'] === '待核可' && can.approve) {
    actions += '<section class="card"><h2>核可</h2><p>確認申請人仍在有效期內、空間與期間不變。不需要簽名表。</p><div class="row"><button class="primary" id="cApprove">核可</button><button class="danger" id="cReject">退件</button></div></section>';
  }
  if (c['狀態'] === '待讀卡' && can.gate) {
    actions += '<section class="card"><h2>讀新卡</h2><form id="crForm" class="stack"><label class="check"><input type="checkbox" name="identityChecked" required> <span>已核對學生證，確認是本人（' + esc(c['姓名']) + '）</span></label>' +
      '<div class="field"><label for="crCard">新卡內碼（8 位數字）</label><input id="crCard" name="card" class="card-input" inputmode="numeric" autocomplete="off" required pattern="\\d{8}|\\d{10}" maxlength="10"></div>' +
      '<button class="primary" id="crBtn">讀入並通知錄卡</button></form></section>';
  }
  const pending = d.tasks.filter((t) => t['狀態'] === '待處理');
  if (pending.length) actions += '<section class="card"><h2>卡機工作</h2>' + pending.map(taskCard).join('') + '</section>';
  if (can.cancel && ['已完成', '未核可', '已取消'].indexOf(c['狀態']) === -1) actions += '<p><button class="danger small" id="cCancel">取消這張換卡單（Admin）</button></p>';
  view.innerHTML = '<p><a href="#/changes">← 換卡單</a></p><h1>' + esc(c['單號']) + ' ' + chip(c['狀態']) + '</h1>' + actions +
    '<section class="card"><dl class="kv"><dt>姓名</dt><dd>' + esc(c['姓名']) + '</dd><dt>學號</dt><dd class="mono">' + esc(c['學號']) + '</dd><dt>原因</dt><dd>' + esc(c['原因']) + (c['說明'] ? '：' + esc(c['說明']) : '') + '</dd>' +
    '<dt>舊卡</dt><dd class="mono">' + esc(c['舊卡號']) + '</dd><dt>新卡</dt><dd class="mono">' + esc(c['新卡號']) + '</dd>' +
    '<dt>申請</dt><dd>' + esc(c['申請時間']) + ' ' + esc(c['申請來源']) + '</dd><dt>核可</dt><dd>' + esc(c['核可時間']) + ' ' + esc(c['核可經手']) + '</dd>' +
    (c['未核可原因'] ? '<dt>未核可原因</dt><dd>' + esc(c['未核可原因']) + '</dd>' : '') + '</dl></section>' +
    '<section class="card"><h2>相關登記單</h2>' + table([['單號', regLink], ['空間', (r) => esc(r['空間'])], ['狀態', (r) => chip(r['狀態'])], ['卡號', (r) => '<span class="mono">' + esc(r['卡號']) + '</span>']], d.regs) +
    '<h3>卡機工作</h3>' + table([['類型', (t) => chip(t['類型'])], ['卡號', (t) => '<span class="mono">' + esc(t['卡號']) + '</span>'], ['空間', (t) => esc(t['空間'])], ['狀態', (t) => chip(t['狀態'])], ['完成', (t) => esc(t['完成時間'])]], d.tasks) + '</section>';
  const again = () => viewChange(view, id);
  if ($('#cApprove')) $('#cApprove').onclick = async () => { if (await act($('#cApprove'), 'change.approve', { id }, '已核可')) again(); };
  if ($('#cReject')) $('#cReject').onclick = async () => {
    const v = await reasonDlg('換卡退件', '原因（會寄給申請人；舊卡維持停用）', '退件');
    if (v && await act(null, 'change.reject', { id, reason: v.reason }, '已退件')) again();
  };
  if ($('#crForm')) $('#crForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (await act($('#crBtn'), 'change.readCard', { id, card: fd.get('card'), identityChecked: !!fd.get('identityChecked') }, '已讀入，已通知錄卡人員')) again();
  });
  if ($('#cCancel')) $('#cCancel').onclick = async () => {
    const v = await reasonDlg('取消換卡單', '原因', '取消');
    if (v && await act(null, 'change.cancel', { id, reason: v.reason }, '已取消')) again();
  };
  bindTaskButtons(view, again);
}

async function viewOverview(view, code) {
  const d = await api('overview', { space: code });
  const cols = ['座位', '姓名', '學號', '狀態', '卡號', '核准起始日', '核准結束日', '借用物品', '指導教授', '身分', 'Email', '手機', '單號'];
  view.innerHTML = '<h1>' + esc(d.space.name) + ' 使用中名單</h1><p class="row">名額 ' + d.rows.length + '／' + d.capacity + '　空座位：' + esc(d.freeSeats.join('、') || '無') +
    '<button type="button" id="csvBtn" class="small">匯出 CSV</button></p>' +
    table(cols.map((c) => [c, c === '單號' ? regLink : c === '狀態' ? (r) => chip(r[c]) : (r) => esc(r[c])]), d.rows, '目前沒有人');
  $('#csvBtn').onclick = () => {
    const q = (v) => '"' + String(v || '').replace(/"/g, '""') + '"';
    const csv = '﻿' + [cols.map(q).join(',')].concat(d.rows.map((r) => cols.map((c) => q(r[c])).join(','))).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = d.space.code + '_使用中名單_' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
}

// ---------- 設定 ----------

const SPACE_FORM = [
  ['空間代碼', '英數字，建立後不能改'], ['名稱', ''], ['英文名稱', ''], ['開放申請', 'select'], ['人數上限', 'number'], ['座位編號', '例 1-24，或 A1-A10, B1'],
  ['最長使用月數', '空白＝系統預設'], ['第二順位最長使用月數', '順位 2 以上（交換生及其他）；空白＝系統預設'], ['到期提醒天數', '空白＝系統預設'], ['簽核欄位', '簽名表上的簽名欄，依序用頓號分隔'],
  ['聯絡信箱', '學校信箱'], ['聯絡電話', ''], ['核可人', 'Email，第一位是主要，其餘是代理人'], ['門禁管理人', 'Email，可多位'], ['錄卡人員', 'Email，可多位'], ['物品登記人', 'Email，可多位'],
  ['使用規範', 'textarea'], ['使用規範英文', 'textarea'], ['報到說明', 'textarea：核可信裡告訴學生去哪裡讀卡'], ['報到說明英文', 'textarea'],
  ['開通說明', 'textarea：開通信裡告訴學生借椅子、Locker 的方式'], ['開通說明英文', 'textarea'], ['排序', 'number'],
];

async function viewSpaces(view) {
  const d = await api('space.list');
  view.innerHTML = '<h1>空間設定</h1><p class="muted">系統預設：最長 ' + d.defaults.maxMonths + ' 個月、到期前 ' + d.defaults.remindDays + ' 天提醒。</p>' +
    table([['代碼', (s) => isAdmin() ? '<a href="#/space/' + esc(s['空間代碼']) + '">' + esc(s['空間代碼']) + '</a>' : esc(s['空間代碼'])], ['名稱', (s) => esc(s['名稱'])],
      ['開放', (s) => s['開放申請'] === '是' ? chip('使用中').replace('使用中', '開放') : '不開放'], ['人數上限', (s) => esc(s['人數上限'])], ['座位', (s) => esc(s['座位編號'])],
      ['核可人', (s) => esc(s['核可人'])], ['門禁管理人', (s) => esc(s['門禁管理人'])], ['錄卡人員', (s) => esc(s['錄卡人員'])], ['物品登記人', (s) => esc(s['物品登記人'])]], d.rows) +
    (isAdmin() ? '<p><a class="btn" href="#/space/">新增空間</a></p>' : '');
}

async function viewSpaceEdit(view, code) {
  if (!isAdmin()) { view.innerHTML = '<p class="notice warn">只有 Admin 可以改空間設定。</p>'; return; }
  const d = await api('space.list');
  const isNew = !code;
  const s = isNew ? { '開放申請': '否', '人數上限': '10', '簽核欄位': DEFAULT_SIGNERS } : d.rows.find((x) => x['空間代碼'] === code);
  if (!s) throw new Error('找不到空間 ' + code);
  view.innerHTML = '<p><a href="#/spaces">← 空間設定</a></p><h1>' + (isNew ? '新增空間' : esc(code)) + '</h1><form id="spForm" class="card"><div class="fields">' +
    SPACE_FORM.map(([f, hint]) => {
      const id = 'sp-' + f;
      const v = s[f] || '';
      let input;
      if (hint === 'select') input = '<select id="' + id + '" name="' + f + '"><option' + (v === '是' ? ' selected' : '') + '>是</option><option' + (v !== '是' ? ' selected' : '') + '>否</option></select>';
      else if (hint.indexOf('textarea') === 0) input = '<textarea id="' + id + '" name="' + f + '" rows="5">' + esc(v) + '</textarea>';
      else input = '<input id="' + id + '" name="' + f + '" value="' + esc(v) + '"' + (hint === 'number' ? ' inputmode="numeric"' : '') + (f === '空間代碼' && !isNew ? ' readonly' : '') + (f === '空間代碼' || f === '名稱' ? ' required' : '') + '>';
      const h = hint.replace(/^textarea：?/, '').replace(/^(select|number)$/, '');
      return '<div class="field"><label for="' + id + '">' + esc(f) + '</label>' + (h ? '<span class="hint">' + esc(h) + '</span>' : '') + input + '</div>';
    }).join('') + '</div><div class="row end"><button class="primary" id="spBtn">儲存</button></div></form>';
  $('#spForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await act($('#spBtn'), 'space.save', { isNew, space: Object.fromEntries(new FormData(e.target)) }, '已儲存');
    if (!res) return;
    if (res.warnings && res.warnings.length) toast(res.warnings.join('；'), true);
    location.hash = '#/spaces';
  });
}

async function viewSettings(view) {
  const d = await api('settings.get');
  const lines = (rows, a, b) => rows.map((r) => r[a] + ' | ' + r[b] + (r['狀態'] === '停用' ? ' | 停用' : '')).join('\n');
  view.innerHTML = '<h1>系統設定</h1><form id="stForm" class="card"><h2>預設值</h2><div class="fields">' +
    d.settings.map((r, i) => '<div class="field"><label for="st' + i + '">' + esc(r['鍵']) + '</label><span class="hint">' + esc(r['說明']) + '</span><input id="st' + i + '" data-key="' + esc(r['鍵']) + '" value="' + esc(r['值']) + '"></div>').join('') +
    '</div><h2>指導教授</h2><p class="hint muted">一行一位：中文 | 英文；最後加「| 停用」就不出現在申請表。順序就是選單順序。</p><label for="stAdv" class="visually-hidden">指導教授</label><textarea id="stAdv" rows="10">' + esc(lines(d.advisors, '中文', '英文')) + '</textarea>' +
    '<h2>身分順位</h2><p class="hint muted">一行一個身分：身分 | 順位數字（1～99，越小越前面，同一數字依交齊先後）。順位 1 用研究生規則；2 以上用交換生及其他的規則（期間上限較短、無人候補自動延長）。身分名稱要和申請表選項一字不差。</p>' +
    '<label for="stTier" class="visually-hidden">身分順位</label><textarea id="stTier" rows="7">' + esc(d.tiers.map((t) => t['身分'] + ' | ' + t['順位']).join('\n')) + '</textarea>' +
    '<h2>物品類別</h2><p class="hint muted">一行一類：代碼 | 名稱（代碼用英文大寫，例 LOCKER）。</p><label for="stCat" class="visually-hidden">物品類別</label><textarea id="stCat" rows="7">' + esc(lines(d.categories, '代碼', '名稱')) + '</textarea>' +
    '<div class="row end" style="margin-top:12px"><button class="primary" id="stBtn">儲存</button></div></form>';
  const parse = (text, a, b) => text.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((p) => p[0]).map((p) => ({ [a]: p[0], [b]: p[1] || p[0], '狀態': p[2] === '停用' ? '停用' : '啟用' }));
  $('#stForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const settings = {};
    $$('[data-key]').forEach((i) => { settings[i.dataset.key] = i.value; });
    const tiers = $('#stTier').value.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((p) => p[0]).map((p) => ({ '身分': p[0], '順位': p[1] || '' }));
    if (await act($('#stBtn'), 'settings.save', { settings, tiers, advisors: parse($('#stAdv').value, '中文', '英文'), categories: parse($('#stCat').value, '代碼', '名稱') }, '已儲存')) {
      state.init = null;
    }
  });
}

async function viewAdmins(view) {
  const d = await api('admin.list');
  view.innerHTML = '<h1>帳號</h1><p class="muted small">Super：系統管理；Admin：系秘等管理者（可核可、改設定）；Staff：門禁管理人、工讀生（只能做被指定的空間工作＋查詢）。各空間做什麼工作在「空間設定」指定。</p>' +
    table([['Email', (r) => esc(r['Email'])], ['姓名', (r) => esc(r['姓名'])], ['等級', (r) => esc(r['等級'])], ['狀態', (r) => esc(r['狀態'])], ['負責工作', (r) => esc(r['負責工作'])],
      ['', (r) => d.levels.indexOf(r['等級']) !== -1 ? '<button type="button" class="small" data-edit="' + esc(r['Email']) + '">修改</button>' : '']], d.rows) +
    '<p><button type="button" id="addAdmin" class="primary">新增帳號</button></p>';
  const edit = async (row) => {
    const r = row || { '狀態': '啟用', '等級': 'Staff' };
    const v = await openDialog(row ? '修改帳號' : '新增帳號',
      '<div class="field"><label for="adE">Email（Google 帳號）</label><input id="adE" name="Email" type="email" required value="' + esc(r['Email']) + '"' + (row ? ' readonly' : '') + '></div>' +
      '<div class="field"><label for="adN">姓名</label><input id="adN" name="姓名" value="' + esc(r['姓名']) + '"></div>' +
      '<div class="field"><label for="adL">等級</label><select id="adL" name="等級">' + d.levels.map((l) => '<option' + (l === r['等級'] ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></div>' +
      '<div class="field"><label for="adS">狀態</label><select id="adS" name="狀態"><option' + (r['狀態'] === '啟用' ? ' selected' : '') + '>啟用</option><option' + (r['狀態'] === '停用' ? ' selected' : '') + '>停用</option></select></div>', '儲存');
    if (v && await act(null, 'admin.save', v, '已儲存')) viewAdmins(view);
  };
  $('#addAdmin').onclick = () => edit(null);
  view.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => edit(d.rows.find((x) => x['Email'] === b.dataset.edit)); });
}

async function viewMigrate(view) {
  view.innerHTML = '<h1>舊表複製</h1><div class="notice"><p>從舊「門禁設定」試算表<strong>只讀、只複製</strong>目前已發卡的人：座位欄是這個空間座位清單裡的編號，而且該列沒有任何刪除線。舊表不會被修改。</p>' +
    '<p class="small">第一次使用前，請在 Apps Script 編輯器執行 <code>setLegacySheetId(\'舊表 ID\')</code>。分頁名稱要和空間代碼相同（例 Lab0306）。</p></div>' +
    '<div class="card row"><label for="mgSpace">空間</label><input id="mgSpace" value="Lab0306" style="width:10em"><button class="primary" id="mgPre">預覽</button></div><div id="mgOut"></div>';
  $('#mgPre').onclick = async () => {
    const space = $('#mgSpace').value.trim();
    const d = await act($('#mgPre'), 'migrate.preview', { space });
    if (!d) return;
    $('#mgOut').innerHTML = '<div class="card"><p>要複製 <strong>' + d.include + '</strong> 人' + (d.already ? '，已複製過 ' + d.already + ' 人（會跳過）' : '') + '。請逐筆核對後再按「複製」。</p>' +
      table([['舊表列', (x) => esc(x.row)], ['結果', (x) => x.copiedAs ? '已複製 ' + esc(x.copiedAs) : x.include ? chip('使用中').replace('使用中', '要複製') : '<span class="chip">略過</span> ' + esc(x.reason)],
        ['座位', (x) => esc(x.data['座位'])], ['學號', (x) => esc(x.data['學號'])], ['姓名', (x) => esc(x.data['姓名'])], ['卡號', (x) => '<span class="mono">' + esc(x.data['卡號']) + '</span>'],
        ['物品', (x) => esc(x.items.map((i) => i['類別'] + ' ' + i['編號']).join('、'))], ['提醒', (x) => esc(x.warnings.join('；'))]],
        d.rows.map((x) => Object.assign({ _cls: x.include ? '' : 'done' }, x))) +
      (d.include ? '<div class="row end" style="margin-top:12px"><button class="primary" id="mgGo">複製 ' + d.include + ' 人</button></div>' : '') + '</div>';
    if ($('#mgGo')) $('#mgGo').onclick = async () => {
      if (!await confirmDlg('確定複製？', '會新增 ' + d.include + ' 張使用中的登記單（M 開頭）與借用物品。舊表不會被修改。', '複製')) return;
      const r = await act($('#mgGo'), 'migrate.commit', { space }, null);
      if (r) { toast('已複製 ' + r.created + ' 人、' + r.items + ' 件物品。請到登記單補結束日。'); $('#mgPre').click(); }
    };
  };
}

/** 管理者使用說明：內容從後端拿（只給登入的管理者），不放在公開網站。 */
async function viewManual(view) {
  const d = await api('manual.get');
  view.innerHTML = d.html;
  const box = $('.manual', view);
  if (!box) return;
  box.dataset.lang = 'zh';
  const btn = $('[data-manual-lang]', box);
  if (btn) btn.onclick = () => { box.dataset.lang = box.dataset.lang === 'en' ? 'zh' : 'en'; btn.textContent = box.dataset.lang === 'en' ? '中文' : 'English'; };
}

async function viewLog(view) {
  view.innerHTML = '<h1>LOG</h1><form id="lgForm" class="row card"><label for="lgQ" class="visually-hidden">搜尋</label><input id="lgQ" placeholder="單號、動作、Email" style="flex:1"><button class="primary">搜尋</button></form><div id="lgOut"></div>';
  const run = async () => {
    const d = await api('log.list', { q: $('#lgQ').value.trim() });
    $('#lgOut').innerHTML = table([['時間', (r) => esc(r['時間'])], ['操作者', (r) => esc(r['操作者Email'] || r['操作者姓名'])], ['動作', (r) => esc(r['動作'])],
      ['對象', (r) => esc(r['對象類型'] + ' ' + r['對象鍵'])], ['改後', (r) => '<span class="small">' + esc(String(r['改後']).slice(0, 200)) + '</span>'], ['原因', (r) => esc(r['原因'])], ['來源', (r) => esc(r['來源'])]], d.rows);
  };
  $('#lgForm').addEventListener('submit', (e) => { e.preventDefault(); run(); });
  run();
}

// ---------- 啟動 ----------

(async function start() {
  try {
    state.config = await (await fetch('config.json', { cache: 'no-store' })).json();
  } catch (e) {
    $('#view').innerHTML = '<p class="notice bad">讀不到設定檔 config.json</p>';
    return;
  }
  state.token = load(TOKEN_KEY);
  state.lang = load(LANG_KEY) || (/^zh/i.test(navigator.language || '') ? 'zh' : 'en');
  renderLang();
  $('#langBtn').onclick = () => { state.lang = state.lang === 'en' ? 'zh' : 'en'; store(LANG_KEY, state.lang); renderLang(); render(); };
  initGoogle();
  await refreshMe();
  window.addEventListener('hashchange', render);
  render();
})();
