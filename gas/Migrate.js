/**
 * 舊「門禁設定」試算表複製（Super）：只讀舊表，只複製目前已發卡的人，舊表一個字都不改。見 docs/規格書.md 第 13 節。
 * 先 migrate.preview 看清單，確認後 migrate.commit；同一列複製過就跳過（可重跑）。
 * 舊表 ID 記在指令碼屬性 LEGACY_SHEET_ID（編輯器執行 setLegacySheetId('<ID>')），分頁名稱＝空間代碼。
 */

function legacySource_(spaceCode) {
  const id = PropertiesService.getScriptProperties().getProperty('LEGACY_SHEET_ID');
  if (!id) throw new AppError('NOT_CONFIGURED', '還沒設定舊表：請在 Apps Script 編輯器執行 setLegacySheetId(\'舊表 ID\')');
  const sh = SpreadsheetApp.openById(id).getSheetByName(spaceCode);
  if (!sh) throw new AppError('NOT_FOUND', '舊表沒有「' + spaceCode + '」分頁');
  const range = sh.getDataRange();
  const values = range.getValues();
  const struck = range.getFontLines().map(function (row) { return row.map(function (l) { return l === 'line-through'; }); });
  return { values: values, struck: struck };
}

function migrateSource_(row) {
  return '舊表 ' + row.space + ' 第 ' + row.row + ' 列';
}

function migratePlan_(spaceCode) {
  const space = space_(spaceCode);
  const src = legacySource_(spaceCode);
  const res = mapLegacyRows(src.values, src.struck, parseSeats(space['座位編號']));
  if (res.error) throw new AppError('BAD_REQUEST', res.error);
  const copied = {};
  readRows_(regSheet_()).forEach(function (r) { if (r['來源']) copied[r['來源']] = r['單號']; });
  res.rows.forEach(function (x) {
    x.space = spaceCode;
    x.copiedAs = copied[migrateSource_(x)] || '';
  });
  return { space: space, rows: res.rows };
}

function migratePreview_(payload) {
  const plan = migratePlan_(String(payload.space || 'Lab0306'));
  return {
    rows: plan.rows,
    include: plan.rows.filter(function (x) { return x.include && !x.copiedAs; }).length,
    already: plan.rows.filter(function (x) { return x.copiedAs; }).length,
  };
}

function migrateCommit_(payload, actor) {
  const plan = migratePlan_(String(payload.space || 'Lab0306'));
  const todo = plan.rows.filter(function (x) { return x.include && !x.copiedAs; });
  if (!todo.length) return { created: 0 };
  const regSh = regSheet_();
  const ids = readRows_(regSh).map(function (r) { return r['單號']; });
  const itemSh = itemSheet_();
  const itemIds = readRows_(itemSh).map(function (i) { return i['明細編號']; });
  const busy = readRows_(itemSh);
  const now = now_();
  const today = today_();
  const regs = [], items = [];
  todo.forEach(function (x) {
    const id = nextId('M', ids, today);
    ids.push(id);
    const d = x.data;
    regs.push({
      '單號': id, '狀態': REG_ACTIVE, '空間': plan.space['空間代碼'], '姓名': d['姓名'], '學號': d['學號'], 'Email': d['Email'],
      '指導教授': d['指導教授'], '國籍': d['國籍'], '身分': d['身分'], '入學期程': d['入學期程'], '申請時間': now,
      '座位': d['座位'], '卡號': d['卡號'], '機上卡號': d['卡號'], '開通時間': now, '核准起始日': today, '核准結束日': '',
      '來源': migrateSource_(x), '管理備註': ['舊表複製', d['舊表狀態'] ? '舊表狀態 ' + d['舊表狀態'] : '', d['備註']].filter(Boolean).join('；'),
    });
    x.items.forEach(function (it) {
      if (itemConflict(busy.concat(items), it['類別'], it['編號'])) return;
      const iid = nextItemId(itemIds);
      itemIds.push(iid);
      items.push({ '明細編號': iid, '登記單號': id, '空間': plan.space['空間代碼'], '學號': d['學號'], '姓名': d['姓名'],
        '類別': it['類別'], '編號': it['編號'], '狀態': ITEM_OUT, '借出時間': now, '借出經手': '舊表複製', '備註': '舊表複製' });
    });
  });
  appendRows_(regSh, regs);
  appendRows_(itemSh, items);
  writeLog_(actor, '舊表複製', '登記單', plan.space['空間代碼'], '', { 登記單: regs.length, 物品: items.length, 單號: regs.map(function (r) { return r['單號']; }).join(',') }, '', '網頁');
  return { created: regs.length, items: items.length };
}
