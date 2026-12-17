/**
 * 查詢（只給管理角色）：首頁待辦、搜尋任何人、空間使用中名單。見 docs/規格書.md 第 9 節。
 */

/** 首頁：每個空間的名額、各狀態張數，以及「我」要處理的待辦。 */
function dashboard_(payload, actor) {
  const regs = readRows_(regSheet_());
  const tasks = readRows_(taskSheet_());
  const items = readRows_(itemSheet_());
  const changes = readRows_(changeSheet_());
  const spaces = spaces_();
  const duties = myDuties(actor.email, spaces);
  const isAdmin = actor.role === ROLE_ADMIN || actor.role === ROLE_SUPER;
  const brief = function (r) { return { '單號': r['單號'], '姓名': r['姓名'], '學號': r['學號'], '空間': r['空間'], '座位': r['座位'], '狀態': r['狀態'] }; };
  const out = spaces.map(function (s) {
    const code = s['空間代碼'];
    const mine = regs.filter(function (r) { return r['空間'] === code; });
    const counts = {};
    REG_STATES.forEach(function (st) { counts[st] = 0; });
    mine.forEach(function (r) { counts[r['狀態']] = (counts[r['狀態']] || 0) + 1; });
    const occ = occupancy(regs, s);
    const cando = { approve: canDuty(actor, s, DUTY_APPROVER), gate: canDuty(actor, s, DUTY_GATE),
      record: canDuty(actor, s, [DUTY_GATE, DUTY_RECORDER]), items: canDuty(actor, s, DUTY_ITEMS) };
    const regIdsHere = mine.map(function (r) { return r['單號']; });
    const todo = {
      waitForm: cando.approve ? mine.filter(function (r) { return r['狀態'] === REG_WAIT_FORM; }).map(brief) : [],
      waitRead: cando.gate ? mine.filter(function (r) { return r['狀態'] === REG_WAIT_READ; }).map(function (r) { return Object.assign(brief(r), { '讀卡期限': readDeadline(r, settings_()) }); }) : [],
      // 使用中但系統沒有卡號（多半是舊表複製來的）：要補，否則結束時不知道要刪哪張卡
      noCard: cando.approve || cando.gate ? mine.filter(function (r) { return r['狀態'] === REG_ACTIVE && !r['卡號'] && !machineCards(r).length; }).map(brief) : [],
      unconfirmed: cando.approve || cando.gate ? unconfirmed(mine, today_()).map(function (r) { return Object.assign(brief(r), { '確認期限': r['確認期限'], '確認期別': r['確認期別'] }); }) : [],
      tasks: cando.record ? sortTasks(tasks.filter(function (t) { return t['空間'] === code && t['狀態'] === TASK_PENDING; })).map(publicRow_) : [],
      // 開通 14 天內、還沒登記任何物品的（提醒物品登記人）
      newlyOpened: cando.items ? mine.filter(function (r) {
        return r['狀態'] === REG_ACTIVE && r['開通時間'] && daysBetween(String(r['開通時間']).slice(0, 10), today_()) <= 14 && !itemsOfReg(items, r['單號']).length;
      }).map(brief) : [],
      // 登記已結束或正在刪卡，物品還沒還
      collect: cando.items ? mine.filter(function (r) {
        return [REG_WAIT_DELETE, REG_ENDED, REG_VOID].indexOf(r['狀態']) !== -1 && itemsOfReg(items, r['單號'], true).length;
      }).map(function (r) { return Object.assign(brief(r), { items: itemsText(itemsOfReg(items, r['單號'], true)) }); }) : [],
    };
    todo.changes = cando.approve || cando.gate ? changes.filter(function (c) {
      if (CHG_FINAL_STATES.indexOf(c['狀態']) !== -1) return false;
      if (!changeRegIds(c).some(function (id) { return regIdsHere.indexOf(id) !== -1; })) return false;
      return (c['狀態'] === CHG_WAIT_APPROVE && cando.approve) || (c['狀態'] === CHG_WAIT_READ && cando.gate);
    }).map(function (c) { return { '單號': c['單號'], '姓名': c['姓名'], '學號': c['學號'], '狀態': c['狀態'], '原因': c['原因'] }; }) : [];
    const queue = approvalQueue(regs, code).map(function (r) {
      return Object.assign(brief(r), { '排序說明': r['排序說明'] || '', '簽名表交齊時間': r['簽名表交齊時間'], '順位': regTier(r), '身分': r['身分'] });
    });
    return {
      code: code, name: s['名稱'], open: isOpen(s), queue: queue,
      confirm: (function () {
        const act = mine.filter(function (r) { return r['狀態'] === REG_ACTIVE; });
        const period = act.map(function (r) { return r['確認期別']; }).filter(Boolean).sort().pop() || '';
        const asked = act.filter(function (r) { return period && r['確認期別'] === period; });
        return { period: period, asked: asked.length, kept: asked.filter(function (r) { return r['確認結果'] === '仍在使用'; }).length,
          waiting: asked.filter(function (r) { return !r['確認結果']; }).length };
      })(), capacity: occ.capacity, used: occ.used, freeSeats: occ.freeSeats.length,
      counts: counts, duties: duties[code] || [], can: cando, todo: todo,
    };
  });
  return { role: actor.role, isAdmin: isAdmin, spaces: out };
}

/**
 * 搜尋：學號、姓名、卡號（含歷次卡號）、座位、物品編號、單號、Email。
 * 回傳找到的人（依學號歸組），每人附所有登記單、換卡單、借用物品。
 */
function search_(payload) {
  const q = String(payload.q || '').trim().toUpperCase();
  if (q.length < 1) throw new AppError('BAD_REQUEST', '請輸入要查的內容');
  const regs = readRows_(regSheet_());
  const changes = readRows_(changeSheet_());
  const items = readRows_(itemSheet_());
  const hit = function (v) { return String(v || '').toUpperCase().indexOf(q) !== -1; };
  const exact = function (v) { return String(v || '').toUpperCase() === q; };
  const sids = {};
  const add = function (sid) { if (sid && sid !== MASK) sids[normalizeStudentId(sid)] = true; };
  regs.forEach(function (r) {
    if (exact(r['單號']) || hit(r['學號']) || hit(r['舊學號']) || hit(r['姓名']) || hit(r['Email']) || exact(r['卡號']) ||
      machineCards(r).some(exact) || exact(r['座位'])) add(r['學號']);
  });
  changes.forEach(function (c) { if (exact(c['單號']) || exact(c['舊卡號']) || exact(c['新卡號'])) add(c['學號']); });
  items.forEach(function (i) { if (exact(i['編號']) || exact(i['類別'] + ' ' + i['編號']) || exact(i['明細編號'])) add(i['學號']); });
  const people = Object.keys(sids).slice(0, 50).map(function (sid) {
    const myRegs = regs.filter(function (r) { return normalizeStudentId(r['學號']) === sid; });
    const regIds = myRegs.map(function (r) { return r['單號']; });
    const latest = myRegs[myRegs.length - 1] || {};
    return {
      '學號': sid, '姓名': latest['姓名'] || '', 'Email': latest['Email'] || '', '手機': latest['手機'] || '',
      regs: myRegs.map(publicRow_).reverse(),
      changes: changes.filter(function (c) { return normalizeStudentId(c['學號']) === sid; }).map(publicRow_).reverse(),
      items: items.filter(function (i) { return regIds.indexOf(i['登記單號']) !== -1; }).map(publicRow_).reverse(),
    };
  });
  return { people: people, more: Object.keys(sids).length > 50 };
}

/** 空間總覽：占名額的人（座位、姓名、學號、卡號、結束日、借用物品），前端可匯出。 */
function overview_(payload) {
  const space = space_(payload.space);
  const regs = readRows_(regSheet_());
  const items = readRows_(itemSheet_());
  const occ = occupancy(regs, space);
  const rows = occupying(regs, space['空間代碼']).map(function (r) {
    return {
      '座位': r['座位'], '單號': r['單號'], '狀態': r['狀態'], '姓名': r['姓名'], '學號': r['學號'], '指導教授': r['指導教授'],
      '身分': r['身分'], 'Email': r['Email'], '手機': r['手機'], '卡號': r['卡號'], '核准起始日': r['核准起始日'],
      '核准結束日': r['核准結束日'], '借用物品': itemsText(itemsOfReg(items, r['單號'], true)),
    };
  }).sort(function (a, b) {
    const x = parseInt(a['座位'], 10), y = parseInt(b['座位'], 10);
    if (!isNaN(x) && !isNaN(y) && x !== y) return x - y;
    return String(a['座位']).localeCompare(String(b['座位']));
  });
  return { space: { code: space['空間代碼'], name: space['名稱'] }, capacity: occ.capacity, freeSeats: occ.freeSeats, rows: rows };
}

/** 最近的 LOG（Super）。 */
function logList_(payload) {
  const rows = readRows_(logSheet_());
  const q = String(payload.q || '').trim();
  const list = q ? rows.filter(function (r) { return [r['對象鍵'], r['動作'], r['操作者Email']].some(function (v) { return String(v).indexOf(q) !== -1; }); }) : rows;
  return { rows: list.slice(-300).reverse().map(publicRow_) };
}
