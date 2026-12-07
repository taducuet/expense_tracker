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

/**
 * Parse natural Vietnamese/English quick entry strings like:
 * "cà phê 35k momo" -> { amount: 35000, walletId: 'wallet_momo', type: 'expense', cleanNote: 'cà phê' }
 * "Ăn trưa 40k tech" -> { amount: 40000, walletId: 'wallet_tcb', type: 'expense', cleanNote: 'Ăn trưa' }
 * @param {string} rawText
 * @param {Array<object>} wallets
 * @param {string|null} [defaultWalletId=null]
 */
export function parseSmartText(rawText, wallets = [], defaultWalletId = null) {
  const text = String(rawText || '').trim();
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
        amount = parsed;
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
    type,
    cleanNote: cleanNote || remainingText || text,
  };
}
