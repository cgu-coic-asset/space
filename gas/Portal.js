/**
 * 統一入口的入口清單：所有人都能讀（不含隱藏）；Admin、Super 可以整份編輯。
 * 分頁還沒有資料時回傳預設清單（資產管理、空間門禁）。
 */

function portalRows_() {
  const rows = readRows_(portalSheet_()).map(publicRow_);
  return rows.length ? rows : DEFAULT_PORTAL.map(function (e, i) { return Object.assign({ '排序': String(i + 1) }, e); });
}

/**
 * 訪客與一般登入者看的清單暫存在 CacheService（省掉開試算表約 1.5 秒）；在入口頁儲存時清掉。
 * 直接改試算表的「入口」分頁不會清暫存，最多 PORTAL_CACHE_TTL 秒後才看得到。
 */
var PORTAL_CACHE_TTL = 1800;
var PORTAL_CACHE_KEYS = ['portal:guest', 'portal:login'];

function clearPortalCache_() {
  try { CacheService.getScriptCache().removeAll(PORTAL_CACHE_KEYS); } catch (e) { /* 暫存服務暫時失敗不影響 */ }
}

/** payload：{ all }。all 只給能編輯的人（含隱藏的入口）。 */
function portalList_(payload, actor) {
  const canEdit = can(actor.role, 'settings.edit');
  if (!(payload.all && canEdit)) {
    const key = actor.loggedIn ? PORTAL_CACHE_KEYS[1] : PORTAL_CACHE_KEYS[0];
    const cache = CacheService.getScriptCache();
    let entries = null;
    try { entries = JSON.parse(cache.get(key) || 'null'); } catch (e) { entries = null; }
    if (!entries) {
      entries = publicPortal(portalRows_(), actor.loggedIn);
      try { cache.put(key, JSON.stringify(entries), PORTAL_CACHE_TTL); } catch (e) { /* 太大或服務失敗就不暫存 */ }
    }
    return { entries: entries, canEdit: canEdit, loggedIn: actor.loggedIn, email: actor.email };
  }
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
  clearPortalCache_();
  writeLog_(actor, '修改入口', '入口', '', before.map(function (r) { return r['名稱'] + '（' + r['狀態'] + '）'; }).join('、'),
    v.rows.map(function (r) { return r['名稱'] + '（' + r['狀態'] + '）'; }).join('、'), '', '網頁');
  return portalList_({ all: true }, actor);
}
