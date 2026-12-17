/**
 * 申請人（免登入）的動作：讀申請頁資料、送出申請、用「單號＋手機」查詢、報換卡。
 */

/** 申請頁要的資料：開放的空間（不含負責人）、指導教授、身分、換卡原因。 */
function publicInit_() {
  const spaces = spaces_().map(function (s) {
    return {
      code: s['空間代碼'], name: s['名稱'], nameEn: s['英文名稱'], open: isOpen(s),
      maxMonths: maxMonths(s, settings_()), maxMonths2: maxMonths(s, settings_(), '2'), terms: s['使用規範'], termsEn: s['使用規範英文'],
      contactEmail: s['聯絡信箱'], contactPhone: s['聯絡電話'], signers: signerList(s),
    };
  });
  return { spaces: spaces, advisors: advisors_(), identities: IDENTITIES, tiers: tierMap_(), reasons: CHANGE_REASONS, today: today_() };
}

function regApply_(payload, actor) {
  const isStaff = actor.role !== ROLE_GUEST;
  if (!isStaff) {
    const bot = botCheck(payload._meta);
    if (bot) throw new AppError('BAD_REQUEST', bot);
  }
  const space = spacesByCode_()[payload['空間']];
  const today = today_();
  const tier = tierOf(String(payload['身分'] || ''), tierMap_());
  const v = validateApplication(payload, space, today, settings_(), tier);
  if (!v.ok) throw new AppError('BAD_REQUEST', v.errors.join('；'), { errors: v.errors });

  const sh = regSheet_();
  const regs = readRows_(sh);
  if (!isStaff) {
    const hourAgo = Utilities.formatDate(new Date(Date.now() - 3600000), TZ, 'yyyy-MM-dd HH:mm:ss');
    const recent = regs.filter(function (r) { return String(r['申請時間']) >= hourAgo; });
    const rate = rateCheck({
      global: recent.length,
      contact: recent.filter(function (r) {
        return normalizeStudentId(r['學號']) === v.data['學號'] ||
          (phoneDigits(v.data['手機']) && phoneDigits(r['手機']) === phoneDigits(v.data['手機'])) ||
          String(r['Email']).toLowerCase() === v.data['Email'].toLowerCase();
      }).length,
    });
    if (rate) throw new AppError('BAD_REQUEST', rate);
  }
  if (!v.data['學號']) v.data['學號'] = nextTempSid(regs.map(function (r) { return r['學號']; }), today.slice(0, 4));
  const open = openRegFor(regs, v.data['學號'], space['空間代碼']) || (payload['無學號'] ? regs.find(function (r) {
    return r['空間'] === space['空間代碼'] && !isFinal(r) && String(r['Email']).toLowerCase() === v.data['Email'].toLowerCase();
  }) : null);
  if (open) {
    throw new AppError('DUPLICATE', '這個學號在 ' + space['空間代碼'] + ' 已有處理中的申請（單號 ' + open['單號'] + '），請用單號查詢 / You already have an application in progress (No. ' + open['單號'] + ').');
  }

  const now = now_();
  const reg = Object.assign({}, v.data, {
    '單號': nextId('S', regs.map(function (r) { return r['單號']; }), today),
    '狀態': REG_WAIT_FORM, '空間': space['空間代碼'], '同意時間': now, '申請時間': now,
    '簽名表期限': formDeadline(today, settings_()), '來源': isStaff ? '管理者代填 ' + actor.email : '線上申請',
    '語言': payload['語言'] === 'en' ? 'en' : 'zh', '順位': tier,
  });
  appendRow_(sh, reg);
  writeLog_(actor, '新申請', '登記單', reg['單號'], '', { 空間: reg['空間'], 學號: reg['學號'] }, '', '網頁');

  sendMail_(reg['Email'], mailApplied(reg, space, siteUrl_() + '#/lookup', signerList(space)));
  sendMail_(dutyEmails_(space, DUTY_APPROVER), mailStaffNew(reg, space, adminUrl_('reg/' + reg['單號'])));
  const out = regForApplicant(reg);
  out['臨時編號'] = payload['無學號'] ? '是' : '';
  return { reg: out, space: publicInit_().spaces.find(function (s) { return s.code === space['空間代碼']; }) };
}

/** 用單號＋手機或 Email 查自己的單（登記單或換卡單）。payload：{ id, contact }（舊版欄位 phone 也接受）。 */
function lookup_(payload) {
  const id = String(payload.id || '').trim().toUpperCase();
  const contact = payload.contact || payload.phone;
  const notFound = new AppError('NOT_FOUND', '找不到這張單，請確認單號與手機或 Email / Not found. Please check the application No. and your mobile number or email.');
  if (!id || !contact) throw notFound;
  if (id.charAt(0) === 'C') {
    const c = findRow_(changeSheet_(), '單號', id);
    if (!c || c['已遮蔽'] === '是' || !contactMatches(c, contact)) throw notFound;
    return {
      kind: 'change',
      change: { '單號': c['單號'], '狀態': c['狀態'], '狀態英文': CHG_STATE_EN[c['狀態']] || '', '學號': c['學號'], '姓名': c['姓名'],
        '原因': c['原因'], '申請時間': c['申請時間'], '未核可原因': c['未核可原因'], '新卡號': maskCard(c['新卡號']) },
    };
  }
  const r = findRow_(regSheet_(), '單號', id);
  if (!r || r['已遮蔽'] === '是' || !contactMatches(r, contact)) throw notFound;
  const view = regForApplicant(r);
  view['狀態英文'] = REG_STATE_EN[r['狀態']] || '';
  const sp = spacesByCode_()[r['空間']];
  view['候補'] = sp ? applicantQueueStatus(r, readRows_(regSheet_()), sp) : '';
  return { kind: 'reg', reg: view, space: publicInit_().spaces.find(function (s) { return s.code === r['空間']; }) };
}

/**
 * 忘記單號：輸入學號＋Email，把這個人的單號與狀態寄到他登記的 Email。網頁上一律回答同一句話，不透露有沒有這個人。
 * 同一學號一小時最多寄 3 次。
 */
function lookupResend_(payload) {
  const bot = botCheck(payload._meta);
  if (bot) throw new AppError('BAD_REQUEST', bot);
  const sid = normalizeStudentId(payload['學號']);
  const email = String(payload.Email || '').trim();
  const done = { sent: true };
  if (!sid || email.indexOf('@') === -1) throw new AppError('BAD_REQUEST', '請填學號與 Email / Please enter your student ID and email.');
  const cache = CacheService.getScriptCache();
  const key = 'resend:' + sid;
  const n = parseInt(cache.get(key), 10) || 0;
  if (n >= 3) return done;
  cache.put(key, String(n + 1), 3600);
  const mine = function (r) { return normalizeStudentId(r['學號']) === sid && r['已遮蔽'] !== '是' && contactMatches(r, email); };
  const regs = readRows_(regSheet_()).filter(mine);
  const changes = readRows_(changeSheet_()).filter(mine);
  if (!regs.length && !changes.length) return done;
  const latest = regs.concat(changes).sort(function (a, b) { return String(b['申請時間']).localeCompare(String(a['申請時間'])); })[0];
  sendMail_(latest['Email'], mailMyApplications(latest, regs, changes, spacesByCode_(), siteUrl_() + '#/lookup'));
  return done;
}

/**
 * 申請人回報刷卡進不去（查詢頁，用單號＋手機或 Email）：通知錄卡人員把同一張卡再設一次。同一張單一小時最多一次。
 * payload：{ id, contact, note }
 */
function cardReport_(payload) {
  const r = findRow_(regSheet_(), '單號', String(payload.id || '').trim().toUpperCase());
  if (!r || r['已遮蔽'] === '是' || !contactMatches(r, payload.contact)) throw new AppError('NOT_FOUND', '找不到這張單，請確認單號與手機或 Email / Not found.');
  if (r['狀態'] !== REG_ACTIVE) throw new AppError('BAD_REQUEST', '這張單目前不是使用中 / This registration is not active.');
  const cache = CacheService.getScriptCache();
  const key = 'report:' + r['單號'];
  if (cache.get(key)) return { queued: true, again: true };
  cache.put(key, '1', 3600);
  const actor = { email: r['Email'] || '', name: r['姓名'] + '（申請人）', role: ROLE_GUEST };
  const note = String(payload.note || '').trim().slice(0, 200);
  queueResetCard_(r, '申請人反應刷卡無效，請再設定一次' + (note ? '：' + note : ''), actor);
  return { queued: true };
}

function confirmUrl_(code) {
  return siteUrl_() + '#/confirm/' + code;
}

function regByConfirmCode_(code) {
  const c = String(code || '').trim();
  const r = c.length >= 20 ? findRow_(regSheet_(), '確認碼', c) : null;
  if (!r) throw new AppError('NOT_FOUND', '這個確認連結已失效 / This confirmation link is no longer valid.');
  return r;
}

/** 使用確認頁：用信裡的確認碼取得要顯示的資料（不需要登入）。 */
function confirmGet_(payload) {
  const r = regByConfirmCode_(payload.code);
  const s = spacesByCode_()[r['空間']] || {};
  return {
    '單號': r['單號'], '姓名': r['姓名'], '狀態': r['狀態'], '座位': r['座位'], '核准結束日': r['核准結束日'],
    '確認期別': r['確認期別'], '確認期限': r['確認期限'], '確認結果': r['確認結果'], space: { name: s['名稱'], nameEn: s['英文名稱'] },
  };
}

/** 回覆使用確認：keep＝仍在使用；release＝不再使用，轉待刪卡、釋出座位。 */
function confirmAnswer_(payload) {
  const r = regByConfirmCode_(payload.code);
  const actor = { email: r['Email'] || '', name: r['姓名'] + '（申請人）', role: ROLE_GUEST };
  if (r['狀態'] !== REG_ACTIVE) throw new AppError('BAD_REQUEST', '這張單目前不是使用中 / This registration is not active.');
  if (payload.answer === 'release') {
    updateRow_(regSheet_(), r, { '確認結果': '不再使用', '最近確認': now_() }, actor);
    endReg_(findReg_(r['單號']), '申請人表示不再使用（' + r['確認期別'] + ' 使用確認）', actor, '使用確認');
    return { result: 'released' };
  }
  const u = updateRow_(regSheet_(), r, { '確認結果': '仍在使用', '最近確認': now_() }, actor);
  writeLog_(actor, '使用確認：仍在使用', '登記單', r['單號'], u.before, u.after, r['確認期別'], '使用確認');
  return { result: 'kept' };
}

/** 報換卡：申請人用學號＋手機或 Email；管理者代填（已登入）不核對。 */
function changeApply_(payload, actor) {
  const isStaff = can(actor.role, 'manage.work');
  if (!isStaff) {
    const bot = botCheck(payload._meta);
    if (bot) throw new AppError('BAD_REQUEST', bot);
  }
  const regs = readRows_(regSheet_());
  const sh = changeSheet_();
  const changes = readRows_(sh);
  const v = validateChangeRequest(payload, regs, changes, isStaff);
  if (!v.ok) throw new AppError('BAD_REQUEST', v.errors.join('；'), { errors: v.errors });
  if (!isStaff) {
    const hourAgo = Utilities.formatDate(new Date(Date.now() - 3600000), TZ, 'yyyy-MM-dd HH:mm:ss');
    const rate = rateCheck({
      global: changes.filter(function (c) { return String(c['申請時間']) >= hourAgo; }).length,
      contact: changes.filter(function (c) { return String(c['申請時間']) >= hourAgo && normalizeStudentId(c['學號']) === v.data['學號']; }).length,
    });
    if (rate) throw new AppError('BAD_REQUEST', rate);
  }

  const now = now_();
  const chg = Object.assign({}, v.data, {
    '單號': nextId('C', changes.map(function (c) { return c['單號']; }), today_()),
    '狀態': CHG_WAIT_APPROVE, '申請時間': now, '申請來源': isStaff ? '管理者代填 ' + actor.email : '線上申請',
    '語言': payload['語言'] === 'en' || payload['語言'] === 'zh' ? payload['語言'] : (v.regs[0]['語言'] || ''),
  });
  appendRow_(sh, chg);

  // 舊卡立刻停用：每張登記單在卡機上的卡各一筆刪除工作（已經在刪的不重複）
  const allTasks = readRows_(taskSheet_());
  const newTasks = [];
  v.regs.forEach(function (r) {
    const pendingDel = pendingFor(allTasks, r['單號']).filter(function (t) { return t['類型'] === TASK_DEL; }).map(function (t) { return t['卡號']; });
    // 系統沒記到卡號也要刪：產生「卡號未登記」的刪除工作，由錄卡人員到卡機找出來刪
    const cards = machineCards(r).length ? machineCards(r) : (pendingDel.length ? [] : [UNKNOWN_CARD]);
    cards.forEach(function (card) {
      if (card && pendingDel.indexOf(card) !== -1) return;
      newTasks.push({ '類型': TASK_DEL, '空間': r['空間'], '卡號': card, '學號': r['學號'], '姓名': r['姓名'], '座位': r['座位'],
        '登記單號': r['單號'], '來源單號': chg['單號'], '備註': '換卡（' + chg['原因'] + '）停用舊卡' + (card ? '' : '（系統沒有內碼，需先補內碼）') });
    });
  });
  const created = createTasks_(newTasks);
  writeLog_(actor, '換卡申請', '換卡單', chg['單號'], '', { 學號: chg['學號'], 原因: chg['原因'], 刪卡工作: created.length },
    '', isStaff ? '網頁（管理者代填）' : '網頁');

  const space = spacesByCode_()[v.regs[0]['空間']];
  sendMail_(chg['Email'], mailChangeApplied(chg, space));
  const approvers = [];
  v.regs.forEach(function (r) {
    dutyEmails_(spacesByCode_()[r['空間']], DUTY_APPROVER).forEach(function (e) { if (approvers.indexOf(e) === -1) approvers.push(e); });
  });
  sendMail_(approvers, mailStaffChange(chg, adminUrl_('change/' + chg['單號'])));
  notifyTasks_(created);
  return { change: { '單號': chg['單號'], '狀態': chg['狀態'], '狀態英文': CHG_STATE_EN[chg['狀態']] } };
}
