import { classifyTransactionInstant } from '../classifier/auto-classify.js';
import { parseVndShorthand } from '../format/vnd.js';

function normalizeToken(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const PROVIDER_ALIAS_GROUPS = [
  { walletMatch: ['techcombank', 'tcb', 'techcom'], aliases: ['techcombank', 'techcom', 'tech', 'tcb'] },
  { walletMatch: ['vietcombank', 'vcb'], aliases: ['vietcombank', 'vietcom', 'vcb'] },
  { walletMatch: ['bidv'], aliases: ['bidv'] },
  { walletMatch: ['cake', 'vpbank'], aliases: ['cake by vpbank', 'cake', 'vpbank', 'vpb'] },
  { walletMatch: ['momo', 'vi momo'], aliases: ['vi momo', 'momo'] },
  { walletMatch: ['viettel money', 'viettelpay', 'viettel'], aliases: ['viettel money', 'viettelpay', 'vtpay', 'viettel'] },
  { walletMatch: ['tpbank', 'tpb', 'tien phong'], aliases: ['tpbank', 'tpb'] },
  { walletMatch: ['mbbank', 'mb bank', 'mb'], aliases: ['mbbank', 'mb bank', 'mb'] },
  { walletMatch: ['acb'], aliases: ['acb'] },
  { walletMatch: ['vib'], aliases: ['vib'] },
  { walletMatch: ['sacombank', 'stb'], aliases: ['sacombank', 'stb'] },
  { walletMatch: ['agribank', 'agri'], aliases: ['agribank', 'agri'] },
  { walletMatch: ['vietinbank', 'vietin'], aliases: ['vietinbank', 'vietin'] },
  { walletMatch: ['zalopay', 'zalo'], aliases: ['zalopay', 'zalo'] },
  { walletMatch: ['shopeepay'], aliases: ['shopeepay'] },
  { walletMatch: ['tien mat', 'cash'], aliases: ['tien mat', 'cash', 'tm'] },
];

const INCOME_CUES = /\b(?:luong|lương|salary|thuong|thưởng|bonus|hoan tien|hoàn tiền|cashback|nhan tien|nhận tiền|lai|lãi)\b/i;

function buildWalletAliasEntries(activeWallets) {
  const entries = [];
  const seen = new Set();

  const addEntry = (walletId, phrase) => {
    const norm = normalizeToken(phrase);
    if (!norm) return;
    const words = norm.split(' ').filter(Boolean);
    if (words.length === 0) return;
    const key = `${walletId}::${norm}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ walletId, words, charLen: norm.length });
  };

  for (const w of activeWallets) {
    addEntry(w.id, w.name);
    for (const part of String(w.name || '').split('/')) {
      addEntry(w.id, part);
    }
    if (w.slug) {
      addEntry(w.id, String(w.slug).replace(/_/g, ' '));
    }

    const haystacks = [
      normalizeToken(w.name),
      normalizeToken(String(w.slug || '').replace(/_/g, ' ')),
      normalizeToken(String(w.id || '').replace(/_/g, ' ')),
    ].filter(Boolean);

    for (const group of PROVIDER_ALIAS_GROUPS) {
      const matchedGroup = group.walletMatch.some((wm) =>
        haystacks.some((h) => h === wm || ` ${h} `.includes(` ${wm} `))
      );
      if (matchedGroup) {
        for (const alias of group.aliases) {
          addEntry(w.id, alias);
        }
      }
    }
  }

  entries.sort((a, b) => b.words.length - a.words.length || b.charLen - a.charLen);
  return entries;
}

function preprocessSmartSegment(rawSegment) {
  let s = String(rawSegment || '').trim();
  // Merge spaced Vietnamese slang units: "2 lít" -> "2lit", "5 xị" -> "5xi", "1 củ 5" -> "1cu5", "200 nghìn" -> "200k"
  s = s.replace(/(\d+(?:[.,]\d+)?)\s+(tr|triệu|trieu|củ|cu|lít|lit|xị|xi)\s+(\d+)/gi, '$1$2$3');
  s = s.replace(/(\d+(?:[.,]\d+)?)\s+(tr|triệu|trieu|củ|cu|lít|lit|xị|xi|k|nghìn|nghin|ngàn|ngan)\b/gi, (_, n, u) => {
    const low = u.toLowerCase();
    const mapped =
      low === 'nghìn' || low === 'nghin' || low === 'ngàn' || low === 'ngan' ? 'k' : u;
    return `${n}${mapped}`;
  });
  return s;
}

function formatLocalIsoDate(date) {
  const tzMin = -date.getTimezoneOffset();
  const sign = tzMin >= 0 ? '+' : '-';
  const absMin = Math.abs(tzMin);
  const tz = `${sign}${String(Math.floor(absMin / 60)).padStart(2, '0')}:${String(absMin % 60).padStart(2, '0')}`;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:00${tz}`;
}

function extractRelativeDateAndStrip(rawText, nowDate = new Date()) {
  let working = String(rawText || '').trim();
  const target = new Date(nowDate.getTime());
  const low = normalizeToken(working);

  let dayDelta = 0;
  let fixedHour = null;

  if (/\bhom kia\b/.test(low)) {
    dayDelta = -2;
    working = working.replace(/\b(?:tối|sang|sáng|chieu|chiều|dem|đêm)?\s*hôm kia\b|\bhom kia\b/gi, ' ');
  } else if (/\b(hom qua|toi qua|sang qua|chieu qua|trua qua)\b/.test(low)) {
    dayDelta = -1;
    if (/\btoi qua\b/.test(low)) fixedHour = 20;
    else if (/\bsang qua\b/.test(low)) fixedHour = 8;
    else if (/\btrua qua\b/.test(low)) fixedHour = 12;
    else if (/\bchieu qua\b/.test(low)) fixedHour = 16;
    working = working.replace(/\b(?:tối|toi|sáng|sang|trưa|trua|chiều|chieu|hôm|hom)\s+qua\b/gi, ' ');
  }

  if (dayDelta !== 0) {
    target.setDate(target.getDate() + dayDelta);
    if (fixedHour !== null) {
      target.setHours(fixedHour, 0, 0, 0);
    }
  }

  return {
    cleanedText: working.replace(/\s{2,}/g, ' ').trim(),
    dateISO: formatLocalIsoDate(target),
  };
}

function extractSplitDivisor(rawSegment) {
  let text = String(rawSegment || '');
  let divisor = 1;
  // e.g. "chia 4 người", "chia 3 nguoi", "chia 2", "/4 nguoi"
  const m1 = text.match(/\bchia\s+(\d{1,2})\s*(?:người|nguoi|ng|phan|phần|suat|suất)?\b/i);
  if (m1) {
    const n = parseInt(m1[1], 10);
    if (n > 1 && n <= 50) {
      divisor = n;
      text = text.replace(m1[0], ' ');
    }
  }
  return { text: text.replace(/\s{2,}/g, ' ').trim(), divisor };
}

function parseSingleSmartSegment(rawText, wallets = [], defaultWalletId = null) {
  const { text: withoutSplit, divisor } = extractSplitDivisor(preprocessSmartSegment(rawText));
  const text = withoutSplit.trim();
  if (!text) return null;

  const activeWallets = (wallets || []).filter((w) => !w.isArchived);
  const fallbackWalletId =
    defaultWalletId && activeWallets.some((w) => w.id === defaultWalletId)
      ? defaultWalletId
      : activeWallets[0]?.id || null;

  const origTokens = text.split(/\s+/).filter(Boolean);
  const normTokens = origTokens.map(normalizeToken);
  const aliasEntries = buildWalletAliasEntries(activeWallets);

  let matchedWalletId = null;

  // 1a. Exact contiguous normalized token phrase match
  for (const entry of aliasEntries) {
    const len = entry.words.length;
    for (let i = 0; i <= normTokens.length - len; i++) {
      let allMatch = true;
      for (let j = 0; j < len; j++) {
        if (normTokens[i + j] !== entry.words[j]) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        matchedWalletId = entry.walletId;
        origTokens.splice(i, len);
        normTokens.splice(i, len);
        break;
      }
    }
    if (matchedWalletId) break;
  }

  // 1b. Unique prefix fallback (tokens >= 4 chars without digits)
  if (!matchedWalletId && activeWallets.length > 0) {
    for (let i = 0; i < normTokens.length; i++) {
      const tok = normTokens[i];
      if (!tok || tok.length < 4 || /\d/.test(origTokens[i])) continue;
      const matchingWallets = activeWallets.filter((w) => {
        const wNorm = normalizeToken(w.name);
        if (!wNorm) return false;
        if (wNorm.startsWith(tok)) return true;
        return wNorm.split(' ').some((word) => word.startsWith(tok));
      });
      if (matchingWallets.length === 1) {
        matchedWalletId = matchingWallets[0].id;
        origTokens.splice(i, 1);
        normTokens.splice(i, 1);
        break;
      }
    }
  }

  // 2. Extract amount token from remaining original tokens
  let amount = null;
  const noteTokens = [];

  for (const tok of origTokens) {
    if (amount === null && /\d/.test(tok)) {
      const parsed = parseVndShorthand(tok);
      if (parsed && parsed > 0) {
        amount = divisor > 1 ? Math.round(parsed / divisor) : parsed;
        continue;
      }
    }
    noteTokens.push(tok);
  }

  const cleanNote = noteTokens.join(' ').trim();
  const remainingText = origTokens.join(' ').trim();
  const type = INCOME_CUES.test(text.toLowerCase()) ? 'income' : 'expense';

  return {
    amount,
    walletId: matchedWalletId || fallbackWalletId,
    explicitWalletId: matchedWalletId,
    type,
    cleanNote: cleanNote || remainingText || text,
  };
}

/**
 * Parse natural Vietnamese/English quick entry strings like:
 * "cà phê 35k momo" -> { amount: 35000, walletId: 'wallet_momo', type: 'expense', cleanNote: 'cà phê' }
 * "Ăn trưa 40k tech" -> { amount: 40000, walletId: 'wallet_tcb', type: 'expense', cleanNote: 'Ăn trưa' }
 * @param {string} rawText
 * @param {Array<object>} wallets
 * @param {string|null} [defaultWalletId=null]
 */
export function parseSmartText(rawText, wallets = [], defaultWalletId = null) {
  const { cleanedText, dateISO } = extractRelativeDateAndStrip(rawText);
  const parsed = parseSingleSmartSegment(cleanedText || rawText, wallets, defaultWalletId);
  if (!parsed) return null;
  return {
    amount: parsed.amount,
    walletId: parsed.walletId,
    type: parsed.type,
    cleanNote: parsed.cleanNote,
    dateISO,
  };
}

/**
 * Local fallback multi-transaction smart parser supporting multi-clause strings,
 * Vietnamese currency slang (k, tr, cu, lit, xi), split math, and relative dates.
 */
export function parseSmartTextMulti(
  rawText,
  { wallets = [], categories = [], rules = [], defaultWalletId = null, nowDate = new Date() } = {}
) {
  const input = String(rawText || '').trim();
  if (!input) return [];

  const activeWallets = (wallets || []).filter((w) => !w.isArchived);
  const fallbackWalletId =
    defaultWalletId && activeWallets.some((w) => w.id === defaultWalletId)
      ? defaultWalletId
      : activeWallets[0]?.id || null;

  const { cleanedText, dateISO } = extractRelativeDateAndStrip(input, nowDate);
  const segments = cleanedText
    .split(/(?:\n|;|,(?!\d{3}\b)|\s+(?:và|va)\s+)/gi)
    .map((s) => s.trim())
    .filter(Boolean);

  const rawParsed = segments
    .map((seg) => parseSingleSmartSegment(seg, activeWallets, fallbackWalletId))
    .filter((p) => p && p.amount && p.amount > 0);

  if (rawParsed.length === 0) return [];

  // Propagate trailing explicit wallet (e.g. "sáng ăn phở 45k, cafe 30k bidv")
  const explicitWallets = rawParsed.map((p) => p.explicitWalletId).filter(Boolean);
  const sharedExplicitWalletId =
    explicitWallets.length === 1 ? explicitWallets[0] : null;

  return rawParsed.map((p, idx) => {
    const walletId = p.explicitWalletId || sharedExplicitWalletId || p.walletId || fallbackWalletId;
    const compatibleCats = categories.filter((c) => c.type === p.type);
    const cls = classifyTransactionInstant(p.cleanNote, p.type, rules, categories);
    const validCat = compatibleCats.find((c) => c.id === cls?.categoryId) || compatibleCats[0] || null;
    return {
      _uid: `local_${idx}_${Date.now()}`,
      type: p.type,
      amount: p.amount,
      note: p.cleanNote,
      categoryId: validCat?.id || null,
      walletId,
      toWalletId: null,
      dateISO,
      confidence: 0.78,
      source: 'local',
    };
  });
}
