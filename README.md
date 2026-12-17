# 空間門禁申請系統（cgu-coic-space）

學院研究空間的門禁申請：線上申請 → 紙本簽核（指導教授、系主任、院長）→ 系秘核可 → 門禁管理人讀卡 → 錄卡人員到卡機設定 → 開通 → 登記借用物品 → 到期刪卡。換卡不重簽。空間是設定資料，其他教室新增一筆設定就能用。

- 規格：[docs/規格書.md](docs/規格書.md)（唯一來源，改規格先改這裡）
- 部署：[docs/部署步驟.md](docs/部署步驟.md)
- 架構比照 cgu-coic-asset：前端 GitHub Pages、後端 Apps Script（同一個單位專用 Google 帳號，自己的試算表）。
- **本 repo 不含任何學校資料**；名單、掃描檔都在 Google 帳號。

## 結構

| 資料夾 | 內容 |
| --- | --- |
| `shared/` | 前後端共用的規則（純 JavaScript，`*.test.js` 為單元測試） |
| `gas/` | Apps Script 後端（`deploy.sh` 會把 shared/ 複製進來再推送） |
| `web/` | 前端網頁 |
| `tools/gas-sim.js` | Apps Script 模擬器：在 node 上跑整個後端 |
| `tools/flow.test.js` | 在模擬器上跑完整流程（申請→開通→到期、換卡、取消、排程、舊表複製） |
| `tools/dev-server.js` | 本機試用：網頁＋模擬後端 |

## 測試與本機試用

```sh
node --test shared/*.test.js tools/*.test.js   # 全部測試
node tools/dev-server.js --demo                # 開 http://localhost:8787/，右上角輸入 Email 登入
```

dev-server 預先建好的帳號：`super@example.edu`（Super）、`sec@example.edu`（Admin／核可人）、`gate@example.edu`（門禁管理人）、`worker@example.edu`（錄卡人員）、`office@example.edu`（物品登記人）。系統寄出的信看 `http://localhost:8787/__mails`。資料只在記憶體，關掉就沒了。
