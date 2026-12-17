/**
 * 資料結構定義：試算表檔案、分頁與欄位。見 docs/規格書.md 第 12 節。
 * 只能新增欄位（加在最後），不可改名或刪除；setup() 會自動補上缺少的欄位。
 */

const TZ = 'Asia/Taipei';

const LOG_COLUMNS = ['時間', '操作者Email', '操作者姓名', '動作', '對象類型', '對象鍵', '改前', '改後', '原因', '來源'];

const EDIT_COLUMNS = ['修改時間', '修改者'];

const REG_COLUMNS = ['單號', '狀態', '空間'].concat(APPLY_FIELDS.map(function (f) { return f.name; })).concat([
  '同意時間', '申請時間', '簽名表期限', '簽核單', '簽名表交齊時間', '簽名表交齊經手', '核可時間', '核可經手',
  '核准起始日', '核准結束日', '座位', '卡號', '讀卡時間', '讀卡經手', '機上卡號', '開通時間', '到期提醒',
  '結束原因', '未核可原因', '終止時間', '來源', '已遮蔽', '管理備註', '語言', '排序', '排序說明',
  '順位', '舊學號', '讀卡提醒', '確認期別', '確認期限', '確認碼', '確認結果', '最近確認', '延長次數',
]).concat(EDIT_COLUMNS);

const CHANGE_COLUMNS = ['單號', '狀態', '登記單號', '學號', '姓名', '手機', 'Email', '原因', '說明', '舊卡號', '新卡號',
  '申請時間', '申請來源', '核可時間', '核可經手', '未核可原因', '讀卡時間', '讀卡經手', '終止時間', '已遮蔽', '語言'].concat(EDIT_COLUMNS);

const TASK_COLUMNS = ['工作編號', '類型', '狀態', '空間', '卡號', '學號', '姓名', '座位', '登記單號', '來源單號', '建立時間',
  '完成時間', '完成經手', '備註'];

const ITEM_COLUMNS = ['明細編號', '登記單號', '空間', '學號', '姓名', '類別', '編號', '狀態', '借出時間', '借出經手',
  '歸還時間', '歸還經手', '外部借用單號', '備註'];

/** key 對應指令碼屬性 SHEET_<key>；name 為檔名。 */
const SCHEMA = {
  DATA: {
    name: '空間門禁資料',
    sheets: {
      '登記單': REG_COLUMNS,
      '換卡單': CHANGE_COLUMNS,
      '卡機工作': TASK_COLUMNS,
      '借用物品': ITEM_COLUMNS,
    },
  },
  SYSTEM: {
    name: '空間門禁設定',
    sheets: {
      '空間': SPACE_FIELDS.concat(EDIT_COLUMNS),
      '管理者': ['Email', '姓名', '等級', '狀態', '備註', '建立時間'].concat(EDIT_COLUMNS),
      '設定': ['鍵', '值', '說明'].concat(EDIT_COLUMNS),
      '指導教授': ['中文', '英文', '狀態', '排序'],
      '物品類別': ['代碼', '名稱', '狀態', '排序'],
      // 身分 → 候補順位（1：在學研究生；2：交換生及其他）。規則見 shared/reg.js
      '身分順位': ['身分', '順位'],
      // 統一入口的入口清單（https://cgu-coic-asset.github.io/portal/）。規則見 shared/portal.js
      '入口': PORTAL_FIELDS.concat(EDIT_COLUMNS),
    },
  },
};

const ROOT_FOLDER_NAME = '空間門禁申請系統';
/** parent：上層資料夾的 key。 */
const FOLDERS = [
  { key: 'DATA', name: '資料', parent: 'ROOT' },
  { key: 'SCAN', name: '簽核單', parent: 'ROOT' },
];

function regSheet_() { return schemaSheet_('DATA', '登記單'); }
function changeSheet_() { return schemaSheet_('DATA', '換卡單'); }
function taskSheet_() { return schemaSheet_('DATA', '卡機工作'); }
function itemSheet_() { return schemaSheet_('DATA', '借用物品'); }
function spaceSheet_() { return schemaSheet_('SYSTEM', '空間'); }
function adminSheet_() { return schemaSheet_('SYSTEM', '管理者'); }
function settingSheet_() { return schemaSheet_('SYSTEM', '設定'); }
function advisorSheet_() { return schemaSheet_('SYSTEM', '指導教授'); }
function categorySheet_() { return schemaSheet_('SYSTEM', '物品類別'); }
function portalSheet_() { return schemaSheet_('SYSTEM', '入口'); }
function tierSheet_() { return schemaSheet_('SYSTEM', '身分順位'); }
