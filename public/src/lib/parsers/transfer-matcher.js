/**
 * Smart self-transfer detection & two-sided pairing across user's own wallets.
 */

const EWALLET_PATTERNS = [
  { key: 'momo', regex: /\b(?:tai\s*(?:vi\s*)?momo|vao\s*vi\s*momo|vi\s*momo|nap\s*(?:vi\s*|tien\s*(?:vao\s*|sang\s*)?(?:vi\s*)?)?momo|rut\s*(?:tien\s*)?(?:tu\s*)?(?:vi\s*)?momo|mb[-\s]*tkthe\s+psp[a-z0-9_]*momo)\b/i },
  { key: 'viettel', regex: /\b(?:tai\s*(?:vi\s*)?(?:viettel\s*money|viettelpay|viettel)|vao\s*vi\s*viettel|nap\s*(?:vi\s*|tien\s*(?:vao\s*|sang\s*)?(?:vi\s*)?)?(?:viettel\s*money|viettelpay)|vi\s*viettel)\b/i },
  { key: 'zalopay', regex: /\b(?:tai\s*(?:vi\s*)?zalopay|vao\s*vi\s*zalopay|vi\s*zalopay|nap\s*(?:vi\s*|tien\s*(?:vao\s*|sang\s*)?(?:vi\s*)?)?zalopay)\b/i },
];

const BANK_NAME_PATTERNS = [
  { key: 'bidv', regex: /\bbidv\b/i },
  { key: 'vcb', regex: /\b(?:vietcombank|vcb)\b/i },
  { key: 'tcb', regex: /\b(?:techcombank|tcb)\b/i },
  { key: 'cake', regex: /\bcake\b/i },
  { key: 'momo', regex: /\bmomo\b/i },
  { key: 'viettel', regex: /\b(?:viettel\s*money|viettelpay|viettel)\b/i },
  { key: 'zalopay', regex: /\bzalopay\b/i },
];

function normFold(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

function walletMatchesKey(wallet, key) {
  if (!wallet || !key) return false;
  const id = normFold(wallet.id);
  const slug = normFold(wallet.slug);
  const name = normFold(wallet.name);
  switch (key) {
    case 'momo':
      return id === 'wallet_momo' || slug === 'momo' || /\bmomo\b/.test(name);
    case 'viettel':
      return id === 'wallet_viettel' || slug === 'viettel_money' || /\bviettel\b/.test(name);
    case 'zalopay':
      return slug === 'zalopay' || /zalo\s*pay|zalopay/.test(name);
    case 'bidv':
      return id === 'wallet_bidv' || slug === 'bidv' || /\bbidv\b/.test(name);
    case 'vcb':
      return id === 'wallet_vcb' || slug === 'vcb' || /\b(?:vietcombank|vcb)\b/.test(name);
    case 'tcb':
      return id === 'wallet_tcb' || slug === 'techcombank' || /\b(?:techcombank|tcb)\b/.test(name);
    case 'cake':
      return id === 'wallet_cake' || slug === 'cake' || /\bcake\b/.test(name);
    default:
      return false;
  }
}

function extractMaskParts(mask) {
  const clean = String(mask || '').replace(/[\s\-_]/g, '').toLowerCase();
  const digits = clean.replace(/\D/g, '');
  if (digits.length < 4) return null;
  const firstSep = clean.search(/[x*]/);
  const prefix = firstSep > 0 ? clean.slice(0, firstSep).replace(/\D/g, '') : '';
  const suffixMatch = clean.match(/(\d+)$/);
  const suffix = suffixMatch ? suffixMatch[1] : '';
  return {
    clean,
    digits,
    isMasked: /[x*]/.test(clean),
    prefix,
    suffix,
  };
}

function accountTokensMatch(walletMask, candidateToken, sourceAccountMask = '') {
  const mA = extractMaskParts(walletMask);
  const mB = extractMaskParts(candidateToken);
  if (!mA || !mB) return false;

  // Exclude matches against the source account itself
  const mSrc = extractMaskParts(sourceAccountMask);
  if (mSrc && mB.digits === mSrc.digits) return false;

  if (!mA.isMasked && !mB.isMasked) {
    return mA.digits.length >= 6 && mB.digits.length >= 6 && mA.digits === mB.digits;
  }

  const masked = mA.isMasked ? mA : mB;
  const plain = mA.isMasked ? mB : mA;
  if (plain.digits.length < 6 || masked.suffix.length < 3) return false;
  if (masked.prefix && !plain.digits.startsWith(masked.prefix)) return false;
  return plain.digits.endsWith(masked.suffix);
}

function extractDestinationAccountCandidates(parsedRecord, rawCombined) {
  const out = [];
  // Explicit account tokens following TkThe / TK / STK / Tai khoan cues
  const cueRegex = /\b(?:smb[-\s]*tkthe|mb[-\s]*tkthe|tkthe|stk|tai\s*khoan|so\s*tk)\s*:?\s*(?:[a-z]+_)?([0-9*xX]{5,20})/gi;
  let m;
  while ((m = cueRegex.exec(rawCombined)) !== null) {
    out.push(m[1]);
  }
  // Standalone 8-16 digit account numbers not immediately followed by VND/đ
  const standaloneRe = /\b(\d{8,16})\b(?!\s*(?:vnđ|vnd|đ))/gi;
  while ((m = standaloneRe.exec(rawCombined)) !== null) {
    out.push(m[1]);
  }

  const srcClean = String(parsedRecord?.accountMask || '').replace(/\D/g, '');
  return out.filter((tok) => {
    const d = tok.replace(/\D/g, '');
    return d.length >= 5 && (!srcClean || d !== srcClean);
  });
}

/**
 * Determine if a pending record may safely default to Transfer (`Chuyển ví`),
 * verifying both explicit flag and that the target wallet actually exists and is active.
 */
export function canDefaultRecordToTransfer(rec, wallets = []) {
  if (!rec || !rec.isSuggestedTransfer || !rec.suggestedTargetWalletId) return false;
  if (rec.suggestedTargetWalletId === rec.walletId) return false;
  return (Array.isArray(wallets) ? wallets : []).some(
    (w) => w && !w.isArchived && w.id === rec.suggestedTargetWalletId
  );
}

/**
 * Detect single-sided transfer cues inside a parsed bank notification.
 * ONLY triggers when BOTH:
 * 1. The user has another active wallet matching the destination/source wallet, AND
 * 2. The SMS explicitly matches an internal self-transfer pattern (saved account number match
 *    or explicit e-wallet top-up/withdrawal cue — NEVER plain "Chuyen tien" or bank name alone).
 *
 * @param {object} parsedRecord
 * @param {Array<object>} [activeWallets=[]]
 */
export function detectSingleSidedTransfer(parsedRecord, activeWallets = []) {
  if (!parsedRecord) {
    return { isSuggestedTransfer: false, suggestedTargetWalletId: null };
  }

  const otherWallets = (Array.isArray(activeWallets) ? activeWallets : []).filter(
    (w) => w && !w.isArchived && w.id !== parsedRecord.walletId
  );
  if (otherWallets.length === 0) {
    return { isSuggestedTransfer: false, suggestedTargetWalletId: null };
  }

  const rawCombined = `${parsedRecord.rawNote || ''} ${parsedRecord.rawBody || ''}`;
  const normCombined = normFold(rawCombined);

  // Rule A: Saved account number / mask match on another active wallet
  const destCandidates = extractDestinationAccountCandidates(parsedRecord, normCombined);
  if (destCandidates.length > 0) {
    for (const wallet of otherWallets) {
      if (!wallet.accountMask) continue;
      if (destCandidates.some((cand) => accountTokensMatch(wallet.accountMask, cand, parsedRecord.accountMask))) {
        return {
          isSuggestedTransfer: true,
          suggestedTargetWalletId: wallet.id,
        };
      }
    }
  }

  // Rule B1: Explicit e-wallet top-up / withdrawal naming an active e-wallet in `otherWallets`
  for (const pat of EWALLET_PATTERNS) {
    if (!pat.regex.test(normCombined)) continue;
    const matchWallet = otherWallets.find((w) => walletMatchesKey(w, pat.key));
    if (matchWallet) {
      return {
        isSuggestedTransfer: true,
        suggestedTargetWalletId: matchWallet.id,
      };
    }
  }

  // Rule B2: Explicit incoming top-up into e-wallet from saved bank, or withdrawal from e-wallet to saved bank
  // e.g. "Nap tien thanh cong +600.000d vao Vi MoMo tu BIDV" or "Rut tien tu Vi MoMo ve BIDV"
  const selfEwalletDirection =
    /\bnap\s*tien\b[\s\S]{0,60}\bvao\s*vi\b[\s\S]{0,40}\btu\s+([a-z0-9\s]{2,24})|\brut\s*tien\b[\s\S]{0,60}\btu\s*vi\b[\s\S]{0,40}\bve\s+([a-z0-9\s]{2,24})/i.exec(
      normCombined
    );
  if (selfEwalletDirection) {
    const mentionedSide = (selfEwalletDirection[1] || selfEwalletDirection[2] || '').trim();
    for (const bankPat of BANK_NAME_PATTERNS) {
      if (!bankPat.regex.test(mentionedSide)) continue;
      const matchWallet = otherWallets.find((w) => walletMatchesKey(w, bankPat.key));
      if (matchWallet) {
        return {
          isSuggestedTransfer: true,
          suggestedTargetWalletId: matchWallet.id,
        };
      }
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
