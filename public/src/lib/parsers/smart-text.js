import { parseVndShorthand } from '../format/vnd.js';

const WALLET_ALIASES = [
  { walletId: 'wallet_momo', tokens: ['momo', 'vi momo'] },
  { walletId: 'wallet_bidv', tokens: ['bidv'] },
  { walletId: 'wallet_vcb', tokens: ['vcb', 'vietcombank'] },
  { walletId: 'wallet_tcb', tokens: ['tcb', 'techcombank', 'techcom'] },
  { walletId: 'wallet_cake', tokens: ['cake', 'vpbank'] },
  { walletId: 'wallet_viettel', tokens: ['viettel money', 'viettelpay', 'viettel'] },
  { walletId: 'wallet_cash', tokens: ['tien mat', 'tiền mặt', 'cash', 'tm'] },
];

const INCOME_CUES = /\b(?:luong|lương|salary|thuong|thưởng|bonus|hoan tien|hoàn tiền|cashback|nhan tien|nhận tiền|lai|lãi)\b/i;

/**
 * Parse natural Vietnamese/English quick entry strings like:
 * "cà phê 35k momo" -> { amount: 35000, walletId: 'wallet_momo', type: 'expense', cleanNote: 'cà phê' }
 * "lương 25tr bidv" -> { amount: 25000000, walletId: 'wallet_bidv', type: 'income', cleanNote: 'lương' }
 * @param {string} rawText
 * @param {Array<object>} wallets
 * @param {string} [defaultWalletId='wallet_cash']
 */
export function parseSmartText(rawText, wallets = [], defaultWalletId = 'wallet_cash') {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const lower = text.toLowerCase();
  let matchedWalletId = defaultWalletId;
  let stripped = text;

  // 1. Detect wallet alias (check longest aliases first)
  const flatAliases = [];
  for (const entry of WALLET_ALIASES) {
    for (const tok of entry.tokens) {
      flatAliases.push({ walletId: entry.walletId, tok });
    }
  }
  for (const w of wallets) {
    if (w.name) flatAliases.push({ walletId: w.id, tok: w.name.toLowerCase() });
  }
  flatAliases.sort((a, b) => b.tok.length - a.tok.length);

  for (const { walletId, tok } of flatAliases) {
    const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|\\s)${escaped}(?=\\s|$)`, 'i');
    if (re.test(stripped)) {
      matchedWalletId = walletId;
      stripped = stripped.replace(re, ' ').trim();
      break;
    }
  }

  // 2. Extract amount token
  const tokens = stripped.split(/\s+/).filter(Boolean);
  let amount = null;
  const noteTokens = [];

  for (const tok of tokens) {
    if (amount === null) {
      // Only treat as amount if it contains a digit
      if (/\d/.test(tok)) {
        const parsed = parseVndShorthand(tok);
        if (parsed && parsed > 0) {
          amount = parsed;
          continue;
        }
      }
    }
    noteTokens.push(tok);
  }

  const cleanNote = noteTokens.join(' ').trim();
  const type = INCOME_CUES.test(lower) ? 'income' : 'expense';

  return {
    amount,
    walletId: matchedWalletId,
    type,
    cleanNote: cleanNote || stripped || text,
  };
}
