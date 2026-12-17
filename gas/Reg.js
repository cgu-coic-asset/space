/**
 * 登記單（新申請）的管理動作：上傳簽核單、簽名表已交齊、核可、退件、讀卡、提前結束、取消、改結束日、備註。
 * 規則在 shared/reg.js、shared/task.js；流程見 docs/規格書.md 第 6.1 節。
 */

function regList_(payload) {
  const space = String(payload.space || '');
  const states = [].concat(payload.states || []).filter(Boolean);
  const rows = readRows_(regSheet_()).filter(function (r) {
    return (!space || r['空間'] === space) && (!states.length || states.indexOf(r['狀態']) !== -1);
  });
  return { rows: rows.map(publicRow_).reverse() };
}

/** 單張登記單：本單、物品、相關卡機工作、同一學號的其他單與換卡單、核可用的名額與座位、我能做的事。 */
function regGet_(payload, actor) {
  const reg = findReg_(payload.id);
  const space = spacesByCode_()[reg['空間']] || {};
  const regs = readRows_(regSheet_());
  const sid = normalizeStudentId(reg['學號']);
  const tasks = readRows_(taskSheet_()).filter(function (t) { return t['登記單號'] === reg['單號']; });
  const out = {
    reg: publicRow_(reg),
    space: { code: space['空間代碼'], name: space['名稱'], nameEn: space['英文名稱'], signers: signerList(space), terms: space['使用規範'],
      termsEn: space['使用規範英文'], contactEmail: space['聯絡信箱'], contactPhone: space['聯絡電話'], maxMonths: maxMonths(space, settings_()) },
    items: itemsOfReg(readRows_(itemSheet_()), reg['單號']).map(publicRow_),
    tasks: sortTasks(tasks).map(publicRow_),
    others: sid && reg['學號'] !== MASK ? regs.filter(function (r) { return normalizeStudentId(r['學號']) === sid && r['單號'] !== reg['單號']; }).map(publicRow_) : [],
    changes: sid && reg['學號'] !== MASK ? readRows_(changeSheet_()).filter(function (c) { return normalizeStudentId(c['學號']) === sid; }).map(publicRow_) : [],
    categories: categories_(),
    can: {
      approve: canDuty(actor, space, DUTY_APPROVER), gate: canDuty(actor, space, DUTY_GATE),
      record: canDuty(actor, space, [DUTY_GATE, DUTY_RECORDER]), items: canDuty(actor, space, DUTY_ITEMS),
      cancel: can(actor.role, 'reg.cancel'),
      card: can(actor.role, 'card.edit'),
      edit: can(actor.role, 'data.edit'),
    },
  };
  if (reg['狀態'] === REG_WAIT_APPROVE || reg['狀態'] === REG_WAIT_FORM) {
    const occ = occupancy(regs, space, reg['單號']);
    const queue = approvalQueue(regs, reg['空間']).map(function (r) { return r['單號']; });
    out.occupancy = occ;
    out.queuePosition = queue.indexOf(reg['單號']) + 1;
    out.queueLength = queue.length;
  }
  return out;
}

function regUploadScan_(payload, actor) {
  const reg = findReg_(payload.id);
  requireDuty_(actor, spacesByCode_()[reg['空間']], DUTY_APPROVER);
  if ([REG_WAIT_FORM, REG_WAIT_APPROVE].indexOf(reg['狀態']) === -1) throw new AppError('BAD_REQUEST', '只有待交簽名表、待核可的單可以上傳簽核單');
  const ext = SCAN_MIMES[payload.mime];
  if (!ext) throw new AppError('BAD_REQUEST', '只接受 PDF、JPG、PNG');
  const bytes = Utilities.base64Decode(String(payload.data || ''));
  if (!bytes.length || bytes.length > SCAN_MAX_BYTES) throw new AppError('BAD_REQUEST', '檔案是空的或超過 10 MB');
  const existing = String(reg['簽核單'] || '').split(',').filter(Boolean);
  const name = reg['單號'] + '_簽核單_' + (existing.length + 1) + '.' + ext;
  const file = scanFolder_(reg['單號']).createFile(Utilities.newBlob(bytes, payload.mime, name));
  const r = updateRow_(regSheet_(), reg, { '簽核單': existing.concat([file.getId()]).join(',') }, actor);
  writeLog_(actor, '上傳簽核單', '登記單', reg['單號'], '', { 檔名: name, 原始檔名: String(payload.name || '').slice(0, 100) }, '', '網頁');
  return { reg: publicRow_(r.row) };
}

function scanFolder_(id) {
  const parent = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_SCAN'));
  const it = parent.getFoldersByName(id);
  return it.hasNext() ? it.next() : parent.createFolder(id);
}

/** 看簽核單（管理角色）。payload：{ id, fileId }。 */
function regScan_(payload) {
  const reg = findReg_(payload.id);
  if (String(reg['簽核單'] || '').split(',').indexOf(payload.fileId) === -1) throw new AppError('NOT_FOUND', '找不到這個檔案');
  const blob = DriveApp.getFileById(payload.fileId).getBlob();
  return { name: blob.getName(), mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

function regSigned_(payload, actor) {
  const reg = findReg_(payload.id);
  const space = spacesByCode_()[reg['空間']];
  requireDuty_(actor, space, DUTY_APPROVER);
  if (reg['狀態'] !== REG_WAIT_FORM) throw new AppError('BAD_REQUEST', '這張單不在待交簽名表狀態');
  if (!String(reg['簽核單'] || '').split(',').filter(Boolean).length) throw new AppError('BAD_REQUEST', '請先上傳簽好的簽名表掃描檔');
  const regs = readRows_(regSheet_());
  const r = updateRow_(regSheet_(), reg, { '狀態': REG_WAIT_APPROVE, '簽名表交齊時間': now_(), '簽名表交齊經手': actor.email,
    '排序': nextQueueOrder(regs, reg['空間']) }, actor);
  writeLog_(actor, '簽名表已交齊', '登記單', reg['單號'], r.before, r.after, '', '網頁');
  const occ = occupancy(regs, space, reg['單號']);
  const full = occ.used >= occ.capacity;
  sendMail_(r.row['Email'], mailFormReceived(r.row, space, full));
  const pos = approvalQueue(readRows_(regSheet_()), reg['空間']).length;
  notifyWatchers_(space, '進入候補 ' + reg['單號'] + ' ' + reg['姓名'], [
    reg['單號'] + ' ' + reg['姓名'] + '（' + reg['學號'] + '）簽名表已交齊，排在候補第 ' + pos + ' 位。',
    '名額 ' + occ.used + '／' + occ.capacity + (full ? '，目前滿員，已通知申請人候補中。' : '，可以核可。'),
  ], adminUrl_('reg/' + reg['單號']), actor.email);
  return { reg: publicRow_(r.row) };
}

function regApprove_(payload, actor) {
  const reg = findReg_(payload.id);
  const space = spacesByCode_()[reg['空間']];
  requireDuty_(actor, space, DUTY_APPROVER);
  const check = approveCheck(reg, space, readRows_(regSheet_()), payload, settings_());
  if (check.errors.length) throw new AppError('BAD_REQUEST', check.errors.join('；'), { errors: check.errors });
  // 這個人之前登記過內碼（別間教室或上一期）就沿用：不必再來讀卡，直接排新增卡號工作給錄卡人員
  const regs = readRows_(regSheet_());
  const known = knownCard(regs, reg['學號'], reg['單號']);
  const reuse = known && !cardConflict(regs, readRows_(changeSheet_()), known.card, reg['學號']) ? known : null;
  const fields = Object.assign({ '狀態': REG_WAIT_READ, '核可時間': now_(), '核可經手': actor.email }, check.fields);
  if (reuse) Object.assign(fields, { '狀態': REG_WAIT_RECORD, '卡號': reuse.card, '讀卡時間': now_(), '讀卡經手': '沿用 ' + reuse.from });
  const r = updateRow_(regSheet_(), reg, fields, actor);
  writeLog_(actor, '核可', '登記單', reg['單號'], r.before, r.after, reuse ? '沿用內碼（來自 ' + reuse.from + '）' : '', '網頁');
  sendMail_(r.row['Email'], mailApproved(r.row, space, reuse ? reuse.card : ''));
  const gates = dutyEmails_(space, DUTY_GATE);
  if (reuse) {
    notifyTasks_(createTasks_([{ '類型': TASK_ADD, '空間': reg['空間'], '卡號': reuse.card, '學號': reg['學號'], '姓名': reg['姓名'],
      '座位': r.row['座位'], '登記單號': reg['單號'], '來源單號': reg['單號'], '備註': '新申請開通（沿用 ' + reuse.from + ' 的內碼）' }]));
  } else {
    sendMail_(gates, mailGateApproved(r.row, space, adminUrl_('reg/' + reg['單號'])));
  }
  const occ = occupancy(readRows_(regSheet_()), space);
  notifyWatchers_(space, '核可 ' + reg['單號'] + ' ' + reg['姓名'], [
    actor.email + ' 核可了 ' + reg['單號'] + ' ' + reg['姓名'] + '（' + reg['學號'] + '），座位 ' + (r.row['座位'] || '—') + '，期間 ' + r.row['核准起始日'] + ' ～ ' + r.row['核准結束日'] + '。',
    '名額 ' + occ.used + '／' + occ.capacity + '。' + queueHeadText_(reg['空間']).replace('，可以核可了。', '。'),
  ], adminUrl_('reg/' + reg['單號']), gates.concat([actor.email]));
  return { reg: publicRow_(r.row) };
}

/**
 * 調整候補排序（核可人或 Admin）：把這張單移到第 to 位，一定要填原因。原因記在「排序說明」與 LOG，並通知所有管理者。
 * 申請人看不到名次，所以不通知申請人。
 */
function regMove_(payload, actor) {
  const reg = findReg_(payload.id);
  const space = spacesByCode_()[reg['空間']];
  requireDuty_(actor, space, DUTY_APPROVER);
  if (reg['狀態'] !== REG_WAIT_APPROVE) throw new AppError('BAD_REQUEST', '只有候補中（待核可）的單可以調整排序');
  const reason = String(payload.reason || '').trim();
  if (!reason) throw new AppError('BAD_REQUEST', '請填調整排序的原因（例：臨時人員、計畫需要）');
  const regs = readRows_(regSheet_());
  const before = approvalQueue(regs, reg['空間']).map(function (r) { return r['單號']; });
  const res = moveInQueue(regs, reg['空間'], reg['單號'], payload.to);
  if (before.join(',') === res.order.join(',')) throw new AppError('BAD_REQUEST', '名次沒有改變');
  updateRowsWhere_(regSheet_(), function (r) {
    if (!(r['單號'] in res.changes)) return null;
    const ch = Object.assign({}, res.changes[r['單號']]);
    if (r['單號'] === reg['單號']) ch['排序說明'] = reason.slice(0, 200);
    return ch;
  });
  writeLog_(actor, '調整候補排序', '登記單', reg['單號'], { 順序: before.join(',') }, { 順序: res.order.join(',') }, reason, '網頁');
  const byId = {};
  regs.forEach(function (r) { byId[r['單號']] = r; });
  notifyWatchers_(space, '候補排序調整 ' + reg['單號'] + ' ' + reg['姓名'], [
    actor.email + ' 把 ' + reg['單號'] + ' ' + reg['姓名'] + ' 從第 ' + (before.indexOf(reg['單號']) + 1) + ' 位移到第 ' + (res.order.indexOf(reg['單號']) + 1) + ' 位。',
    '原因：' + reason,
    '',
    '調整後的候補排序：',
  ].concat(res.order.map(function (id, i) { return (i + 1) + '. ' + id + ' ' + byId[id]['姓名'] + '（' + byId[id]['學號'] + '）'; })),
  adminUrl_('admin'), actor.email);
  return { order: res.order };
}

function regReject_(payload, actor) {
  const reg = findReg_(payload.id);
  const space = spacesByCode_()[reg['空間']];
  requireDuty_(actor, space, DUTY_APPROVER);
  const reason = String(payload.reason || '').trim();
  if (!reason) throw new AppError('BAD_REQUEST', '請填未核可原因');
  if ([REG_WAIT_FORM, REG_WAIT_APPROVE].indexOf(reg['狀態']) === -1) throw new AppError('BAD_REQUEST', '只有待交簽名表、待核可的單可以退件');
  const r = updateRow_(regSheet_(), reg, { '狀態': REG_REJECTED, '未核可原因': reason.slice(0, 300), '終止時間': now_() }, actor);
  writeLog_(actor, '未核可', '登記單', reg['單號'], r.before, r.after, reason, '網頁');
  sendMail_(r.row['Email'], mailRejected(r.row, space));
  if (reg['狀態'] === REG_WAIT_APPROVE) {
    notifyWatchers_(space, '退件 ' + reg['單號'] + ' ' + reg['姓名'], [reg['單號'] + ' ' + reg['姓名'] + ' 未核可，已從候補移除。原因：' + reason],
      adminUrl_('reg/' + reg['單號']), actor.email);
  }
  return { reg: publicRow_(r.row) };
}

/** 讀卡：門禁管理人確認本人後讀入卡片內碼，產生「新增卡號」工作。 */
function regReadCard_(payload, actor) {
  const reg = findReg_(payload.id);
  const space = spacesByCode_()[reg['空間']];
  requireDuty_(actor, space, DUTY_GATE);
  if (reg['狀態'] !== REG_WAIT_READ) throw new AppError('BAD_REQUEST', '這張單不在待讀卡狀態');
  if (!payload.identityChecked) throw new AppError('BAD_REQUEST', '請先核對學生證確認是本人');
  const c = normalizeCard(payload.card);
  if (!c.ok) throw new AppError('BAD_REQUEST', c.error);
  const conflict = cardConflict(readRows_(regSheet_()), readRows_(changeSheet_()), c.card, reg['學號']);
  if (conflict) throw new AppError('DUPLICATE', '卡號 ' + c.card + ' 目前登記在 ' + conflict['姓名'] + '（' + conflict['學號'] + '，' + conflict['單號'] + '）名下');
  const r = updateRow_(regSheet_(), reg, { '狀態': REG_WAIT_RECORD, '卡號': c.card, '讀卡時間': now_(), '讀卡經手': actor.email }, actor);
  const created = createTasks_([{ '類型': TASK_ADD, '空間': reg['空間'], '卡號': c.card, '學號': reg['學號'], '姓名': reg['姓名'],
    '座位': reg['座位'], '登記單號': reg['單號'], '來源單號': reg['單號'], '備註': '新申請開通' }]);
  writeLog_(actor, '讀卡', '登記單', reg['單號'], r.before, r.after, '', '網頁');
  notifyTasks_(created);
  return { reg: publicRow_(r.row), task: created[0] };
}

/** 提前結束（使用中）：門禁管理人、核可人或 Admin。 */
function regEnd_(payload, actor) {
  const reg = findReg_(payload.id);
  requireDuty_(actor, spacesByCode_()[reg['空間']], [DUTY_GATE, DUTY_APPROVER]);
  if (reg['狀態'] !== REG_ACTIVE) throw new AppError('BAD_REQUEST', '只有使用中的單可以提前結束');
  const reason = String(payload.reason || '').trim();
  if (!reason) throw new AppError('BAD_REQUEST', '請填結束原因');
  return { reg: publicRow_(endReg_(reg, '提前結束：' + reason, actor, '網頁')) };
}

/** 取消（Admin）：任何還沒終止的單。 */
function regCancel_(payload, actor) {
  const reg = findReg_(payload.id);
  if (isFinal(reg) || reg['狀態'] === REG_WAIT_DELETE) throw new AppError('BAD_REQUEST', '這張單已經結束或正在刪卡');
  const reason = String(payload.reason || '').trim();
  if (!reason) throw new AppError('BAD_REQUEST', '請填取消原因');
  return { reg: publicRow_(endReg_(reg, '取消：' + reason, actor, '網頁')) };
}

/**
 * 結束一張登記單（到期、提前結束、取消共用）：取消還沒做的新增卡號、為卡機上的卡產生刪除工作、改狀態，
 * 處理相關換卡單，寄通知。回傳更新後的列。
 */
function endReg_(reg, reason, actor, source) {
  const space = spacesByCode_()[reg['空間']] || {};
  const tasks = readRows_(taskSheet_());
  const plan = endPlan(reg, tasks);
  if (plan.cancelTaskIds.length) {
    updateRowsWhere_(taskSheet_(), function (t) {
      return plan.cancelTaskIds.indexOf(t['工作編號']) !== -1 ? { '狀態': TASK_CANCELLED, '完成時間': now_(), '完成經手': actor.email || '系統', '備註': reason } : null;
    });
  }
  const created = createTasks_(plan.deleteCards.map(function (card) {
    return { '類型': TASK_DEL, '空間': reg['空間'], '卡號': card, '學號': reg['學號'], '姓名': reg['姓名'], '座位': reg['座位'],
      '登記單號': reg['單號'], '來源單號': reg['單號'], '備註': reason };
  }));
  const changes = { '狀態': plan.state, '結束原因': reason };
  if (REG_FINAL_STATES.indexOf(plan.state) !== -1) changes['終止時間'] = now_();
  const r = updateRow_(regSheet_(), reg, changes, actor);
  writeLog_(actor, '結束登記', '登記單', reg['單號'], r.before, r.after, reason, source);

  settleChangesFor_(reg['單號'], actor);
  notifyTasks_(created);
  if (REG_OCCUPY_STATES.indexOf(reg['狀態']) !== -1 && reg['狀態'] !== REG_WAIT_DELETE) {
    notifyWatchers_(space, '名額空出 ' + reg['單號'] + ' ' + reg['姓名'], [
      reg['單號'] + ' ' + reg['姓名'] + '（' + reg['學號'] + (reg['座位'] ? '，座位 ' + reg['座位'] : '') + '）' + reason + '，名額空出。',
      queueHeadText_(reg['空間']),
    ], adminUrl_('admin'), actor.email);
  } else if (reg['狀態'] === REG_WAIT_APPROVE) {
    notifyWatchers_(space, '從候補移除 ' + reg['單號'] + ' ' + reg['姓名'], [reg['單號'] + ' ' + reg['姓名'] + ' ' + reason + '，已從候補移除。'],
      adminUrl_('admin'), actor.email);
  }
  const out = itemsOfReg(readRows_(itemSheet_()), reg['單號'], true);
  if (out.length) sendMail_(dutyEmails_(space, DUTY_ITEMS), mailItemsCollect(r.row, space, itemsText(out), adminUrl_('reg/' + reg['單號'])));
  if (plan.state === REG_ENDED) sendMail_(r.row['Email'], mailEnded(r.row, space));
  if (plan.state === REG_VOID) sendMail_(r.row['Email'], mailVoided(r.row, space, reason));
  return r.row;
}

/** 登記單結束或工作有變化後，處理還沒結案的換卡單：待錄卡的看工作是否處理完；待核可、待讀卡的若已沒有使用中的登記單就取消。 */
function settleChangesFor_(regId, actor) {
  const regsById = {};
  readRows_(regSheet_()).forEach(function (r) { regsById[r['單號']] = r; });
  const tasks = readRows_(taskSheet_());
  readRows_(changeSheet_()).forEach(function (c) {
    if (CHG_FINAL_STATES.indexOf(c['狀態']) !== -1) return;
    const ids = changeRegIds(c);
    if (regId && ids.indexOf(regId) === -1) return;
    if (c['狀態'] === CHG_WAIT_RECORD) {
      const outcome = changeOutcome(c, tasks);
      if (outcome) finishChange_(c, outcome, tasks, actor);
      return;
    }
    const stillActive = ids.some(function (id) { return regsById[id] && regsById[id]['狀態'] === REG_ACTIVE; });
    if (!stillActive) {
      const r = updateRow_(changeSheet_(), c, { '狀態': CHG_CANCELLED, '終止時間': now_() }, actor);
      writeLog_(actor, '換卡取消', '換卡單', c['單號'], r.before, r.after, '登記單已結束', '系統');
    }
  });
}

/** 改核准結束日（核可人或 Admin）。不能早於起始日、不能超過最長使用期間。 */
function regSetEnd_(payload, actor) {
  const reg = findReg_(payload.id);
  const space = spacesByCode_()[reg['空間']];
  requireDuty_(actor, space, DUTY_APPROVER);
  if ([REG_WAIT_READ, REG_WAIT_RECORD, REG_ACTIVE].indexOf(reg['狀態']) === -1) throw new AppError('BAD_REQUEST', '這個狀態不能改結束日');
  const start = normalizeDate(reg['核准起始日'] || payload.start);
  const end = normalizeDate(payload.end);
  if (!end) throw new AppError('BAD_REQUEST', '結束日格式不對');
  const changes = { '核准結束日': end };
  if (!reg['核准起始日']) {
    if (!start) throw new AppError('BAD_REQUEST', '請一併填核准起始日');
    changes['核准起始日'] = start;
  }
  if (end < start) throw new AppError('BAD_REQUEST', '結束日不能早於起始日');
  const months = maxMonths(space, settings_(), regTier(reg));
  const limit = addMonthsInclusive(start, months);
  if (end > limit) throw new AppError('BAD_REQUEST', '使用期間最長 ' + months + ' 個月（結束日最晚 ' + limit + '）');
  if (end !== reg['核准結束日']) changes['到期提醒'] = '';
  const r = updateRow_(regSheet_(), reg, changes, actor);
  writeLog_(actor, '改結束日', '登記單', reg['單號'], r.before, r.after, String(payload.reason || ''), '網頁');
  return { reg: publicRow_(r.row) };
}

/**
 * 改學號（核可人或 Admin）：交換生拿到正式學號後換掉臨時編號，或更正打錯的學號。舊的記在「舊學號」，查詢用新舊都找得到。
 * 這張單的卡機工作、借用物品上的學號一起更新。
 */
function regSetSid_(payload, actor) {
  const reg = findReg_(payload.id);
  requireDuty_(actor, spacesByCode_()[reg['空間']], DUTY_APPROVER);
  if (isFinal(reg)) throw new AppError('BAD_REQUEST', '已經結束的單不能改學號');
  const sid = normalizeStudentId(payload.sid);
  if (!/^[A-Z0-9]{4,20}$/.test(sid)) throw new AppError('BAD_REQUEST', '學號只能是英文字母與數字');
  if (sid === reg['學號']) throw new AppError('BAD_REQUEST', '學號沒有改變');
  const other = readRows_(regSheet_()).find(function (r) { return r['單號'] !== reg['單號'] && normalizeStudentId(r['學號']) === sid && !isFinal(r) && r['空間'] === reg['空間']; });
  if (other) throw new AppError('DUPLICATE', '學號 ' + sid + ' 在這個空間已有進行中的單（' + other['單號'] + '）');
  const old = [reg['舊學號'], reg['學號']].filter(Boolean).join(',');
  const r = updateRow_(regSheet_(), reg, { '學號': sid, '舊學號': old }, actor);
  updateRowsWhere_(taskSheet_(), function (t) { return t['登記單號'] === reg['單號'] ? { '學號': sid } : null; });
  updateRowsWhere_(itemSheet_(), function (i) { return i['登記單號'] === reg['單號'] ? { '學號': sid } : null; });
  writeLog_(actor, '改學號', '登記單', reg['單號'], { 學號: reg['學號'] }, { 學號: sid }, String(payload.reason || ''), '網頁');
  return { reg: publicRow_(r.row) };
}

/** 未確認使用的人再寄一次確認信（核可人、門禁管理人或 Admin）。 */
function regRemindConfirm_(payload, actor) {
  const reg = findReg_(payload.id);
  const space = spacesByCode_()[reg['空間']];
  requireDuty_(actor, space, [DUTY_APPROVER, DUTY_GATE]);
  if (reg['狀態'] !== REG_ACTIVE || !reg['確認碼']) throw new AppError('BAD_REQUEST', '這張單目前沒有待回覆的使用確認');
  sendMail_(reg['Email'], mailConfirmUse(reg, space, confirmUrl_(reg['確認碼']), reg['確認期限']));
  writeLog_(actor, '再寄使用確認', '登記單', reg['單號'], '', '', '', '網頁');
  return { ok: true };
}

/**
 * 補／改卡號（Admin、Super）：舊表複製、還沒過卡、卡號有誤時用。一定要填原因。
 * payload：{ id, card, mode: 'onMachine'（卡機上已經是這個卡號，只更正紀錄）| 'toMachine'（要到卡機設定，產生新增工作）,
 *            removeOld（舊卡號要從卡機刪除，產生刪除工作）, reason }
 */
function regSetCard_(payload, actor) {
  const reg = findReg_(payload.id);
  const space = spacesByCode_()[reg['空間']] || {};
  if ([REG_WAIT_RECORD, REG_ACTIVE].indexOf(reg['狀態']) === -1) throw new AppError('BAD_REQUEST', '只有待錄卡、使用中的單可以補／改卡號（待讀卡請用讀卡）');
  const reason = String(payload.reason || '').trim();
  if (!reason) throw new AppError('BAD_REQUEST', '請填原因');
  if (['onMachine', 'toMachine'].indexOf(payload.mode) === -1) throw new AppError('BAD_REQUEST', '請選卡機上的狀況');
  const c = normalizeCard(payload.card);
  if (!c.ok) throw new AppError('BAD_REQUEST', c.error);
  const c2 = normalizeCard(payload.card2);
  if (!c2.ok || c2.card !== c.card) throw new AppError('BAD_REQUEST', '兩次輸入的內碼不一致，請再確認一次');
  const conflict = cardConflict(readRows_(regSheet_()), readRows_(changeSheet_()), c.card, reg['學號']);
  if (conflict) throw new AppError('DUPLICATE', '卡號 ' + c.card + ' 目前登記在 ' + conflict['姓名'] + '（' + conflict['學號'] + '，' + conflict['單號'] + '）名下');
  const old = reg['卡號'];
  if (old === c.card && payload.mode === 'onMachine' && machineCards(reg).indexOf(c.card) !== -1) throw new AppError('BAD_REQUEST', '卡號沒有改變');

  const tasks = readRows_(taskSheet_());
  // 還沒做的新增卡號（舊卡號）一律取消，避免錄卡人員設錯卡
  const pendingAdd = pendingFor(tasks, reg['單號']).filter(function (t) { return t['類型'] === TASK_ADD; }).map(function (t) { return t['工作編號']; });
  if (pendingAdd.length) {
    updateRowsWhere_(taskSheet_(), function (t) {
      return pendingAdd.indexOf(t['工作編號']) !== -1 ? { '狀態': TASK_CANCELLED, '完成時間': now_(), '完成經手': actor.email, '備註': '改卡號：' + reason } : null;
    });
  }
  let machine = machineCards(reg);
  const newTasks = [];
  if (old && old !== c.card && machine.indexOf(old) !== -1) {
    // 舊卡號：要刪就產生刪除工作（刪完才從機上卡號拿掉）；不刪表示舊紀錄是錯的
    if (payload.removeOld) newTasks.push({ '類型': TASK_DEL, '卡號': old, '備註': '改卡號，刪除舊卡：' + reason });
    else machine = machine.filter(function (x) { return x !== old; });
  } else if (old && old !== c.card && payload.removeOld) {
    newTasks.push({ '類型': TASK_DEL, '卡號': old, '備註': '改卡號，刪除舊卡：' + reason });
  }
  const changes = { '卡號': c.card };
  if (payload.mode === 'onMachine') {
    if (machine.indexOf(c.card) === -1) machine.push(c.card);
    if (reg['狀態'] === REG_WAIT_RECORD) { changes['狀態'] = REG_ACTIVE; changes['開通時間'] = now_(); }
  } else {
    newTasks.push({ '類型': TASK_ADD, '卡號': c.card, '備註': '改卡號，設定新卡：' + reason });
  }
  changes['機上卡號'] = machine.join(',');
  const r = updateRow_(regSheet_(), reg, changes, actor);
  const created = createTasks_(newTasks.map(function (t) {
    return Object.assign({ '空間': reg['空間'], '學號': reg['學號'], '姓名': reg['姓名'], '座位': reg['座位'], '登記單號': reg['單號'], '來源單號': reg['單號'] }, t);
  }));
  writeLog_(actor, '補改卡號', '登記單', reg['單號'], r.before, r.after,
    reason + '（' + (payload.mode === 'onMachine' ? '卡機上已是這個卡號' : '要到卡機設定') + (payload.removeOld ? '，刪除舊卡' : '') + '）', '網頁');
  notifyTasks_(created);
  return { reg: publicRow_(r.row), tasks: created.length, space: space['空間代碼'] };
}

/** Super 直接修改登記單（不經流程）：只能改這些欄位，一定要填原因，前後值記 LOG。 */
var DIRECT_EDIT_FIELDS = ['姓名', 'Email', '手機', '系所', '指導教授', '身分', '國籍', '入學期程', '座位', '核准起始日', '核准結束日',
  '卡號', '機上卡號', '順位', '管理備註'];

function regAdminEdit_(payload, actor) {
  const reg = findReg_(payload.id);
  const reason = String(payload.reason || '').trim();
  if (!reason) throw new AppError('BAD_REQUEST', '請填修改原因');
  const input = payload.fields || {};
  const changes = {};
  const errors = [];
  DIRECT_EDIT_FIELDS.forEach(function (f) {
    if (!(f in input)) return;
    let v = String(input[f] === null || input[f] === undefined ? '' : input[f]).trim();
    if ((f === '核准起始日' || f === '核准結束日') && v) { v = normalizeDate(v); if (!v) errors.push(f + '格式不對'); }
    if (f === '卡號' && v) { const c = normalizeCard(v); if (!c.ok) errors.push(c.error); else v = c.card; }
    if (f === '機上卡號' && v) {
      const list = v.split(/[,，\s]+/).filter(Boolean).map(normalizeCard);
      if (list.some(function (c) { return !c.ok; })) errors.push('機上卡號要是 8 位數字（多張用逗號分隔）');
      else v = list.map(function (c) { return c.card; }).join(',');
    }
    if (f === '順位' && v && !normalizeTier(v)) errors.push('順位要是 1～' + MAX_TIER + ' 的整數');
    if (f === '座位') v = v.toUpperCase();
    changes[f] = v;
  });
  // 還在流程中的單，內碼只能改、不能清空：卡機只認內碼，清空之後就沒辦法到卡機刪卡
  if ([REG_WAIT_RECORD, REG_ACTIVE, REG_WAIT_DELETE].indexOf(reg['狀態']) !== -1) {
    if ('卡號' in changes && !changes['卡號'] && reg['卡號']) errors.push('這張單還在使用流程中，卡號不能清空（只能改成正確的 8 碼）');
    if ('機上卡號' in changes && !changes['機上卡號'] && reg['機上卡號']) errors.push('這張單還在使用流程中，卡機上的卡號不能清空；要刪卡請走結束流程');
  }
  if (errors.length) throw new AppError('BAD_REQUEST', errors.join('；'));
  const r = updateRow_(regSheet_(), reg, changes, actor);
  if (!Object.keys(r.after).length) throw new AppError('BAD_REQUEST', '沒有任何改變');
  writeLog_(actor, '直接修改', '登記單', reg['單號'], r.before, r.after, reason, '網頁');
  return { reg: publicRow_(r.row) };
}

function regNote_(payload, actor) {
  const reg = findReg_(payload.id);
  const r = updateRow_(regSheet_(), reg, { '管理備註': String(payload.note || '').slice(0, 1000) }, actor);
  writeLog_(actor, '改備註', '登記單', reg['單號'], r.before, r.after, '', '網頁');
  return { reg: publicRow_(r.row) };
}
