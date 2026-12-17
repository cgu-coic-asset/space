/**
 * 每日排程（installTriggers 安裝，每天 7 點）：逾期未交作廢、到期提醒、到期轉待刪卡、個資遮蔽、寄待辦彙整。
 * 規則在 shared/reg.js 的 dailyPlan、maskTargets；見 docs/規格書.md 第 6.3、10、14.1 節。
 */

var SYSTEM_ACTOR_ = { email: '', name: '系統排程', role: 'Super' };

function dailyJob() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) { console.warn('dailyJob：系統忙碌，略過這次'); return; }
  try {
    const report = runDaily_(today_());
    console.log(JSON.stringify(report));
    return report;
  } finally {
    clearMemo_();
    lock.releaseLock();
  }
}

function runDaily_(today) {
  const actor = SYSTEM_ACTOR_;
  const spaces = spacesByCode_();
  const plan = dailyPlan(readRows_(regSheet_()), spaces, today, settings_());
  const report = { voided: 0, reminded: 0, expired: 0, masked: 0, digests: 0 };

  plan.voids.forEach(function (reg) {
    const r = updateRow_(regSheet_(), findReg_(reg['單號']), { '狀態': REG_VOID, '結束原因': '逾期未交簽名表', '終止時間': now_() }, actor);
    writeLog_(actor, '逾期作廢', '登記單', reg['單號'], r.before, r.after, '逾期未交簽名表', '排程');
    sendMail_(r.row['Email'], mailVoided(r.row, spaces[reg['空間']] || {}, '逾期未交簽名表 / Signed form not received by the deadline'));
    report.voided++;
  });

  const items = readRows_(itemSheet_());
  plan.reminds.forEach(function (reg) {
    const space = spaces[reg['空間']] || {};
    const auto = settingYes(settings_(), isOtherTier(regTier(reg)) ? '第二順位無人候補自動延長' : '第一順位無人候補自動延長');
    if (sendMail_(reg['Email'], mailRemind(reg, space, itemsText(itemsOfReg(items, reg['單號'], true)), auto))) {
      updateRow_(regSheet_(), findReg_(reg['單號']), { '到期提醒': reg['核准結束日'] }, actor);
      report.reminded++;
    }
  });

  plan.readReminds.forEach(function (reg) {
    const space = spaces[reg['空間']] || {};
    if (sendMail_(reg['Email'], mailReadRemind(reg, space, readDeadline(reg, settings_())))) {
      updateRow_(regSheet_(), findReg_(reg['單號']), { '讀卡提醒': 'Y' }, actor);
    }
  });
  report.readVoided = 0;
  plan.readTimeouts.forEach(function (reg) {
    endReg_(findReg_(reg['單號']), '逾期未讀卡（核可後 ' + settingInt(settings_(), '讀卡保留天數') + ' 天）', actor, '排程');
    report.readVoided++;
  });

  report.extended = 0;
  plan.expires.forEach(function (reg) {
    const space = spaces[reg['空間']] || {};
    const queue = approvalQueue(readRows_(regSheet_()), reg['空間']).length;
    const ext = autoExtendEnd(reg, space, queue, settings_());
    if (ext) {
      const r = updateRow_(regSheet_(), findReg_(reg['單號']), { '核准結束日': ext, '到期提醒': '', '延長次數': String((parseInt(reg['延長次數'], 10) || 0) + 1) }, actor);
      writeLog_(actor, '無人候補自動延長', '登記單', reg['單號'], r.before, r.after, '', '排程');
      sendMail_(r.row['Email'], mailExtended(r.row, space));
      notifyWatchers_(space, '自動延長 ' + reg['單號'] + ' ' + reg['姓名'], [
        reg['單號'] + ' ' + reg['姓名'] + '（' + reg['學號'] + '）到期時沒有人候補，已自動延長至 ' + ext + '。'], adminUrl_('reg/' + reg['單號']));
      report.extended++;
      return;
    }
    endReg_(findReg_(reg['單號']), '到期（' + reg['核准結束日'] + '）', actor, '排程');
    report.expired++;
  });

  report.confirmSent = sendConfirmations_(today, actor);

  report.masked = maskExpired_(today, actor);
  report.digests = sendDigests_();
  report.statusReports = sendStatusReports_();
  return report;
}

/**
 * 發放與排序情況報告：上次報告之後這個空間有任何登記單變動，就寄一份「目前全部情況」給核可人、門禁管理人、Admin、Super。
 * 上次報告時間記在指令碼屬性 REPORT_AT_<空間代碼>（第一次執行時只記時間不寄）。
 */
function sendStatusReports_() {
  const props = PropertiesService.getScriptProperties();
  const regs = readRows_(regSheet_());
  const now = now_();
  let sent = 0;
  spaces_().forEach(function (s) {
    const code = s['空間代碼'];
    const key = 'REPORT_AT_' + code;
    const last = props.getProperty(key);
    props.setProperty(key, now);
    if (!last) return;
    const mine = regs.filter(function (r) { return r['空間'] === code; });
    const changed = mine.filter(function (r) { return String(r['修改時間'] || r['申請時間'] || '') > last || String(r['申請時間'] || '') > last; });
    if (!changed.length) return;
    const occ = occupancy(regs, s);
    const data = {
      capacity: occ.capacity, used: occ.used, freeSeats: occ.freeSeats,
      queue: approvalQueue(regs, code),
      active: occupying(regs, code).sort(function (a, b) { return (parseInt(a['座位'], 10) || 999) - (parseInt(b['座位'], 10) || 999); }),
      changes: changed.map(function (r) { return r['單號'] + ' ' + r['姓名'] + '（' + r['學號'] + '）目前 ' + r['狀態']; }),
      unconfirmed: unconfirmed(mine, today_()),
    };
    if (sendMail_(watcherEmails_(s), mailStatusReport(s, data, siteUrl_() + '#/admin'))) sent++;
  });
  return sent;
}

/** 每月使用確認：今天是使用確認日就寄給使用中的人（每人每期一次）。回傳寄出封數。 */
function sendConfirmations_(today, actor) {
  const period = confirmPeriodToday(today, settings_());
  if (!period) return 0;
  const spaces = spacesByCode_();
  const deadline = addDays(today, settingInt(settings_(), '使用確認回覆天數'));
  let sent = 0;
  confirmTargets(readRows_(regSheet_()), period, today).forEach(function (reg) {
    const code = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
    const r = updateRow_(regSheet_(), findReg_(reg['單號']), { '確認期別': period, '確認期限': deadline, '確認碼': code, '確認結果': '' }, actor);
    if (sendMail_(r.row['Email'], mailConfirmUse(r.row, spaces[reg['空間']] || {}, confirmUrl_(code), deadline))) sent++;
  });
  return sent;
}

/** 遮蔽終止滿保留年限的單，連帶相關的卡機工作、借用物品，並把簽核單掃描檔移到垃圾桶。 */
function maskExpired_(today, actor) {
  const regs = maskTargets(readRows_(regSheet_()), REG_FINAL_STATES, today, settings_());
  const changes = maskTargets(readRows_(changeSheet_()), CHG_FINAL_STATES, today, settings_());
  if (!regs.length && !changes.length) return 0;
  const regIds = regs.map(function (r) { return r['單號']; });
  regs.forEach(function (r) {
    String(r['簽核單'] || '').split(',').filter(Boolean).forEach(function (fid) {
      try { DriveApp.getFileById(fid).setTrashed(true); } catch (e) { /* 已經不在 */ }
    });
  });
  updateRowsWhere_(regSheet_(), function (r) {
    return regIds.indexOf(r['單號']) !== -1 ? Object.assign(maskedChanges(r, REG_MASK_FIELDS), { '簽核單': '' }) : null;
  });
  const chgIds = changes.map(function (c) { return c['單號']; });
  updateRowsWhere_(changeSheet_(), function (c) { return chgIds.indexOf(c['單號']) !== -1 ? maskedChanges(c, CHG_MASK_FIELDS) : null; });
  updateRowsWhere_(taskSheet_(), function (t) {
    return regIds.indexOf(t['登記單號']) !== -1 && t['學號'] !== MASK ? { '卡號': MASK, '學號': MASK, '姓名': MASK } : null;
  });
  updateRowsWhere_(itemSheet_(), function (i) {
    return regIds.indexOf(i['登記單號']) !== -1 && i['學號'] !== MASK ? { '學號': MASK, '姓名': MASK } : null;
  });
  writeLog_(actor, '個資遮蔽', '系統', '', '', { 登記單: regIds.length, 換卡單: chgIds.length, 單號: regIds.concat(chgIds).join(',') },
    '保留期滿', '排程');
  return regIds.length + chgIds.length;
}

/** 每個空間寄一封待辦彙整給負責人（各人只看到自己負責的項目；沒有待辦不寄）。 */
function sendDigests_() {
  let sent = 0;
  const regs = readRows_(regSheet_());
  const tasks = readRows_(taskSheet_());
  const items = readRows_(itemSheet_());
  const changes = readRows_(changeSheet_());
  spaces_().forEach(function (s) {
    const code = s['空間代碼'];
    const mine = regs.filter(function (r) { return r['空間'] === code; });
    const line = function (r) { return r['單號'] + ' ' + r['姓名'] + '（' + r['學號'] + '）'; };
    const regIds = mine.map(function (r) { return r['單號']; });
    const openChanges = changes.filter(function (c) {
      return CHG_FINAL_STATES.indexOf(c['狀態']) === -1 && changeRegIds(c).some(function (id) { return regIds.indexOf(id) !== -1; });
    });
    const groups = [
      { duty: DUTY_APPROVER, sections: [
        { title: '待核可', lines: approvalQueue(regs, code).map(line) },
        { title: '換卡待核可', lines: openChanges.filter(function (c) { return c['狀態'] === CHG_WAIT_APPROVE; }).map(line) },
      ] },
      { duty: [DUTY_APPROVER, DUTY_GATE], sections: [
        { title: '未確認使用（過了回覆期限）', lines: unconfirmed(mine, today_()).map(function (r) { return line(r) + (r['座位'] ? ' 座位 ' + r['座位'] : '') + '（期限 ' + r['確認期限'] + '）'; }) },
      ] },
      { duty: DUTY_GATE, sections: [
        { title: '待讀卡', lines: mine.filter(function (r) { return r['狀態'] === REG_WAIT_READ; }).map(function (r) { return line(r) + '（' + readDeadline(r, settings_()) + ' 前）'; }) },
        { title: '換卡待讀卡', lines: openChanges.filter(function (c) { return c['狀態'] === CHG_WAIT_READ; }).map(line) },
      ] },
      { duty: [DUTY_GATE, DUTY_RECORDER], sections: [
        { title: '卡機工作待處理', lines: sortTasks(tasks.filter(function (t) { return t['空間'] === code && t['狀態'] === TASK_PENDING; }))
          .map(function (t) { return t['類型'] + ' ' + t['卡號'] + ' ' + t['姓名'] + '（建立 ' + String(t['建立時間']).slice(0, 10) + '）'; }) },
      ] },
      { duty: DUTY_ITEMS, sections: [
        { title: '待收回物品', lines: mine.filter(function (r) {
          return [REG_WAIT_DELETE, REG_ENDED, REG_VOID].indexOf(r['狀態']) !== -1 && itemsOfReg(items, r['單號'], true).length;
        }).map(function (r) { return line(r) + '：' + itemsText(itemsOfReg(items, r['單號'], true)); }) },
      ] },
    ];
    // 同一個人負責多項時合併成一封
    const byPerson = {};
    groups.forEach(function (g) {
      dutyEmails_(s, g.duty).forEach(function (e) { byPerson[e] = (byPerson[e] || []).concat(g.sections); });
    });
    Object.keys(byPerson).forEach(function (email) {
      if (sendMail_(email, mailDigest(s['名稱'], byPerson[email], siteUrl_() + '#/'))) sent++;
    });
  });
  return sent;
}
