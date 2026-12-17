/**
 * 寄信：收件人依空間負責人決定（沒指定時寄給全部 Admin、Super）。寄信失敗不影響資料寫入，只記在執行紀錄。
 */

/** 空間某幾項工作的負責人 Email（去重）；都沒填時用全部 Admin、Super。 */
function dutyEmails_(space, duties) {
  const out = [];
  [].concat(duties).forEach(function (d) {
    parseEmails((space || {})[d]).forEach(function (e) { if (out.indexOf(e) === -1) out.push(e); });
  });
  return out.length ? out : adminEmails_();
}

/** 要知道發放與排序情況的人：核可人、門禁管理人，以及全部 Admin、Super（錄卡人員、物品登記人不收）。 */
function watcherEmails_(space) {
  const out = [];
  [DUTY_APPROVER, DUTY_GATE].forEach(function (d) {
    parseEmails((space || {})[d]).forEach(function (e) { if (out.indexOf(e) === -1) out.push(e); });
  });
  adminEmails_().forEach(function (e) { if (out.indexOf(e) === -1) out.push(e); });
  return out;
}

/** 發放與排序的即時通知；except：不寄給這些人（例如操作者本人、已另外收到通知的人）。 */
function notifyWatchers_(space, subject, lines, url, except) {
  const skip = [].concat(except || []).map(normalizeEmail);
  const to = watcherEmails_(space).filter(function (e) { return skip.indexOf(e) === -1; });
  sendMail_(to, mailWatch(space, subject, lines, url));
}

/** 候補第一位的說明文字（名額空出時提醒核可）。 */
function queueHeadText_(spaceCode) {
  const q = approvalQueue(readRows_(regSheet_()), spaceCode);
  return q.length ? '候補 ' + q.length + ' 人，第一位是 ' + q[0]['單號'] + ' ' + q[0]['姓名'] + '（' + q[0]['學號'] + '），可以核可了。' : '目前沒有人候補。';
}

/** 寄一封信；to 可以是字串或陣列。回傳是否寄出。 */
function sendMail_(to, mail, exceptEmail) {
  if (!mail) return false;
  const list = [].concat(to || []).map(normalizeEmail).filter(function (e) { return e && e !== normalizeEmail(exceptEmail); });
  if (!list.length) return false;
  try {
    if (MailApp.getRemainingDailyQuota() < list.length) {
      console.warn('寄信額度不足，略過：' + mail.subject);
      return false;
    }
    MailApp.sendEmail({ to: list.join(','), subject: mail.subject, body: mail.body, name: MAIL_SENDER_NAME });
    return true;
  } catch (e) {
    console.error('寄信失敗：' + mail.subject + '：' + (e && e.message));
    return false;
  }
}
