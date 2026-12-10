/**
 * Safe DOM & HTML escaping helpers.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatTimeShort(isoString) {
  if (!isoString) return '';
  const m = String(isoString).match(/T(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

export function formatDateHeading(dateKey, lang = 'vi') {
  if (!dateKey) return '';
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const yest = new Date(now.getTime() - 86400000);
  const yestKey = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;

  const [y, m, d] = dateKey.split('-');
  const shortDate = `${d}/${m}`;
  if (dateKey === todayKey) return lang === 'vi' ? `Hôm nay, ${shortDate}` : `Today, ${shortDate}`;
  if (dateKey === yestKey) return lang === 'vi' ? `Hôm qua, ${shortDate}` : `Yesterday, ${shortDate}`;
  return Number(y) === now.getFullYear() ? shortDate : `${shortDate}/${y}`;
}

export function formatMonthLabel(monthKey, lang = 'vi') {
  const [y, m] = monthKey.split('-').map(Number);
  if (lang === 'vi') return `Tháng ${m}, ${y}`;
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[(m - 1) % 12]} ${y}`;
}

export function toLocalOffsetIso(year, month, day, hour = 9, minute = 0) {
  const y = Number(year);
  const mo = Number(month);
  const da = Number(day);
  const h = Math.max(0, Math.min(23, Number(hour) || 0));
  const mi = Math.max(0, Math.min(59, Number(minute) || 0));
  const d = new Date(y, mo - 1, da, h, mi, 0, 0);
  const tzMin = -d.getTimezoneOffset();
  const sign = tzMin >= 0 ? '+' : '-';
  const absMin = Math.abs(tzMin);
  const tz = `${sign}${String(Math.floor(absMin / 60)).padStart(2, '0')}:${String(absMin % 60).padStart(2, '0')}`;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00${tz}`;
}

export function parseLocalDateTimeParts(isoString) {
  const raw = String(isoString || '');
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (m) {
    return { dateKey: m[1], timeHHmm: m[2] };
  }
  const d = raw ? new Date(raw) : new Date();
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  return {
    dateKey: `${safe.getFullYear()}-${String(safe.getMonth() + 1).padStart(2, '0')}-${String(safe.getDate()).padStart(2, '0')}`,
    timeHHmm: `${String(safe.getHours()).padStart(2, '0')}:${String(safe.getMinutes()).padStart(2, '0')}`,
  };
}
