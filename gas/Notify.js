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
