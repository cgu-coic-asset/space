/**
 * 本機開發伺服器：網頁＋模擬的 Apps Script 後端（tools/gas-sim.js，資料只在記憶體，關掉就沒了）。
 * 用法：node tools/dev-server.js [port]，開 http://localhost:8787/
 * 登入：右上角輸入 Email（不必 Google）。預先建好的帳號：
 *   super@example.edu（Super）、sec@example.edu（Admin，核可人）、gate@example.edu（門禁管理人）、
 *   worker@example.edu（錄卡人員）、office@example.edu（物品登記人）
 * 加 --demo 會先放幾筆示範資料（各狀態各一張）。
 * 用某個日期跑每日排程：/__daily?d=2027-02-01（到期、讀卡逾期、每月使用確認）。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createSim } = require('./gas-sim.js');

const ROOT = path.join(__dirname, '..');
const port = Number(process.argv.find((a) => /^\d+$/.test(a))) || 8787;
const sim = createSim({ quiet: true });
// 示範用 Super 帳號（不用真實信箱）
sim.patch('SYSTEM', '管理者', '等級', 'Super', { 'Email': 'super@example.edu', '姓名': '系統管理' });

const SUPER = 'super@example.edu';
[['sec@example.edu', 'Admin', '系秘'], ['gate@example.edu', 'Staff', '門禁管理人'], ['worker@example.edu', 'Staff', '工讀生'], ['office@example.edu', 'Staff', '辦公室']]
  .forEach(([e, l, n]) => sim.call('admin.save', { Email: e, 等級: l, 姓名: n, 狀態: '啟用' }, SUPER));
const lab = sim.rows('SYSTEM', '空間').find((s) => s['空間代碼'] === 'Lab0306');
sim.call('space.save', { space: Object.assign({}, lab, {
  '核可人': 'sec@example.edu', '門禁管理人': 'gate@example.edu', '錄卡人員': 'worker@example.edu, gate@example.edu', '物品登記人': 'office@example.edu',
  '聯絡信箱': 'space-office@example.edu', '報到說明': '週一至週五 10:00–16:00，帶學生證到 10 樓系辦找門禁管理人。',
  '報到說明英文': 'Mon–Fri 10:00–16:00, bring your student ID to the department office on 10F.',
  '開通說明': '需要椅子或 Locker，請到 10 樓系辦登記。', '開通說明英文': 'For a chair or locker, please register at the department office on 10F.',
}) }, SUPER);

if (process.argv.indexOf('--demo') !== -1) {
  const today = sim.run('today_()');
  const end = sim.run(`addMonthsInclusive('${today}', 6)`);
  const apply = (sid, name) => sim.call('reg.apply', {
    '空間': 'Lab0306', '姓名': name, '學號': sid, '系所': '人工智慧學系', '手機': '0912' + sid.slice(-6), 'Email': sid.toLowerCase() + '@example.edu',
    '指導教授': '張賢宗', '國籍': 'Taiwan', '身分': '碩士生 Master', '預計起始日': today, '預計結束日': end, '研究內容': '大型語言模型研究', '同意': true,
    _meta: { elapsed: 30 },
  }).data.reg['單號'];
  const scan = (id) => sim.call('reg.uploadScan', { id, mime: 'application/pdf', name: 'demo.pdf', data: Buffer.from('%PDF-1.4 demo').toString('base64') }, 'sec@example.edu');
  apply('M1149001', '王小明');
  const c = apply('M1149003', '陳大文'); scan(c); sim.call('reg.signed', { id: c }, 'sec@example.edu'); sim.call('reg.approve', { id: c, seat: '3' }, 'sec@example.edu');
  const d = apply('M1149004', 'Alex Lin'); scan(d); sim.call('reg.signed', { id: d }, 'sec@example.edu'); sim.call('reg.approve', { id: d, seat: '4' }, 'sec@example.edu');
  sim.call('reg.readCard', { id: d, card: '01234567', identityChecked: true }, 'gate@example.edu');
  const e = apply('M1149005', '林美玲'); scan(e); sim.call('reg.signed', { id: e }, 'sec@example.edu'); sim.call('reg.approve', { id: e, seat: '5' }, 'sec@example.edu');
  sim.call('reg.readCard', { id: e, card: '07654321', identityChecked: true }, 'gate@example.edu');
  const t = sim.rows('DATA', '卡機工作').find((x) => x['登記單號'] === e);
  sim.call('task.done', { id: t['工作編號'], confirmCard: t['卡號'] }, 'worker@example.edu');
  sim.call('item.add', { regId: e, category: 'CHAIR', code: '152' }, 'office@example.edu');
  sim.call('item.add', { regId: e, category: 'LOCKER', code: '3F-L056' }, 'office@example.edu');
  // 候補中（排在前面的都核可完才交簽名表，示範依序核可）
  const b = apply('M1149002', '李小華'); scan(b); sim.call('reg.signed', { id: b }, 'sec@example.edu');
  // 舊表複製來、沒有內碼的一位（示範「使用中但沒有卡號」與「需先補內碼」）
  const H = ['Seat No', 'ID', 'Name', 'Advisor', 'CARD ID Number', 'RSVP status', 'Notes', '學生email', '國籍', '身分', '入學', '備註', '桌子', '椅子', 'Locker'];
  sim.run("setLegacySheetId('" + sim.legacySheet('Lab0306', [H, ['10', 'M1149010', '周舊生', '張賢宗', '', 'Accepted', '', 'm1149010@example.edu', 'TW', '碩士', '', '', '', '', '']], []) + "')");
  sim.call('migrate.commit', { space: 'Lab0306' }, SUPER);
  sim.mails.length = 0;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };

http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (req.method === 'POST' && url === '/api') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let out;
      try {
        const r = JSON.parse(body);
        const email = /^dev:(.+)$/.exec(r.idToken || '');
        out = sim.call(r.action, r.payload, email ? email[1] : '');
      } catch (e) {
        out = { ok: false, error: { code: 'INTERNAL', message: String(e && e.message) } };
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(out));
    });
    return;
  }
  if (url === '/config.json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ apiUrl: '/api', dev: true, siteUrl: 'http://localhost:' + port + '/' }));
    return;
  }
  // 用指定日期跑每日排程（測試到期、讀卡逾期、每月使用確認）：/__daily?d=2027-02-01
  if (url === '/__daily') {
    const d = /[?&]d=(\d{4}-\d{2}-\d{2})/.exec(req.url);
    let out;
    try { out = sim.run('JSON.stringify(runDaily_(' + JSON.stringify(d ? d[1] : sim.run('today_()')) + '))'); } catch (e) { out = JSON.stringify({ error: String(e) }); }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(out);
    return;
  }
  if (url === '/__mails') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(sim.mails, null, 2));
    return;
  }
  // 統一入口（隔壁的 cgu-coic-portal）也放在 /portal/，接同一個模擬後端
  if (url.indexOf('/portal/') === 0) {
    if (url === '/portal/config.json') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ apiUrl: '/api' })); return; }
    const pf = path.join(ROOT, '..', 'cgu-coic-portal', url.slice('/portal/'.length) || 'index.html');
    if (!fs.existsSync(pf)) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(pf)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(pf).pipe(res);
    return;
  }
  let file = url.indexOf('/shared/') === 0 ? path.join(ROOT, url) : path.join(ROOT, 'web', url === '/' ? 'index.html' : url);
  // 資料夾網址（例 /guide/）給裡面的 index.html，同 GitHub Pages
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log('http://localhost:' + port + '/（寄出的信看 /__mails）'));
