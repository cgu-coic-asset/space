/**
 * 通知信內容（純邏輯）。寄給申請人的一律中英並呈；寄給負責人的只用中文。回傳 { subject, body }。
 * 收件人由後端（gas/Notify.js）依空間負責人決定。見 docs/規格書.md 第 10 節。
 */

if (typeof module !== 'undefined' && typeof REG_STATE_EN === 'undefined') {
  var REG_STATE_EN = require('./reg.js').REG_STATE_EN;
  var CHG_STATE_EN = require('./change.js').CHG_STATE_EN;
}

var MAIL_SENDER_NAME = '空間門禁申請系統';
var MAIL_FOOTER = '本信由系統自動寄出，請勿直接回覆。This is an automated message; please do not reply.';

function spaceName(space) {
  const s = space || {};
  return [s['名稱'], s['英文名稱']].filter(Boolean).join(' / ') || s['空間代碼'] || '';
}

function contactLines(space, lang) {
  const s = space || {};
  const parts = [s['聯絡信箱'], s['聯絡電話']].filter(Boolean);
  if (!parts.length) return [];
  return ['', (lang === 'en' ? 'Contact: ' : lang === 'zh' ? '聯絡：' : '聯絡 Contact：') + parts.join('　')];
}

/**
 * 寄給申請人的信：依申請時選的語言（rec['語言']：zh 或 en）只用那一種；沒記語言（例：舊表複製來的）就中英並呈。
 */
function applicantMail(rec, subjectZh, subjectEn, space, zhLines, enLines) {
  const lang = String((rec || {})['語言'] || '');
  const tag = '[' + ((space || {})['空間代碼'] || '門禁') + '] ';
  if (lang === 'en') {
    return { subject: tag + subjectEn, body: enLines.concat(contactLines(space, lang), ['', 'This is an automated message; please do not reply.']).join('\n') };
  }
  if (lang === 'zh') {
    return { subject: tag + subjectZh, body: zhLines.concat(contactLines(space, lang), ['', '本信由系統自動寄出，請勿直接回覆。']).join('\n') };
  }
  return {
    subject: tag + subjectZh + ' / ' + subjectEn,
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
  return applicantMail(reg, '已收到門禁申請 ' + reg['單號'], 'Application received ' + reg['單號'], space, [
    reg['姓名'] + ' 您好：',
    '已收到您的「' + space['名稱'] + '」門禁申請，單號 ' + reg['單號'] + '。',
    '下一步：請列印簽名表，依序請 ' + signers.join('、') + ' 簽名，於 ' + reg['簽名表期限'] + ' 前交到系辦，逾期申請自動作廢。',
    '查詢進度或重印簽名表：' + lookupUrl + '（需要單號，以及手機或 Email）',
  ], [
    'Dear ' + reg['姓名'] + ',',
    'We have received your access application for "' + (space['英文名稱'] || space['名稱']) + '" (No. ' + reg['單號'] + ').',
    'Next step: print the signature form, have it signed by ' + signers.join(', ') + ' in that order, and hand it in to the department office by ' + reg['簽名表期限'] + '. Applications without a signed form by then are voided automatically.',
    'Check status or reprint the form: ' + lookupUrl + ' (you need your application No. and your mobile number or email).',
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

/** 核可信。reuseCard：沿用之前登記的內碼時給卡號（信裡只寫末四碼，不必再來讀卡）。 */
function mailApproved(reg, space, reuseCard) {
  const zhGuide = space['報到說明'] ? ['', space['報到說明']] : [];
  const enGuide = space['報到說明英文'] ? ['', space['報到說明英文']] : [];
  return applicantMail(reg, '門禁申請已核可 ' + reg['單號'], 'Application approved ' + reg['單號'], space, [
    reg['姓名'] + ' 您好：',
    '您的「' + space['名稱'] + '」門禁申請已核可，使用期間 ' + reg['核准起始日'] + ' 至 ' + reg['核准結束日'] + (reg['座位'] ? '，座位 ' + reg['座位'] : '') + '。',
    reuseCard ? '您的門禁卡沿用之前登記的卡（內碼末四碼 ' + String(reuseCard).slice(-4) + '），不必再來讀卡；設定完成後會再通知您。若已更換學生證，請洽系辦。'
      : '請帶學生證本人找門禁管理人讀卡，設定完成後會再通知您。',
  ].concat(reuseCard ? [] : zhGuide), [
    'Dear ' + reg['姓名'] + ',',
    'Your access application for "' + (space['英文名稱'] || space['名稱']) + '" has been approved for ' + reg['核准起始日'] + ' to ' + reg['核准結束日'] + (reg['座位'] ? ', seat ' + reg['座位'] : '') + '.',
    reuseCard ? 'We will set up the card you registered before (code ending ' + String(reuseCard).slice(-4) + '), so you do not need to come in to have it read. We will notify you once it is ready. If you have a new student ID card, please contact the department office.'
      : 'Please bring your student ID card in person to the access manager to have it read. We will notify you once your card is set up.',
  ].concat(reuseCard ? [] : enGuide));
}

function mailGateApproved(reg, space, url) {
  return staffMail('待讀卡 ' + reg['單號'] + ' ' + who(reg), [
    space['名稱'] + ' 的 ' + reg['單號'] + ' ' + who(reg) + ' 已核可，學生會帶學生證來找您。',
    '請確認是本人後，用讀卡機讀入卡片內碼。',
  ], url);
}

function mailRejected(reg, space) {
  return applicantMail(reg, '門禁申請未核可 ' + reg['單號'], 'Application not approved ' + reg['單號'], space, [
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
  return applicantMail(reg, '門禁申請已作廢 ' + reg['單號'], 'Application voided ' + reg['單號'], space, [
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
  return applicantMail(reg, '門禁已開通 ' + reg['單號'], 'Access activated ' + reg['單號'], space, [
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

/** 到期提醒。autoExtend：這個人到期時若無人候補會自動延長（信裡說明規則）。 */
function mailRemind(reg, space, itemText, autoExtend) {
  const zhItems = itemText ? ['到期前請歸還借用物品：' + itemText + '。'] : [];
  const enItems = itemText ? ['Please return the items you borrowed before then: ' + itemText + '.'] : [];
  return applicantMail(reg, '門禁將於 ' + reg['核准結束日'] + ' 到期', 'Access expires on ' + reg['核准結束日'], space, [
    reg['姓名'] + ' 您好：',
    '您的「' + space['名稱'] + '」門禁將於 ' + reg['核准結束日'] + ' 到期。',
    autoExtend ? '到期當天若沒有人候補，系統會自動為您延長一期並寄信通知；若有人候補，到期後會刪除卡片權限，要繼續使用請重新申請。'
      : '到期後會刪除卡片權限。如需繼續使用，請重新申請。',
  ].concat(zhItems), [
    'Dear ' + reg['姓名'] + ',',
    'Your access to "' + (space['英文名稱'] || space['名稱']) + '" expires on ' + reg['核准結束日'] + '.',
    autoExtend ? 'If no one is on the waiting list on that day, your access will be extended automatically and we will email you. If someone is waiting, your card will be removed and you will need to apply again to keep using the space.'
      : 'Your card will be removed afterwards. To keep using the space, please submit a new application.',
  ].concat(enItems));
}

/** 無人候補自動延長。 */
function mailExtended(reg, space) {
  return applicantMail(reg, '門禁已延長至 ' + reg['核准結束日'], 'Access extended to ' + reg['核准結束日'], space, [
    reg['姓名'] + ' 您好：',
    '目前「' + space['名稱'] + '」沒有人候補，您的門禁已自動延長至 ' + reg['核准結束日'] + '，座位不變。',
  ], [
    'Dear ' + reg['姓名'] + ',',
    'No one is currently waiting for "' + (space['英文名稱'] || space['名稱']) + '", so your access has been extended automatically to ' + reg['核准結束日'] + '. Your seat stays the same.',
  ]);
}

/** 核可後還沒來讀卡，保留期限前提醒。 */
function mailReadRemind(reg, space, deadline) {
  return applicantMail(reg, '請於 ' + deadline + ' 前來讀卡', 'Please have your card read by ' + deadline, space, [
    reg['姓名'] + ' 您好：',
    '您的「' + space['名稱'] + '」門禁已核可，但還沒有讀卡。請於 ' + deadline + ' 前帶學生證本人找門禁管理人讀卡，逾期名額會釋出給候補的人。',
  ].concat(space['報到說明'] ? ['', space['報到說明']] : []), [
    'Dear ' + reg['姓名'] + ',',
    'Your access to "' + (space['英文名稱'] || space['名稱']) + '" was approved, but your card has not been read yet. Please bring your student ID to the access manager by ' + deadline + '; otherwise your place will be given to the next person on the waiting list.',
  ].concat(space['報到說明英文'] ? ['', space['報到說明英文']] : []));
}

/** 每月使用確認：兩個按鈕（仍在使用／不再使用）。url 是確認頁，期限內回覆。 */
function mailConfirmUse(reg, space, url, deadline) {
  return applicantMail(reg, '請確認是否仍在使用（' + deadline + ' 前回覆）', 'Are you still using your space? (reply by ' + deadline + ')', space, [
    reg['姓名'] + ' 您好：',
    '為了讓座位給真正需要的人，請確認您是否仍在使用「' + space['名稱'] + '」' + (reg['座位'] ? '（座位 ' + reg['座位'] + '）' : '') + '：',
    url,
    '打開連結後按「我仍在使用」或「我不再使用，釋出座位」。請於 ' + deadline + ' 前回覆；沒有回覆的，管理者可能會提前結束您的門禁。',
  ], [
    'Dear ' + reg['姓名'] + ',',
    'To keep seats available for those who need them, please confirm whether you are still using "' + (space['英文名稱'] || space['名稱']) + '"' + (reg['座位'] ? ' (seat ' + reg['座位'] + ')' : '') + ':',
    url,
    'Open the link and choose "I am still using it" or "I no longer need it – release my seat". Please reply by ' + deadline + '; if you do not reply, the manager may end your access early.',
  ]);
}

function mailItemsCollect(reg, space, itemText, url) {
  return staffMail('待收回物品 ' + reg['單號'] + ' ' + who(reg), [
    space['名稱'] + ' 的 ' + reg['單號'] + ' ' + who(reg) + ' 門禁已結束，請收回借用物品：' + itemText + '。',
  ], url);
}

function mailEnded(reg, space) {
  return applicantMail(reg, '門禁已停用 ' + reg['單號'], 'Access ended ' + reg['單號'], space, [
    reg['姓名'] + ' 您好：',
    '您的「' + space['名稱'] + '」門禁已停用，謝謝您的使用。',
  ], [
    'Dear ' + reg['姓名'] + ',',
    'Your access to "' + (space['英文名稱'] || space['名稱']) + '" has ended. Thank you.',
  ]);
}

// ----- 換卡 -----

function mailChangeApplied(chg, space) {
  return applicantMail(chg, '已收到換卡申請 ' + chg['單號'], 'Card replacement received ' + chg['單號'], space, [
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
  return applicantMail(chg, '換卡已核可 ' + chg['單號'], 'Card replacement approved ' + chg['單號'], space, [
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
  return applicantMail(chg, '換卡未核可 ' + chg['單號'], 'Card replacement not approved ' + chg['單號'], space, [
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
  return applicantMail(chg, '新卡已可使用 ' + chg['單號'], 'New card activated ' + chg['單號'], space, [
    chg['姓名'] + ' 您好：',
    '您的新卡已設定完成，可以使用了。',
  ], [
    'Dear ' + chg['姓名'] + ',',
    'Your new card has been set up and is ready to use.',
  ]);
}

/** 忘記單號：列出這個人的登記單與換卡單（單號、空間、狀態）。 */
function mailMyApplications(rec, regs, changes, spacesByCode, lookupUrl) {
  const zh = regs.map(function (r) { const s = spacesByCode[r['空間']] || {}; return '・' + r['單號'] + '　' + (s['名稱'] || r['空間']) + '　' + r['狀態']; })
    .concat(changes.map(function (c) { return '・' + c['單號'] + '　換卡　' + c['狀態']; }));
  const en = regs.map(function (r) { const s = spacesByCode[r['空間']] || {}; return '・' + r['單號'] + '  ' + (s['英文名稱'] || s['名稱'] || r['空間']) + '  ' + (REG_STATE_EN[r['狀態']] || r['狀態']); })
    .concat(changes.map(function (c) { return '・' + c['單號'] + '  Card replacement  ' + (CHG_STATE_EN[c['狀態']] || c['狀態']); }));
  return applicantMail(rec, '您的門禁申請單號', 'Your access application numbers', {}, [
    rec['姓名'] + ' 您好：', '以下是您的申請單號與目前狀態：', ''].concat(zh, ['', '查詢進度：' + lookupUrl + '（輸入單號與這個 Email）']), [
    'Dear ' + rec['姓名'] + ',', 'Here are your application numbers and their current status:', ''].concat(en, ['', 'Check status: ' + lookupUrl + ' (enter the No. and this email address)']));
}

/** 簽名表交齊、進入審核時告訴申請人：有名額就說審核中；滿員就說候補中、有異動會通知（不給名次）。 */
function mailFormReceived(reg, space, full) {
  return full
    ? applicantMail(reg, '簽名表已收到，目前滿員候補中 ' + reg['單號'], 'Form received – space is full, you are on the waiting list ' + reg['單號'], space, [
      reg['姓名'] + ' 您好：',
      '已收到您的簽名表。「' + space['名稱'] + '」目前滿員，您的申請已列入候補。',
      '有名額時會依序核可，屆時會寄信通知您，請耐心等待。',
    ], [
      'Dear ' + reg['姓名'] + ',',
      'We have received your signed form. "' + (space['英文名稱'] || space['名稱']) + '" is currently full, and your application is on the waiting list.',
      'Applications are approved in order as places become available. We will email you as soon as yours is approved. Thank you for your patience.',
    ])
    : applicantMail(reg, '簽名表已收到 ' + reg['單號'], 'Signed form received ' + reg['單號'], space, [
      reg['姓名'] + ' 您好：',
      '已收到您的簽名表，申請審核中，核可後會寄信通知您。',
    ], [
      'Dear ' + reg['姓名'] + ',',
      'We have received your signed form. Your application is under review; we will email you once it is approved.',
    ]);
}

/** 發放與排序的即時通知（核可人、門禁管理人、Admin、Super）。 */
function mailWatch(space, subject, lines, url) {
  return staffMail(space['名稱'] + '：' + subject, lines, url);
}

/**
 * 隔日情況報告：有變動的那天之後寄一次，內容是目前全部情況。
 * data：{ capacity, used, freeSeats, active: [登記單], queue: [登記單], changes: [文字] }
 */
function mailStatusReport(space, data, url) {
  const line = function (r) { return (r['座位'] ? '座位 ' + r['座位'] + '　' : '') + r['單號'] + ' ' + r['姓名'] + '（' + r['學號'] + '）' + (r['核准結束日'] ? '　到 ' + r['核准結束日'] : ''); };
  const lines = [
    space['名稱'] + ' 發放與排序情況',
    '名額 ' + data.used + '／' + data.capacity + '　空座位 ' + (data.freeSeats.join('、') || '無'),
    '',
    '昨日以來的變動（' + data.changes.length + '）',
  ].concat(data.changes.map(function (c) { return '・' + c; }), ['', '候補排序（' + data.queue.length + '）'],
    data.queue.map(function (r, i) { return (i + 1) + '. ' + (String(r['順位'] || '1') !== '1' ? '［第 ' + r['順位'] + ' 順位］' : '') + r['單號'] + ' ' + r['姓名'] + '（' + r['學號'] + '）' + (r['排序說明'] ? '　※' + r['排序說明'] : ''); }),
    ['', '未確認使用（過了回覆期限）（' + (data.unconfirmed || []).length + '）'],
    (data.unconfirmed || []).map(function (r) { return '・' + line(r) + '　期限 ' + r['確認期限']; }),
    ['', '核可後到刪卡完成前（' + data.active.length + '）'], data.active.map(function (r) { return '・' + line(r) + '　' + r['狀態']; }));
  return staffMail(space['名稱'] + ' 發放與排序情況報告', lines, url);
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
    mailMyApplications, mailExtended, mailReadRemind, mailConfirmUse, mailFormReceived, mailWatch, mailStatusReport, mailChangeApplied, mailStaffChange, mailChangeApproved, mailGateChange, mailChangeRejected, mailChangeDone, mailDigest,
  };
}
