/**
 * 系統設定常數（非機密）。
 * Google 登入沿用 cgu-coic-asset 的 OAuth 用戶端（同一個網域 cgu-coic-asset.github.io）；換用戶端時前後端兩處都要改（web/config.json）。
 * 舊「門禁設定」試算表的 ID 不寫在這裡：在編輯器執行 setLegacySheetId('<ID>')，記在指令碼屬性 LEGACY_SHEET_ID。
 */

const OAUTH_CLIENT_ID = '807576907591-mcm8pl3h5q3jvvmht7fvtahvmoe63eaq.apps.googleusercontent.com';

/** 第一位 Super（只在管理者名單沒有 Super 時寫入）。 */
const INITIAL_ADMIN_EMAIL = 'ericckfeng@gmail.com';

/** 系統網址（信件裡的連結）；「設定」分頁的「系統網址」優先。 */
const DEFAULT_SITE_URL = 'https://cgu-coic-asset.github.io/space/';

/** 簽核單掃描檔大小上限（位元組）。 */
const SCAN_MAX_BYTES = 10 * 1024 * 1024;
const SCAN_MIMES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

/** 預設指導教授（setup 時寫入「指導教授」分頁，之後在設定頁維護）。取自表單版本 20241101。 */
const DEFAULT_ADVISORS = [
  ['許永真', 'Prof. Jane Yung-jen Hsu'], ['林桂傑', 'Prof. Kuei-Chieh Lin'], ['張賢宗', 'Prof. Hsien-Tsung Chang'],
  ['張啟仁', 'Prof. Chi-Jen Chang'], ['蘇豐文', 'Prof. Feng-Wen Su'], ['王佑中', 'Prof. Yu-Chung Wang'],
  ['鄭振牟', 'Prof. Chen-Mou Cheng'], ['陳冠甫', 'Prof. Kuan-Fu Chen'], ['Hojjat Baghban', 'Prof. Hojjat Baghban'],
  ['張書瑋', 'Prof. Shu-Wei Chang'], ['林英嘉', 'Prof. Ying-Chia Lin'], ['楊智淵', 'Prof. Chih-Yuan Yang'],
  ['許艾伶', 'Prof. Ai-Ling Hsu'], ['Renata Wong', 'Prof. Renata Wong'], ['馬誠佑', 'Prof. Cheng-Yu Ma'],
  ['賴旭昭', 'Prof. Hsu-Chao Lai'], ['魏怡嘉', 'Prof. Yi-Chia Wei'], ['邢正蓉', 'Prof. Cheng-Jung Hsing'],
];

/** 預設使用規範（表單版本 20241101 的條文；最後一條的聯絡方式改由空間設定的聯絡信箱、電話帶入，畫面與簽名表另外顯示）。 */
const DEFAULT_TERMS_ZH = [
  '1. 空間申請以有獨立研究空間需求之研究生為原則，並僅限於申請人本人研究及學習活動使用。期限最長為在學生在學期間或臨時座位空間因需關閉或當學年度結束。',
  '2. 申請人需詳閱本校《安全衛生工作守則》並有義務參加學校環安室舉行的安全衛生教育訓練（訓練時間另以電子郵件通知）。已完成訓練者需提供相關證明。',
  '3. 貴重器材及個人物品的保管責任由使用者自行負責。',
  '4. 環境整潔與安全由全體使用人員共同維護。個人廢棄物應隨手帶離，不得遺留。離開前應確保門窗關閉上鎖。',
  '5. 危急事故如火災或氣體洩漏或偵測警報系統發生時，現場人員應立即撤出並向值勤警衛報告 (03)211-8800 分機：5000。',
  '6. 違反使用規範或有對他人使用不當侵擾等行為情節嚴重者，將取消使用權。如有公共設備損壞或其他非緊急之異常情形，請向本院空間管理人回報（聯絡方式如下）。',
].join('\n');
const DEFAULT_TERMS_EN = [
  '1. Space application is limited to graduate students with a need for an independent research space, and may only be used by the applicant for their own research and academic activities.',
  '2. Applicants must review the Safety and Health Guidelines and attend the mandatory Environmental Safety and Health Training (schedules sent via email).',
  '3. Users are responsible for safeguarding personal and valuable items.',
  '4. Users share responsibility for cleanliness and safety. Dispose of waste and lock windows and doors before leaving.',
  '5. In emergencies (e.g., fire or gas leaks), evacuate immediately and report to security at (03) 211-8800 ext. 5000.',
  '6. Violations of the usage terms or infringement of others\' rights will result in revoked access. Report non-emergency issues or equipment damage to the space manager (contact below).',
].join('\n');

function setLegacySheetId(id) {
  PropertiesService.getScriptProperties().setProperty('LEGACY_SHEET_ID', String(id || '').trim());
  Logger.log('已記下舊表 ID');
}
