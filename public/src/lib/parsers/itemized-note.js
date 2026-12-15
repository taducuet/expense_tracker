import { normalizeVietnamese, smartCategorize } from '../../utils/smartCategorizer.js';
import { parseVndShorthand } from '../format/vnd.js';

const PRICE_TOKEN_SRC =
  '(?:\\d+(?:[.,]\\d+)?\\s*(?:triệu|trieu|tr|củ|cu|lít|lit|xị|xi|ng|k|n|m)(?:\\d+)?\\s*(?:vnđ|vnd|đ)?|\\d{1,3}(?:[.,]\\d{3})+\\s*(?:vnđ|vnd|đ)?|\\d+(?:\\s*(?:vnđ|vnd|đ))|\\d{3,})';

const TRAILING_PRICE_RE = new RegExp(`^(.*?)[\\s:\\-–—]*(${PRICE_TOKEN_SRC})\\s*$`, 'i');
const LEADING_PRICE_RE = new RegExp(`^(${PRICE_TOKEN_SRC})[\\s:\\-–—]*(.+?)\\s*$`, 'i');
const ANY_PRICE_RE = new RegExp(PRICE_TOKEN_SRC, 'i');

function capitalizeFirst(str) {
  const s = String(str || '').trim();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function cleanSegmentLabel(raw) {
  return String(raw || '')
    .replace(/^[\s•*\-–—:;.,]+|[\s•*\-–—:;.,]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parseStrictPriceToken(token) {
  const raw = String(token || '').trim();
  if (!raw) return null;
  const amount = parseVndShorthand(raw);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  // Reject tiny bare integers like "2" (likely a quantity, not a VND amount) unless explicitly badged with đ/vnd/unit
  const hasExplicitUnit = /(?:triệu|trieu|tr|củ|cu|lít|lit|xị|xi|ng|k|n|m|vnđ|vnd|đ|\.|,)/i.test(raw);
  if (!hasExplicitUnit && amount < 100) {
    return null;
  }
  return Math.round(amount);
}

function parseSingleSegment(segment) {
  const s = String(segment || '').trim();
  if (!s) return null;

  const trailingMatch = s.match(TRAILING_PRICE_RE);
  if (trailingMatch) {
    const label = cleanSegmentLabel(trailingMatch[1]);
    const amount = parseStrictPriceToken(trailingMatch[2]);
    if (label && amount && !/^\d+$/.test(label)) {
      return { label: capitalizeFirst(label), amount };
    }
  }

  const leadingMatch = s.match(LEADING_PRICE_RE);
  if (leadingMatch) {
    const amount = parseStrictPriceToken(leadingMatch[1]);
    const label = cleanSegmentLabel(leadingMatch[2]);
    if (label && amount && !/^\d+$/.test(label)) {
      return { label: capitalizeFirst(label), amount };
    }
  }

  return null;
}

function splitItemSegments(text) {
  return String(text || '')
    .split(/[;\n+]+|(?<!\d),(?=\d)|,(?!\d)/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function extractSharedPrefix(trimmed) {
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx <= 0 || colonIdx > 40) {
    return { prefix: '', body: trimmed };
  }

  const candidatePrefix = cleanSegmentLabel(trimmed.slice(0, colonIdx));
  const rest = trimmed.slice(colonIdx + 1).trim();
  if (!candidatePrefix || !rest || ANY_PRICE_RE.test(candidatePrefix) || candidatePrefix.includes(',')) {
    return { prefix: '', body: trimmed };
  }

  // Only treat `candidatePrefix:` as a shared bill context when the very first segment
  // after the colon already parses as its own `{ label, amount }` (e.g. "Siêu thị: gillet 35k, ...").
  // For "dầu gội: 165k, trứng gà 48k", the first segment after ":" is "165k" (no label), so keep it whole!
  const firstSegment = splitItemSegments(rest)[0] || '';
  if (parseSingleSegment(firstSegment)) {
    return { prefix: candidatePrefix, body: rest };
  }

  return { prefix: '', body: trimmed };
}

/**
 * Detect & parse itemized notes such as:
 * "Siêu thị: gillet 35k, dầu gội: 165k, trứng gà 48k"
 */
export function parseItemizedNote(
  note,
  totalAmount = 0,
  { type = 'expense', categories = [], idbRules = [], rawText = '' } = {}
) {
  const trimmed = String(note || '').trim();
  const cleanTotal = Math.max(0, Math.round(Number(totalAmount) || 0));
  if (!trimmed) {
    return {
      detected: false,
      prefix: '',
      items: [],
      sum: 0,
      totalAmount: cleanTotal,
      remaining: cleanTotal,
      isExact: false,
    };
  }

  const { prefix, body } = extractSharedPrefix(trimmed);
  const rawSegments = splitItemSegments(body);
  const parsedItems = [];

  for (const seg of rawSegments) {
    const parsed = parseSingleSegment(seg);
    if (!parsed) continue;

    // Prioritize item keyword before context prefix/bank SMS so "trứng gà" maps to Food even under "Siêu thị"
    let cls = smartCategorize({
      note: parsed.label,
      rawText: '',
      type,
      categories,
      idbRules,
    });
    if (!cls.matched && prefix) {
      const prefixCls = smartCategorize({
        note: `${prefix} ${parsed.label}`,
        rawText: '',
        type,
        categories,
        idbRules,
      });
      if (prefixCls.matched) cls = prefixCls;
    }
    if (!cls.matched && rawText) {
      cls = smartCategorize({
        note: parsed.label,
        rawText,
        type,
        categories,
        idbRules,
      });
    }

    parsedItems.push({
      label: parsed.label,
      amount: parsed.amount,
      categoryId: cls.categoryId,
      autoMatched: Boolean(cls.matched),
    });
  }

  const sum = parsedItems.reduce((acc, item) => acc + item.amount, 0);
  const remaining = cleanTotal > 0 ? cleanTotal - sum : 0;

  return {
    detected: parsedItems.length >= 2,
    prefix,
    items: parsedItems,
    sum,
    totalAmount: cleanTotal,
    remaining,
    isExact: cleanTotal > 0 && remaining === 0 && parsedItems.length >= 2,
  };
}

export function formatSplitItemNote(label, prefix = '', fallbackLabel = '') {
  const cleanLabel = String(label || '').trim() || String(fallbackLabel || '').trim();
  const cleanPrefix = String(prefix || '').trim();
  if (!cleanPrefix) return cleanLabel;
  if (!cleanLabel) return cleanPrefix;

  const normLabel = normalizeVietnamese(cleanLabel);
  const normPrefix = normalizeVietnamese(cleanPrefix);
  if (normPrefix && (normLabel === normPrefix || normLabel.startsWith(`${normPrefix} `))) {
    return cleanLabel;
  }
  return `${cleanPrefix}: ${cleanLabel}`;
}

export function buildSplitTransactionsPayload({
  items = [],
  prefix = '',
  mergeSameCategory = false,
  totalAmount = 0,
  fallbackLabel = '',
} = {}) {
  const cleanTotal = Math.round(Number(totalAmount) || 0);
  const cleanRows = [];

  for (const row of items || []) {
    const amount = Math.round(Number(row?.amount) || 0);
    if (amount <= 0) continue;
    const rawLabel = String(row?.label ?? row?.note ?? '').trim() || String(fallbackLabel || '').trim();
    cleanRows.push({
      rawLabel,
      amount,
      categoryId: row?.categoryId || null,
    });
  }

  if (cleanRows.length === 0) {
    throw new Error('Split requires at least 1 item');
  }

  const sum = cleanRows.reduce((acc, item) => acc + item.amount, 0);
  if (cleanTotal > 0 && sum !== cleanTotal) {
    throw new Error(`Split sum (${sum}) must equal bill total (${cleanTotal})`);
  }

  if (!mergeSameCategory) {
    return cleanRows.map((row) => ({
      note: formatSplitItemNote(row.rawLabel, prefix, fallbackLabel),
      rawLabel: row.rawLabel,
      amount: row.amount,
      categoryId: row.categoryId,
    }));
  }

  const mergedOrder = [];
  const byCategory = new Map();

  for (const row of cleanRows) {
    const key = row.categoryId || '__uncategorized__';
    let group = byCategory.get(key);
    if (!group) {
      group = {
        categoryId: row.categoryId,
        amount: 0,
        labels: [],
        seenNorm: new Set(),
      };
      byCategory.set(key, group);
      mergedOrder.push(group);
    }
    group.amount += row.amount;
    if (row.rawLabel) {
      const norm = normalizeVietnamese(row.rawLabel);
      if (!norm || !group.seenNorm.has(norm)) {
        if (norm) group.seenNorm.add(norm);
        group.labels.push(row.rawLabel);
      }
    }
  }

  return mergedOrder.map((group) => {
    const joinedLabels = group.labels.join(', ');
    return {
      note: formatSplitItemNote(joinedLabels, prefix, fallbackLabel),
      rawLabel: joinedLabels,
      amount: group.amount,
      categoryId: group.categoryId,
    };
  });
}
