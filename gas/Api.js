/**
 * 動作路由：每個動作登記需要的權限、是否為寫入、處理函式。
 * 寫入動作一律取得指令碼鎖，避免同時寫入互相覆蓋。各空間的負責人檢查在處理函式裡（requireDuty_）。
 */

function actions_() {
  return {
    'version': { handler: function () { return { version: APP_VERSION }; } },
    'whoami': {
      handler: function (payload, actor) {
        return { email: actor.email, name: actor.name, role: actor.role, loggedIn: actor.loggedIn,
          duties: actor.loggedIn ? myDuties(actor.email, spaces_()) : {} };
      },
    },
    // 申請人（免登入）
    'public.init': { perm: 'public', handler: publicInit_ },
    'portal.list': { perm: 'public', handler: portalList_ },
    'portal.save': { perm: 'settings.edit', write: true, handler: portalSave_ },
    'reg.apply': { perm: 'public', write: true, handler: regApply_ },
    'lookup': { perm: 'public', handler: lookup_ },
    'lookup.resend': { perm: 'public', write: true, handler: lookupResend_ },
    'confirm.get': { perm: 'public', handler: confirmGet_ },
    'card.report': { perm: 'public', write: true, handler: cardReport_ },
    'confirm.answer': { perm: 'public', write: true, handler: confirmAnswer_ },
    'change.apply': { perm: 'public', write: true, handler: changeApply_ },
    // 管理：查詢與清單
    'dashboard': { perm: 'manage.view', handler: dashboard_ },
    'search': { perm: 'manage.view', handler: search_ },
    'manual.get': { perm: 'manage.view', handler: manualGet_ },
    'overview': { perm: 'manage.view', handler: overview_ },
    'reg.list': { perm: 'manage.view', handler: regList_ },
    'reg.get': { perm: 'manage.view', handler: regGet_ },
    'reg.scan': { perm: 'manage.view', handler: regScan_ },
    'change.list': { perm: 'manage.view', handler: changeList_ },
    'change.get': { perm: 'manage.view', handler: changeGet_ },
    'task.list': { perm: 'manage.view', handler: taskList_ },
    'space.list': { perm: 'manage.view', handler: spaceList_ },
    // 管理：流程（再依空間負責人檢查）
    'reg.uploadScan': { perm: 'manage.work', write: true, handler: regUploadScan_ },
    'reg.signed': { perm: 'manage.work', write: true, handler: regSigned_ },
    'reg.approve': { perm: 'manage.work', write: true, handler: regApprove_ },
    'reg.reject': { perm: 'manage.work', write: true, handler: regReject_ },
    'reg.readCard': { perm: 'manage.work', write: true, handler: regReadCard_ },
    'reg.end': { perm: 'manage.work', write: true, handler: regEnd_ },
    'reg.setEnd': { perm: 'manage.work', write: true, handler: regSetEnd_ },
    'reg.move': { perm: 'manage.work', write: true, handler: regMove_ },
    'reg.setSid': { perm: 'manage.work', write: true, handler: regSetSid_ },
    'reg.setCard': { perm: 'card.edit', write: true, handler: regSetCard_ },
    'reg.adminEdit': { perm: 'data.edit', write: true, handler: regAdminEdit_ },
    'reg.remindConfirm': { perm: 'manage.work', write: true, handler: regRemindConfirm_ },
    'reg.note': { perm: 'manage.work', write: true, handler: regNote_ },
    'reg.cancel': { perm: 'reg.cancel', write: true, handler: regCancel_ },
    'change.approve': { perm: 'manage.work', write: true, handler: changeApprove_ },
    'change.reject': { perm: 'manage.work', write: true, handler: changeReject_ },
    'change.readCard': { perm: 'manage.work', write: true, handler: changeReadCard_ },
    'change.cancel': { perm: 'reg.cancel', write: true, handler: changeCancel_ },
    'task.done': { perm: 'manage.work', write: true, handler: taskDone_ },
    'task.doneMany': { perm: 'manage.work', write: true, handler: taskDoneMany_ },
    'task.redo': { perm: 'manage.work', write: true, handler: taskRedo_ },
    'task.setCard': { perm: 'manage.work', write: true, handler: taskSetCard_ },
    'task.cancelUnknown': { perm: 'reg.cancel', write: true, handler: taskCancelUnknown_ },
    'item.add': { perm: 'manage.work', write: true, handler: itemAdd_ },
    'item.return': { perm: 'manage.work', write: true, handler: itemReturn_ },
    // 設定
    'space.save': { perm: 'space.edit', write: true, handler: spaceSave_ },
    'settings.get': { perm: 'manage.view', handler: settingsGet_ },
    'settings.save': { perm: 'settings.edit', write: true, handler: settingsSave_ },
    'admin.list': { perm: 'user.manage', handler: adminList_ },
    'admin.save': { perm: 'user.manage', write: true, handler: adminSave_ },
    'log.list': { perm: 'log.view', handler: logList_ },
    'migrate.preview': { perm: 'migrate', handler: migratePreview_ },
    'migrate.commit': { perm: 'migrate', write: true, handler: migrateCommit_ },
  };
}

function handleRequest_(req) {
  const def = actions_()[req.action];
  if (!def) throw new AppError('UNKNOWN_ACTION', '未知的動作：' + req.action);

  const actor = getActor_(req);
  if (def.perm && !can(actor.role, def.perm)) {
    throw new AppError(actor.loggedIn ? 'FORBIDDEN' : 'UNAUTHENTICATED');
  }

  if (!def.write) {
    MEMO_ROWS_ = true;
    try {
      return { ok: true, data: def.handler(req.payload || {}, actor) };
    } finally {
      MEMO_ROWS_ = false;
      clearMemo_();
    }
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw new AppError('LOCK_TIMEOUT');
  try {
    return { ok: true, data: def.handler(req.payload || {}, actor) };
  } finally {
    clearMemo_();
    lock.releaseLock();
  }
}
