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
  const sh = taskSheet_();
  const task = findRow_(sh, '工作編號', String(payload.id || ''));
  if (!task) throw new AppError('NOT_FOUND', '找不到工作 ' + payload.id);
  requireDuty_(actor, spacesByCode_()[task['空間']], [DUTY_GATE, DUTY_RECORDER]);
  if (task['狀態'] !== TASK_PENDING) throw new AppError('BAD_REQUEST', '這筆工作已經' + task['狀態']);
  const done = { '狀態': TASK_DONE, '完成時間': now_(), '完成經手': actor.email };
  // 卡號未登記的刪除工作：要填實際刪掉的卡號，或確認卡機上沒有這個人的卡（要寫原因）
  if (task['類型'] === TASK_DEL && !task['卡號']) {
    if (payload.notOnMachine) {
      const why = String(payload.note || '').trim();
      if (!why) throw new AppError('BAD_REQUEST', '請說明怎麼確認卡機上沒有這個人的卡');
      done['備註'] = [task['備註'], '確認卡機上沒有：' + why].filter(Boolean).join('；');
    } else {
      const c = normalizeCard(payload.card);
      if (!c.ok) throw new AppError('BAD_REQUEST', '這筆卡號未登記：請輸入在卡機上實際刪掉的卡號（8 位），或勾選「卡機上沒有這個人的卡」並說明');
      done['卡號'] = c.card;
      done['備註'] = [task['備註'], '卡號未登記，刪除時補記'].filter(Boolean).join('；');
    }
  }
  const t = updateRow_(sh, task, done, actor);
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
  if (String(task['來源單號']).charAt(0) === 'C') settleChangesFor_('', actor);
  return { task: publicRow_(t.row) };
}
