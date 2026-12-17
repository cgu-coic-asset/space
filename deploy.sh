#!/bin/sh
# 推送後端程式並更新「同一個」部署，/exec 網址維持不變。
# 用法：./deploy.sh "這次改了什麼"
# 第一次部署前：照 docs/部署步驟.md 建立 Apps Script 專案、.clasp.json，並把部署 ID 填在下面。
set -e
cd "$(dirname "$0")"
DEPLOYMENT_ID=${DEPLOYMENT_ID:-AKfycbwMOGqLve-JeRNlwpYx7ZnlcVpLmT7qAs_Ouv2XfmmYdwVsQkX_0SbEQQ4_FkY0TTC_Yw}

# 1. 規則單元測試＋模擬器上的完整流程測試
node --test shared/*.test.js tools/*.test.js

# 2. 組管理者說明（本機 manual/ → gas/StaffManual.html，不進 git）
node tools/build-manual.js

# 3. 把 shared/ 複製進 gas/（檔名加 shared_ 前綴，不進 git）
rm -f gas/shared_*.js
for f in shared/*.js; do
  case "$f" in *.test.js) continue ;; esac
  cp "$f" "gas/shared_$(basename "$f")"
done

# 4. 推送並更新部署
clasp push --force
if [ -z "$DEPLOYMENT_ID" ]; then
  echo "還沒填 DEPLOYMENT_ID：第一次請在 Apps Script 編輯器「部署 → 新增部署作業 → 網頁應用程式」，再把部署 ID 填進 deploy.sh"
  exit 1
fi
clasp update-deployment "$DEPLOYMENT_ID" --description "${1:-更新}"
