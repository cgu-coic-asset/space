/**
 * 使用說明的截圖與範例信：在本機模擬環境（dev-server --demo，全部是虛構資料）跑一遍各角色的流程，
 * 截圖存到 web/guide/img/，範例信存成 web/guide/mails.json。
 * 用法：node tools/guide-shots.js（需要 playwright；本機可用 NODE_PATH 指到已安裝 playwright 的 node_modules）
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'web', 'guide', 'img');
// 管理者畫面（b、c、d、e、f、g 開頭）存到 manual/img：不放公開網站，只進管理者說明
const STAFF = path.join(ROOT, 'manual', 'img');
const PORT = 8791;
const B = 'http://localhost:' + PORT + '/';
const SEC = 'sec@example.edu', GATE = 'gate@example.edu', WORKER = 'worker@example.edu', OFFICE = 'office@example.edu', SUPER = 'super@example.edu';

const call = async (action, payload, email) =>
  (await fetch(B + 'api', { method: 'POST', body: JSON.stringify({ action, payload, idToken: email ? 'dev:' + email : undefined }) })).json();
const mails = async () => (await fetch(B + '__mails')).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.mkdirSync(STAFF, { recursive: true });
  const server = spawn(process.execPath, [path.join(__dirname, 'dev-server.js'), String(PORT), '--demo'], { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(B + 'config.json'); break; } catch (e) { await sleep(200); } }
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 860 }, locale: 'zh-TW' });
  const page = await ctx.newPage();
  // 截圖時藏起開發用的 Email 登入框（正式網站是 Google 登入鍵）
  const hideDev = () => page.addStyleTag({ content: '#devEmail,#devLogin,#who label,.toast{display:none!important}' });
  // 換頁：同一份網頁只改 hash（跟使用者點連結一樣），再等畫面出現
  const go = async (hash, sel) => {
    if (!page.url().startsWith(B)) await page.goto(B);
    await page.evaluate((h) => { if (location.hash === h) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = h; }, hash);
    if (sel) {
      try { await page.waitForSelector(sel, { timeout: 15000 }); } catch (e) {
        await page.screenshot({ path: path.join(OUT, '_error.png') });
        throw new Error('等不到 ' + sel + '（' + hash + '）：' + (await page.textContent('#view')).slice(0, 200));
      }
    }
    await hideDev(); await sleep(250);
  };
  const shot = async (name, sel, opts) => {
    const o = opts || {};
    const file = path.join(/^[b-g]\d/.test(name) ? STAFF : OUT, name + '.png');
    if (sel) await page.locator(sel).first().screenshot({ path: file });
    else await page.screenshot({ path: file, fullPage: !!o.full });
    console.log('  ' + name);
  };
  const setLang = async (lang) => { await page.evaluate((l) => localStorage.setItem('space.lang', l), lang); await page.reload(); };
  // 換身分：改存好的登入資訊後重新載入，讓網頁重新讀取登入狀態
  const login = async (email) => {
    await page.evaluate((e) => localStorage.setItem('space.idToken', 'dev:' + e), email);
    await page.goto(B + '#/'); await page.reload(); await page.waitForSelector('#nav:not([hidden])');
  };
  const logout = async () => {
    await page.evaluate(() => localStorage.removeItem('space.idToken'));
    await page.goto(B + '#/'); await page.reload(); await page.waitForSelector('.big-link');
  };

  console.log('申請人');
  await page.goto(B);
  for (const lang of ['zh', 'en']) {
    await setLang(lang);
    await go('#/', '.big-link'); await shot('a1-home-' + lang);
    await go('#/apply/Lab0306', '#applyForm');
    await page.fill('#a-name', lang === 'zh' ? '張同學' : 'Sam Lee');
    await page.fill('#a-sid', lang === 'zh' ? 'M1149101' : 'M1149102');
    await page.fill('#a-dept', lang === 'zh' ? '人工智慧學系' : 'Artificial Intelligence');
    await page.fill('#a-phone', lang === 'zh' ? '0900000101' : '0900000102');
    await page.fill('#a-email', lang === 'zh' ? 'student101@example.edu' : 'student102@example.edu');
    await page.selectOption('#a-adv', { index: 3 });
    await page.fill('#a-nat', lang === 'zh' ? '中華民國' : 'Malaysia');
    await page.selectOption('#a-id', '碩士生 Master');
    await page.fill('#a-enr', '115-1');
    await page.fill('#a-purpose', lang === 'zh' ? '大型語言模型的推理能力研究' : 'Reasoning in large language models');
    await page.check('#a-agree');
    await shot('a2-apply-' + lang, '#applyForm');
    await sleep(8300);
    await page.click('#applyBtn'); await page.waitForSelector('#printBtn');
    await shot('a3-applied-' + lang, '#view');
  }

  // 簽名表（只截第一位申請人的；中英對照）
  await setLang('zh');
  await go('#/lookup', '#lkForm');
  await page.fill('#lk-id', 'S' + (await page.evaluate(() => new Date().toISOString().slice(0, 10).replace(/-/g, ''))) + '-06');
  await page.fill('#lk-contact', 'student101@example.edu'); await page.click('#lkBtn'); await page.waitForSelector('#printBtn');
  await shot('a4-lookup-zh', '#view');
  await page.evaluate(() => { window.print = () => {}; });
  await page.click('#printBtn'); await sleep(1200);
  await page.emulateMedia({ media: 'print' });
  await page.pdf({ path: path.join(OUT, 'form.pdf'), preferCSSPageSize: true });
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => document.body.classList.remove('printing'));
  console.log('  form.pdf');
  // 簽名表圖片（需要 pdftoppm；沒有就只留 PDF）
  try { require('child_process').execSync('pdftoppm -png -r 130 -singlefile form.pdf form', { cwd: OUT }); console.log('  form.png'); } catch (e) { console.log('  （沒有 pdftoppm，略過 form.png）'); }

  // 忘記單號、換卡
  for (const lang of ['zh', 'en']) {
    await setLang(lang);
    await go('#/lookup', '#lkForm');
    await page.click('details summary'); await sleep(200);
    await shot('a5-forgot-' + lang, 'details');
    await go('#/change', '#chForm');
    await shot('a6-change-' + lang, '#view');
  }

  console.log('核可人（系秘）');
  const today = await page.evaluate(() => new Date().toISOString().slice(0, 10));
  const id = (n) => 'S' + today.replace(/-/g, '') + '-' + String(n).padStart(2, '0');
  const S06 = id(6), S07 = id(7);
  await setLang('zh'); await login(SEC);
  await go('#/admin', 'section.card'); await shot('b1-dashboard', '#view');
  await go('#/reg/' + S06, '#scanUp');
  await page.setInputFiles('#scanFile', { name: 'signed.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 demo') });
  await page.click('#scanUp'); await page.waitForSelector('#signedBtn:not([disabled])'); await sleep(300);
  await shot('b2-signed', 'section.card');
  await page.click('#signedBtn'); await page.waitForSelector('#apForm'); await sleep(300);
  await shot('b3-approve', '#apForm >> xpath=ancestor::section');

  // 讓空間滿員，示範候補與調整排序
  const space = (await call('space.list', {}, SUPER)).data.rows.find((s) => s['空間代碼'] === 'Lab0306');
  await call('space.save', { space: Object.assign({}, space, { '人數上限': '3' }) }, SUPER);
  await call('reg.uploadScan', { id: S07, mime: 'application/pdf', data: 'JVBERg==' }, SEC);
  await call('reg.signed', { id: S07 }, SEC);
  const ex = (await call('reg.apply', { '空間': 'Lab0306', '姓名': 'Ana García', '無學號': true, '系所': 'Exchange', 'Email': 'ana@example.edu', '指導教授': '張賢宗', '國籍': 'Spain',
    '身分': '短期交換學生 Exchange', '預計起始日': today, '預計結束日': today, '研究內容': 'Robotics', '同意': true, '語言': 'en', _meta: { elapsed: 30 } })).data.reg;
  await call('reg.uploadScan', { id: ex['單號'], mime: 'application/pdf', data: 'JVBERg==' }, SEC);
  await call('reg.signed', { id: ex['單號'] }, SEC);
  await go('#/admin', '.queue'); await shot('b4-queue', 'section.card');
  await page.click('[data-move="' + ex['單號'] + '"][data-to="1"]'); await page.waitForSelector('dialog[open]');
  await page.fill('#mvWhy', '計畫急需，經院長同意'); await sleep(200);
  await shot('b5-move-dialog', 'dialog');
  await page.click('dialog button[value=ok]'); await sleep(500);
  await go('#/admin', '.queue'); await shot('b6-queue-moved', 'section.card');

  // 申請人看到的候補畫面（不顯示名次）
  await logout();
  for (const lang of ['zh', 'en']) {
    await setLang(lang);
    await go('#/lookup', '#lkForm');
    await page.fill('#lk-id', S07); await page.fill('#lk-contact', 'student102@example.edu'); await page.click('#lkBtn'); await page.waitForSelector('#lkOut dl');
    await shot('a7-waitlist-' + lang, '#lkOut');
  }
  await call('space.save', { space: Object.assign({}, space, { '人數上限': '24' }) }, SUPER);

  console.log('門禁管理人、錄卡人員、物品登記人');
  await setLang('zh'); await login(GATE);
  const S02 = id(2);
  await go('#/reg/' + S02, '#rcForm');
  await page.check('input[name=identityChecked]'); await page.fill('#rcCard', '10002002');
  await shot('c1-readcard', '#rcForm >> xpath=ancestor::section');
  await page.click('#rcBtn'); await sleep(600);
  await login(WORKER);
  await go('#/tasks', '.task'); await shot('d1-tasks', '#view');
  const doneBtn = page.locator('[data-done]').first();
  await doneBtn.click(); await page.waitForSelector('dialog[open]');
  await sleep(200);
  await shot('d2-done-dialog', 'dialog');
  await page.click('dialog button[value=ok]'); await sleep(600);
  await login(OFFICE);
  const S04 = id(4);
  await go('#/reg/' + S04, '#itForm');
  await page.selectOption('#itCat', 'EXT'); await page.fill('#itCode', '269'); await page.click('#itBtn'); await sleep(600);
  await shot('e1-items', '#itForm >> xpath=ancestor::section');

  console.log('換卡');
  const lost = (await call('change.apply', { '學號': 'M1149005', '聯絡': 'm1149005@example.edu', '原因': '遺失 Lost', '說明': '在圖書館遺失', '語言': 'zh', _meta: { elapsed: 30 } })).data.change['單號'];
  await login(SEC);
  await go('#/change/' + lost, '#cApprove'); await shot('f1-change-approve', '#view');
  await page.click('#cApprove'); await sleep(600);
  await login(GATE);
  await go('#/change/' + lost, '#crForm'); await shot('f2-change-read', '#crForm >> xpath=ancestor::section');

  console.log('查詢、名單、設定');
  await login(SEC);
  await go('#/search?q=M1149005', '#sOut section'); await shot('g1-search', '#view');
  await go('#/overview/Lab0306', 'table'); await shot('g2-overview', '#view');
  await go('#/spaces', 'table'); await shot('g3-spaces', '#view');
  await go('#/space/Lab0306', '#spForm'); await shot('g4-space-edit', '#view', { full: true });
  await go('#/settings', '#stForm'); await shot('g5-settings', '#view');
  await login(SUPER);
  await go('#/admins', 'table'); await shot('g6-accounts', '#view');

  console.log('每月使用確認');
  const t = new Date(); const first = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 2, 1)).toISOString().slice(0, 10);
  await fetch(B + '__daily?d=' + first);
  const all = await mails();
  const conf = all.filter((m) => /#\/confirm\//.test(m.body));
  await logout();
  for (const lang of ['zh', 'en']) {
    await setLang(lang);
    const code = /#\/confirm\/([0-9a-f]+)/.exec(conf[0].body)[1];
    await go('#/confirm/' + code, '#cfKeep'); await shot('a8-confirm-' + lang, '#view');
  }

  // 手機畫面
  const phone = await browser.newPage({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, locale: 'zh-TW' });
  await phone.goto(B); await phone.evaluate(() => localStorage.setItem('space.lang', 'zh'));
  await phone.goto(B + '#/apply/Lab0306'); await phone.waitForSelector('#applyForm');
  await phone.addStyleTag({ content: '#devEmail,#devLogin,#who label{display:none!important}' }); await sleep(300);
  await phone.screenshot({ path: path.join(OUT, 'a9-phone-apply.png') }); console.log('  a9-phone-apply');

  // 範例信：每種挑一封
  const pick = (re) => all.find((m) => re.test(m.subject));
  const sample = {
    applied: pick(/已收到門禁申請/), formFull: pick(/滿員候補|waiting list/), approved: pick(/已核可/), opened: pick(/已開通/),
    tasks: pick(/卡機工作/), confirm: conf[0], watch: pick(/候補排序調整/), change: pick(/換卡待核可/),
  };
  // 信裡的連結換成正式網址
  fs.writeFileSync(path.join(ROOT, 'web', 'guide', 'mails.json'), JSON.stringify(sample, null, 2).split(B).join('https://cgu-coic-asset.github.io/space/'));
  console.log('  mails.json');

  await browser.close();
  server.kill();
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
process.on('exit', () => { try { require('child_process').execSync('lsof -ti:' + PORT + ' | xargs kill 2>/dev/null'); } catch (e) { /* 已關閉 */ } });
