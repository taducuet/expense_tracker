/**
 * VND currency formatting, shorthand parsing, and calculator expression evaluation.
 * All monetary amounts in this app are integer VND values.
 */

/**
 * Format an integer VND amount for display.
 * @param {number} amount
 * @param {'vi'|'en'} [locale='vi']
 * @param {{ signed?: boolean, compact?: boolean, showSymbol?: boolean }} [opts]
 * @returns {string}
 */
export function formatVnd(amount, locale = 'vi', opts = {}) {
  const { signed = false, compact = false, showSymbol = true } = opts;
  const rounded = Math.round(Number(amount) || 0);
  const absVal = Math.abs(rounded);
  const signPrefix = rounded < 0 ? '-' : signed && rounded > 0 ? '+' : '';

  if (compact) {
    if (absVal >= 1_000_000) {
      const m = absVal / 1_000_000;
      const formatted = Number.isInteger(m) ? String(m) : m.toFixed(2).replace(/\.?0+$/, '');
      if (locale === 'vi') {
        return `${signPrefix}${formatted.replace('.', ',')}tr`;
      }
      return `${signPrefix}${formatted}M`;
    }
    if (absVal >= 1_000) {
      const k = Math.round(absVal / 1_000);
      return `${signPrefix}${k}k`;
    }
    return `${signPrefix}${absVal}`;
  }

  const numStr = new Intl.NumberFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
    maximumFractionDigits: 0,
  }).format(absVal);

  return showSymbol ? `${signPrefix}${numStr} ₫` : `${signPrefix}${numStr}`;
}

/**
 * Format an integer VND amount, masking digits when privacy hideBalances mode is active.
 * @param {number} amount
 * @param {'vi'|'en'} [locale='vi']
 * @param {boolean} [hideBalances=false]
 * @param {{ signed?: boolean, compact?: boolean, showSymbol?: boolean }} [opts]
 * @returns {string}
 */
export function formatVndPrivacy(amount, locale = 'vi', hideBalances = false, opts = {}) {
  if (hideBalances) {
    if (opts.compact) return '•••';
    return opts.showSymbol === false ? '••••••' : '•••••• ₫';
  }
  return formatVnd(amount, locale, opts);
}

function escapeVndHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function styleVndSymbolHtml(text) {
  const escaped = escapeVndHtml(text);
  if (escaped.endsWith(' ₫')) {
    return `${escaped.slice(0, -2)}<span class="vnd-sym">₫</span>`;
  }
  if (escaped.endsWith('₫')) {
    return `${escaped.slice(0, -1)}<span class="vnd-sym">₫</span>`;
  }
  return escaped;
}

/**
 * Format an integer VND amount as HTML with muted smaller currency symbol (`<span class="vnd-sym">₫</span>`).
 * @param {number} amount
 * @param {'vi'|'en'} [locale='vi']
 * @param {{ signed?: boolean, compact?: boolean, showSymbol?: boolean }} [opts]
 * @returns {string}
 */
export function formatVndHtml(amount, locale = 'vi', opts = {}) {
  return styleVndSymbolHtml(formatVnd(amount, locale, opts));
}

/**
 * Privacy-aware HTML formatter with muted smaller `₫` symbol.
 * @param {number} amount
 * @param {'vi'|'en'} [locale='vi']
 * @param {boolean} [hideBalances=false]
 * @param {{ signed?: boolean, compact?: boolean, showSymbol?: boolean }} [opts]
 * @returns {string}
 */
export function formatVndPrivacyHtml(amount, locale = 'vi', hideBalances = false, opts = {}) {
  return styleVndSymbolHtml(formatVndPrivacy(amount, locale, hideBalances, opts));
}

/**
 * Parse a Vietnamese/English shorthand token such as:
 * "35k" -> 35000, "1tr5" -> 1500000, "1m5" -> 1500000, "1.5tr" -> 1500000,
 * "1tr250" -> 1250000, "500n" -> 500000, "2cu" -> 2000000, "600,000" -> 600000
 * @param {string} raw
 * @returns {number|null}
 */
export function parseVndShorthand(raw) {
  if (raw == null) return null;
  const s = String(raw)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/vnđ|vnd|đ/g, '');
  if (!s) return null;

  // Pattern: 1tr5, 1tr250, 1m5, 2cu5 (major unit + fraction digits)
  const splitUnitMatch = s.match(/^(\d+)(tr|trieu|triệu|m|cu|củ)(\d+)$/);
  if (splitUnitMatch) {
    const major = parseInt(splitUnitMatch[1], 10);
    const tail = splitUnitMatch[3];
    const scale = Math.pow(10, 6 - tail.length);
    if (scale >= 1) {
      return Math.round(major * 1_000_000 + parseInt(tail, 10) * scale);
    }
  }

  // Pattern: decimal/integer with suffix: 1.5tr, 1,5tr, 35k, 500n, 2m, 2lit, 5xi
  const unitMatch = s.match(/^(\d+(?:[.,]\d+)?)(tr|trieu|triệu|m|cu|củ|lit|lít|xi|xị|k|ng|n)$/);
  if (unitMatch) {
    const num = parseFloat(unitMatch[1].replace(',', '.'));
    if (Number.isNaN(num)) return null;
    const unit = unitMatch[2];
    const mult =
      unit === 'k' || unit === 'ng' || unit === 'n'
        ? 1_000
        : unit === 'lit' || unit === 'lít' || unit === 'xi' || unit === 'xị'
          ? 100_000
          : 1_000_000;
    return Math.round(num * mult);
  }

  // Plain formatted number: 600,000 or 600.000 or 35000
  const plainMatch = s.match(/^[\d.,]+$/);
  if (plainMatch) {
    const cleaned = s.replace(/[.,]/g, '');
    const parsed = parseInt(cleaned, 10);
    return Number.isNaN(parsed) ? null : parsed;
  }

  return null;
}

/**
 * Evaluate a simple arithmetic expression containing VND numbers/shorthands (+, -, *, /, ×, ÷).
 * Never uses eval().
 * @param {string} expr
 * @returns {number|null}
 */
export function evaluateCalcExpression(expr) {
  if (!expr) return null;
  const normalized = String(expr)
    .trim()
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/[−–]/g, '-')
    .replace(/\s+/g, '');
  if (!normalized) return null;

  // Tokenize numbers (including shorthands like 35k, 1tr5, 600,000) and operators + - * /
  const tokens = [];
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if ('+-*/'.includes(ch)) {
      // Handle leading unary minus
      if (ch === '-' && (tokens.length === 0 || typeof tokens[tokens.length - 1] === 'string')) {
        let j = i + 1;
        while (j < normalized.length && !'+-*/'.includes(normalized[j])) j++;
        const val = parseVndShorthand(normalized.slice(i + 1, j));
        if (val === null) return null;
        tokens.push(-val);
        i = j;
        continue;
      }
      tokens.push(ch);
      i++;
    } else {
      let j = i;
      while (j < normalized.length && !'+-*/'.includes(normalized[j])) j++;
      const val = parseVndShorthand(normalized.slice(i, j));
      if (val === null) return null;
      tokens.push(val);
      i = j;
    }
  }

  if (tokens.length === 0) return null;
  // Strip trailing operator if user is mid-expression
  if (typeof tokens[tokens.length - 1] === 'string') {
    tokens.pop();
  }
  if (tokens.length === 0) return null;

  // First pass: * and /
  const md = [tokens[0]];
  for (let idx = 1; idx < tokens.length; idx += 2) {
    const op = tokens[idx];
    const rhs = tokens[idx + 1];
    if (typeof rhs !== 'number') return null;
    if (op === '*') {
      md[md.length - 1] = md[md.length - 1] * rhs;
    } else if (op === '/') {
      if (rhs === 0) return null;
      md[md.length - 1] = md[md.length - 1] / rhs;
    } else {
      md.push(op, rhs);
    }
  }

  // Second pass: + and -
  let result = Number(md[0]);
  for (let idx = 1; idx < md.length; idx += 2) {
    const op = md[idx];
    const rhs = Number(md[idx + 1]);
    if (op === '+') result += rhs;
    else if (op === '-') result -= rhs;
  }

  return Number.isFinite(result) ? Math.round(result) : null;
}
