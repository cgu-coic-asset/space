const test = require('node:test');
const assert = require('node:assert');
const auth = require('./auth.js');
const dates = require('./dates.js');
const space = require('./space.js');
const reg = require('./reg.js');
const task = require('./task.js');
const change = require('./change.js');
const items = require('./items.js');
const migrate = require('./migrate.js');
const mail = require('./mail.js');

const LAB = {
  '空間代碼': 'Lab0306', '名稱': '臨時研究空間 Lab0306', '英文名稱': 'Research Space Lab0306', '開放申請': '是', '人數上限': '3',
  '座位編號': '1-3', '最長使用月數': '', '到期提醒天數': '', '核可人': 'sec@cgu.edu.tw, deputy@cgu.edu.tw',
  '門禁管理人': 'gate@cgu.edu.tw', '錄卡人員': 'worker@gmail.com', '物品登記人': 'office@cgu.edu.tw',
};

// ----- 日期 -----

test('日期：各種寫法轉 yyyy-MM-dd，不存在的日期回空', () => {
  assert.strictEqual(dates.normalizeDate('2027/8/31'), '2027-08-31');
  assert.strictEqual(dates.normalizeDate('2027-02-30'), '');
  assert.strictEqual(dates.normalizeDate('abc'), '');
});

test('日期：起始日加 6 個月減一天，月底對齊', () => {
  assert.strictEqual(dates.addMonthsInclusive('2027-02-01', 6), '2027-07-31');
  assert.strictEqual(dates.addMonthsInclusive('2027-08-31', 6), '2028-02-28');
  assert.strictEqual(dates.addYears('2028-02-29', 9), '2037-02-28');
  assert.strictEqual(dates.daysBetween('2027-01-01', '2027-01-15'), 14);
});

// ----- 權限 -----

test('角色：只有啟用的帳號算數，Email 不分大小寫', () => {
  const accounts = [
    { Email: 'Boss@Gmail.com', 等級: 'Super', 狀態: '啟用' },
    { Email: 'gate@cgu.edu.tw', 等級: 'Staff', 狀態: '啟用' },
    { Email: 'left@cgu.edu.tw', 等級: 'Admin', 狀態: '停用' },
  ];
  assert.strictEqual(auth.resolveRole(' boss@gmail.com ', accounts), auth.ROLE_SUPER);
  assert.strictEqual(auth.resolveRole('gate@cgu.edu.tw', accounts), auth.ROLE_STAFF);
  assert.strictEqual(auth.resolveRole('left@cgu.edu.tw', accounts), auth.ROLE_GUEST);
  assert.strictEqual(auth.resolveRole('', accounts), auth.ROLE_GUEST);
});

test('查詢只給管理角色', () => {
  assert.ok(auth.can(auth.ROLE_STAFF, 'manage.view'));
  assert.ok(!auth.can(auth.ROLE_GUEST, 'manage.view'));
  assert.ok(!auth.can(auth.ROLE_STAFF, 'space.edit'));
});

test('空間負責人：Staff 只能做被指定的工作，Admin 都可以', () => {
  const gate = { email: 'GATE@cgu.edu.tw', role: auth.ROLE_STAFF };
  assert.ok(auth.canDuty(gate, LAB, auth.DUTY_GATE));
  assert.ok(!auth.canDuty(gate, LAB, auth.DUTY_APPROVER));
  assert.ok(auth.canDuty(gate, LAB, [auth.DUTY_APPROVER, auth.DUTY_GATE]));
  assert.ok(auth.canDuty({ email: 'x@y.z', role: auth.ROLE_ADMIN }, LAB, auth.DUTY_APPROVER));
  assert.ok(!auth.canDuty({ email: 'gate@cgu.edu.tw', role: auth.ROLE_GUEST }, LAB, auth.DUTY_GATE));
  assert.deepStrictEqual(auth.myDuties('deputy@cgu.edu.tw', [LAB]), { Lab0306: ['核可人'] });
});

test('Admin 只能管 Staff 帳號', () => {
  assert.ok(auth.canManageLevel(auth.ROLE_ADMIN, 'Staff'));
  assert.ok(!auth.canManageLevel(auth.ROLE_ADMIN, 'Admin'));
  assert.ok(auth.canManageLevel(auth.ROLE_SUPER, 'Super'));
});

// ----- 空間 -----

test('座位清單：範圍、前綴、去重', () => {
  assert.deepStrictEqual(space.parseSeats('1-3, 5、5'), ['1', '2', '3', '5']);
  assert.deepStrictEqual(space.parseSeats('A1-A3\nB1'), ['A1', 'A2', 'A3', 'B1']);
});

test('空間設定：空白用系統預設，各空間可覆寫', () => {
  assert.strictEqual(space.maxMonths(LAB, {}), 6);
  assert.strictEqual(space.remindDays(LAB, { '預設到期提醒天數': '7' }), 7);
  assert.strictEqual(space.maxMonths(Object.assign({}, LAB, { '最長使用月數': '12' }), {}), 12);
});

test('空間設定檢查：人數上限不能多於座位數', () => {
  const errs = space.validateSpace(Object.assign({}, LAB, { '人數上限': '5' }), []);
  assert.ok(errs.some((e) => e.includes('不能多於座位數')));
  assert.deepStrictEqual(space.validateSpace(LAB, []), []);
  assert.ok(space.validateSpace(LAB, ['Lab0306']).some((e) => e.includes('已存在')));
});

test('簽名欄預設三格', () => {
  assert.strictEqual(space.signerList(LAB).length, 3);
  assert.deepStrictEqual(space.signerList({ '簽核欄位': '指導教授、院長' }), ['指導教授', '院長']);
});

// ----- 申請 -----

const goodApp = {
  '姓名': '王小明', '學號': 'm1149028', '系所': '人工智慧學系', '手機': '0912-345-678', 'Email': 'M1149028@cgu.edu.tw',
  '指導教授': '張賢宗', '國籍': 'Taiwan', '身分': '碩士生 Master', '預計起始日': '2027/2/1', '預計結束日': '2027-07-31',
  '研究內容': 'LLM', '同意': true,
};

test('申請：資料整理（學號大寫、日期格式）', () => {
  const v = reg.validateApplication(goodApp, LAB, '2027-01-10', {});
  assert.deepStrictEqual(v.errors, []);
  assert.strictEqual(v.data['學號'], 'M1149028');
  assert.strictEqual(v.data['預計起始日'], '2027-02-01');
});

test('申請：超過最長使用期間、沒勾同意、不開放的空間都擋下', () => {
  const v = reg.validateApplication(Object.assign({}, goodApp, { '預計結束日': '2027-08-01', '同意': false }), LAB, '2027-01-10', {});
  assert.ok(v.errors.some((e) => e.includes('最長 6 個月')));
  assert.ok(v.errors.some((e) => e.includes('同意')));
  const closed = reg.validateApplication(goodApp, Object.assign({}, LAB, { '開放申請': '否' }), '2027-01-10', {});
  assert.ok(closed.errors.some((e) => e.includes('不開放')));
});

test('單號：同一天接續', () => {
  assert.strictEqual(reg.nextId('S', ['S20270110-01', 'S20270110-07', 'S20270109-30'], '2027-01-10'), 'S20270110-08');
  assert.strictEqual(reg.nextId('C', [], '2027-01-10'), 'C20270110-01');
});

test('卡號：8 位；10 位尾數 00 取前 8 位；其他擋下', () => {
  assert.strictEqual(reg.normalizeCard(' 01234567 ').card, '01234567');
  assert.strictEqual(reg.normalizeCard('0123456700').card, '01234567');
  assert.ok(!reg.normalizeCard('1234567').ok);
});

// ----- 核可、名額、座位 -----

function r(id, state, extra) {
  return Object.assign({ '單號': id, '狀態': state, '空間': 'Lab0306', '學號': 'S' + id, '姓名': 'N' + id }, extra || {});
}

test('名額：核可後到刪卡完成前都占名額與座位', () => {
  const regs = [r('1', '使用中', { '座位': '1' }), r('2', '待刪卡', { '座位': '2' }), r('3', '已結束', { '座位': '3' }), r('4', '待核可')];
  const occ = reg.occupancy(regs, LAB);
  assert.strictEqual(occ.used, 2);
  assert.deepStrictEqual(occ.freeSeats, ['3']);
});

test('核可：名額滿、座位被用、超過期間都擋下', () => {
  const full = [r('1', '使用中', { '座位': '1' }), r('2', '待讀卡', { '座位': '2' }), r('3', '待錄卡', { '座位': '3' })];
  const target = r('9', '待核可', { '預計起始日': '2027-02-01', '預計結束日': '2027-07-31' });
  assert.ok(reg.approveCheck(target, LAB, full.concat([target]), { seat: '3' }, {}).errors.some((e) => e.includes('名額已滿')));
  const some = full.slice(0, 1).concat([target]);
  assert.ok(reg.approveCheck(target, LAB, some, { seat: '1' }, {}).errors.some((e) => e.includes('已有人使用')));
  assert.ok(reg.approveCheck(target, LAB, some, { seat: '2', end: '2027-09-01' }, {}).errors.some((e) => e.includes('最長')));
  const ok = reg.approveCheck(target, LAB, some, { seat: '2' }, {});
  assert.deepStrictEqual(ok.errors, []);
  assert.strictEqual(ok.fields['核准結束日'], '2027-07-31');
});

test('核可排序：依簽名表交齊時間', () => {
  const q = reg.approvalQueue([
    r('b', '待核可', { '簽名表交齊時間': '2027-01-05 10:00:00' }),
    r('a', '待核可', { '簽名表交齊時間': '2027-01-03 09:00:00' }),
    r('c', '使用中'),
  ], 'Lab0306');
  assert.deepStrictEqual(q.map((x) => x['單號']), ['a', 'b']);
});

test('卡號衝突：別人占用的卡不能用，同一人別的空間可以', () => {
  const regs = [r('1', '使用中', { '學號': 'A1', '卡號': '11111111', '機上卡號': '11111111' }), r('2', '已結束', { '學號': 'B1', '卡號': '22222222' })];
  assert.strictEqual(reg.cardConflict(regs, [], '11111111', 'Z9')['學號'], 'A1');
  assert.strictEqual(reg.cardConflict(regs, [], '11111111', 'a1'), null);
  assert.strictEqual(reg.cardConflict(regs, [], '22222222', 'Z9'), null);
  assert.strictEqual(reg.cardConflict([], [{ '學號': 'Q', '新卡號': '33333333', '狀態': '待錄卡', '單號': 'C1' }], '33333333', 'Z9')['單號'], 'C1');
});

test('重複申請：同一空間有沒結束的單就不能再申請', () => {
  const regs = [r('1', '使用中', { '學號': 'M1' }), r('2', '已作廢', { '學號': 'M2' })];
  assert.ok(reg.openRegFor(regs, 'm1', 'Lab0306'));
  assert.strictEqual(reg.openRegFor(regs, 'M2', 'Lab0306'), null);
  assert.strictEqual(reg.openRegFor(regs, 'M1', 'Lab0307'), null);
});

// ----- 每日排程、遮蔽 -----

test('每日：逾期未交作廢、到期前提醒一次、過了結束日轉待刪卡', () => {
  const regs = [
    r('1', '待交簽名表', { '簽名表期限': '2027-01-09' }),
    r('2', '使用中', { '核准結束日': '2027-01-20' }),
    r('3', '使用中', { '核准結束日': '2027-01-20', '到期提醒': '2027-01-20' }),
    r('4', '使用中', { '核准結束日': '2027-01-09' }),
    r('5', '使用中', { '核准結束日': '' }),
    r('6', '使用中', { '核准結束日': '2027-03-01' }),
  ];
  const plan = reg.dailyPlan(regs, { Lab0306: LAB }, '2027-01-10', {});
  assert.deepStrictEqual(plan.voids.map((x) => x['單號']), ['1']);
  assert.deepStrictEqual(plan.reminds.map((x) => x['單號']), ['2']);
  assert.deepStrictEqual(plan.expires.map((x) => x['單號']), ['4']);
});

test('個資保留：終止滿 9 年才遮蔽', () => {
  const rows = [
    r('1', '已結束', { '終止時間': '2018-01-10 10:00:00' }),
    r('2', '已結束', { '終止時間': '2018-01-11 10:00:00' }),
    r('3', '使用中', { '終止時間': '' }),
    r('4', '已結束', { '終止時間': '2010-01-01', '已遮蔽': '是' }),
  ];
  assert.deepStrictEqual(reg.maskTargets(rows, reg.REG_FINAL_STATES, '2027-01-10', {}).map((x) => x['單號']), ['1']);
  const ch = reg.maskedChanges({ '姓名': '王', '卡號': '1', 'Email': '' }, reg.REG_MASK_FIELDS);
  assert.deepStrictEqual(ch, { '已遮蔽': '是', '姓名': reg.MASK, '卡號': reg.MASK });
});

test('申請人查詢：卡號只露後 4 碼', () => {
  const v = reg.regForApplicant(r('1', '使用中', { '卡號': '01234567', '機上卡號': '01234567' }));
  assert.strictEqual(v['卡號'], '****4567');
  assert.strictEqual(v['機上卡號'], undefined);
});

// ----- 卡機工作 -----

test('卡機工作：待處理在前、刪除卡號優先', () => {
  const list = task.sortTasks([
    { '工作編號': 'T1', '類型': '新增卡號', '狀態': '待處理', '建立時間': '1' },
    { '工作編號': 'T2', '類型': '刪除卡號', '狀態': '已完成', '建立時間': '0', '完成時間': '2' },
    { '工作編號': 'T3', '類型': '刪除卡號', '狀態': '待處理', '建立時間': '3' },
  ]);
  assert.deepStrictEqual(list.map((t) => t['工作編號']), ['T3', 'T1', 'T2']);
  assert.strictEqual(task.nextTaskId(['T00009', 'X']), 'T00010');
});

test('結束：卡機上有卡就產生刪卡工作；還沒錄卡的取消新增並作廢', () => {
  const active = r('1', '使用中', { '機上卡號': '11111111' });
  const p1 = task.endPlan(active, []);
  assert.deepStrictEqual(p1, { cancelTaskIds: [], deleteCards: ['11111111'], state: '待刪卡' });
  const recording = r('2', '待錄卡', { '卡號': '22222222' });
  const p2 = task.endPlan(recording, [{ '工作編號': 'T1', '登記單號': '2', '類型': '新增卡號', '狀態': '待處理', '卡號': '22222222' }]);
  assert.deepStrictEqual(p2, { cancelTaskIds: ['T1'], deleteCards: [], state: '已作廢' });
  // 換卡時舊卡已在刪，不重複產生
  const p3 = task.endPlan(active, [{ '工作編號': 'T2', '登記單號': '1', '類型': '刪除卡號', '狀態': '待處理', '卡號': '11111111' }]);
  assert.deepStrictEqual(p3.deleteCards, []);
  assert.strictEqual(p3.state, '待刪卡');
});

test('工作完成：新增卡號開通、刪完最後一張卡才結束', () => {
  const rec = r('1', '待錄卡');
  const add = { '類型': '新增卡號', '卡號': '11111111', '來源單號': '1', '登記單號': '1' };
  const a = task.afterTaskDone(rec, add, [], 'now');
  assert.ok(a.opened);
  assert.strictEqual(a.changes['機上卡號'], '11111111');
  const ending = r('1', '待刪卡', { '機上卡號': '11111111,22222222' });
  const del = { '類型': '刪除卡號', '卡號': '11111111', '登記單號': '1' };
  const d1 = task.afterTaskDone(ending, del, [{ '登記單號': '1', '狀態': '待處理' }], 'now');
  assert.ok(!d1.ended);
  const d2 = task.afterTaskDone(r('1', '待刪卡', { '機上卡號': '22222222' }), Object.assign({}, del, { '卡號': '22222222' }), [], 'now');
  assert.ok(d2.ended);
  assert.strictEqual(d2.changes['狀態'], '已結束');
});

// ----- 換卡 -----

test('換卡申請：學號＋手機要對得上使用中的登記', () => {
  const regs = [r('1', '使用中', { '學號': 'M1', '手機': '0912345678', '卡號': '11111111' }), r('2', '使用中', { '學號': 'M1', '手機': '0912345678', '空間': 'Lab0307' })];
  const ok = change.validateChangeRequest({ '學號': 'm1', '手機': '0912-345-678', '原因': '遺失 Lost' }, regs, [], false);
  assert.deepStrictEqual(ok.errors, []);
  assert.strictEqual(ok.data['登記單號'], '1,2');
  assert.strictEqual(ok.data['舊卡號'], '11111111');
  const bad = change.validateChangeRequest({ '學號': 'M1', '手機': '0900000000', '原因': '遺失 Lost' }, regs, [], false);
  assert.ok(bad.errors.some((e) => e.includes('找不到')));
  const staff = change.validateChangeRequest({ '學號': 'M1', '原因': '毀損 Damaged' }, regs, [], true);
  assert.deepStrictEqual(staff.errors, []);
  const dup = change.validateChangeRequest({ '學號': 'M1', '原因': '遺失 Lost' }, regs, [{ '學號': 'M1', '狀態': '待核可', '單號': 'C1' }], true);
  assert.ok(dup.errors.some((e) => e.includes('處理中')));
});

test('換卡結案：工作都處理完才結案；新增都被取消算已取消', () => {
  const chg = { '單號': 'C1', '狀態': '待錄卡' };
  assert.strictEqual(change.changeOutcome(chg, [{ '來源單號': 'C1', '類型': '新增卡號', '狀態': '待處理' }]), '');
  assert.strictEqual(change.changeOutcome(chg, [{ '來源單號': 'C1', '類型': '新增卡號', '狀態': '已完成' }, { '來源單號': 'C1', '類型': '刪除卡號', '狀態': '已完成' }]), '已完成');
  assert.strictEqual(change.changeOutcome(chg, [{ '來源單號': 'C1', '類型': '新增卡號', '狀態': '已取消' }]), '已取消');
});

// ----- 物品 -----

test('物品：編號格式、同一件不能借兩人', () => {
  assert.strictEqual(items.normalizeItemCode(' 3f-l056 ').code, '3F-L056');
  assert.ok(!items.normalizeItemCode('3F L056').ok);
  const list = [{ '類別': 'CHAIR', '編號': '152', '狀態': '借用中', '登記單號': 'S1' }, { '類別': 'CHAIR', '編號': '153', '狀態': '已歸還', '登記單號': 'S1' }];
  assert.ok(items.itemConflict(list, 'CHAIR', '152'));
  assert.strictEqual(items.itemConflict(list, 'CHAIR', '153'), null);
  assert.strictEqual(items.itemsText(items.itemsOfReg(list, 'S1', true)), 'CHAIR 152');
});

// ----- 舊表複製 -----

test('舊表：只複製座位 1～24、沒有刪除線的列', () => {
  const header = migrate.LEGACY_HEADERS;
  const row = (seat, id, card, extra) => [seat, id, 'N' + id, '張賢宗', card, 'Accepted', '', id + '@cgu.edu.tw', 'TW', '碩士', '115-1', (extra || {}).note || '', (extra || {}).desk || '', (extra || {}).chair || '', (extra || {}).locker || ''];
  const values = [header,
    row(1, 'm1', 1234567, { chair: 152, locker: '3F-L056', note: '延長線269' }),
    row('2', 'M2', '0123456700'),
    row(3, 'M3', '33333333'),
    row('Z', 'M4', '44444444'),
    row(25, 'M5', '55555555'),
    row(1, 'M6', '66666666'),
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ];
  const struck = values.map((v, i) => v.map(() => i === 3));
  const res = migrate.mapLegacyRows(values, struck, space.parseSeats('1-24'));
  assert.strictEqual(res.error, '');
  const inc = res.rows.filter((x) => x.include);
  assert.deepStrictEqual(inc.map((x) => x.data['學號']), ['M1', 'M2']);
  assert.strictEqual(inc[0].data['卡號'], '01234567');
  assert.strictEqual(inc[1].data['卡號'], '01234567');
  assert.deepStrictEqual(inc[0].items.map((i) => i['類別'] + ':' + i['編號']), ['CHAIR:152', 'LOCKER:3F-L056', 'EXT:269']);
  const reasons = res.rows.filter((x) => !x.include).map((x) => x.reason);
  assert.deepStrictEqual(reasons, ['有刪除線', '座位不是 1～24 的編號', '座位不是 1～24 的編號', '座位 1 重複（第 2 列已複製）']);
});

test('舊表：標題列不對就停下', () => {
  const res = migrate.mapLegacyRows([['Seat', 'ID']], [], ['1']);
  assert.ok(res.error.includes('標題列'));
});

// ----- 信件 -----

test('寄給申請人的信中英並呈，附聯絡方式', () => {
  const sp = Object.assign({}, LAB, { '聯絡信箱': 'office@cgu.edu.tw', '報到說明': '週一至週五 9-17 到 3 樓辦公室' });
  const m = mail.mailApproved(Object.assign(r('S1', '待讀卡'), { '姓名': '王小明', '核准起始日': '2027-02-01', '核准結束日': '2027-07-31', '座位': '5' }), sp);
  assert.ok(m.subject.includes('已核可') && m.subject.includes('approved'));
  assert.ok(m.body.includes('座位 5') && m.body.includes('seat 5'));
  assert.ok(m.body.includes('週一至週五') && m.body.includes('office@cgu.edu.tw'));
  assert.strictEqual(mail.mailDigest('Lab0306', [{ title: 'x', lines: [] }], ''), null);
  const t = mail.mailTasks([{ '類型': '刪除卡號', '卡號': '1', '姓名': 'a', '學號': 'b' }], LAB, 'u');
  assert.ok(t.subject.includes('請優先'));
});
