/**
 * 通知信內容（純邏輯）。寄給申請人的一律中英並呈；寄給負責人的只用中文。回傳 { subject, body }。
 * 收件人由後端（gas/Notify.js）依空間負責人決定。見 docs/規格書.md 第 10 節。
 */

var MAIL_SENDER_NAME = '空間門禁申請系統';
var MAIL_FOOTER = '本信由系統自動寄出，請勿直接回覆。This is an automated message; please do not reply.';

function spaceName(space) {
  const s = space || {};
  return [s['名稱'], s['英文名稱']].filter(Boolean).join(' / ') || s['空間代碼'] || '';
}

function contactLines(space) {
  const s = space || {};
  const parts = [s['聯絡信箱'], s['聯絡電話']].filter(Boolean);
  return parts.length ? ['', '聯絡 Contact：' + parts.join('　')] : [];
}

function applicantMail(subjectZh, subjectEn, space, zhLines, enLines) {
  return {
    subject: '[' + ((space || {})['空間代碼'] || '門禁') + '] ' + subjectZh + ' / ' + subjectEn,
    body: zhLines.concat([''], enLines, contactLines(space), ['', MAIL_FOOTER]).join('\n'),
  };
}

function staffMail(subject, lines, url) {
  return { subject: '[門禁] ' + subject, body: lines.concat(url ? ['', '處理：' + url] : [], ['', '本信由空間門禁申請系統自動寄出。']).join('\n') };
}

function who(r) {
  return (r['姓名'] || '') + '（' + (r['學號'] || '') + '）';
}

// ----- 新申請 -----

function mailApplied(reg, space, lookupUrl, signers) {
  return applicantMail('已收到門禁申請 ' + reg['單號'], 'Application received ' + reg['單號'], space, [
    reg['姓名'] + ' 您好：',
    '已收到您的「' + space['名稱'] + '」門禁申請，單號 ' + reg['單號'] + '。',
    '下一步：請列印簽名表，依序請 ' + signers.join('、') + ' 簽名，於 ' + reg['簽名表期限'] + ' 前交到系辦，逾期申請自動作廢。',
    '查詢進度或重印簽名表：' + lookupUrl + '（需要單號與手機）',
  ], [
    'Dear ' + reg['姓名'] + ',',
    'We have received your access application for "' + (space['英文名稱'] || space['名稱']) + '" (No. ' + reg['單號'] + ').',
    'Next step: print the signature form, have it signed by ' + signers.join(', ') + ' in that order, and hand it in to the department office by ' + reg['簽名表期限'] + '. Applications without a signed form by then are voided automatically.',
    'Check status or reprint the form: ' + lookupUrl + ' (application No. and mobile number required).',
  ]);
}

function mailStaffNew(reg, space, url) {
  return staffMail('新申請 ' + reg['單號'] + ' ' + who(reg), [
    space['名稱'] + ' 有新的門禁申請：' + reg['單號'] + ' ' + who(reg) + '，指導教授 ' + reg['指導教授'] + '。',
    '學生交回簽名表後，請上傳掃描檔並勾「簽名表已交齊」。',
  ], url);
}

function mailStaffWaitApprove(reg, space, url) {
  return staffMail('待核可 ' + reg['單號'] + ' ' + who(reg), [
    space['名稱'] + ' 的 ' + reg['單號'] + ' ' + who(reg) + ' 簽名表已交齊，等待核可。',
  ], url);
}

function mailApproved(reg, space) {
  const zhGuide = space['報到說明'] ? ['', space['報到說明']] : [];
  const enGuide = space['報到說明英文'] ? ['', space['報到說明英文']] : [];
  return applicantMail('門禁申請已核可 ' + reg['單號'], 'Application approved ' + reg['單號'], space, [
    reg['姓名'] + ' 您好：',
    '您的「' + space['名稱'] + '」門禁申請已核可，使用期間 ' + reg['核准起始日'] + ' 至 ' + reg['核准結束日'] + (reg['座位'] ? '，座位 ' + reg['座位'] : '') + '。',
    '請帶學生證本人找門禁管理人讀卡，設定完成後會再通知您。',
  ].concat(zhGuide), [
    'Dear ' + reg['姓名'] + ',',
    'Your access application for "' + (space['英文名稱'] || space['名稱']) + '" has been approved for ' + reg['核准起始日'] + ' to ' + reg['核准結束日'] + (reg['座位'] ? ', seat ' + reg['座位'] : '') + '.',
    'Please bring your student ID card in person to the access manager to have it read. We will notify you once your card is set up.',
  ].concat(enGuide));
}

function mailGateApproved(reg, space, url) {
  return staffMail('待讀卡 ' + reg['單號'] + ' ' + who(reg), [
    space['名稱'] + ' 的 ' + reg['單號'] + ' ' + who(reg) + ' 已核可，學生會帶學生證來找您。',
    '請確認是本人後，用讀卡機讀入卡片內碼。',
  ], url);
}

function mailRejected(reg, space) {
  return applicantMail('門禁申請未核可 ' + reg['單號'], 'Application not approved ' + reg['單號'], space, [
    reg['姓名'] + ' 您好：',
    '您的「' + space['名稱'] + '」門禁申請未核可。',
    '原因：' + (reg['未核可原因'] || ''),
  ], [
    'Dear ' + reg['姓名'] + ',',
    'Your access application for "' + (space['英文名稱'] || space['名稱']) + '" was not approved.',
    'Reason: ' + (reg['未核可原因'] || ''),
  ]);
}

function mailVoided(reg, space, reason) {
  return applicantMail('門禁申請已作廢 ' + reg['單號'], 'Application voided ' + reg['單號'], space, [
    reg['姓名'] + ' 您好：',
    '您的「' + space['名稱'] + '」門禁申請 ' + reg['單號'] + ' 已作廢。',
    '原因：' + reason,
    '如仍需使用，請重新申請。',
  ], [
    'Dear ' + reg['姓名'] + ',',
    'Your access application ' + reg['單號'] + ' for "' + (space['英文名稱'] || space['名稱']) + '" has been voided.',
    'Reason: ' + reason,
    'Please submit a new application if you still need access.',
  ]);
}

/** 卡機工作通知（一次可多筆）。 */
function mailTasks(tasks, space, url) {
  const lines = tasks.map(function (t) {
    return '・' + t['類型'] + '　卡號 ' + t['卡號'] + '　' + t['姓名'] + '（' + t['學號'] + '）' + (t['座位'] ? '　座位 ' + t['座位'] : '');
  });
  const hasDel = tasks.some(function (t) { return t['類型'] === '刪除卡號'; });
  return staffMail((hasDel ? '【請優先】' : '') + space['名稱'] + ' 卡機工作 ' + tasks.length + ' 筆', [
    space['名稱'] + ' 的卡機有新的工作，請到卡機上設定，完成後在系統按「完成」：',
  ].concat(lines), url);
}

function mailOpened(reg, space) {
  const zhGuide = space['開通說明'] ? ['', space['開通說明']] : [];
  const enGuide = space['開通說明英文'] ? ['', space['開通說明英文']] : [];
  return applicantMail('門禁已開通 ' + reg['單號'], 'Access activated ' + reg['單號'], space, [
    reg['姓名'] + ' 您好：',
    '您的「' + space['名稱'] + '」門禁已開通' + (reg['座位'] ? '，座位編號 ' + reg['座位'] : '') + '，可使用到 ' + reg['核准結束日'] + '。',
    '需要椅子或 Locker，請到系辦公室登記借用。',
  ].concat(zhGuide), [
    'Dear ' + reg['姓名'] + ',',
    'Your access to "' + (space['英文名稱'] || space['名稱']) + '" is now active' + (reg['座位'] ? ' (seat ' + reg['座位'] + ')' : '') + ' until ' + reg['核准結束日'] + '.',
    'For a chair or a locker, please register at the department office.',
  ].concat(enGuide));
}

function mailItemsWaiting(reg, space, url) {
  return staffMail('待登記物品 ' + reg['單號'] + ' ' + who(reg), [
    space['名稱'] + ' 的 ' + reg['單號'] + ' ' + who(reg) + ' 門禁已開通' + (reg['座位'] ? '（座位 ' + reg['座位'] + '）' : '') + '，學生來借椅子或 Locker 時請登記編號。',
  ], url);
}

function mailRemind(reg, space, itemText) {
  const zhItems = itemText ? ['到期前請歸還借用物品：' + itemText + '。'] : [];
  const enItems = itemText ? ['Please return the items you borrowed before then: ' + itemText + '.'] : [];
  return applicantMail('門禁將於 ' + reg['核准結束日'] + ' 到期', 'Access expires on ' + reg['核准結束日'], space, [
    reg['姓名'] + ' 您好：',
    '您的「' + space['名稱'] + '」門禁將於 ' + reg['核准結束日'] + ' 到期，到期後會刪除卡片權限。',
    '如需繼續使用，請重新申請。',
  ].concat(zhItems), [
    'Dear ' + reg['姓名'] + ',',
    'Your access to "' + (space['英文名稱'] || space['名稱']) + '" expires on ' + reg['核准結束日'] + '; your card will be removed afterwards.',
    'To keep using the space, please submit a new application.',
  ].concat(enItems));
}

function mailItemsCollect(reg, space, itemText, url) {
  return staffMail('待收回物品 ' + reg['單號'] + ' ' + who(reg), [
    space['名稱'] + ' 的 ' + reg['單號'] + ' ' + who(reg) + ' 門禁已結束，請收回借用物品：' + itemText + '。',
  ], url);
}

function mailEnded(reg, space) {
  return applicantMail('門禁已停用 ' + reg['單號'], 'Access ended ' + reg['單號'], space, [
    reg['姓名'] + ' 您好：',
    '您的「' + space['名稱'] + '」門禁已停用，謝謝您的使用。',
  ], [
    'Dear ' + reg['姓名'] + ',',
    'Your access to "' + (space['英文名稱'] || space['名稱']) + '" has ended. Thank you.',
  ]);
}

// ----- 換卡 -----

function mailChangeApplied(chg, space) {
  return applicantMail('已收到換卡申請 ' + chg['單號'], 'Card replacement received ' + chg['單號'], space, [
    chg['姓名'] + ' 您好：',
    '已收到您的換卡申請（' + chg['原因'] + '），單號 ' + chg['單號'] + '。為了安全，舊卡已安排停用。',
    '核可後會通知您帶新卡找門禁管理人讀卡。',
  ], [
    'Dear ' + chg['姓名'] + ',',
    'We have received your card replacement request (No. ' + chg['單號'] + '). For security, your old card is being disabled.',
    'Once approved, we will ask you to bring your new card to the access manager.',
  ]);
}

function mailStaffChange(chg, url) {
  return staffMail('換卡待核可 ' + chg['單號'] + ' ' + who(chg), [
    who(chg) + ' 申請換卡（' + chg['原因'] + (chg['說明'] ? '：' + chg['說明'] : '') + '），單號 ' + chg['單號'] + '。',
    '舊卡 ' + (chg['舊卡號'] || '') + ' 的刪除工作已經產生。請確認仍在有效期內後核可（不需簽名表）。',
  ], url);
}

function mailChangeApproved(chg, space) {
  return applicantMail('換卡已核可 ' + chg['單號'], 'Card replacement approved ' + chg['單號'], space, [
    chg['姓名'] + ' 您好：',
    '您的換卡申請已核可，請帶新卡本人找門禁管理人讀卡。',
  ].concat(space['報到說明'] ? ['', space['報到說明']] : []), [
    'Dear ' + chg['姓名'] + ',',
    'Your card replacement has been approved. Please bring your new card in person to the access manager.',
  ].concat(space['報到說明英文'] ? ['', space['報到說明英文']] : []));
}

function mailGateChange(chg, url) {
  return staffMail('換卡待讀卡 ' + chg['單號'] + ' ' + who(chg), [
    who(chg) + ' 的換卡已核可，學生會帶新卡來找您。請確認是本人後讀入新卡內碼。',
  ], url);
}

function mailChangeRejected(chg, space) {
  return applicantMail('換卡未核可 ' + chg['單號'], 'Card replacement not approved ' + chg['單號'], space, [
    chg['姓名'] + ' 您好：',
    '您的換卡申請未核可。原因：' + (chg['未核可原因'] || ''),
    '舊卡已停用，如需恢復請重新申請換卡。',
  ], [
    'Dear ' + chg['姓名'] + ',',
    'Your card replacement request was not approved. Reason: ' + (chg['未核可原因'] || ''),
    'Your old card has been disabled; please submit a new replacement request if needed.',
  ]);
}

function mailChangeDone(chg, space) {
  return applicantMail('新卡已可使用 ' + chg['單號'], 'New card activated ' + chg['單號'], space, [
    chg['姓名'] + ' 您好：',
    '您的新卡已設定完成，可以使用了。',
  ], [
    'Dear ' + chg['姓名'] + ',',
    'Your new card has been set up and is ready to use.',
  ]);
}

/** 每日彙整：sections = [{ title, lines }]，沒有任何一行就回傳 null（不寄）。 */
function mailDigest(spaceLabel, sections, url) {
  const used = sections.filter(function (s) { return s.lines.length; });
  if (!used.length) return null;
  const lines = [];
  used.forEach(function (s) { lines.push(s.title + '（' + s.lines.length + '）'); s.lines.forEach(function (l) { lines.push('・' + l); }); lines.push(''); });
  return staffMail(spaceLabel + ' 待辦彙整', lines, url);
}

if (typeof module !== 'undefined') {
  module.exports = {
    MAIL_SENDER_NAME, MAIL_FOOTER, spaceName, mailApplied, mailStaffNew, mailStaffWaitApprove, mailApproved, mailGateApproved,
    mailRejected, mailVoided, mailTasks, mailOpened, mailItemsWaiting, mailRemind, mailItemsCollect, mailEnded,
    mailChangeApplied, mailStaffChange, mailChangeApproved, mailGateChange, mailChangeRejected, mailChangeDone, mailDigest,
  };
}
