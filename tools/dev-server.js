/**
 * 本機開發伺服器：網頁＋模擬的 Apps Script 後端（tools/gas-sim.js，資料只在記憶體，關掉就沒了）。
 * 用法：node tools/dev-server.js [port]，開 http://localhost:8787/
 * 登入：右上角輸入 Email（不必 Google）。預先建好的帳號：
 *   ericckfeng@gmail.com（Super）、sec@cgu.edu.tw（Admin，核可人）、gate@cgu.edu.tw（門禁管理人）、
 *   worker@gmail.com（錄卡人員）、office@cgu.edu.tw（物品登記人）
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

const SUPER = 'ericckfeng@gmail.com';
[['sec@cgu.edu.tw', 'Admin', '系秘'], ['gate@cgu.edu.tw', 'Staff', '門禁管理人'], ['worker@gmail.com', 'Staff', '工讀生'], ['office@cgu.edu.tw', 'Staff', '辦公室']]
  .forEach(([e, l, n]) => sim.call('admin.save', { Email: e, 等級: l, 姓名: n, 狀態: '啟用' }, SUPER));
const lab = sim.rows('SYSTEM', '空間').find((s) => s['空間代碼'] === 'Lab0306');
sim.call('space.save', { space: Object.assign({}, lab, {
  '核可人': 'sec@cgu.edu.tw', '門禁管理人': 'gate@cgu.edu.tw', '錄卡人員': 'worker@gmail.com, gate@cgu.edu.tw', '物品登記人': 'office@cgu.edu.tw',
  '聯絡信箱': 'coic-space@cgu.edu.tw', '報到說明': '週一至週五 10:00–16:00，帶學生證到 10 樓系辦找門禁管理人。',
  '報到說明英文': 'Mon–Fri 10:00–16:00, bring your student ID to the department office on 10F.',
  '開通說明': '需要椅子或 Locker，請到 10 樓系辦登記。', '開通說明英文': 'For a chair or locker, please register at the department office on 10F.',
}) }, SUPER);

if (process.argv.indexOf('--demo') !== -1) {
  const today = sim.run('today_()');
  const end = sim.run(`addMonthsInclusive('${today}', 6)`);
  const apply = (sid, name) => sim.call('reg.apply', {
    '空間': 'Lab0306', '姓名': name, '學號': sid, '系所': '人工智慧學系', '手機': '0912' + sid.slice(-6), 'Email': sid + '@cgu.edu.tw',
    '指導教授': '張賢宗', '國籍': 'Taiwan', '身分': '碩士生 Master', '預計起始日': today, '預計結束日': end, '研究內容': '大型語言模型研究', '同意': true,
    _meta: { elapsed: 30 },
  }).data.reg['單號'];
  const scan = (id) => sim.call('reg.uploadScan', { id, mime: 'application/pdf', name: 'demo.pdf', data: Buffer.from('%PDF-1.4 demo').toString('base64') }, 'sec@cgu.edu.tw');
  apply('M1149001', '王小明');
  const c = apply('M1149003', '陳大文'); scan(c); sim.call('reg.signed', { id: c }, 'sec@cgu.edu.tw'); sim.call('reg.approve', { id: c, seat: '3' }, 'sec@cgu.edu.tw');
  const d = apply('M1149004', 'Alex Lin'); scan(d); sim.call('reg.signed', { id: d }, 'sec@cgu.edu.tw'); sim.call('reg.approve', { id: d, seat: '4' }, 'sec@cgu.edu.tw');
  sim.call('reg.readCard', { id: d, card: '01234567', identityChecked: true }, 'gate@cgu.edu.tw');
  const e = apply('M1149005', '林美玲'); scan(e); sim.call('reg.signed', { id: e }, 'sec@cgu.edu.tw'); sim.call('reg.approve', { id: e, seat: '5' }, 'sec@cgu.edu.tw');
  sim.call('reg.readCard', { id: e, card: '07654321', identityChecked: true }, 'gate@cgu.edu.tw');
  const t = sim.rows('DATA', '卡機工作').find((x) => x['登記單號'] === e);
  sim.call('task.done', { id: t['工作編號'] }, 'worker@gmail.com');
  sim.call('item.add', { regId: e, category: 'CHAIR', code: '152' }, 'office@cgu.edu.tw');
  sim.call('item.add', { regId: e, category: 'LOCKER', code: '3F-L056' }, 'office@cgu.edu.tw');
  // 候補中（排在前面的都核可完才交簽名表，示範依序核可）
  const b = apply('M1149002', '李小華'); scan(b); sim.call('reg.signed', { id: b }, 'sec@cgu.edu.tw');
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
  const file = url.indexOf('/shared/') === 0 ? path.join(ROOT, url) : path.join(ROOT, 'web', url === '/' ? 'index.html' : url);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log('http://localhost:' + port + '/（寄出的信看 /__mails）'));
