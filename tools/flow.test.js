/**
 * 完整流程測試：在 Apps Script 模擬器（tools/gas-sim.js）上跑後端，像前端一樣呼叫 API。
 */
const test = require('node:test');
const assert = require('node:assert');
const { createSim } = require('./gas-sim.js');

const SUPER = 'ericckfeng@gmail.com';
const SEC = 'sec@cgu.edu.tw';
const GATE = 'gate@cgu.edu.tw';
const WORKER = 'worker@gmail.com';
const OFFICE = 'office@cgu.edu.tw';
const OTHER = 'other@cgu.edu.tw';

function ok(res) {
  if (!res.ok) assert.fail(res.error.code + '：' + res.error.message);
  return res.data;
}
function err(res, pattern) {
  assert.ok(!res.ok, '應該失敗卻成功');
  if (pattern) assert.match(res.error.message, pattern);
  return res.error;
}

/** 建好帳號與 Lab0306 負責人的模擬器。 */
function ready(opts) {
  const sim = createSim({ quiet: true });
  [[SEC, 'Admin'], [GATE, 'Staff'], [WORKER, 'Staff'], [OFFICE, 'Staff'], [OTHER, 'Staff']].forEach(([e, l]) => {
    ok(sim.call('admin.save', { Email: e, 等級: l, 狀態: '啟用' }, SUPER));
  });
  const space = sim.rows('SYSTEM', '空間').find((s) => s['空間代碼'] === 'Lab0306');
  ok(sim.call('space.save', { space: Object.assign({}, space, {
    '核可人': SEC, '門禁管理人': GATE, '錄卡人員': WORKER, '物品登記人': OFFICE, '聯絡信箱': 'coic@cgu.edu.tw',
    '人數上限': (opts && opts.capacity) || '24',
  }) }, SUPER));
  sim.today = sim.run('today_()');
  sim.mails.length = 0;
  return sim;
}

function apply(sim, sid, extra) {
  return sim.call('reg.apply', Object.assign({
    '空間': 'Lab0306', '姓名': '學生' + sid, '學號': sid, '系所': '人工智慧學系', '手機': '09' + sid.replace(/\D/g, '').padStart(8, '1').slice(-8),
    'Email': sid + '@cgu.edu.tw', '指導教授': '張賢宗', '國籍': 'Taiwan', '身分': '碩士生 Master',
    '預計起始日': sim.today, '預計結束日': sim.run(`addMonthsInclusive('${sim.today}', 6)`), '研究內容': 'LLM 研究',
    '同意': true, _meta: { hp: '', elapsed: 30 },
  }, extra || {}));
}

/** 申請到開通的完整步驟，回傳單號。 */
function activate(sim, sid, seat, card) {
  const id = ok(apply(sim, sid)).reg['單號'];
  ok(sim.call('reg.uploadScan', { id, mime: 'application/pdf', name: 'a.pdf', data: Buffer.from('%PDF').toString('base64') }, SEC));
  ok(sim.call('reg.signed', { id }, SEC));
  ok(sim.call('reg.approve', { id, seat }, SEC));
  ok(sim.call('reg.readCard', { id, card, identityChecked: true }, GATE));
  const task = ok(sim.call('task.list', { space: 'Lab0306' }, WORKER)).rows.find((t) => t['登記單號'] === id);
  ok(doneTask(sim, task['工作編號'], WORKER));
  return id;
}

/** 錄卡人員按完成：要再輸入一次在卡機上打的內碼（這裡用工作上的卡號）。 */
function doneTask(sim, id, email, typed) {
  const t = sim.rows('DATA', '卡機工作').find((x) => x['工作編號'] === id);
  return sim.call('task.done', { id, confirmCard: typed === undefined ? t['卡號'] : typed }, email);
}

const mailTo = (sim, email) => sim.mails.filter((m) => m.to.split(',').indexOf(email) !== -1);

test('新申請：從送出到開通、登記物品、到期刪卡結束', () => {
  const sim = ready();
  const res = ok(apply(sim, 'M1149028'));
  const id = res.reg['單號'];
  assert.match(id, /^S\d{8}-01$/);
  assert.strictEqual(res.reg['狀態'], '待交簽名表');
  const first = mailTo(sim, 'm1149028@cgu.edu.tw')[0];
  assert.ok(first.body.includes('下一步') && !first.body.includes('Next step'), '依申請時的語言（中文）寄信');
  assert.ok(mailTo(sim, SEC).length === 1, '核可人收到新申請通知');

  // 沒上傳掃描檔不能勾已交齊
  err(sim.call('reg.signed', { id }, SEC), /請先上傳/);
  ok(sim.call('reg.uploadScan', { id, mime: 'application/pdf', name: 'a.pdf', data: Buffer.from('%PDF-1.4').toString('base64') }, SEC));
  ok(sim.call('reg.signed', { id }, SEC));
  const got = ok(sim.call('reg.get', { id }, SEC));
  assert.strictEqual(got.reg['狀態'], '待核可');
  assert.strictEqual(got.queuePosition, 1);
  assert.strictEqual(got.occupancy.freeSeats.length, 24);
  // 掃描檔讀得回來
  const fileId = got.reg['簽核單'];
  assert.strictEqual(Buffer.from(ok(sim.call('reg.scan', { id, fileId }, GATE)).data, 'base64').toString(), '%PDF-1.4');

  sim.mails.length = 0;
  ok(sim.call('reg.approve', { id, seat: '5' }, SEC));
  assert.ok(mailTo(sim, 'm1149028@cgu.edu.tw')[0].body.includes('座位 5'));
  assert.ok(mailTo(sim, GATE).length === 1, '門禁管理人收到待讀卡');

  err(sim.call('reg.readCard', { id, card: '12345678' }, GATE), /核對學生證/);
  err(sim.call('reg.readCard', { id, card: '1234', identityChecked: true }, GATE), /8 位/);
  sim.mails.length = 0;
  ok(sim.call('reg.readCard', { id, card: '0123456700', identityChecked: true }, GATE));
  assert.ok(mailTo(sim, WORKER)[0].subject.includes('卡機工作'), '錄卡人員收到卡機工作');
  const tasks = ok(sim.call('task.list', { space: 'Lab0306' }, WORKER)).rows;
  assert.strictEqual(tasks.length, 1);
  assert.strictEqual(tasks[0]['卡號'], '01234567');
  assert.strictEqual(tasks[0]['類型'], '新增卡號');

  sim.mails.length = 0;
  ok(doneTask(sim, tasks[0]['工作編號'], WORKER));
  let reg = ok(sim.call('reg.get', { id }, SEC)).reg;
  assert.strictEqual(reg['狀態'], '使用中');
  assert.strictEqual(reg['機上卡號'], '01234567');
  assert.ok(mailTo(sim, 'm1149028@cgu.edu.tw')[0].subject.includes('已開通'));
  assert.ok(mailTo(sim, OFFICE).length === 1, '物品登記人收到待登記');

  ok(sim.call('item.add', { regId: id, category: 'chair', code: '152' }, OFFICE));
  ok(sim.call('item.add', { regId: id, category: 'LOCKER', code: '3f-l056' }, OFFICE));
  err(sim.call('item.add', { regId: id, category: 'CHAIR', code: '152' }, OFFICE), /目前借給/);
  err(sim.call('item.add', { regId: id, category: 'CHAIR', code: '153' }, GATE), /不是/);

  // 查詢：卡號、物品編號都查得到這個人
  assert.strictEqual(ok(sim.call('search', { q: '01234567' }, OTHER)).people[0]['學號'], 'M1149028');
  assert.strictEqual(ok(sim.call('search', { q: '3F-L056' }, OTHER)).people[0].items.length, 2);
  err(sim.call('search', { q: 'M114' }), /登入/);

  // 總覽
  const ov = ok(sim.call('overview', { space: 'Lab0306' }, OTHER));
  assert.strictEqual(ov.rows[0]['借用物品'], 'CHAIR 152、LOCKER 3F-L056');

  // 到期：結束日的次日排程轉待刪卡
  const end = reg['核准結束日'];
  sim.mails.length = 0;
  const report = JSON.parse(sim.run(`JSON.stringify(runDaily_(addDays('${end}', 1)))`));
  assert.strictEqual(report.expired, 1);
  reg = ok(sim.call('reg.get', { id }, SEC)).reg;
  assert.strictEqual(reg['狀態'], '待刪卡');
  assert.ok(mailTo(sim, OFFICE).some((m) => m.body.includes('CHAIR 152')), '物品登記人收到待收回');
  const del = ok(sim.call('task.list', { space: 'Lab0306' }, GATE)).rows[0];
  assert.strictEqual(del['類型'], '刪除卡號');
  sim.mails.length = 0;
  ok(doneTask(sim, del['工作編號'], GATE));
  reg = ok(sim.call('reg.get', { id }, SEC)).reg;
  assert.strictEqual(reg['狀態'], '已結束');
  assert.strictEqual(reg['機上卡號'], '');
  assert.ok(mailTo(sim, 'm1149028@cgu.edu.tw')[0].subject.includes('已停用'));

  // LOG 有記錄
  const log = ok(sim.call('log.list', { q: id }, SUPER)).rows.map((r) => r['動作']);
  ['新申請', '簽名表已交齊', '核可', '讀卡', '結束登記'].forEach((a) => assert.ok(log.indexOf(a) !== -1, '缺 LOG：' + a));
});

test('權限：未指定的承辦不能核可、讀卡；訪客不能查詢', () => {
  const sim = ready();
  const id = ok(apply(sim, 'M1000001')).reg['單號'];
  err(sim.call('reg.uploadScan', { id, mime: 'application/pdf', data: 'JVBERg==' }, OTHER), /不是 Lab0306 的核可人/);
  err(sim.call('dashboard', {}), /登入/);
  err(sim.call('reg.get', { id }, 'stranger@gmail.com'), /權限/);
  err(sim.call('reg.cancel', { id, reason: 'x' }, GATE), /權限/);
  err(sim.call('admin.save', { Email: 'x@y.z', 等級: 'Admin' }, SEC), /不能設定/);
  ok(sim.call('admin.save', { Email: 'x@y.z', 等級: 'Staff' }, SEC));
  // 首頁只列自己負責的待辦
  const dash = ok(sim.call('dashboard', {}, GATE)).spaces.find((s) => s.code === 'Lab0306');
  assert.deepStrictEqual(dash.duties, ['門禁管理人']);
  assert.strictEqual(dash.todo.waitForm.length, 0);
  const dashSec = ok(sim.call('dashboard', {}, SEC)).spaces.find((s) => s.code === 'Lab0306');
  assert.strictEqual(dashSec.todo.waitForm.length, 1);
});

test('申請檢查：不開放的空間、重複申請、機器人', () => {
  const sim = ready();
  err(apply(sim, 'M1000001', { '空間': 'Lab0307' }), /不開放/);
  ok(apply(sim, 'M1000001'));
  err(apply(sim, 'M1000001'), /處理中的申請/);
  err(apply(sim, 'M1000002', { _meta: { hp: 'x', elapsed: 30 } }), /無法送出/);
  err(apply(sim, 'M1000003', { _meta: { hp: '', elapsed: 2 } }), /再按一次/);
  // 查詢：單號＋手機
  const reg = sim.rows('DATA', '登記單')[0];
  const found = ok(sim.call('lookup', { id: reg['單號'], contact: reg['手機'] }));
  assert.strictEqual(found.reg['狀態英文'], 'Awaiting signed form');
  assert.ok(found.space.signers.length === 3);
  err(sim.call('lookup', { id: reg['單號'], contact: '0900000000' }), /找不到/);
});

test('名額與座位：滿了不能核可，座位不能重複', () => {
  const sim = ready({ capacity: '2' });
  activate(sim, 'M1000001', '1', '11111111');
  const id2 = ok(apply(sim, 'M1000002')).reg['單號'];
  ok(sim.call('reg.uploadScan', { id: id2, mime: 'image/png', data: 'iVBORw==' }, SEC));
  ok(sim.call('reg.signed', { id: id2 }, SEC));
  err(sim.call('reg.approve', { id: id2, seat: '1' }, SEC), /已有人使用/);
  ok(sim.call('reg.approve', { id: id2, seat: '2' }, SEC));
  const id3 = ok(apply(sim, 'M1000003')).reg['單號'];
  ok(sim.call('reg.uploadScan', { id: id3, mime: 'image/png', data: 'iVBORw==' }, SEC));
  ok(sim.call('reg.signed', { id: id3 }, SEC));
  err(sim.call('reg.approve', { id: id3, seat: '3' }, SEC), /名額已滿/);
  // 卡號不能和別人重複
  err(sim.call('reg.readCard', { id: id2, card: '11111111', identityChecked: true }, GATE), /目前登記在/);
});

test('換卡：送出就刪舊卡，核可後讀新卡、錄卡，結案換掉卡號', () => {
  const sim = ready();
  const id = activate(sim, 'M1000001', '3', '11111111');
  const reg = sim.rows('DATA', '登記單')[0];
  sim.mails.length = 0;
  err(sim.call('change.apply', { '學號': 'M1000001', '手機': '0900000000', '原因': '遺失 Lost', _meta: { elapsed: 30 } }), /找不到/);
  const chgId = ok(sim.call('change.apply', { '學號': 'm1000001', '手機': reg['手機'], '原因': '遺失 Lost', _meta: { elapsed: 30 } })).change['單號'];
  assert.match(chgId, /^C/);
  let tasks = ok(sim.call('task.list', {}, WORKER)).rows;
  assert.strictEqual(tasks.length, 1);
  assert.strictEqual(tasks[0]['類型'], '刪除卡號');
  assert.strictEqual(tasks[0]['卡號'], '11111111');
  assert.ok(mailTo(sim, WORKER)[0].subject.includes('請優先'));
  assert.ok(mailTo(sim, SEC).some((m) => m.subject.includes('換卡待核可')));
  assert.ok(mailTo(sim, reg['Email'].toLowerCase()).length === 1);
  err(sim.call('change.apply', { '學號': 'M1000001', '原因': '遺失 Lost' }, GATE), /處理中的換卡單/);

  // 舊卡先刪掉（不必等核可）
  ok(doneTask(sim, tasks[0]['工作編號'], WORKER));
  assert.strictEqual(sim.rows('DATA', '登記單')[0]['機上卡號'], '');
  assert.strictEqual(sim.rows('DATA', '登記單')[0]['狀態'], '使用中');

  ok(sim.call('change.approve', { id: chgId }, SEC));
  err(sim.call('change.readCard', { id: chgId, card: '11111111', identityChecked: true }, GATE), /相同/);
  ok(sim.call('change.readCard', { id: chgId, card: '22222222', identityChecked: true }, GATE));
  tasks = ok(sim.call('task.list', {}, WORKER)).rows;
  assert.strictEqual(tasks.length, 1);
  assert.strictEqual(tasks[0]['類型'], '新增卡號');
  sim.mails.length = 0;
  ok(doneTask(sim, tasks[0]['工作編號'], WORKER));
  const chg = ok(sim.call('change.get', { id: chgId }, SEC)).change;
  assert.strictEqual(chg['狀態'], '已完成');
  const after = sim.rows('DATA', '登記單')[0];
  assert.strictEqual(after['卡號'], '22222222');
  assert.strictEqual(after['機上卡號'], '22222222');
  assert.ok(mailTo(sim, reg['Email'].toLowerCase())[0].subject.includes('新卡'));
  assert.strictEqual(id, after['單號']);
});

test('換卡被退件：舊卡維持停用，不會自動加回', () => {
  const sim = ready();
  activate(sim, 'M1000001', '3', '11111111');
  const chgId = ok(sim.call('change.apply', { '學號': 'M1000001', '原因': '毀損 Damaged' }, GATE)).change['單號'];
  ok(sim.call('change.reject', { id: chgId, reason: '誤報' }, SEC));
  const tasks = sim.rows('DATA', '卡機工作').filter((t) => t['狀態'] === '待處理');
  assert.strictEqual(tasks.length, 1);
  assert.strictEqual(tasks[0]['類型'], '刪除卡號');
});

test('取消：待錄卡的單取消會一併取消新增卡號工作並作廢', () => {
  const sim = ready();
  const id = ok(apply(sim, 'M1000001')).reg['單號'];
  ok(sim.call('reg.uploadScan', { id, mime: 'image/png', data: 'iVBORw==' }, SEC));
  ok(sim.call('reg.signed', { id }, SEC));
  ok(sim.call('reg.approve', { id, seat: '1' }, SEC));
  ok(sim.call('reg.readCard', { id, card: '11111111', identityChecked: true }, GATE));
  ok(sim.call('reg.cancel', { id, reason: '學生放棄' }, SEC));
  assert.strictEqual(sim.rows('DATA', '登記單')[0]['狀態'], '已作廢');
  assert.strictEqual(sim.rows('DATA', '卡機工作')[0]['狀態'], '已取消');
});

test('提前結束：使用中轉待刪卡；改結束日不能超過最長期間', () => {
  const sim = ready();
  const id = activate(sim, 'M1000001', '3', '11111111');
  err(sim.call('reg.setEnd', { id, end: sim.run(`addMonthsInclusive('${sim.today}', 7)`) }, SEC), /最長 6 個月/);
  ok(sim.call('reg.setEnd', { id, end: sim.run(`addDays('${sim.today}', 30)`) }, SEC));
  err(sim.call('reg.end', { id, reason: '畢業' }, WORKER), /不是/);
  ok(sim.call('reg.end', { id, reason: '畢業' }, GATE));
  assert.strictEqual(sim.rows('DATA', '登記單')[0]['狀態'], '待刪卡');
});

test('每日排程：逾期未交作廢、到期前提醒一次、9 年後遮蔽個資', () => {
  const sim = ready();
  const id1 = ok(apply(sim, 'M1000001')).reg['單號'];
  const id2 = activate(sim, 'M1000002', '2', '22222222');
  const end = sim.rows('DATA', '登記單').find((r) => r['單號'] === id2)['核准結束日'];
  sim.mails.length = 0;
  // 簽名表期限（14 天）過後
  let report = JSON.parse(sim.run(`JSON.stringify(runDaily_(addDays('${sim.today}', 15)))`));
  assert.strictEqual(report.voided, 1);
  assert.strictEqual(sim.rows('DATA', '登記單').find((r) => r['單號'] === id1)['狀態'], '已作廢');
  // 結束日前 14 天提醒，只寄一次
  report = JSON.parse(sim.run(`JSON.stringify(runDaily_(addDays('${end}', -10)))`));
  assert.strictEqual(report.reminded, 1);
  report = JSON.parse(sim.run(`JSON.stringify(runDaily_(addDays('${end}', -9)))`));
  assert.strictEqual(report.reminded, 0);
  // 9 年後遮蔽作廢的那張
  const id3 = ok(apply(sim, 'M1000003')).reg['單號'];
  ok(sim.call('reg.uploadScan', { id: id3, mime: 'image/png', data: 'iVBORw==' }, SEC));
  ok(sim.call('reg.signed', { id: id3 }, SEC));
  sim.mails.length = 0;
  sim.patch('DATA', '登記單', '單號', id1, { '終止時間': '2015-01-01 10:00:00' });
  report = JSON.parse(sim.run(`JSON.stringify(runDaily_('${sim.today}'))`));
  assert.strictEqual(report.masked, 1);
  const masked = sim.rows('DATA', '登記單').find((r) => r['單號'] === id1);
  assert.strictEqual(masked['姓名'], '（已遮蔽）');
  assert.strictEqual(masked['已遮蔽'], '是');
  assert.strictEqual(masked['空間'], 'Lab0306');
  assert.strictEqual(report.digests, 1, '有待辦就寄彙整（只寄給有待辦的核可人）');
  assert.ok(mailTo(sim, SEC).some((m) => m.subject.includes('待辦彙整') && m.body.includes(id3)));
});

test('舊表複製：先預覽，只複製座位 1～24 沒刪除線的，重跑不重複', () => {
  const sim = ready();
  const H = ['Seat No', 'ID', 'Name', 'Advisor', 'CARD ID Number', 'RSVP status', 'Notes', '學生email', '國籍', '身分', '入學', '備註', '桌子', '椅子', 'Locker'];
  const id = sim.legacySheet('Lab0306', [H,
    [1, 'M1149028', '王小明', '張賢宗', 1234567, 'Accepted', '', 'M1149028@cgu.edu.tw', 'TW', '碩士', '115-1', '延長線269', 328, 152, '3F-L056'],
    [2, 'M1149029', '李小華', '張賢宗', 22222222, 'Accepted', '', '', 'TW', '碩士', '', '', '', '', ''],
    [3, 'M1149030', '陳離開', '張賢宗', 33333333, 'Accepted', '', '', 'TW', '碩士', '', '', '', '', ''],
    ['Z', 'ADMIN', '管理員', '', 44444444, '', '管理員', '', '', '', '', '', '', '', ''],
  ], [4]);
  sim.run(`setLegacySheetId('${id}')`);
  err(sim.call('migrate.preview', { space: 'Lab0306' }, SEC), /權限/);
  const pre = ok(sim.call('migrate.preview', { space: 'Lab0306' }, SUPER));
  assert.strictEqual(pre.include, 2);
  assert.deepStrictEqual(pre.rows.filter((x) => !x.include).map((x) => x.reason), ['有刪除線', '座位不是 1～24 的編號']);
  assert.strictEqual(sim.rows('DATA', '登記單').length, 0, '預覽不寫入');
  const res = ok(sim.call('migrate.commit', { space: 'Lab0306' }, SUPER));
  assert.strictEqual(res.created, 2);
  assert.strictEqual(res.items, 4);
  const regs = sim.rows('DATA', '登記單');
  assert.strictEqual(regs[0]['狀態'], '使用中');
  assert.strictEqual(regs[0]['卡號'], '01234567');
  assert.match(regs[0]['單號'], /^M/);
  assert.strictEqual(ok(sim.call('migrate.commit', { space: 'Lab0306' }, SUPER)).created, 0, '重跑不重複');
  assert.strictEqual(ok(sim.call('migrate.preview', { space: 'Lab0306' }, SUPER)).already, 2);
  // 複製來的沒有結束日，不會自動到期；補結束日要填起訖
  const report = JSON.parse(sim.run(`JSON.stringify(runDaily_(addDays('${sim.today}', 400)))`));
  assert.strictEqual(report.expired, 0);
  ok(sim.call('reg.setEnd', { id: regs[0]['單號'], end: sim.run(`addDays('${sim.today}', 60)`) }, SEC));
  // 舊表沒有被改
  assert.strictEqual(sim.files[id]._sheets.find((s) => s._name === 'Lab0306')._data[1][1], 'M1149028');
});

test('空間設定：新增空間、人數上限不能多於座位數、Staff 不能改', () => {
  const sim = ready();
  err(sim.call('space.save', { isNew: true, space: { '空間代碼': 'Lab0501', '名稱': '五樓', '開放申請': '是', '人數上限': '5', '座位編號': '1-3' } }, SUPER), /不能多於座位數/);
  ok(sim.call('space.save', { isNew: true, space: { '空間代碼': 'Lab0501', '名稱': '五樓', '開放申請': '是', '人數上限': '3', '座位編號': '1-3', '最長使用月數': '12' } }, SEC));
  err(sim.call('space.save', { isNew: false, space: { '空間代碼': 'Lab0501', '名稱': 'x', '開放申請': '是', '人數上限': '1' } }, GATE), /權限/);
  const pub = ok(sim.call('public.init', {})).spaces.find((s) => s.code === 'Lab0501');
  assert.strictEqual(pub.maxMonths, 12);
  assert.strictEqual(pub.signers.length, 3);
});

test('語言：選英文的申請人收到英文信，簽名表照樣中英', () => {
  const sim = ready();
  const id = ok(apply(sim, 'M1000001', { '語言': 'en' })).reg['單號'];
  const m = mailTo(sim, 'm1000001@cgu.edu.tw')[0];
  assert.ok(m.subject.includes('Application received') && !m.subject.includes('已收到'));
  assert.ok(m.body.includes('Next step') && !m.body.includes('下一步'));
  assert.strictEqual(sim.rows('DATA', '登記單').find((r) => r['單號'] === id)['語言'], 'en');
});

/** 送出並交齊簽名表（進候補）。 */
function queued(sim, sid) {
  const id = ok(apply(sim, sid)).reg['單號'];
  ok(sim.call('reg.uploadScan', { id, mime: 'image/png', data: 'iVBORw==' }, SEC));
  ok(sim.call('reg.signed', { id }, SEC));
  return id;
}

test('候補：滿員時申請人只知道「滿員候補中」，不知道名次', () => {
  const sim = ready({ capacity: '1' });
  activate(sim, 'M1000001', '1', '11111111');
  sim.mails.length = 0;
  const id = queued(sim, 'M1000002');
  const m = mailTo(sim, 'm1000002@cgu.edu.tw').find((x) => x.subject.includes('簽名表已收到'));
  assert.ok(m.subject.includes('滿員候補'), m.subject);
  assert.ok(!/第\s*\d+\s*位/.test(m.body), '信裡不給名次');
  const reg = sim.rows('DATA', '登記單').find((r) => r['單號'] === id);
  const found = ok(sim.call('lookup', { id, contact: reg['手機'] }));
  assert.strictEqual(found.reg['候補'], 'full');
  assert.ok(!('排序' in found.reg), '查詢結果沒有排序');
  // 管理者收到進入候補通知（錄卡、物品登記人不收）
  assert.ok(mailTo(sim, GATE).some((x) => x.subject.includes('進入候補')), JSON.stringify(sim.mails.map((x) => x.to + ' ' + x.subject)));
  assert.ok(!mailTo(sim, WORKER).length && !mailTo(sim, OFFICE).length);
  assert.ok(mailTo(sim, SUPER).some((x) => x.subject.includes('進入候補')));
});

test('候補排序：依序核可；調整排序要填原因、通知管理者、不通知申請人', () => {
  const sim = ready({ capacity: '5' });
  const a = queued(sim, 'M1000001');
  const b = queued(sim, 'M1000002');
  const c = queued(sim, 'M1000003');
  err(sim.call('reg.approve', { id: c, seat: '1' }, SEC), /請依候補排序核可/);
  err(sim.call('reg.move', { id: c, to: 1 }, SEC), /原因/);
  err(sim.call('reg.move', { id: c, to: 1, reason: '臨時人員' }, GATE), /不是/);
  sim.mails.length = 0;
  const res = ok(sim.call('reg.move', { id: c, to: 1, reason: '臨時人員，計畫急需' }, SEC));
  assert.deepStrictEqual(res.order, [c, a, b]);
  const notice = mailTo(sim, GATE).find((m) => m.subject.includes('候補排序調整'));
  assert.ok(notice && notice.body.includes('臨時人員') && notice.body.includes('1. ' + c));
  assert.ok(!mailTo(sim, 'm1000003@cgu.edu.tw').length && !mailTo(sim, 'm1000001@cgu.edu.tw').length, '不通知申請人');
  assert.strictEqual(sim.rows('DATA', '登記單').find((r) => r['單號'] === c)['排序說明'], '臨時人員，計畫急需');
  ok(sim.call('reg.approve', { id: c, seat: '1' }, SEC));
  ok(sim.call('reg.approve', { id: a, seat: '2' }, SEC));
  const log = ok(sim.call('log.list', { q: c }, SUPER)).rows;
  assert.ok(log.some((r) => r['動作'] === '調整候補排序' && r['原因'].includes('臨時人員')));
});

test('發放情況：核可、開通、名額空出都即時通知管理者；隔日寄全部情況報告', () => {
  const sim = ready({ capacity: '1' });
  sim.run(`runDaily_('${sim.today}')`); // 第一次只記時間
  sim.props['REPORT_AT_Lab0306'] = '2000-01-01 00:00:00'; // 當作上次報告在很久以前
  const id = activate(sim, 'M1000001', '1', '11111111');
  assert.ok(mailTo(sim, GATE).some((m) => m.subject.includes('開通')));
  assert.ok(mailTo(sim, SUPER).some((m) => m.subject.includes('核可')));
  const waiting = queued(sim, 'M1000002');
  sim.mails.length = 0;
  ok(sim.call('reg.end', { id, reason: '畢業' }, GATE));
  const freed = mailTo(sim, SEC).find((m) => m.subject.includes('名額空出'));
  assert.ok(freed && freed.body.includes(waiting), '告訴核可人候補第一位是誰');
  sim.mails.length = 0;
  const report = JSON.parse(sim.run(`JSON.stringify(runDaily_('${sim.today}'))`));
  assert.strictEqual(report.statusReports, 1);
  const r = mailTo(sim, GATE).find((m) => m.subject.includes('發放與排序情況報告'));
  assert.ok(r && r.body.includes('候補排序（1）') && r.body.includes(waiting));
  assert.ok(!mailTo(sim, WORKER).some((m) => m.subject.includes('情況報告')));
  // 沒有變動就不再寄
  sim.mails.length = 0;
  assert.strictEqual(JSON.parse(sim.run(`JSON.stringify(runDaily_('${sim.today}'))`)).statusReports, 0);
});

test('沒有手機：可以申請，用 Email 查詢、報換卡；忘記單號寄到登記的 Email', () => {
  const sim = ready();
  const id = ok(apply(sim, 'M1000001', { '手機': '' })).reg['單號'];
  err(sim.call('lookup', { id, contact: '' }), /找不到/);
  err(sim.call('lookup', { id, contact: 'other@cgu.edu.tw' }), /找不到/);
  assert.strictEqual(ok(sim.call('lookup', { id, contact: 'M1000001@CGU.edu.tw' })).reg['單號'], id);
  // 手機空白的人不會因為「手機都空白」被當成同一人而擋下
  ok(apply(sim, 'M1000002', { '手機': '' }));
  // 舊表複製來的人（沒手機）也能用 Email 自己報換卡
  const H = ['Seat No', 'ID', 'Name', 'Advisor', 'CARD ID Number', 'RSVP status', 'Notes', '學生email', '國籍', '身分', '入學', '備註', '桌子', '椅子', 'Locker'];
  sim.run(`setLegacySheetId('${sim.legacySheet('Lab0306', [H, [1, 'M1149028', '王小明', '張賢宗', 12345678, 'Accepted', '', 'M1149028@cgu.edu.tw', 'TW', '碩士', '', '', '', '', '']], [])}')`);
  ok(sim.call('migrate.commit', { space: 'Lab0306' }, SUPER));
  err(sim.call('change.apply', { '學號': 'M1149028', '聯絡': 'x@y.z', '原因': '遺失 Lost', _meta: { elapsed: 30 } }), /找不到/);
  ok(sim.call('change.apply', { '學號': 'M1149028', '聯絡': 'm1149028@cgu.edu.tw', '原因': '遺失 Lost', _meta: { elapsed: 30 } }));
  // 忘記單號
  sim.mails.length = 0;
  const r = ok(sim.call('lookup.resend', { '學號': 'm1000001', Email: 'm1000001@cgu.edu.tw', _meta: { elapsed: 30 } }));
  assert.ok(r.sent);
  const m = mailTo(sim, 'm1000001@cgu.edu.tw')[0];
  assert.ok(m && m.body.includes(id) && m.subject.includes('單號'));
  sim.mails.length = 0;
  assert.ok(ok(sim.call('lookup.resend', { '學號': 'M1000001', Email: 'wrong@cgu.edu.tw', _meta: { elapsed: 30 } })).sent, '對不上也回同一句話');
  assert.strictEqual(sim.mails.length, 0, '對不上不寄');
  ok(sim.call('lookup.resend', { '學號': 'M1000001', Email: 'm1000001@cgu.edu.tw', _meta: { elapsed: 30 } }));
  ok(sim.call('lookup.resend', { '學號': 'M1000001', Email: 'm1000001@cgu.edu.tw', _meta: { elapsed: 30 } }));
  sim.mails.length = 0;
  ok(sim.call('lookup.resend', { '學號': 'M1000001', Email: 'm1000001@cgu.edu.tw', _meta: { elapsed: 30 } }));
  assert.strictEqual(sim.mails.length, 0, '一小時超過 3 次就不寄');
});

test('交換生沒有學號：系統給臨時編號 X＋年份，用 Email 擋重複；拿到學號後改學號，新舊都查得到', () => {
  const sim = ready();
  const year = sim.today.slice(0, 4);
  const res = ok(apply(sim, 'IGNORED', { '學號': '', '無學號': true, '身分': '短期交換學生 Exchange', 'Email': 'ex1@gmail.com',
    '預計結束日': sim.run(`addMonthsInclusive('${sim.today}', 3)`) }));
  assert.strictEqual(res.reg['學號'], 'X' + year + '001');
  assert.strictEqual(res.reg['臨時編號'], '是');
  err(apply(sim, 'IGNORED', { '學號': '', '無學號': true, 'Email': 'EX1@gmail.com' }), /處理中的申請/);
  err(apply(sim, 'X' + year + '005'), /臨時編號/);
  const id = res.reg['單號'];
  ok(sim.call('reg.setSid', { id, sid: 'e1150001', reason: '拿到學號' }, SEC));
  const reg = sim.rows('DATA', '登記單').find((r) => r['單號'] === id);
  assert.strictEqual(reg['學號'], 'E1150001');
  assert.strictEqual(reg['舊學號'], 'X' + year + '001');
  assert.strictEqual(ok(sim.call('search', { q: 'X' + year + '001' }, OTHER)).people[0]['學號'], 'E1150001');
  err(sim.call('reg.setSid', { id, sid: 'E1150002' }, GATE), /不是/);
});

test('順位：交換生等第二順位排在研究生之後；期間上限較短；調到最前面就算第一順位', () => {
  const sim = ready({ capacity: '5' });
  const ex = ok(apply(sim, 'E1150001', { '身分': '短期交換學生 Exchange', '預計結束日': sim.run(`addMonthsInclusive('${sim.today}', 3)`) })).reg['單號'];
  err(apply(sim, 'E1150002', { '身分': 'TEEP' }), /最長 3 個月/);
  ok(sim.call('reg.uploadScan', { id: ex, mime: 'image/png', data: 'iVBORw==' }, SEC));
  ok(sim.call('reg.signed', { id: ex }, SEC));
  const ms = queued(sim, 'M1000001'); // 晚交，但第一順位
  const d = ok(sim.call('dashboard', {}, SEC)).spaces.find((s) => s.code === 'Lab0306');
  assert.deepStrictEqual(d.queue.map((q) => q['單號']), [ms, ex]);
  assert.deepStrictEqual(d.queue.map((q) => q['順位']), ['1', '2']);
  err(sim.call('reg.approve', { id: ex, seat: '1' }, SEC), /請依候補排序/);
  ok(sim.call('reg.move', { id: ex, to: 1, reason: '計畫急需' }, SEC));
  assert.strictEqual(sim.rows('DATA', '登記單').find((r) => r['單號'] === ex)['順位'], '1');
  ok(sim.call('reg.approve', { id: ex, seat: '1' }, SEC));
});

test('讀卡保留：核可後第 5 天提醒，超過 7 天自動作廢、釋出名額', () => {
  const sim = ready();
  const id = queued(sim, 'M1000001');
  ok(sim.call('reg.approve', { id, seat: '1' }, SEC));
  sim.mails.length = 0;
  sim.run(`runDaily_(addDays('${sim.today}', 5))`);
  assert.ok(mailTo(sim, 'm1000001@cgu.edu.tw').some((m) => m.subject.includes('前來讀卡')));
  sim.mails.length = 0;
  sim.run(`runDaily_(addDays('${sim.today}', 6))`);
  assert.ok(!mailTo(sim, 'm1000001@cgu.edu.tw').length, '只提醒一次');
  const rep = JSON.parse(sim.run(`JSON.stringify(runDaily_(addDays('${sim.today}', 8)))`));
  assert.strictEqual(rep.readVoided, 1);
  const r = sim.rows('DATA', '登記單')[0];
  assert.strictEqual(r['狀態'], '已作廢');
  assert.ok(mailTo(sim, SEC).some((m) => m.subject.includes('名額空出')));
});

test('無人候補自動延長：第二順位到期沒人排隊就延一期；有人排隊就照常刪卡；第一順位照常到期', () => {
  const sim = ready({ capacity: '3' });
  const ex = ok(apply(sim, 'E1150001', { '身分': '短期交換學生 Exchange', '預計結束日': sim.run(`addMonthsInclusive('${sim.today}', 3)`) })).reg['單號'];
  ok(sim.call('reg.uploadScan', { id: ex, mime: 'image/png', data: 'iVBORw==' }, SEC));
  ok(sim.call('reg.signed', { id: ex }, SEC));
  ok(sim.call('reg.approve', { id: ex, seat: '1' }, SEC));
  ok(sim.call('reg.readCard', { id: ex, card: '11111111', identityChecked: true }, GATE));
  ok(doneTask(sim, sim.rows('DATA', '卡機工作')[0]['工作編號'], WORKER));
  const ms = activate(sim, 'M1000001', '2', '22222222');
  const end = sim.rows('DATA', '登記單').find((r) => r['單號'] === ex)['核准結束日'];
  // 到期前提醒說明自動延長規則
  sim.mails.length = 0;
  sim.run(`runDaily_(addDays('${end}', -10))`);
  assert.ok(mailTo(sim, 'e1150001@cgu.edu.tw').some((m) => m.body.includes('自動為您延長')));
  sim.mails.length = 0;
  const rep = JSON.parse(sim.run(`JSON.stringify(runDaily_(addDays('${end}', 1)))`));
  assert.strictEqual(rep.extended, 1);
  const after = sim.rows('DATA', '登記單').find((r) => r['單號'] === ex);
  assert.strictEqual(after['狀態'], '使用中');
  assert.strictEqual(after['核准結束日'], sim.run(`addMonthsInclusive(addDays('${end}', 1), 3)`));
  assert.ok(mailTo(sim, 'e1150001@cgu.edu.tw').some((m) => m.subject.includes('已延長')));
  // 研究生（第一順位）預設不自動延長
  const msEnd = sim.rows('DATA', '登記單').find((r) => r['單號'] === ms)['核准結束日'];
  sim.run(`runDaily_(addDays('${msEnd}', 1))`);
  assert.strictEqual(sim.rows('DATA', '登記單').find((r) => r['單號'] === ms)['狀態'], '待刪卡');
  // 有人排隊時，第二順位到期就照常刪卡
  queued(sim, 'M1000009');
  sim.patch('DATA', '登記單', '單號', ex, { '核准結束日': sim.run(`addDays('${sim.today}', 1)`) });
  sim.run(`runDaily_(addDays('${sim.today}', 2))`);
  assert.strictEqual(sim.rows('DATA', '登記單').find((r) => r['單號'] === ex)['狀態'], '待刪卡');
});

test('每月使用確認：寄確認連結，回「仍在使用」或「不再使用」；過期沒回的列入未確認', () => {
  const sim = ready();
  const a = activate(sim, 'M1000001', '1', '11111111');
  const b = activate(sim, 'M1000002', '2', '22222222');
  const c = activate(sim, 'M1000003', '3', '33333333');
  const first = sim.run(`addMonthsInclusive(addDays('${sim.today}', 20).slice(0, 8) + '01', 1)`).slice(0, 8) + '01';
  sim.mails.length = 0;
  const rep = JSON.parse(sim.run(`JSON.stringify(runDaily_('${first}'))`));
  assert.strictEqual(rep.confirmSent, 3);
  const code = (email) => /#\/confirm\/([0-9a-f]{40})/.exec(mailTo(sim, email)[0].body)[1];
  const info = ok(sim.call('confirm.get', { code: code('m1000001@cgu.edu.tw') }));
  assert.strictEqual(info['單號'], a);
  ok(sim.call('confirm.answer', { code: code('m1000001@cgu.edu.tw'), answer: 'keep' }));
  ok(sim.call('confirm.answer', { code: code('m1000002@cgu.edu.tw'), answer: 'release' }));
  const rows = sim.rows('DATA', '登記單');
  assert.strictEqual(rows.find((r) => r['單號'] === a)['確認結果'], '仍在使用');
  assert.strictEqual(rows.find((r) => r['單號'] === b)['狀態'], '待刪卡');
  err(sim.call('confirm.get', { code: 'short' }), /失效/);
  // 同一期不再寄
  assert.strictEqual(JSON.parse(sim.run(`JSON.stringify(runDaily_('${first}'))`)).confirmSent, 0);
  // 過期沒回覆：列入未確認，可以再寄
  const later = sim.run(`addDays('${first}', 15)`);
  sim.run(`runDaily_('${later}')`);
  const unc = sim.run(`JSON.stringify(unconfirmed(readRows_(regSheet_()), '${later}').map(function (r) { return r['單號']; }))`);
  assert.deepStrictEqual(JSON.parse(unc), [c]);
  sim.mails.length = 0;
  ok(sim.call('reg.remindConfirm', { id: c }, GATE));
  assert.ok(mailTo(sim, 'm1000003@cgu.edu.tw')[0].subject.includes('仍在使用'));
});

test('順位可以是任意正整數：1、2、3… 依數字排，同數字依交齊先後；順位 2 以上用交換生規則', () => {
  const sim = ready({ capacity: '9' });
  err(sim.call('settings.save', { tiers: [{ '身分': 'TEEP', '順位': '0' }] }, SEC), /1～99/);
  ok(sim.call('settings.save', { tiers: [
    { '身分': '碩士生 Master', '順位': '1' }, { '身分': '博士生 PhD', '順位': '1' }, { '身分': '專任助理/教師 Staff/Faculty', '順位': '2' },
    { '身分': 'TEEP', '順位': '3' }, { '身分': '短期交換學生 Exchange', '順位': '4' },
  ] }, SEC));
  const short = sim.run(`addMonthsInclusive('${sim.today}', 3)`);
  const q = (sid, idn) => {
    const id = ok(apply(sim, sid, { '身分': idn, '預計結束日': idn.indexOf('碩士') === 0 ? sim.run(`addMonthsInclusive('${sim.today}', 6)`) : short })).reg['單號'];
    ok(sim.call('reg.uploadScan', { id, mime: 'image/png', data: 'iVBORw==' }, SEC));
    ok(sim.call('reg.signed', { id }, SEC));
    return id;
  };
  const ex = q('E1150001', '短期交換學生 Exchange');
  const teep = q('T1150001', 'TEEP');
  const ra = q('A1150001', '專任助理/教師 Staff/Faculty');
  const ms = q('M1000001', '碩士生 Master');
  const d = ok(sim.call('dashboard', {}, SEC)).spaces.find((s) => s.code === 'Lab0306');
  assert.deepStrictEqual(d.queue.map((x) => x['單號']), [ms, ra, teep, ex]);
  assert.deepStrictEqual(d.queue.map((x) => x['順位']), ['1', '2', '3', '4']);
  // 順位 3 的人也套用較短期間（3 個月）
  err(apply(sim, 'T1150002', { '身分': 'TEEP' }), /最長 3 個月/);
  // 移到第 2 位就算那一段（順位 2）
  ok(sim.call('reg.move', { id: ex, to: 2, reason: '計畫需要' }, SEC));
  const after = ok(sim.call('dashboard', {}, SEC)).spaces.find((s) => s.code === 'Lab0306').queue;
  assert.deepStrictEqual(after.map((x) => x['單號']), [ms, ex, ra, teep]);
  assert.strictEqual(after[1]['順位'], '2');
});

/** 舊表複製一筆（可以沒有卡號），回傳單號。 */
function migrated(sim, rows) {
  const H = ['Seat No', 'ID', 'Name', 'Advisor', 'CARD ID Number', 'RSVP status', 'Notes', '學生email', '國籍', '身分', '入學', '備註', '桌子', '椅子', 'Locker'];
  sim.run(`setLegacySheetId('${sim.legacySheet('Lab0306', [H].concat(rows), [])}')`);
  ok(sim.call('migrate.commit', { space: 'Lab0306' }, SUPER));
  return sim.rows('DATA', '登記單').filter((r) => r['單號'].charAt(0) === 'M').map((r) => r['單號']);
}

test('沒有內碼也要刪卡：產生「需先補內碼」的刪除工作，補內碼之前錄卡人員不能完成', () => {
  const sim = ready();
  const [id] = migrated(sim, [[1, 'M1149201', '甲同學', '張賢宗', '', 'Accepted', '', 'a@example.edu', 'TW', '碩士', '', '', '', '', '']]);
  const d = ok(sim.call('dashboard', {}, SEC)).spaces.find((s) => s.code === 'Lab0306');
  assert.deepStrictEqual(d.todo.noCard.map((r) => r['單號']), [id], '首頁提醒使用中但沒有卡號');
  ok(sim.call('reg.end', { id, reason: '畢業' }, GATE));
  assert.strictEqual(sim.rows('DATA', '登記單')[0]['狀態'], '待刪卡', '不能直接結束');
  const t = sim.rows('DATA', '卡機工作')[0];
  assert.strictEqual(t['類型'], '刪除卡號');
  assert.strictEqual(t['卡號'], '');
  err(sim.call('task.done', { id: t['工作編號'], confirmCard: '12345678' }, WORKER), /還沒有內碼/);
  err(sim.call('task.setCard', { id: t['工作編號'], card: '00123456', card2: '00123456', reason: '讀卡' }, WORKER), /不是/);
  err(sim.call('task.setCard', { id: t['工作編號'], card: '00123456', card2: '00123456' }, GATE), /來源/);
  err(sim.call('task.setCard', { id: t['工作編號'], card: '00123456', card2: '00123465', reason: '讀卡' }, GATE), /不一致/);
  ok(sim.call('task.setCard', { id: t['工作編號'], card: '0012345600', card2: '0012345600', reason: '學生帶學生證來讀卡' }, GATE));
  assert.strictEqual(sim.rows('DATA', '卡機工作')[0]['卡號'], '00123456');
  assert.strictEqual(sim.rows('DATA', '登記單')[0]['卡號'], '00123456', '內碼記回登記單');
  ok(doneTask(sim, t['工作編號'], WORKER));
  assert.strictEqual(sim.rows('DATA', '登記單')[0]['狀態'], '已結束');
});

test('從未設卡：只有 Admin 能取消沒有內碼的刪除工作，要寫原因', () => {
  const sim = ready();
  const [id] = migrated(sim, [[1, 'M1149201', '甲同學', '張賢宗', '', 'Accepted', '', 'a@example.edu', 'TW', '碩士', '', '', '', '', '']]);
  ok(sim.call('reg.cancel', { id, reason: '重複登記' }, SEC));
  const t = sim.rows('DATA', '卡機工作')[0];
  err(sim.call('task.cancelUnknown', { id: t['工作編號'], reason: 'x' }, GATE), /權限/);
  err(sim.call('task.cancelUnknown', { id: t['工作編號'] }, SEC), /說明/);
  ok(sim.call('task.cancelUnknown', { id: t['工作編號'], reason: '舊表重複列，這個人從未發卡' }, SEC));
  assert.strictEqual(sim.rows('DATA', '卡機工作')[0]['狀態'], '已取消');
  assert.strictEqual(sim.rows('DATA', '登記單')[0]['狀態'], '已結束');
});

test('批次完成：拿清單在卡機做完後一次按完畢；沒有內碼的會跳過並說明', () => {
  const sim = ready();
  const a1 = activate(sim, 'M1149001', '1', '11110001');
  const a2 = activate(sim, 'M1149002', '2', '11110002');
  const [m] = migrated(sim, [[3, 'M1149203', '丙同學', '張賢宗', '', 'Accepted', '', 'c@example.edu', 'TW', '碩士', '', '', '', '', '']]);
  [a1, a2, m].forEach((id) => ok(sim.call('reg.end', { id, reason: '學期結束' }, GATE)));
  const pend = sim.rows('DATA', '卡機工作').filter((t) => t['狀態'] === '待處理');
  assert.strictEqual(pend.length, 3);
  const denied = ok(sim.call('task.doneMany', { ids: pend.map((t) => t['工作編號']) }, OTHER));
  assert.strictEqual(denied.done.length, 0, '沒被指定的承辦一筆都不能完成');
  assert.match(denied.skipped[0].reason, /不是/);
  const res = ok(sim.call('task.doneMany', { ids: pend.map((t) => t['工作編號']) }, WORKER));
  assert.strictEqual(res.done.length, 2);
  assert.strictEqual(res.skipped.length, 1);
  assert.match(res.skipped[0].reason, /還沒有內碼/);
  const regs = sim.rows('DATA', '登記單');
  assert.strictEqual(regs.find((r) => r['單號'] === a1)['狀態'], '已結束');
  assert.strictEqual(regs.find((r) => r['單號'] === m)['狀態'], '待刪卡');
});

test('刷卡進不去：申請人回報或錄卡人員按重新設定，就再排一筆同內碼的新增工作', () => {
  const sim = ready();
  const id = activate(sim, 'M1149001', '1', '11110001');
  const reg = sim.rows('DATA', '登記單')[0];
  sim.mails.length = 0;
  err(sim.call('card.report', { id, contact: 'wrong@example.edu' }), /找不到/);
  ok(sim.call('card.report', { id, contact: reg['Email'], note: '早上刷不開' }));
  let pend = sim.rows('DATA', '卡機工作').filter((t) => t['狀態'] === '待處理');
  assert.strictEqual(pend.length, 1);
  assert.strictEqual(pend[0]['類型'], '新增卡號');
  assert.strictEqual(pend[0]['卡號'], '11110001');
  assert.ok(pend[0]['備註'].includes('早上刷不開'));
  assert.ok(mailTo(sim, WORKER).some((m) => m.subject.includes('卡機工作')));
  assert.ok(ok(sim.call('card.report', { id, contact: reg['Email'] })).again, '一小時內不重複排');
  assert.strictEqual(ok(sim.call('task.redo', { id }, WORKER)).already, true, '已經有待處理的就不重複');
  ok(doneTask(sim, pend[0]['工作編號'], WORKER));
  const r2 = ok(sim.call('task.redo', { id, note: '換新電池後再試' }, WORKER));
  assert.strictEqual(r2.card, '11110001');
  assert.ok(r2.task);
  err(sim.call('task.redo', { id }, OFFICE), /不是/);
});

test('沿用內碼：同一個人申請別間教室或下一期，核可時自動帶出之前的內碼，不必再讀卡', () => {
  const sim = ready();
  const first = activate(sim, 'M1149001', '1', '11110001');
  ok(sim.call('reg.end', { id: first, reason: '學期結束' }, GATE));
  sim.rows('DATA', '卡機工作').filter((t) => t['狀態'] === '待處理').forEach((t) => ok(doneTask(sim, t['工作編號'], WORKER)));
  const next = queued(sim, 'M1149001');
  sim.mails.length = 0;
  ok(sim.call('reg.approve', { id: next, seat: '2' }, SEC));
  const reg = sim.rows('DATA', '登記單').find((r) => r['單號'] === next);
  assert.strictEqual(reg['狀態'], '待錄卡', '跳過待讀卡');
  assert.strictEqual(reg['卡號'], '11110001');
  const t = sim.rows('DATA', '卡機工作').find((x) => x['登記單號'] === next);
  assert.strictEqual(t['類型'], '新增卡號');
  assert.ok(t['備註'].includes('沿用'));
  const m = mailTo(sim, 'm1149001@cgu.edu.tw').find((x) => x.subject.includes('已核可'));
  assert.ok(m.body.includes('0001') && m.body.includes('不必再來讀卡'));
  assert.ok(!mailTo(sim, GATE).some((x) => x.subject.includes('待讀卡')), '不必通知門禁管理人讀卡');
  ok(doneTask(sim, t['工作編號'], WORKER));
  assert.strictEqual(sim.rows('DATA', '登記單').find((r) => r['單號'] === next)['狀態'], '使用中');
});

test('直接修改不能清空流程中單子的卡號', () => {
  const sim = ready();
  const id = activate(sim, 'M1149001', '1', '11112222');
  err(sim.call('reg.adminEdit', { id, fields: { '卡號': '' }, reason: 'x' }, SUPER), /不能清空/);
  err(sim.call('reg.adminEdit', { id, fields: { '機上卡號': '' }, reason: 'x' }, SUPER), /不能清空/);
  ok(sim.call('reg.adminEdit', { id, fields: { '卡號': '11112233', '機上卡號': '11112233' }, reason: '原本打錯一碼' }, SUPER));
});

test('補／改卡號（Admin、Super）：卡機上已是這張只改紀錄；要到卡機設定就產生新增工作；舊卡可要求刪除', () => {
  const sim = ready();
  const [a, b] = migrated(sim, [
    [1, 'M1149201', '甲同學', '張賢宗', '', 'Accepted', '', 'a@example.edu', 'TW', '碩士', '', '', '', '', ''],
    [2, 'M1149202', '乙同學', '張賢宗', 11112222, 'Accepted', '', 'b@example.edu', 'TW', '碩士', '', '', '', '', ''],
  ]);
  err(sim.call('reg.setCard', { id: a, card: '22223333', card2: '22223333', mode: 'onMachine', reason: 'x' }, GATE), /權限/);
  err(sim.call('reg.setCard', { id: a, card: '22223333', card2: '22223333', mode: 'onMachine' }, SEC), /原因/);
  err(sim.call('reg.setCard', { id: a, card: '11112222', card2: '11112222', mode: 'onMachine', reason: '補卡號' }, SEC), /目前登記在/);
  ok(sim.call('reg.setCard', { id: a, card: '22223333', card2: '22223333', mode: 'onMachine', reason: '舊表沒填，看卡機補上' }, SEC));
  let ra = sim.rows('DATA', '登記單').find((r) => r['單號'] === a);
  assert.strictEqual(ra['卡號'], '22223333');
  assert.strictEqual(ra['機上卡號'], '22223333');
  assert.strictEqual(sim.rows('DATA', '卡機工作').length, 0, '只改紀錄，不產生工作');
  // 乙：舊表卡號打錯，正確的卡要設到卡機，錯的那張也從卡機刪掉
  ok(sim.call('reg.setCard', { id: b, card: '11113333', card2: '11113333', mode: 'toMachine', removeOld: true, reason: '舊表卡號錯' }, SEC));
  const tasks = sim.rows('DATA', '卡機工作');
  assert.deepStrictEqual(tasks.map((t) => t['類型'] + ' ' + t['卡號']).sort(), ['刪除卡號 11112222', '新增卡號 11113333']);
  tasks.forEach((t) => ok(doneTask(sim, t['工作編號'], WORKER)));
  const rb = sim.rows('DATA', '登記單').find((r) => r['單號'] === b);
  assert.strictEqual(rb['機上卡號'], '11113333');
  assert.ok(ok(sim.call('log.list', { q: b }, SUPER)).rows.some((r) => r['動作'] === '補改卡號'));
});

test('換卡時系統沒卡號：一樣產生「卡號未登記」刪除工作', () => {
  const sim = ready();
  migrated(sim, [[1, 'M1149201', '甲同學', '張賢宗', '', 'Accepted', '', 'a@example.edu', 'TW', '碩士', '', '', '', '', '']]);
  ok(sim.call('change.apply', { '學號': 'M1149201', '聯絡': 'a@example.edu', '原因': '遺失 Lost', _meta: { elapsed: 30 } }));
  const t = sim.rows('DATA', '卡機工作')[0];
  assert.strictEqual(t['類型'], '刪除卡號');
  assert.strictEqual(t['卡號'], '');
});

test('直接修改（只限 Super）：要填原因，格式檢查，前後值記 LOG', () => {
  const sim = ready();
  const [id] = migrated(sim, [[1, 'M1149201', '甲同學', '張賢宗', '', 'Accepted', '', 'a@example.edu', 'TW', '碩士', '', '', '', '', '']]);
  err(sim.call('reg.adminEdit', { id, fields: { '座位': '2' }, reason: 'x' }, SEC), /權限/);
  err(sim.call('reg.adminEdit', { id, fields: { '座位': '2' } }, SUPER), /原因/);
  err(sim.call('reg.adminEdit', { id, fields: { '卡號': '123' }, reason: '更正' }, SUPER), /8 位/);
  ok(sim.call('reg.adminEdit', { id, fields: { '座位': '2', '卡號': '33334444', '機上卡號': '33334444', '核准結束日': '2027/7/31' }, reason: '依紙本更正' }, SUPER));
  const r = sim.rows('DATA', '登記單')[0];
  assert.strictEqual(r['座位'], '2');
  assert.strictEqual(r['核准結束日'], '2027-07-31');
  assert.strictEqual(r['機上卡號'], '33334444');
  const log = ok(sim.call('log.list', { q: id }, SUPER)).rows.find((x) => x['動作'] === '直接修改');
  assert.ok(log && log['原因'] === '依紙本更正' && log['改後'].includes('33334444'));
});

test('管理者說明只給登入的管理者', () => {
  const sim = ready();
  err(sim.call('manual.get', {}), /登入/);
  err(sim.call('manual.get', {}, 'stranger@example.edu'), /權限/);
  const fs = require('fs');
  const has = fs.existsSync(require('path').join(__dirname, '..', 'gas', 'StaffManual.html'));
  const r = sim.call('manual.get', {}, WORKER);
  if (has) assert.ok(r.ok && r.data.html.includes('管理者使用說明'));
  else assert.match(r.error.message, /還沒放上來/);
});

test('統一入口：訪客看到開放與暫停的入口（不含隱藏）；Admin、Super 可以整份編輯', () => {
  const sim = ready();
  let list = ok(sim.call('portal.list', {}));
  assert.deepStrictEqual(list.entries.map((e) => e['代碼']), ['asset', 'space']);
  assert.strictEqual(list.canEdit, false);
  const gb10 = { '名稱': 'GB10 運算主機', '英文名稱': 'GB10 server', '網址': 'https://gb10.example.edu/', '圖示': '🖥️', '狀態': '開放', '標籤': '校內網路' };
  err(sim.call('portal.save', { entries: [gb10] }, GATE), /權限/);
  err(sim.call('portal.save', { entries: [Object.assign({}, gb10, { '網址': 'ftp://x' })] }, SEC), /網址/);
  const entries = ok(sim.call('portal.list', { all: true }, SEC)).entries;
  entries[0]['狀態'] = '暫停'; entries[0]['暫停說明'] = '維護中';
  entries[1]['狀態'] = '隱藏';
  ok(sim.call('portal.save', { entries: [gb10].concat(entries) }, SEC));
  list = ok(sim.call('portal.list', {}));
  assert.deepStrictEqual(list.entries.map((e) => e['名稱'] + ' ' + e['狀態']), ['GB10 運算主機 開放', '資產管理 暫停']);
  assert.strictEqual(ok(sim.call('portal.list', { all: true }, SUPER)).entries.length, 3, '編輯時看得到隱藏的');
  assert.ok(ok(sim.call('log.list', { q: '入口' }, SUPER)).rows.some((r) => r['動作'] === '修改入口'));
});

test('統一入口「限登入」：沒登入看不到，任何 Google 帳號登入後看得到', () => {
  const sim = ready();
  const entries = ok(sim.call('portal.list', { all: true }, SEC)).entries;
  entries[0]['狀態'] = '限登入';
  ok(sim.call('portal.save', { entries }, SEC));
  assert.deepStrictEqual(ok(sim.call('portal.list', {})).entries.map((e) => e['代碼']), ['space']);
  const tester = ok(sim.call('portal.list', {}, 'tester@gmail.com'));
  assert.deepStrictEqual(tester.entries.map((e) => e['代碼']), ['asset', 'space']);
  assert.strictEqual(tester.loggedIn, true);
  assert.strictEqual(tester.canEdit, false);
});

test('入口清單暫存：讀過後不再開試算表；儲存時清掉暫存', () => {
  const sim = ready();
  ok(sim.call('portal.list', {}));
  // 直接改試算表（不經入口頁）：暫存期間看不到
  sim.patch('SYSTEM', '入口', '代碼', 'asset', { '狀態': '隱藏' });
  assert.strictEqual(ok(sim.call('portal.list', {})).entries.length, 2, '用暫存');
  // 從入口頁儲存：清暫存，馬上生效
  const entries = ok(sim.call('portal.list', { all: true }, SEC)).entries;
  entries.find((e) => e['代碼'] === 'space')['狀態'] = '限登入';
  ok(sim.call('portal.save', { entries }, SEC));
  assert.deepStrictEqual(ok(sim.call('portal.list', {})).entries.map((e) => e['代碼']), []);
  assert.deepStrictEqual(ok(sim.call('portal.list', {}, 'tester@gmail.com')).entries.map((e) => e['代碼']), ['space']);
});
