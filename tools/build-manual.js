/**
 * 組管理者說明：manual/管理者說明.html 的 img/xxx.png 換成內嵌圖片（先轉 JPEG 縮小），寫成 gas/StaffManual.html。
 * gas/StaffManual.html 不進 git；deploy.sh 推到 Apps Script，後端 manual.get 只給登入的管理者。
 * 沒有 manual/ 資料夾時什麼都不做（例：在別台電腦只有公開 repo）。
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'manual', '管理者說明.html');
const OUT = path.join(ROOT, 'gas', 'StaffManual.html');
if (!fs.existsSync(SRC)) { console.log('沒有 manual/，略過管理者說明'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'manual-'));
let html = fs.readFileSync(SRC, 'utf8');
html = html.replace(/src="img\/([\w-]+)\.png"/g, (m, name) => {
  const png = path.join(ROOT, 'manual', 'img', name + '.png');
  if (!fs.existsSync(png)) throw new Error('找不到圖片 ' + png);
  let data, mime = 'image/jpeg';
  try {
    const jpg = path.join(tmp, name + '.jpg');
    execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82', png, '--out', jpg], { stdio: 'ignore' });
    data = fs.readFileSync(jpg);
  } catch (e) { data = fs.readFileSync(png); mime = 'image/png'; }
  return 'src="data:' + mime + ';base64,' + data.toString('base64') + '"';
});
fs.writeFileSync(OUT, html);
console.log('管理者說明 → gas/StaffManual.html（' + Math.round(fs.statSync(OUT).size / 1024) + ' KB）');
