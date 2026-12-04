/**
 * Instant non-blocking transaction auto-classifier + user-correction learning.
 */

/**
 * Strip Vietnamese diacritics and lowercase for robust keyword matching.
 * @param {string} str
 * @returns {string}
 */
export function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const SOURCE_PRIORITY = {
  user_learned: 3,
  ai_cached: 2,
  seed: 1,
};

/**
 * Match a transaction note against learned and seed rules in <2ms.
 * @param {string} note
 * @param {'expense'|'income'|'transfer'} type
 * @param {Array<object>} rules
 * @param {Array<object>} categories
 * @returns {{ categoryId: string|null, confidence: 'high'|'low', matchedRule: object|null }}
 */
export function classifyTransactionInstant(note, type, rules = [], categories = []) {
  if (type === 'transfer') {
    return { categoryId: null, confidence: 'high', matchedRule: null };
  }

  const normalized = normalizeText(note);
  const padded = ` ${normalized} `;
  const fallbackId = type === 'income' ? 'cat_other_inc' : 'cat_other_exp';

  const candidates = rules.filter((r) => r.type === type);
  let best = null;
  let bestScore = -1;

  for (const rule of candidates) {
    const kw = normalizeText(rule.keywordNormalized);
    if (!kw) continue;

    // Exact phrase match or whole-word substring match
    const exactMatch = normalized === kw;
    const wordMatch = padded.includes(` ${kw} `);
    if (!exactMatch && !wordMatch) continue;

    const priority = SOURCE_PRIORITY[rule.source] || 1;
    const score =
      priority * 10000 +
      (exactMatch ? 2000 : 0) +
      kw.length * 10 +
      Math.min(rule.hitCount || 1, 50);

    if (score > bestScore) {
      bestScore = score;
      best = rule;
    }
  }

  if (best) {
    const catExists = categories.some((c) => c.id === best.categoryId);
    return {
      categoryId: catExists ? best.categoryId : fallbackId,
      confidence: 'high',
      matchedRule: best,
    };
  }

  return {
    categoryId: fallbackId,
    confidence: 'low',
    matchedRule: null,
  };
}

const STOP_WORDS = new Set([
  'chuyen', 'tien', 'thanh', 'toan', 'gd', 'tai', 'vi', 'tu', 'den', 'cho', 'va', 'ngay', 'thang', 'nam',
]);

/**
 * Extract a reusable keyword phrase from a transaction note when the user edits its category.
 * @param {string} note
 * @returns {string}
 */
export function extractLearnableKeyword(note) {
  const norm = normalizeText(note);
  if (!norm) return '';
  const tokens = norm.split(' ').filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !STOP_WORDS.has(w));
  if (tokens.length === 0) return norm;
  return tokens.slice(0, 3).join(' ');
}

/**
 * Build a user-learned rule payload for upsert into category_rules.
 * @param {string} note
 * @param {string} categoryId
 * @param {'expense'|'income'} type
 */
export function buildLearnedRule(note, categoryId, type) {
  const kw = extractLearnableKeyword(note);
  if (!kw || !categoryId) return null;
  return {
    id: `rule_user_${type}_${kw.replace(/\s+/g, '_')}`,
    keywordNormalized: kw,
    categoryId,
    type,
    source: 'user_learned',
    hitCount: 1,
    updatedAt: new Date().toISOString(),
  };
}
