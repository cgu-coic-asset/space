/**
 * 管理設定：管理者帳號、空間設定（含負責人）、系統設定、指導教授、物品類別。
 */

function adminList_(payload, actor) {
  const spaces = spaces_();
  return {
    rows: readRows_(adminSheet_()).map(function (r) {
      const d = myDuties(r['Email'], spaces);
      return Object.assign(publicRow_(r), { '負責工作': Object.keys(d).map(function (code) { return code + '：' + d[code].join('、'); }).join('；') });
    }),
    levels: ACCOUNT_LEVELS.filter(function (l) { return canManageLevel(actor.role, l); }),
  };
}

/** 新增或修改帳號。payload：{ Email, 姓名, 等級, 狀態, 備註 }。Admin 只能管 Staff。 */
function adminSave_(payload, actor) {
  const email = normalizeEmail(payload['Email']);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AppError('BAD_REQUEST', 'Email 格式不對');
  const level = normalizeLevel(payload['等級']);
  if (!canManageLevel(actor.role, level)) throw new AppError('FORBIDDEN', '您不能設定 ' + (level || payload['等級']) + ' 帳號');
  const status = payload['狀態'] === '停用' ? '停用' : '啟用';
  const sh = adminSheet_();
  const existing = findRow_(sh, 'Email', email, normalizeEmail);
  if (existing && !canManageLevel(actor.role, normalizeLevel(existing['等級']))) throw new AppError('FORBIDDEN', '您不能修改這個帳號');
  if (existing && email === normalizeEmail(actor.email) && (status === '停用' || level !== normalizeLevel(existing['等級']))) {
    throw new AppError('BAD_REQUEST', '不能停用或降級自己的帳號');
  }
  const fields = { 'Email': email, '姓名': String(payload['姓名'] || '').trim().slice(0, 50), '等級': level, '狀態': status,
    '備註': String(payload['備註'] || '').slice(0, 200) };
  if (existing) {
    const r = updateRow_(sh, existing, fields, actor);
    writeLog_(actor, '修改帳號', '管理者', email, r.before, r.after, '', '網頁');
  } else {
    appendRow_(sh, Object.assign({ '建立時間': now_() }, fields));
    writeLog_(actor, '新增帳號', '管理者', email, '', fields, '', '網頁');
  }
  clearAdminCache_();
  return adminList_({}, actor);
}

function spaceList_() {
  return { rows: spaces_().map(publicRow_), defaults: { maxMonths: settingInt(settings_(), '預設最長使用月數'), remindDays: settingInt(settings_(), '預設到期提醒天數') } };
}

/** 新增或修改空間。payload：{ isNew, space: {...} }。空間代碼建立後不改。 */
function spaceSave_(payload, actor) {
  const input = payload.space || {};
  const row = {};
  SPACE_FIELDS.forEach(function (f) { row[f] = String(input[f] === undefined || input[f] === null ? '' : input[f]).trim(); });
  ['核可人', '門禁管理人', '錄卡人員', '物品登記人'].forEach(function (d) { row[d] = parseEmails(row[d]).join(', '); });
  const sh = spaceSheet_();
  const all = readRows_(sh);
  const existing = all.find(function (s) { return s['空間代碼'] === row['空間代碼']; });
  if (payload.isNew && existing) throw new AppError('DUPLICATE', '空間代碼 ' + row['空間代碼'] + ' 已存在');
  if (!payload.isNew && !existing) throw new AppError('NOT_FOUND', '找不到空間 ' + row['空間代碼']);
  const errors = validateSpace(row, []);
  if (errors.length) throw new AppError('BAD_REQUEST', errors.join('；'), { errors: errors });
  const warnings = [];
  if (existing) {
    const occ = occupancy(readRows_(regSheet_()), row);
    if (occ.used > occ.capacity) warnings.push('目前占用 ' + occ.used + ' 人，已超過新的人數上限，之後要等有人結束才能再核可');
    const lost = occ.usedSeats.filter(function (s) { return occ.seats.length && occ.seats.indexOf(s) === -1; });
    if (lost.length) warnings.push('使用中的座位 ' + lost.join('、') + ' 不在新的座位清單裡');
    const r = updateRow_(sh, existing, row, actor);
    writeLog_(actor, '修改空間', '空間', row['空間代碼'], r.before, r.after, '', '網頁');
    if (parseInt(row['人數上限'], 10) > parseInt(existing['人數上限'], 10)) {
      notifyWatchers_(r.row, '人數上限提高為 ' + row['人數上限'], ['人數上限從 ' + existing['人數上限'] + ' 改為 ' + row['人數上限'] + '，名額 ' + occ.used + '／' + row['人數上限'] + '。', queueHeadText_(row['空間代碼'])],
        adminUrl_('admin'), actor.email);
    }
  } else {
    appendRow_(sh, Object.assign({ '修改時間': now_(), '修改者': actor.email }, row));
    writeLog_(actor, '新增空間', '空間', row['空間代碼'], '', row, '', '網頁');
  }
  return Object.assign(spaceList_(), { warnings: warnings });
}

function settingsGet_() {
  const tiers = readRows_(tierSheet_());
  return {
    tiers: tiers.length ? tiers.map(publicRow_) : IDENTITIES.map(function (x) { return { '身分': x, '順位': tierOf(x) }; }),
    settings: readRows_(settingSheet_()).map(publicRow_),
    advisors: readRows_(advisorSheet_()).map(publicRow_),
    categories: readRows_(categorySheet_()).map(publicRow_),
  };
}

/**
 * 存設定。payload：{ settings: { 鍵: 值 }, advisors: [{ 中文, 英文, 狀態 }], categories: [{ 代碼, 名稱, 狀態 }] }（有給才改）。
 * 指導教授、物品類別整張替換（排序依陣列順序）；停用的不出現在選單，舊資料照舊顯示。
 */
function settingsSave_(payload, actor) {
  if (payload.settings) {
    const sh = settingSheet_();
    const rows = readRows_(sh);
    Object.keys(payload.settings).forEach(function (k) {
      const v = String(payload.settings[k] || '').trim();
      if (YES_NO_SETTINGS.indexOf(k) !== -1) { if (['是', '否'].indexOf(v) === -1) throw new AppError('BAD_REQUEST', k + ' 只能填「是」或「否」'); }
      else if (k !== '系統網址' && v && !(parseInt(v, 10) > 0)) throw new AppError('BAD_REQUEST', k + ' 要是正整數');
      const row = rows.find(function (r) { return r['鍵'] === k; });
      if (row) {
        const r = updateRow_(sh, row, { '值': v }, actor);
        if (Object.keys(r.after).length) writeLog_(actor, '修改設定', '設定', k, r.before, r.after, '', '網頁');
      } else if (k in DEFAULT_SETTINGS || k === '系統網址') {
        appendRow_(sh, { '鍵': k, '值': v, '說明': SETTING_NOTES[k] || '', '修改時間': now_(), '修改者': actor.email });
        writeLog_(actor, '新增設定', '設定', k, '', v, '', '網頁');
      }
    });
  }
  if (payload.advisors) replaceList_(advisorSheet_(), '指導教授', payload.advisors.map(function (a) {
    return { '中文': String(a['中文'] || '').trim(), '英文': String(a['英文'] || '').trim(), '狀態': a['狀態'] === '停用' ? '停用' : '啟用' };
  }).filter(function (a) { return a['中文']; }), actor);
  if (payload.tiers) {
    const rows = payload.tiers.map(function (t) { return { '身分': String(t['身分'] || '').trim(), '順位': normalizeTier(t['順位']) }; })
      .filter(function (t) { return t['身分']; });
    const bad = rows.filter(function (t) { return !t['順位']; });
    if (bad.length) throw new AppError('BAD_REQUEST', '順位要是 1～' + MAX_TIER + ' 的整數：' + bad.map(function (t) { return t['身分']; }).join('、'));
    const before = readRows_(tierSheet_()).map(publicRow_);
    deleteRowsWhere_(tierSheet_(), function () { return true; });
    appendRows_(tierSheet_(), rows);
    writeLog_(actor, '修改身分順位', '身分順位', '', before, rows, '', '網頁');
  }
  if (payload.categories) replaceList_(categorySheet_(), '物品類別', payload.categories.map(function (c) {
    return { '代碼': normalizeCategory(c['代碼']), '名稱': String(c['名稱'] || '').trim(), '狀態': c['狀態'] === '停用' ? '停用' : '啟用' };
  }).filter(function (c) { return c['代碼']; }), actor);
  return settingsGet_();
}

function replaceList_(sh, label, rows, actor) {
  const before = readRows_(sh).map(publicRow_);
  deleteRowsWhere_(sh, function () { return true; });
  appendRows_(sh, rows.map(function (r, i) { return Object.assign({}, r, { '排序': String(i + 1) }); }));
  writeLog_(actor, '修改' + label, label, '', before, rows, '', '網頁');
}
