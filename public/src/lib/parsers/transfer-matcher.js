/**
 * Smart self-transfer detection & two-sided pairing across user's own wallets.
 */

const WALLET_HINT_PATTERNS = [
  { walletId: 'wallet_momo', regex: /\b(?:tai\s*momo|vi\s*momo|momo)\b/i },
  { walletId: 'wallet_viettel', regex: /\b(?:viettel\s*money|viettelpay|vi\s*viettel)\b/i },
  { walletId: 'wallet_cake', regex: /\b(?:cake|vpbank\s*cake|vpbkvvnx)\b/i },
  { walletId: 'wallet_bidv', regex: /\b(?:bidv|bidvvnvx)\b/i },
  { walletId: 'wallet_vcb', regex: /\b(?:vietcombank|vcb|bftvvnvx)\b/i },
  { walletId: 'wallet_tcb', regex: /\b(?:techcombank|tcb|vtcbvnvx)\b/i },
];

const TRANSFER_CUE_REGEX = /chuyen\s*tien|chuyển\s*tiền|nap\s*tien|nạp\s*tiền|nap\s*vi|nạp\s*ví|tai\s*momo|từ\s+(?:bidv|vcb|techcombank|cake)/i;

/**
 * Detect single-sided transfer cues inside a parsed bank notification.
 * For example: BIDV -600,000 with "tai MoMo. ND TA MINH DUC Chuyen tien"
 * suggests Transfer: wallet_bidv -> wallet_momo.
 * @param {object} parsedRecord
 */
export function detectSingleSidedTransfer(parsedRecord) {
  const combined = `${parsedRecord.rawNote || ''} ${parsedRecord.rawBody || ''}`;
  if (!TRANSFER_CUE_REGEX.test(combined)) {
    return { isSuggestedTransfer: false, suggestedTargetWalletId: null };
  }

  for (const { walletId, regex } of WALLET_HINT_PATTERNS) {
    if (walletId !== parsedRecord.walletId && regex.test(combined)) {
      return {
        isSuggestedTransfer: true,
        suggestedTargetWalletId: walletId,
      };
    }
  }

  return { isSuggestedTransfer: false, suggestedTargetWalletId: null };
}

/**
 * Find an existing pending record that forms a two-sided self-transfer pair
 * (same integer VND amount, opposite direction, different wallet, within +-5 minutes).
 * @param {object} candidateRecord
 * @param {Array<object>} existingRecords
 * @returns {object|null}
 */
export function findPairedTransferRecord(candidateRecord, existingRecords) {
  const candidateMs = Date.parse(candidateRecord.occurredAt);
  if (Number.isNaN(candidateMs)) return null;
  const FIVE_MIN_MS = 5 * 60 * 1000;

  for (const existing of existingRecords) {
    if (existing.id === candidateRecord.id) continue;
    if (existing.status !== 'pending') continue;
    if (existing.pairedRecordId) continue;
    if (existing.walletId === candidateRecord.walletId) continue;
    if (existing.amount !== candidateRecord.amount) continue;
    if (existing.direction === candidateRecord.direction) continue;

    const existingMs = Date.parse(existing.occurredAt);
    if (Number.isNaN(existingMs)) continue;
    if (Math.abs(candidateMs - existingMs) <= FIVE_MIN_MS) {
      return existing;
    }
  }
  return null;
}
