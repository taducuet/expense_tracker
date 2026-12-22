/**
 * Lightweight Vietnamese Smart Auto-Category & Auto-Learn engine.
 * Works across mobile WebView and modern browsers with zero build step.
 */

export const LEARNED_KEYWORDS_STORAGE_KEY = 'learnedKeywords';

/**
 * Strip Vietnamese diacritics and lowercase for robust keyword matching.
 * @param {string} str
 * @returns {string}
 */
export function normalizeVietnamese(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Clean noisy banking SMS / notification strings into a compact single-line memo.
 * @param {string} rawText
 * @returns {string}
 */
export function cleanBankMemo(rawText) {
  if (!rawText) return '';
  let s = String(rawText).replace(/\r?\n+/g, ' ').trim();

  // If raw text includes "Nội dung giao dịch: ...", extract that portion cleanly
  const ndMatch = s.match(/(?:Nội\s*dung|Noi\s*dung)(?:\s*(?:giao\s*dịch|giao\s*dich))?\s*:?\s*(.+)$/i);
  if (ndMatch && ndMatch[1]) {
    s = ndMatch[1].trim();
  }

  // Strip leading balance boilerplate like "Số dư cuối: 17,193,723 VND ..." or "So du: ... SD:"
  s = s.replace(
    /^(?:Số\s*dư|So\s*du|SD)(?:\s*(?:cuối|cuoi|khả\s*dụng|kha\s*dung|ví|vi))?\s*:?\s*[\d.,]+\s*(?:VND|vnđ|đ)?\.?\s*/i,
    ''
  );
  // In case balance appeared mid-string followed by another "Nội dung:"
  const nestedNd = s.match(/(?:Nội\s*dung|Noi\s*dung)(?:\s*(?:giao\s*dịch|giao\s*dich))?\s*:?\s*(.+)$/i);
  if (nestedNd && nestedNd[1]) {
    s = nestedNd[1].trim();
  }

  // Strip routing prefixes and transaction hashes
  s = s.replace(/^SMB-TkThe\s*:?\s*[A-Z0-9*]+\s*,?\s*/i, '');
  s = s.replace(/^MB-TKThe\s+[A-Z0-9]+_/i, '');
  s = s.replace(/^MBVCB\.\d+\.\d+\./i, '');
  s = s.replace(/^FT\d+\s*/i, '');
  s = s.replace(/#SP#[^\s]+/gi, '');
  s = s.replace(/\s*(?:Mã|Ma)\s*giao\s*dịch\s*:.*$/is, '');
  s = s.replace(/-\d{12,}[A-Za-z0-9]*$/g, '');
  s = s.replace(/\s*-\s*CT$/i, '');
  s = s.replace(/\.\s*ND\s+[A-Z\s]{3,40}\s+(?=Chuyen tien)/i, ' - ');
  s = s.replace(/^(?:tai|tại)\s+/i, '');

  s = s.replace(/\s{2,}/g, ' ').replace(/^[.\-:,;\s]+|[.\-:,;\s]+$/g, '');
  return s;
}

/**
 * Detect whether a string looks like unedited bank boilerplate rather than a human note.
 * @param {string} text
 * @returns {boolean}
 */
export function isBankBoilerplateNote(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  const norm = normalizeVietnamese(s);
  if (!norm) return false;
  if (
    /\b(so du|so du cuoi|so du kha dung|smb tkthe|mb tkthe|mbvcb|noi dung giao dich|tai khoan thanh toan|bidv transaction|vietcombank transaction|techcombank transaction|cake transaction|momo transaction|viettel money transaction|bank notification)\b/.test(
      norm
    )
  ) {
    return true;
  }
  if (/\d/.test(s) && /\b(vnd|vnđ)\b/i.test(s) && s.length > 24) {
    return true;
  }
  return false;
}

const MERCHANT_STOP_WORDS = new Set([
  'chuyen', 'tien', 'thanh', 'toan', 'gd', 'tai', 'vi', 'tu', 'den', 'cho', 'va',
  'ngay', 'thang', 'nam', 'vnd', 'tk', 'so', 'du', 'cuoi', 'noi', 'dung', 'giao',
  'dich', 'smb', 'tkthe', 'mb', 'ct', 'nd', 'ref', 'bidv', 'vcb', 'tcb',
  'transaction', 'notification', 'kha', 'dung', 'khoan',
]);

/**
 * Extract a normalized counterparty / merchant key from raw bank SMS text for auto-learning.
 * @param {string} rawText
 * @returns {string}
 */
export function extractBankMerchantKey(rawText) {
  const cleaned = cleanBankMemo(rawText);
  const norm = normalizeVietnamese(cleaned);
  if (!norm) return '';

  // Never treat generic sender transfer boilerplate like "VBAAVNVX. TA MINH DUC Chuyen tien"
  // or "MSCBVNVX. TA MINH DUC Chuyen tien" as a merchant counterparty.
  if (
    /^(?:[a-z]{4}vn[a-z0-9]{2}\s+)?(?:[a-z]+\s+){1,4}(?:tai\s+[a-z0-9]+\s+)?chuyen\s+(?:tien|khoan)(?:\s+|$)/.test(norm) ||
    /^(?:[a-z]{4}vn[a-z0-9]{2}\s+)?chuyen\s+(?:tien|khoan)(?:\s+|$)/.test(norm)
  ) {
    return '';
  }

  const filtered = norm
    .split(' ')
    .filter((tok) => tok.length >= 2 && !/^\d+$/.test(tok) && !MERCHANT_STOP_WORDS.has(tok));
  if (filtered.length === 0) return '';

  // Drop SWIFT/BIC codes like MSCBVNVX or BFTVVNVX if human recipient words also exist
  const withoutBic = filtered.filter((tok) => !/^[a-z]{4}vn[a-z0-9]{2}$/.test(tok));
  const finalTokens = withoutBic.length > 0 ? withoutBic : filtered;
  const key = finalTokens.slice(0, 4).join(' ').trim();
  return key.length >= 3 ? key : '';
}

export const SMART_KEYWORD_RULES = {
  expense: [
    // Food & Drink
    ['an sang', 'cat_food'],
    ['an trua', 'cat_food'],
    ['an toi', 'cat_food'],
    ['com', 'cat_food'],
    ['pho', 'cat_food'],
    ['bun', 'cat_food'],
    ['mi', 'cat_food'],
    ['banh', 'cat_food'],
    ['cafe', 'cat_food'],
    ['ca phe', 'cat_food'],
    ['tra sua', 'cat_food'],
    ['nhau', 'cat_food'],
    ['bia', 'cat_food'],
    ['nuoc', 'cat_food'],
    ['do an', 'cat_food'],
    ['an vat', 'cat_food'],
    ['befood', 'cat_food'],
    ['shopeefood', 'cat_food'],
    ['grabfood', 'cat_food'],
    ['di cho', 'cat_food'],
    ['trung', 'cat_food'],
    ['trung ga', 'cat_food'],
    ['thit', 'cat_food'],
    ['ca', 'cat_food'],
    ['tom', 'cat_food'],
    ['rau', 'cat_food'],
    ['cu qua', 'cat_food'],
    ['trai cay', 'cat_food'],
    ['hoa qua', 'cat_food'],
    ['sua', 'cat_food'],
    ['sua tuoi', 'cat_food'],
    ['sua chua', 'cat_food'],
    ['gao', 'cat_food'],
    ['mi tom', 'cat_food'],
    ['banh keo', 'cat_food'],
    ['snack', 'cat_food'],
    ['dau an', 'cat_food'],
    ['nuoc mam', 'cat_food'],
    ['gia vi', 'cat_food'],
    ['thuc pham', 'cat_food'],
    ['do uong', 'cat_food'],
    ['nuoc ngot', 'cat_food'],
    ['tra', 'cat_food'],
    ['ga ran', 'cat_food'],
    ['thit ga', 'cat_food'],
    ['ga nuong', 'cat_food'],
    ['ga luoc', 'cat_food'],
    ['uc ga', 'cat_food'],

    // Transport (commuting only)
    ['xang', 'cat_transport'],
    ['do xang', 'cat_transport'],
    ['grab', 'cat_transport'],
    ['be', 'cat_transport'],
    ['xanh sm', 'cat_transport'],
    ['taxi', 'cat_transport'],
    ['gui xe', 'cat_transport'],
    ['ve xe', 'cat_transport'],
    ['xe buyt', 'cat_transport'],
    ['tau', 'cat_transport'],

    // Vehicle & Maintenance (Xe cộ & Bảo dưỡng)
    ['sua xe', 'cat_vehicle'],
    ['bao duong', 'cat_vehicle'],
    ['thay dau', 'cat_vehicle'],
    ['thay nhot', 'cat_vehicle'],
    ['rua xe', 'cat_vehicle'],
    ['va xe', 'cat_vehicle'],
    ['thay lop', 'cat_vehicle'],
    ['phu tung', 'cat_vehicle'],
    ['bao hiem xe', 'cat_vehicle'],
    ['dang kiem', 'cat_vehicle'],
    ['motor', 'cat_vehicle'],
    ['gara', 'cat_vehicle'],

    // Personal Care (Chăm sóc cá nhân)
    ['cat toc', 'cat_personal_care'],
    ['goi dau', 'cat_personal_care'],
    ['dau goi', 'cat_personal_care'],
    ['sua tam', 'cat_personal_care'],
    ['sua rua mat', 'cat_personal_care'],
    ['gillet', 'cat_personal_care'],
    ['gillette', 'cat_personal_care'],
    ['dao cao', 'cat_personal_care'],
    ['kem danh rang', 'cat_personal_care'],
    ['my pham', 'cat_personal_care'],
    ['skincare', 'cat_personal_care'],
    ['nuoc hoa', 'cat_personal_care'],
    ['spa', 'cat_personal_care'],
    ['dau xa', 'cat_personal_care'],
    ['xa phong', 'cat_personal_care'],
    ['ban chai', 'cat_personal_care'],
    ['cham soc', 'cat_personal_care'],

    // Shopping
    ['shopee', 'cat_shopping'],
    ['lazada', 'cat_shopping'],
    ['tiki', 'cat_shopping'],
    ['sieu thi', 'cat_shopping'],
    ['winmart', 'cat_shopping'],
    ['bach hoa', 'cat_shopping'],
    ['quan ao', 'cat_shopping'],
    ['giay', 'cat_shopping'],
    ['mua', 'cat_shopping'],
    ['mua sam', 'cat_shopping'],
    ['chan', 'cat_shopping'],
    ['chan ga', 'cat_shopping'],
    ['ga', 'cat_shopping'],
    ['ga giuong', 'cat_shopping'],
    ['ga goi', 'cat_shopping'],
    ['goi', 'cat_shopping'],
    ['nem', 'cat_shopping'],
    ['dem', 'cat_shopping'],
    ['man', 'cat_shopping'],
    ['rem', 'cat_shopping'],
    ['gia dung', 'cat_shopping'],
    ['do gia dung', 'cat_shopping'],
    ['do dung', 'cat_shopping'],
    ['noi that', 'cat_shopping'],
    ['giay ve sinh', 'cat_shopping'],
    ['khan giay', 'cat_shopping'],
    ['giay an', 'cat_shopping'],
    ['nuoc giat', 'cat_shopping'],
    ['nuoc xa', 'cat_shopping'],
    ['nuoc rua chen', 'cat_shopping'],
    ['pin', 'cat_shopping'],
    ['sac', 'cat_shopping'],
    ['cap', 'cat_shopping'],
    ['tai nghe', 'cat_shopping'],
    ['tui', 'cat_shopping'],
    ['ao', 'cat_shopping'],
    ['quan', 'cat_shopping'],
    ['dep', 'cat_shopping'],

    // Bills & Telecom
    ['dien', 'cat_bills'],
    ['tien nuoc', 'cat_bills'],
    ['dien nuoc', 'cat_bills'],
    ['hoa don nuoc', 'cat_bills'],
    ['nuoc sinh hoat', 'cat_bills'],
    ['mang', 'cat_bills'],
    ['wifi', 'cat_bills'],
    ['4g', 'cat_bills'],
    ['5g', 'cat_bills'],
    ['nap the', 'cat_bills'],
    ['viettel', 'cat_bills'],
    ['vina', 'cat_bills'],
    ['mobi', 'cat_bills'],
    ['tien nha', 'cat_bills'],
    ['phong tro', 'cat_bills'],
    ['giat la', 'cat_bills'],

    // Housing
    ['tro', 'cat_housing'],
    ['tien tro', 'cat_housing'],
    ['thue nha', 'cat_housing'],
    ['nha cua', 'cat_housing'],
    ['sua nha', 'cat_housing'],

    // Health
    ['thuoc', 'cat_health'],
    ['kham', 'cat_health'],
    ['benh vien', 'cat_health'],
    ['nha khoa', 'cat_health'],
    ['gym', 'cat_health'],
    ['the thao', 'cat_health'],

    // Entertainment
    ['phim', 'cat_entertainment'],
    ['game', 'cat_entertainment'],
    ['nap game', 'cat_entertainment'],
    ['karaoke', 'cat_entertainment'],
    ['bi a', 'cat_entertainment'],

    // Subscriptions & Services (Dịch vụ & Đăng ký)
    ['netflix', 'cat_subscriptions'],
    ['spotify', 'cat_subscriptions'],
    ['icloud', 'cat_subscriptions'],
    ['youtube', 'cat_subscriptions'],
    ['chatgpt', 'cat_subscriptions'],
    ['gemini', 'cat_subscriptions'],
    ['claude', 'cat_subscriptions'],
    ['google one', 'cat_subscriptions'],
    ['adobe', 'cat_subscriptions'],
    ['domain', 'cat_subscriptions'],
    ['hosting', 'cat_subscriptions'],
    ['gia han', 'cat_subscriptions'],

    // Travel (Du lịch)
    ['du lich', 'cat_travel'],
    ['khach san', 'cat_travel'],
    ['hotel', 'cat_travel'],
    ['homestay', 'cat_travel'],
    ['ve may bay', 'cat_travel'],
    ['agoda', 'cat_travel'],
    ['booking', 'cat_travel'],
    ['traveloka', 'cat_travel'],
    ['resort', 'cat_travel'],

    // Work (Công việc)
    ['tiep khach', 'cat_work'],
    ['van phong pham', 'cat_work'],
    ['in an', 'cat_work'],
    ['cong tac', 'cat_work'],
    ['phan mem', 'cat_work'],

    // Family & Gifts
    ['me', 'cat_family'],
    ['bo', 'cat_family'],
    ['gia dinh', 'cat_family'],
    ['dam cuoi', 'cat_family'],
    ['mung', 'cat_family'],
    ['qua', 'cat_family'],
    ['bieu', 'cat_family'],

    // Savings & Accumulation (Tích lũy & Tiết kiệm)
    ['phuong', 'cat_savings'],
    ['tien phuong', 'cat_savings'],
    ['dong phuong', 'cat_savings'],
    ['choi phuong', 'cat_savings'],
    ['ho', 'cat_savings'],
    ['choi ho', 'cat_savings'],
    ['dong ho', 'cat_savings'],
    ['hui', 'cat_savings'],
    ['dong hui', 'cat_savings'],
    ['tiet kiem', 'cat_savings'],
    ['gui tiet kiem', 'cat_savings'],
    ['tich luy', 'cat_savings'],
    ['mua vang', 'cat_savings'],
    ['chung khoan', 'cat_savings'],
    ['dau tu', 'cat_savings'],
    ['bo heo', 'cat_savings'],

    // Loans & Debt (Vay & Trả nợ)
    ['tra no', 'cat_debt'],
    ['cho vay', 'cat_debt'],
    ['muon tien', 'cat_debt'],
    ['tra gop', 'cat_debt'],
    ['thanh toan the tin dung', 'cat_debt'],
  ],
  income: [
    ['luong', 'cat_salary'],
    ['salary', 'cat_salary'],
    ['thuong', 'cat_bonus'],
    ['bonus', 'cat_bonus'],
    ['lai', 'cat_interest'],
    ['hoan tien', 'cat_interest'],
    ['cashback', 'cat_interest'],
    ['tra lai', 'cat_interest'],
    ['freelance', 'cat_side_income'],
    ['lam them', 'cat_side_income'],
    ['ban do', 'cat_side_income'],
    ['hoa hong', 'cat_side_income'],
    ['tra no', 'cat_debt_repay'],
    ['hoan ung', 'cat_debt_repay'],
    ['chia bill', 'cat_debt_repay'],
    ['tra tien', 'cat_debt_repay'],
    ['thu no', 'cat_debt_repay'],
    ['boc ho', 'cat_other_inc'],
    ['hot hui', 'cat_other_inc'],
    ['lay phuong', 'cat_other_inc'],
  ],
};

export function loadLearnedKeywords() {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LEARNED_KEYWORDS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

export function saveLearnedKeywords(map) {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(LEARNED_KEYWORDS_STORAGE_KEY, JSON.stringify(map || {}));
    return true;
  } catch (_) {
    return false;
  }
}

export function clearLearnedKeywords() {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.removeItem(LEARNED_KEYWORDS_STORAGE_KEY);
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Persist approved note and raw SMS merchant name mapped to chosen category.
 */
export function learnCategorization({ note = '', rawText = '', categoryId, type = 'expense' }) {
  if (!categoryId || type === 'transfer') return loadLearnedKeywords();
  const map = loadLearnedKeywords();
  const nowIso = new Date().toISOString();
  let changed = false;

  const trimmedNote = String(note || '').trim();
  const normNote = normalizeVietnamese(trimmedNote);
  if (normNote && normNote.length >= 2 && !isBankBoilerplateNote(trimmedNote)) {
    const key = `${type}:${normNote}`;
    const prev = map[key];
    map[key] = {
      categoryId,
      count: (prev?.count || 0) + 1,
      updatedAt: nowIso,
    };
    changed = true;
  }

  const merchantKey = extractBankMerchantKey(rawText);
  if (merchantKey && merchantKey.length >= 3) {
    const mKey = `${type}:merchant:${merchantKey}`;
    const prev = map[mKey];
    map[mKey] = {
      categoryId,
      count: (prev?.count || 0) + 1,
      updatedAt: nowIso,
    };
    changed = true;
  }

  if (changed) saveLearnedKeywords(map);
  return map;
}

function matchBestKeyword(normText, entries, basePriority) {
  if (!normText || !entries || entries.length === 0) return null;
  const padded = ` ${normText} `;
  let best = null;
  let bestScore = -1;

  for (const entry of entries) {
    const kw = normalizeVietnamese(entry.kw);
    if (!kw) continue;
    const exact = normText === kw;
    const word = padded.includes(` ${kw} `);
    if (!exact && !word) continue;

    const wordCount = kw.split(' ').length;
    const score =
      basePriority * 10000 +
      (exact ? 2000 : 0) +
      wordCount * 50 +
      kw.length * 10 +
      Math.min(entry.hitCount || 1, 50);

    if (score > bestScore) {
      bestScore = score;
      best = { categoryId: entry.categoryId, kw };
    }
  }
  return best;
}

const DEFAULT_CATEGORY_NAME_ALIASES = {
  cat_vehicle: ['xe co bao duong', 'xe co', 'bao duong', 'vehicle maintenance'],
  cat_personal_care: ['cham soc ca nhan', 'personal care'],
  cat_subscriptions: ['dich vu dang ky', 'subscriptions services', 'subscriptions'],
  cat_travel: ['du lich', 'travel'],
  cat_work: ['cong viec', 'work'],
  cat_side_income: ['thu nhap phu', 'side income'],
  cat_debt_repay: ['thu no hoan ung', 'thu no', 'tra no', 'hoan ung', 'debt collection reimbursement'],
};

function resolveValidCategoryId(candidateId, type, categories = []) {
  if (!categories || categories.length === 0) return candidateId;
  const ofType = categories.filter((c) => c.type === type);
  if (ofType.length === 0) return candidateId;
  const exact = ofType.find((c) => c.id === candidateId);
  if (exact) return exact.id;

  const aliases = DEFAULT_CATEGORY_NAME_ALIASES[candidateId];
  if (aliases) {
    const byName = ofType.find((c) => {
      const nVi = normalizeVietnamese(c.nameVi);
      const nEn = normalizeVietnamese(c.nameEn);
      return aliases.includes(nVi) || aliases.includes(nEn);
    });
    if (byName) return byName.id;
  }
  return null;
}

/**
 * Smart instant auto-categorizer combining learnedKeywords, built-in Vietnamese keywords, and IDB rules.
 * @returns {{ categoryId: string|null, matched: boolean, source: 'learned'|'keyword'|'rule'|'fallback', matchedKeyword: string|null }}
 */
export function smartCategorize({
  note = '',
  rawText = '',
  type = 'expense',
  categories = [],
  idbRules = [],
}) {
  if (type === 'transfer') {
    return { categoryId: null, matched: false, source: 'fallback', matchedKeyword: null };
  }

  const defaultFallback = type === 'income' ? 'cat_other_inc' : 'cat_other_exp';
  const validFallback =
    resolveValidCategoryId(defaultFallback, type, categories) ||
    categories.find((c) => c.type === type)?.id ||
    defaultFallback;

  const learnedMap = loadLearnedKeywords();
  const noteLearnedEntries = [];
  const merchantLearnedEntries = [];

  for (const [k, val] of Object.entries(learnedMap)) {
    if (!val || !val.categoryId) continue;
    if (k.startsWith(`${type}:merchant:`)) {
      merchantLearnedEntries.push({
        kw: k.slice(`${type}:merchant:`.length),
        categoryId: val.categoryId,
        hitCount: val.count || 1,
      });
    } else if (k.startsWith(`${type}:`)) {
      noteLearnedEntries.push({
        kw: k.slice(`${type}:`.length),
        categoryId: val.categoryId,
        hitCount: val.count || 1,
      });
    }
  }

  const builtInEntries = (SMART_KEYWORD_RULES[type] || []).map(([kw, categoryId]) => ({
    kw,
    categoryId,
    hitCount: 1,
  }));

  const idbEntries = (idbRules || [])
    .filter((r) => r.type === type && r.keywordNormalized && r.categoryId)
    .map((r) => ({
      kw: r.keywordNormalized,
      categoryId: r.categoryId,
      hitCount: r.hitCount || 1,
      priority: r.source === 'user_learned' ? 3 : r.source === 'ai_cached' ? 2 : 1,
    }));

  const normNote = normalizeVietnamese(note);
  const merchantKey = extractBankMerchantKey(rawText);
  const cleanRawNorm = normalizeVietnamese(cleanBankMemo(rawText));

  const tryMatch = (text, entries, priority, sourceLabel) => {
    const hit = matchBestKeyword(text, entries, priority);
    if (!hit) return null;
    const validId = resolveValidCategoryId(hit.categoryId, type, categories);
    if (!validId) return null;
    return { categoryId: validId, matched: true, source: sourceLabel, matchedKeyword: hit.kw };
  };

  // Priority 1–3: Match against explicit user note first.
  // If user typed a note that matches nothing, fall back cleanly to Chi khác / Thu khác (matched: false)
  // rather than leaking a raw SMS merchant match onto an unrelated note.
  if (normNote) {
    const p1 = tryMatch(normNote, noteLearnedEntries, 5, 'learned');
    if (p1) return p1;

    const p2 = tryMatch(normNote, builtInEntries, 4, 'keyword');
    if (p2) return p2;

    const p3 = tryMatch(normNote, idbEntries, 3, 'rule');
    if (p3) return p3;

    return { categoryId: validFallback, matched: false, source: 'fallback', matchedKeyword: null };
  }

  // Priority 4 (empty note only): Learned merchant counterparty (never raw sender boilerplate)
  if (merchantKey) {
    const p4a = tryMatch(merchantKey, merchantLearnedEntries, 4, 'learned');
    if (p4a) return p4a;
  }
  if (cleanRawNorm) {
    // Priority 5: Built-in keywords & IDB rules on cleaned bank SMS (no merchantLearnedEntries here so
    // stale sender-name entries in localStorage cannot falsely match generic bank memos).
    const p5a = tryMatch(cleanRawNorm, builtInEntries, 2, 'keyword');
    if (p5a) return p5a;

    const p5b = tryMatch(cleanRawNorm, idbEntries, 1, 'rule');
    if (p5b) return p5b;
  }

  return { categoryId: validFallback, matched: false, source: 'fallback', matchedKeyword: null };
}

/**
 * Return up to 6 context-aware + most-used recent quick note tags.
 */
export function getQuickNoteTags({
  type = 'expense',
  occurredAt = null,
  transactions = [],
  lang = 'vi',
}) {
  let hour = new Date().getHours();
  if (occurredAt) {
    const matchHour = String(occurredAt).match(/T(\d{2}):/);
    if (matchHour) {
      const h = parseInt(matchHour[1], 10);
      if (!Number.isNaN(h) && h >= 0 && h <= 23) hour = h;
    } else {
      const d = new Date(occurredAt);
      if (!Number.isNaN(d.getTime())) hour = d.getHours();
    }
  }

  let baseTags;
  if (type === 'income') {
    baseTags = lang === 'vi'
      ? ['Lương', 'Thưởng', 'Hoàn tiền', 'Trả nợ']
      : ['Salary', 'Bonus', 'Cashback', 'Repayment'];
  } else if (hour >= 5 && hour <= 10) {
    baseTags = lang === 'vi' ? ['Ăn sáng', 'Cafe', 'Đổ xăng'] : ['Breakfast', 'Coffee', 'Fuel'];
  } else if (hour >= 11 && hour <= 14) {
    baseTags = lang === 'vi' ? ['Ăn trưa', 'Cafe', 'Trà sữa'] : ['Lunch', 'Coffee', 'Milk tea'];
  } else if (hour >= 15 && hour <= 17) {
    baseTags = lang === 'vi' ? ['Cafe', 'Ăn vặt', 'Đổ xăng'] : ['Coffee', 'Snacks', 'Fuel'];
  } else {
    baseTags = lang === 'vi' ? ['Ăn tối', 'Đi chợ', 'Đổ xăng'] : ['Dinner', 'Groceries', 'Fuel'];
  }

  const seenNorm = new Set(baseTags.map((tag) => normalizeVietnamese(tag)));
  const freq = new Map();

  for (const tx of transactions || []) {
    if (!tx || tx.type !== type) continue;
    const rawNote = String(tx.note || '').trim();
    if (rawNote.length < 2 || rawNote.length > 28) continue;
    if (isBankBoilerplateNote(rawNote)) continue;
    const norm = normalizeVietnamese(rawNote);
    if (!norm || seenNorm.has(norm)) continue;
    const entry = freq.get(norm) || { label: rawNote, count: 0, latest: '' };
    entry.count += 1;
    if (!entry.latest || String(tx.occurredAt || '') > entry.latest) {
      entry.latest = String(tx.occurredAt || '');
      entry.label = rawNote;
    }
    freq.set(norm, entry);
  }

  const topRecent = Array.from(freq.values())
    .sort((a, b) => b.count - a.count || b.latest.localeCompare(a.latest))
    .slice(0, 3)
    .map((item) => item.label);

  return [...baseTags, ...topRecent].slice(0, 6);
}

const WALLET_ALIAS_MAP = {
  wallet_bidv: ['bidv'],
  wallet_vcb: ['vcb', 'vietcombank'],
  wallet_tcb: ['tcb', 'techcombank'],
  wallet_cake: ['cake', 'vpbank cake'],
  wallet_momo: ['momo'],
  wallet_viettel: ['viettel', 'viettel money', 'viettelpay'],
  wallet_cash: ['tien mat', 'cash'],
};

function getWalletAliasesForTransfer(wallet) {
  const aliases = new Set();
  const id = String(wallet?.id || '');
  if (WALLET_ALIAS_MAP[id]) {
    for (const a of WALLET_ALIAS_MAP[id]) aliases.add(a);
  }
  const slug = normalizeVietnamese(String(wallet?.slug || '').replace(/_/g, ' '));
  if (slug && slug.length >= 2) aliases.add(slug);
  const fullName = normalizeVietnamese(wallet?.name || '');
  if (fullName && fullName.length >= 2) aliases.add(fullName);
  for (const part of String(wallet?.name || '').split('/')) {
    const clean = normalizeVietnamese(part);
    if (clean && clean.length >= 2) aliases.add(clean);
  }
  return Array.from(aliases);
}

/**
 * Detect explicit transfer intent in a user-entered note (e.g. "chuyển ví", "nạp momo",
 * "rút tiền mặt", "chuyển sang techcombank"). Does NOT trigger on generic "chuyen tien" or expense notes.
 */
export function detectNoteTransferIntent(note = '', wallets = [], sourceWalletId = null) {
  const norm = normalizeVietnamese(note);
  if (!norm) return { isTransferIntent: false, targetWalletId: null };

  const otherWallets = (Array.isArray(wallets) ? wallets : []).filter(
    (w) => w && !w.isArchived && w.id !== sourceWalletId
  );
  if (otherWallets.length === 0) {
    return { isTransferIntent: false, targetWalletId: null };
  }

  const padded = ` ${norm} `;
  const findMentionedOtherWallet = () => {
    for (const w of otherWallets) {
      const aliases = getWalletAliasesForTransfer(w);
      if (aliases.some((alias) => padded.includes(` ${alias} `))) {
        return w.id;
      }
    }
    return null;
  };

  if (/\b(rut tien mat|rut mat|rut tien atm|rut atm)\b/.test(norm)) {
    const cashWallet = otherWallets.find((w) => w.type === 'cash' || w.id === 'wallet_cash');
    return {
      isTransferIntent: true,
      targetWalletId: cashWallet ? cashWallet.id : findMentionedOtherWallet() || otherWallets[0].id,
    };
  }

  if (
    /\b(chuyen vi|chuyen sang|chuyen qua|chuyen vao vi|chuyen khoan noi bo|chuyen tien noi bo|nap vi|nap tien vi|nap tien vao)\b/.test(
      norm
    )
  ) {
    return {
      isTransferIntent: true,
      targetWalletId: findMentionedOtherWallet() || otherWallets[0].id,
    };
  }

  for (const w of otherWallets) {
    const aliases = getWalletAliasesForTransfer(w);
    for (const alias of aliases) {
      const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const targetedRe = new RegExp(
        `(?:^|\\s)(?:nap|rut|chuyen\\s+(?:tien\\s+)?(?:sang|qua|vao|ve|den))\\s+(?:vi\\s+|tk\\s+|tai\\s+khoan\\s+)?${escaped}(?:\\s|$)`
      );
      if (targetedRe.test(norm)) {
        return { isTransferIntent: true, targetWalletId: w.id };
      }
    }
  }

  return { isTransferIntent: false, targetWalletId: null };
}
