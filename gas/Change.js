/**
 * 換卡單的管理動作：核可（一鍵，不用簽名表）、退件、讀新卡、取消；工作都完成後結案。
 * 規則在 shared/change.js；流程見 docs/規格書.md 第 6.2 節。
 */

function changeList_(payload) {
  const states = [].concat(payload.states || []).filter(Boolean);
  const rows = readRows_(changeSheet_()).filter(function (c) { return !states.length || states.indexOf(c['狀態']) !== -1; });
  return { rows: rows.map(publicRow_).reverse() };
}

/** 換卡單的空間：第一張登記單的空間（核可、讀卡的權限依它判斷）。 */
function changeSpace_(chg) {
  const first = findRow_(regSheet_(), '單號', changeRegIds(chg)[0] || '');
  return first ? spacesByCode_()[first['空間']] : null;
}

function changeGet_(payload, actor) {
  const chg = findChange_(payload.id);
  const space = changeSpace_(chg) || {};
  const ids = changeRegIds(chg);
  return {
    change: publicRow_(chg),
    regs: readRows_(regSheet_()).filter(function (r) { return ids.indexOf(r['單號']) !== -1; }).map(publicRow_),
    tasks: sortTasks(readRows_(taskSheet_()).filter(function (t) { return t['來源單號'] === chg['單號']; })).map(publicRow_),
    can: { approve: canDuty(actor, space, DUTY_APPROVER), gate: canDuty(actor, space, DUTY_GATE), cancel: can(actor.role, 'reg.cancel') },
  };
}

function changeApprove_(payload, actor) {
  const chg = findChange_(payload.id);
  const space = changeSpace_(chg);
  requireDuty_(actor, space, DUTY_APPROVER);
  if (chg['狀態'] !== CHG_WAIT_APPROVE) throw new AppError('BAD_REQUEST', '這張換卡單不在待核可狀態');
  const regsById = {};
  readRows_(regSheet_()).forEach(function (r) { regsById[r['單號']] = r; });
  const active = changeRegIds(chg).filter(function (id) { return regsById[id] && regsById[id]['狀態'] === REG_ACTIVE; });
  if (!active.length) throw new AppError('BAD_REQUEST', '這個人已經沒有使用中的登記，不能換卡');
  const r = updateRow_(changeSheet_(), chg, { '狀態': CHG_WAIT_READ, '核可時間': now_(), '核可經手': actor.email }, actor);
  writeLog_(actor, '換卡核可', '換卡單', chg['單號'], r.before, r.after, '', '網頁');
  sendMail_(r.row['Email'], mailChangeApproved(r.row, space));
  sendMail_(dutyEmails_(space, DUTY_GATE), mailGateChange(r.row, adminUrl_('change/' + chg['單號'])));
  return { change: publicRow_(r.row) };
}

function changeReject_(payload, actor) {
  const chg = findChange_(payload.id);
  const space = changeSpace_(chg);
  requireDuty_(actor, space, DUTY_APPROVER);
  if (chg['狀態'] !== CHG_WAIT_APPROVE) throw new AppError('BAD_REQUEST', '這張換卡單不在待核可狀態');
  const reason = String(payload.reason || '').trim();
  if (!reason) throw new AppError('BAD_REQUEST', '請填未核可原因');
  const r = updateRow_(changeSheet_(), chg, { '狀態': CHG_REJECTED, '未核可原因': reason.slice(0, 300), '終止時間': now_() }, actor);
  writeLog_(actor, '換卡未核可', '換卡單', chg['單號'], r.before, r.after, reason, '網頁');
  sendMail_(r.row['Email'], mailChangeRejected(r.row, space));
  return { change: publicRow_(r.row) };
}

/** 讀新卡：每張還在使用中的登記單各產生一筆「新增卡號」工作。 */
function changeReadCard_(payload, actor) {
  const chg = findChange_(payload.id);
  const space = changeSpace_(chg);
  requireDuty_(actor, space, DUTY_GATE);
  if (chg['狀態'] !== CHG_WAIT_READ) throw new AppError('BAD_REQUEST', '這張換卡單不在待讀卡狀態');
  if (!payload.identityChecked) throw new AppError('BAD_REQUEST', '請先核對學生證確認是本人');
  const c = normalizeCard(payload.card);
  if (!c.ok) throw new AppError('BAD_REQUEST', c.error);
  if (c.card === chg['舊卡號']) throw new AppError('BAD_REQUEST', '新卡號和舊卡號相同');
  const regs = readRows_(regSheet_());
  const conflict = cardConflict(regs, readRows_(changeSheet_()).filter(function (x) { return x['單號'] !== chg['單號']; }), c.card, chg['學號']);
  if (conflict) throw new AppError('DUPLICATE', '卡號 ' + c.card + ' 目前登記在 ' + conflict['姓名'] + '（' + conflict['學號'] + '，' + conflict['單號'] + '）名下');
  const ids = changeRegIds(chg);
  const active = regs.filter(function (r) { return ids.indexOf(r['單號']) !== -1 && r['狀態'] === REG_ACTIVE; });
  if (!active.length) throw new AppError('BAD_REQUEST', '這個人已經沒有使用中的登記，不能換卡');
  const r = updateRow_(changeSheet_(), chg, { '狀態': CHG_WAIT_RECORD, '新卡號': c.card, '讀卡時間': now_(), '讀卡經手': actor.email }, actor);
  const created = createTasks_(active.map(function (reg) {
    return { '類型': TASK_ADD, '空間': reg['空間'], '卡號': c.card, '學號': reg['學號'], '姓名': reg['姓名'], '座位': reg['座位'],
      '登記單號': reg['單號'], '來源單號': chg['單號'], '備註': '換卡（' + chg['原因'] + '）設定新卡' };
  }));
  writeLog_(actor, '換卡讀卡', '換卡單', chg['單號'], r.before, r.after, '', '網頁');
  notifyTasks_(created);
  return { change: publicRow_(r.row) };
}

/** 取消（Admin）：還沒做的新增卡號一併取消；已經刪掉的舊卡不會自動加回。 */
function changeCancel_(payload, actor) {
  const chg = findChange_(payload.id);
  if (CHG_FINAL_STATES.indexOf(chg['狀態']) !== -1) throw new AppError('BAD_REQUEST', '這張換卡單已經結案');
  const reason = String(payload.reason || '').trim();
  if (!reason) throw new AppError('BAD_REQUEST', '請填取消原因');
  updateRowsWhere_(taskSheet_(), function (t) {
    return t['來源單號'] === chg['單號'] && t['類型'] === TASK_ADD && t['狀態'] === TASK_PENDING
      ? { '狀態': TASK_CANCELLED, '完成時間': now_(), '完成經手': actor.email, '備註': '換卡取消：' + reason } : null;
  });
  const r = updateRow_(changeSheet_(), chg, { '狀態': CHG_CANCELLED, '終止時間': now_() }, actor);
  writeLog_(actor, '換卡取消', '換卡單', chg['單號'], r.before, r.after, reason, '網頁');
  return { change: publicRow_(r.row) };
}

/** 換卡結案：已完成時，把設好新卡的登記單卡號換成新卡，通知申請人。 */
function finishChange_(chg, outcome, tasks, actor) {
  const r = updateRow_(changeSheet_(), chg, { '狀態': outcome, '終止時間': now_() }, actor);
  writeLog_(actor, outcome === CHG_DONE ? '換卡完成' : '換卡取消', '換卡單', chg['單號'], r.before, r.after, '', '系統');
  if (outcome !== CHG_DONE) return;
  const done = tasks.filter(function (t) { return t['來源單號'] === chg['單號'] && t['類型'] === TASK_ADD && t['狀態'] === TASK_DONE; })
    .map(function (t) { return t['登記單號']; });
  readRows_(regSheet_()).forEach(function (reg) {
    if (done.indexOf(reg['單號']) === -1) return;
    const u = updateRow_(regSheet_(), reg, { '卡號': chg['新卡號'] }, actor);
    writeLog_(actor, '換卡更新卡號', '登記單', reg['單號'], u.before, u.after, chg['單號'], '系統');
  });
  sendMail_(r.row['Email'], mailChangeDone(r.row, changeSpace_(chg)));
}
