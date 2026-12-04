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
