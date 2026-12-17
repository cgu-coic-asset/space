/**
 * 統一入口的入口清單：所有人都能讀（不含隱藏）；Admin、Super 可以整份編輯。
 * 分頁還沒有資料時回傳預設清單（資產管理、空間門禁）。
 */

function portalRows_() {
  const rows = readRows_(portalSheet_()).map(publicRow_);
  return rows.length ? rows : DEFAULT_PORTAL.map(function (e, i) { return Object.assign({ '排序': String(i + 1) }, e); });
}

/** payload：{ all }。all 只給能編輯的人（含隱藏的入口）。 */
function portalList_(payload, actor) {
  const canEdit = can(actor.role, 'settings.edit');
  const rows = portalRows_();
  return { entries: payload.all && canEdit ? rows.sort(function (a, b) { return (parseInt(a['排序'], 10) || 99) - (parseInt(b['排序'], 10) || 99); }) : publicPortal(rows, actor.loggedIn),
    canEdit: canEdit, loggedIn: actor.loggedIn, email: actor.email };
}

/** 整份替換。payload：{ entries }。 */
function portalSave_(payload, actor) {
  const v = validatePortal(payload.entries);
  if (!v.ok) throw new AppError('BAD_REQUEST', v.errors.join('；'), { errors: v.errors });
  const sh = portalSheet_();
  const before = readRows_(sh).map(publicRow_);
  deleteRowsWhere_(sh, function () { return true; });
  const now = now_();
  appendRows_(sh, v.rows.map(function (r) { return Object.assign({ '修改時間': now, '修改者': actor.email }, r); }));
  writeLog_(actor, '修改入口', '入口', '', before.map(function (r) { return r['名稱'] + '（' + r['狀態'] + '）'; }).join('、'),
    v.rows.map(function (r) { return r['名稱'] + '（' + r['狀態'] + '）'; }).join('、'), '', '網頁');
  return portalList_({ all: true }, actor);
}
