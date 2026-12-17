/**
 * 管理者使用說明：內容在 Manual.html（由 tools/build-manual.js 從本機 manual/ 組成，不在公開 repo），只給登入的管理者。
 */
function manualGet_() {
  let html;
  try {
    html = HtmlService.createHtmlOutputFromFile('Manual').getContent();
  } catch (e) {
    throw new AppError('NOT_FOUND', '管理者說明還沒放上來，請洽系統管理者');
  }
  return { html: html };
}
