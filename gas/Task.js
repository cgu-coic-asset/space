/**
 * 卡機工作：清單與「完成」。完成後更新登記單的機上卡號，必要時開通、結束、或讓換卡單結案。
 * 規則在 shared/task.js；見 docs/規格書.md 第 7 節。
 */

function taskList_(payload) {
  const space = String(payload.space || '');
  const all = String(payload.scope || 'pending') === 'all';
  const rows = readRows_(taskSheet_()).filter(function (t) {
    return (!space || t['空間'] === space) && (all || t['狀態'] === TASK_PENDING);
  });
  return { rows: sortTasks(rows).slice(0, all ? 300 : 1000).map(publicRow_) };
}

function taskDone_(payload, actor) {
  const task = findRow_(taskSheet_(), '工作編號', String(payload.id || ''));
  if (!task) throw new AppError('NOT_FOUND', '找不到工作 ' + payload.id);
  const row = completeTask_(task, actor);
  if (String(task['來源單號']).charAt(0) === 'C') settleChangesFor_('', actor);
  return { task: publicRow_(row) };
}

/**
 * 批次完成（拿著列印的清單在卡機上一筆一筆做完後按「全部已刪除完畢／全部已設定完畢」）。
 * payload：{ ids }。每筆都檢查權限與狀態；有問題的跳過並回報原因。
 */
function taskDoneMany_(payload, actor) {
  const ids = [].concat(payload.ids || []).map(String);
  if (!ids.length) throw new AppError('BAD_REQUEST', '沒有要完成的工作');
  const done = [], skipped = [];
  ids.forEach(function (id) {
    const task = findRow_(taskSheet_(), '工作編號', id);
    try {
      if (!task) throw new AppError('NOT_FOUND', '找不到');
      completeTask_(task, actor);
      done.push(id);
    } catch (e) {
      skipped.push({ id: id, reason: e.message });
    }
  });
  if (done.length) settleChangesFor_('', actor);
  return { done: done, skipped: skipped };
}

/** 完成一筆卡機工作，更新登記單（開通、結束）並寄通知。回傳更新後的工作列。 */
function completeTask_(task, actor) {
  const sh = taskSheet_();
  requireDuty_(actor, spacesByCode_()[task['空間']], [DUTY_GATE, DUTY_RECORDER]);
  if (task['狀態'] !== TASK_PENDING) throw new AppError('BAD_REQUEST', '這筆工作已經' + task['狀態']);
  // 卡機只認 8 碼內碼：沒有內碼的工作做不了，要先補內碼
  if (!task['卡號']) throw new AppError('BAD_REQUEST', '這筆工作還沒有內碼，無法到卡機操作；請門禁管理人或 Admin 先補內碼');
  const t = updateRow_(sh, task, { '狀態': TASK_DONE, '完成時間': now_(), '完成經手': actor.email }, actor);
  writeLog_(actor, '卡機工作完成', '卡機工作', task['工作編號'], t.before, t.after, task['類型'] + ' ' + task['卡號'], '網頁');

  const tasksAfter = readRows_(sh);
  const reg = findRow_(regSheet_(), '單號', task['登記單號']);
  if (reg) {
    const space = spacesByCode_()[reg['空間']] || {};
    const res = afterTaskDone(reg, t.row, tasksAfter, now_());
    const u = updateRow_(regSheet_(), reg, res.changes, actor);
    if (Object.keys(u.after).length) writeLog_(actor, '卡機工作更新登記', '登記單', reg['單號'], u.before, u.after, task['工作編號'], '系統');
    if (res.opened) {
      sendMail_(u.row['Email'], mailOpened(u.row, space));
      notifyWatchers_(space, '開通 ' + reg['單號'] + ' ' + reg['姓名'], [
        reg['單號'] + ' ' + reg['姓名'] + '（' + reg['學號'] + '）門禁已開通，座位 ' + (reg['座位'] || '—') + '，卡號 ' + task['卡號'] + '，到 ' + (reg['核准結束日'] || '（未填）') + '。',
      ], adminUrl_('reg/' + reg['單號']), actor.email);
      sendMail_(dutyEmails_(space, DUTY_ITEMS), mailItemsWaiting(u.row, space, adminUrl_('reg/' + reg['單號'])));
    }
    if (res.ended) sendMail_(u.row['Email'], mailEnded(u.row, space));
  }
  return t.row;
}

/** 再排一筆「新增卡號」把同一張卡重新設到卡機（刷不進去時用）。已經有待處理的新增工作就不重複排。回傳新工作或 null。 */
function queueResetCard_(reg, note, actor) {
  if ([REG_WAIT_RECORD, REG_ACTIVE].indexOf(reg['狀態']) === -1) throw new AppError('BAD_REQUEST', '只有待錄卡、使用中的單可以重新設定');
  if (!reg['卡號']) throw new AppError('BAD_REQUEST', '這張單還沒有內碼，請先補內碼');
  const pending = pendingFor(readRows_(taskSheet_()), reg['單號']).filter(function (t) { return t['類型'] === TASK_ADD; });
  if (pending.length) return null;
  const created = createTasks_([{ '類型': TASK_ADD, '空間': reg['空間'], '卡號': reg['卡號'], '學號': reg['學號'], '姓名': reg['姓名'],
    '座位': reg['座位'], '登記單號': reg['單號'], '來源單號': reg['單號'], '備註': note }]);
  writeLog_(actor, '重新設定卡號', '登記單', reg['單號'], '', { 卡號: reg['卡號'] }, note, '網頁');
  notifyTasks_(created);
  return created[0];
}

/** 重新設定（錄卡人員、門禁管理人、Admin）：在登記單按「重新設定（再顯示一次）」。payload：{ id（登記單號）, note } */
function taskRedo_(payload, actor) {
  const reg = findReg_(payload.id);
  requireDuty_(actor, spacesByCode_()[reg['空間']], [DUTY_GATE, DUTY_RECORDER]);
  const t = queueResetCard_(reg, '重新設定：' + (String(payload.note || '').trim() || '刷卡無效，再設一次'), actor);
  return { task: t ? publicRow_(t) : null, card: reg['卡號'], already: !t };
}

/**
 * 補內碼（門禁管理人、Admin）：「卡號未登記」的刪除工作要先補上內碼，錄卡人員才能到卡機刪除。
 * 內碼同時記回登記單（卡號、機上卡號），之後查詢得到。payload：{ id, card, reason }
 */
function taskSetCard_(payload, actor) {
  const sh = taskSheet_();
  const task = findRow_(sh, '工作編號', String(payload.id || ''));
  if (!task) throw new AppError('NOT_FOUND', '找不到工作 ' + payload.id);
  requireDuty_(actor, spacesByCode_()[task['空間']], DUTY_GATE);
  if (task['狀態'] !== TASK_PENDING || task['卡號']) throw new AppError('BAD_REQUEST', '這筆工作已經有內碼或已經處理');
  const c = normalizeCard(payload.card);
  if (!c.ok) throw new AppError('BAD_REQUEST', c.error);
  const c2 = normalizeCard(payload.card2);
  if (!c2.ok || c2.card !== c.card) throw new AppError('BAD_REQUEST', '兩次輸入的內碼不一致，請再確認一次');
  const reason = String(payload.reason || '').trim();
  if (!reason) throw new AppError('BAD_REQUEST', '請填內碼的來源（例：學生帶學生證來讀卡、舊表紀錄）');
  const t = updateRow_(sh, task, { '卡號': c.card, '備註': [task['備註'], '補內碼：' + reason].filter(Boolean).join('；') }, actor);
  const reg = findRow_(regSheet_(), '單號', task['登記單號']);
  if (reg) {
    const ch = { '機上卡號': withMachineCard(reg, c.card, true) };
    if (!reg['卡號']) ch['卡號'] = c.card;
    const u = updateRow_(regSheet_(), reg, ch, actor);
    writeLog_(actor, '補內碼', '登記單', reg['單號'], u.before, u.after, reason, '網頁');
  }
  writeLog_(actor, '補內碼', '卡機工作', task['工作編號'], t.before, t.after, reason, '網頁');
  notifyTasks_([t.row]);
  return { task: publicRow_(t.row) };
}

/**
 * 取消沒有內碼的刪除工作（只限 Admin）：確定這個人從沒在卡機上設過卡時用，要寫原因。
 * 登記單沒有其他待處理的工作時就結束。
 */
function taskCancelUnknown_(payload, actor) {
  const sh = taskSheet_();
  const task = findRow_(sh, '工作編號', String(payload.id || ''));
  if (!task) throw new AppError('NOT_FOUND', '找不到工作 ' + payload.id);
  if (task['狀態'] !== TASK_PENDING || task['類型'] !== TASK_DEL || task['卡號']) throw new AppError('BAD_REQUEST', '只有還沒有內碼的刪除工作可以這樣取消');
  const reason = String(payload.reason || '').trim();
  if (!reason) throw new AppError('BAD_REQUEST', '請說明為什麼確定這個人沒有在卡機上設過卡');
  const t = updateRow_(sh, task, { '狀態': TASK_CANCELLED, '完成時間': now_(), '完成經手': actor.email, '備註': [task['備註'], '取消（從未設卡）：' + reason].filter(Boolean).join('；') }, actor);
  writeLog_(actor, '取消刪卡工作（從未設卡）', '卡機工作', task['工作編號'], t.before, t.after, reason, '網頁');
  const reg = findRow_(regSheet_(), '單號', task['登記單號']);
  if (reg && reg['狀態'] === REG_WAIT_DELETE && !pendingFor(readRows_(sh), reg['單號']).length && !machineCards(reg).length) {
    const u = updateRow_(regSheet_(), reg, { '狀態': REG_ENDED, '終止時間': now_() }, actor);
    writeLog_(actor, '結束登記', '登記單', reg['單號'], u.before, u.after, reason, '網頁');
    sendMail_(u.row['Email'], mailEnded(u.row, spacesByCode_()[reg['空間']] || {}));
  }
  if (String(task['來源單號']).charAt(0) === 'C') settleChangesFor_('', actor);
  return { task: publicRow_(t.row) };
}
