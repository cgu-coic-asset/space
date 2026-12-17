/**
 * 借用物品登記：物品登記人登記借出（類別＋編號）、按已歸還。規則在 shared/items.js；見 docs/規格書.md 第 8 節。
 */

function itemAdd_(payload, actor) {
  const reg = findReg_(payload.regId);
  requireDuty_(actor, spacesByCode_()[reg['空間']], DUTY_ITEMS);
  if (reg['狀態'] !== REG_ACTIVE) throw new AppError('BAD_REQUEST', '只有使用中的登記可以登記借用物品');
  const cat = normalizeCategory(payload.category);
  if (!categories_().some(function (c) { return c.code === cat; })) throw new AppError('BAD_REQUEST', '請從清單選物品類別');
  const code = normalizeItemCode(payload.code);
  if (!code.ok) throw new AppError('BAD_REQUEST', code.error);
  const sh = itemSheet_();
  const all = readRows_(sh);
  const busy = itemConflict(all, cat, code.code);
  if (busy) throw new AppError('DUPLICATE', cat + ' ' + code.code + ' 目前借給 ' + busy['姓名'] + '（' + busy['學號'] + '，' + busy['登記單號'] + '），請先按已歸還');
  const row = {
    '明細編號': nextItemId(all.map(function (i) { return i['明細編號']; })), '登記單號': reg['單號'], '空間': reg['空間'],
    '學號': reg['學號'], '姓名': reg['姓名'], '類別': cat, '編號': code.code, '狀態': ITEM_OUT, '借出時間': now_(),
    '借出經手': actor.email, '備註': String(payload.note || '').slice(0, 200),
  };
  appendRow_(sh, row);
  writeLog_(actor, '登記借出', '借用物品', row['明細編號'], '', { 登記單號: reg['單號'], 物品: cat + ' ' + code.code }, '', '網頁');
  return { item: row };
}

function itemReturn_(payload, actor) {
  const sh = itemSheet_();
  const item = findRow_(sh, '明細編號', String(payload.id || ''));
  if (!item) throw new AppError('NOT_FOUND', '找不到這筆借用');
  requireDuty_(actor, spacesByCode_()[item['空間']], DUTY_ITEMS);
  if (item['狀態'] !== ITEM_OUT) throw new AppError('BAD_REQUEST', '這筆已經歸還');
  const r = updateRow_(sh, item, { '狀態': ITEM_RETURNED, '歸還時間': now_(), '歸還經手': actor.email }, actor);
  writeLog_(actor, '登記歸還', '借用物品', item['明細編號'], r.before, r.after, item['類別'] + ' ' + item['編號'], '網頁');
  return { item: publicRow_(r.row) };
}
