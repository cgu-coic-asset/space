/**
 * 卡機工作（純邏輯，前後端共用）：所有要到卡機上做的事（新增卡號、刪除卡號）都是一筆工作，錄卡人員看這一張清單。
 * 登記單的「機上卡號」記目前設在卡機上的卡；工作完成時更新它，結束流程依它決定要刪哪些卡。見 docs/規格書.md 第 7 節。
 */

if (typeof module !== 'undefined' && typeof machineCards === 'undefined') {
  var reg_ = require('./reg.js');
  var machineCards = reg_.machineCards;
  var withMachineCard = reg_.withMachineCard;
  var REG_WAIT_RECORD = reg_.REG_WAIT_RECORD;
  var REG_ACTIVE = reg_.REG_ACTIVE;
  var REG_WAIT_DELETE = reg_.REG_WAIT_DELETE;
  var REG_ENDED = reg_.REG_ENDED;
  var REG_VOID = reg_.REG_VOID;
}

var TASK_ADD = '新增卡號';
var TASK_DEL = '刪除卡號';
var TASK_PENDING = '待處理';
var TASK_DONE = '已完成';
var TASK_CANCELLED = '已取消';

/** 工作編號：T＋五位流水號。 */
function nextTaskId(existingIds) {
  let max = 0;
  (existingIds || []).forEach(function (id) {
    const m = /^T(\d+)$/.exec(String(id || ''));
    if (m && +m[1] > max) max = +m[1];
  });
  return 'T' + ('0000' + (max + 1)).slice(-5);
}

/** 清單排序：待處理在前；待處理中刪除卡號在前（安全優先）；再依建立時間。 */
function sortTasks(tasks) {
  return (tasks || []).slice().sort(function (a, b) {
    const pa = a['狀態'] === TASK_PENDING ? 0 : 1, pb = b['狀態'] === TASK_PENDING ? 0 : 1;
    if (pa !== pb) return pa - pb;
    if (pa === 0) {
      const da = a['類型'] === TASK_DEL ? 0 : 1, db = b['類型'] === TASK_DEL ? 0 : 1;
      if (da !== db) return da - db;
      return String(a['建立時間']).localeCompare(String(b['建立時間']));
    }
    return String(b['完成時間'] || b['建立時間']).localeCompare(String(a['完成時間'] || a['建立時間']));
  });
}

function pendingFor(tasks, regId) {
  return (tasks || []).filter(function (t) { return t['登記單號'] === regId && t['狀態'] === TASK_PENDING; });
}

/** 卡號未登記的刪除工作用空字串當卡號：卡機只認 8 碼內碼，要先由門禁管理人或 Admin 補內碼，錄卡人員才能做。 */
var UNKNOWN_CARD = '';

/**
 * 登記單要結束（到期、提前結束、取消）時的處理。
 * 回傳 { cancelTaskIds（還沒做的新增卡號改已取消）, deleteCards（要新增刪除卡號工作的卡）, state（下一個狀態） }。
 * 用過的（使用中、待刪卡）就算系統沒記到卡號，也產生一筆「需先補內碼」的刪除工作，避免卡機上還有卡、人還進得去。
 * 還沒開通、卡機上也沒有卡的 → 已作廢。
 */
function endPlan(reg, tasks) {
  const pending = pendingFor(tasks, reg['單號']);
  const cancelTaskIds = pending.filter(function (t) { return t['類型'] === TASK_ADD; }).map(function (t) { return t['工作編號']; });
  const pendingDel = pending.filter(function (t) { return t['類型'] === TASK_DEL; }).map(function (t) { return t['卡號']; });
  const cards = machineCards(reg);
  const deleteCards = cards.filter(function (c) { return pendingDel.indexOf(c) === -1; });
  const used = [REG_ACTIVE, REG_WAIT_DELETE].indexOf(reg['狀態']) !== -1;
  if (used && !cards.length && !pendingDel.length) deleteCards.push(UNKNOWN_CARD);
  let state;
  if (deleteCards.length || pendingDel.length) state = REG_WAIT_DELETE;
  else state = used ? REG_ENDED : REG_VOID;
  return { cancelTaskIds: cancelTaskIds, deleteCards: deleteCards, state: state };
}

/**
 * 一筆工作完成後，登記單要改的欄位。tasksAfter：這筆已標完成之後的全部工作。
 * 回傳 { changes, opened（剛開通）, ended（剛結束） }。
 */
function afterTaskDone(reg, task, tasksAfter, nowText) {
  const changes = {};
  let opened = false, ended = false;
  if (task['類型'] === TASK_ADD) {
    changes['機上卡號'] = withMachineCard(reg, task['卡號'], true);
    if (reg['狀態'] === REG_WAIT_RECORD && task['來源單號'] === reg['單號']) {
      changes['狀態'] = REG_ACTIVE;
      changes['開通時間'] = nowText;
      opened = true;
    }
  } else {
    changes['機上卡號'] = withMachineCard(reg, task['卡號'], false);
    const stillPending = pendingFor(tasksAfter, reg['單號']).length > 0;
    if (reg['狀態'] === REG_WAIT_DELETE && !stillPending && !changes['機上卡號']) {
      changes['狀態'] = REG_ENDED;
      changes['終止時間'] = nowText;
      ended = true;
    }
  }
  return { changes: changes, opened: opened, ended: ended };
}

if (typeof module !== 'undefined') {
  module.exports = {
    TASK_ADD, TASK_DEL, TASK_PENDING, TASK_DONE, TASK_CANCELLED, UNKNOWN_CARD, nextTaskId, sortTasks, pendingFor, endPlan, afterTaskDone,
  };
}
