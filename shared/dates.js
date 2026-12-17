/**
 * 日期工具（純邏輯，前後端共用）。日期一律是 yyyy-MM-dd 文字，用 UTC 計算避免時區位移。
 */

/** 各種寫法（2027/8/31、2027-08-31 10:00、試算表日期字串）轉成 yyyy-MM-dd；認不得回傳空字串。 */
function normalizeDate(text) {
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(String(text || '').trim());
  if (!m) return '';
  const y = +m[1], mo = +m[2], d = +m[3];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return dt.toISOString().slice(0, 10);
}

function parseUtc_(date) {
  const n = normalizeDate(date);
  return n ? new Date(n + 'T00:00:00Z') : null;
}

function addDays(date, days) {
  const dt = parseUtc_(date);
  if (!dt) return '';
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** 加幾個月再減一天（例：2027-02-01 起 6 個月 → 2027-07-31）；月底對齊（1/31 + 1 個月 → 2/28 的前一天）。 */
function addMonthsInclusive(date, months) {
  const dt = parseUtc_(date);
  if (!dt) return '';
  const y = dt.getUTCFullYear(), m = dt.getUTCMonth(), d = dt.getUTCDate();
  const lastDay = new Date(Date.UTC(y, m + months + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(y, m + months, Math.min(d, lastDay)));
  end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
}

function addYears(date, years) {
  const dt = parseUtc_(date);
  if (!dt) return '';
  const y = dt.getUTCFullYear() + years, m = dt.getUTCMonth();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(dt.getUTCDate(), lastDay))).toISOString().slice(0, 10);
}

/** b 減 a 的天數。 */
function daysBetween(a, b) {
  const x = parseUtc_(a), y = parseUtc_(b);
  if (!x || !y) return NaN;
  return Math.round((y - x) / 86400000);
}

if (typeof module !== 'undefined') {
  module.exports = { normalizeDate, addDays, addMonthsInclusive, addYears, daysBetween };
}
