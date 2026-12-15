/**
 * Multi-bank and digital wallet notification/SMS parser for Vietnam.
 * Supports: BIDV, Vietcombank (VCB), Techcombank (TCB), Cake by VPBank, MoMo, Viettel Money,
 * plus a generic Vietnamese VND fluctuation fallback.
 */

/**
 * Normalize Vietnamese numeric amount strings like "600,000" or "600.000" into integer VND.
 * @param {string} raw
 * @returns {number}
 */
export function parseBankAmount(raw) {
  if (!raw) return 0;
  const digits = String(raw).replace(/[^\d]/g, '');
  return digits ? parseInt(digits, 10) : 0;
}

/**
 * Convert DD/MM/YYYY or DD-MM-YYYY and HH:mm(:ss)? into ISO string with +07:00 offset.
 * @param {string} dateStr
 * @param {string} timeStr
 * @returns {string}
 */
export function toVietnamIso(dateStr, timeStr = '00:00') {
  const dm = String(dateStr).trim().match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  const tm = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!dm) return new Date().toISOString();

  const day = dm[1].padStart(2, '0');
  const month = dm[2].padStart(2, '0');
  const year = dm[3].length === 2 ? `20${dm[3]}` : dm[3];
  const hour = tm ? tm[1].padStart(2, '0') : '00';
  const min = tm ? tm[2].padStart(2, '0') : '00';
  const sec = tm && tm[3] ? tm[3].padStart(2, '0') : '00';

  return `${year}-${month}-${day}T${hour}:${min}:${sec}+07:00`;
}

/**
 * Clean noisy banking reference strings while retaining meaningful recipient/purpose text.
 * Example BIDV input:
 * "MB-TKThe PSP2607511900000418_TA MINH DUC, tai MoMo. ND TA MINH DUC Chuyen tien -CT"
 * -> "TA MINH DUC, tai MoMo - Chuyen tien"
 * @param {string} rawNote
 * @returns {string}
 */
export function cleanBankNote(rawNote) {
  if (!rawNote) return '';
  let s = String(rawNote).replace(/\r?\n+/g, ' ').trim();
  const ndMatch = s.match(/(?:Nội\s*dung|Noi\s*dung)(?:\s*(?:giao\s*dịch|giao\s*dich))?\s*:?\s*(.+)$/i);
  if (ndMatch && ndMatch[1]) {
    s = ndMatch[1].trim();
  }
  s = s.replace(
    /^(?:Số\s*dư|So\s*du|SD)(?:\s*(?:cuối|cuoi|khả\s*dụng|kha\s*dung|ví|vi))?\s*:?\s*[\d.,]+\s*(?:VND|vnđ|đ)?\.?\s*/i,
    ''
  );
  s = s.replace(/^MB-TKThe\s+[A-Z0-9]+_/i, '');
  s = s.replace(/^SMB-TkThe\s*:?\s*[A-Z0-9*]+\s*,?\s*/i, '');
  s = s.replace(/^MBVCB\.\d+\.\d+\./i, '');
  s = s.replace(/^FT\d+\s*/i, '');
  s = s.replace(/#SP#[^\s]+/gi, '');
  s = s.replace(/\s*(?:Mã|Ma)\s*giao\s*dịch\s*:.*$/is, '');
  s = s.replace(/-\d{12,}[A-Za-z0-9]*$/g, '');
  s = s.replace(/\s*-\s*CT$/i, '');
  s = s.replace(/\.\s*ND\s+[A-Z\s]{3,40}\s+(?=Chuyen tien)/i, ' - ');
  s = s.replace(/\s{2,}/g, ' ').replace(/^[.\-:,;\s]+|[.\-:,;\s]+$/g, '');
  return s || String(rawNote).trim();
}

/**
 * Parse BIDV SMS / SmartBanking OTT message.
 * Example:
 * "TK 215xxx3578 tai BIDV -600,000VND vao 18:17 29/11/2026. So du:22,630VND. ND: MB-TKThe PSP2607511900000418_TA MINH DUC, tai MoMo. ND TA MINH DUC Chuyen tien -CT"
 */
function resolveFallbackIso(fallbackIso) {
  if (fallbackIso && Number.isFinite(Date.parse(String(fallbackIso)))) {
    return String(fallbackIso);
  }
  return new Date().toISOString();
}

function parseBidv(text, appHint = '', fallbackIso = null) {
  const m = text.match(
    /TK\s+([\dxX*]+)\s+tai\s+BIDV\s+([+-])\s*([\d.,]+)\s*VND\s+(?:vao|vào|luc|lúc)\s+(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\.?\s*(?:So\s*du|Số\s*dư|SD)\s*:?\s*([\d.,]+)\s*VND\.?\s*(?:(?:ND|Noi\s*dung|Nội\s*dung)\s*:?\s*(.+))?/is
  );
  if (m) {
    const rawNote = (m[7] || '').trim();
    return {
      provider: 'bidv',
      walletId: 'wallet_bidv',
      accountMask: m[1],
      direction: m[2] === '+' ? 'in' : 'out',
      amount: parseBankAmount(m[3]),
      balanceAfter: parseBankAmount(m[6]),
      occurredAt: toVietnamIso(m[5], m[4]),
      rawNote,
      cleanNote: cleanBankNote(rawNote) || 'BIDV transaction',
      parserUsed: 'regex',
    };
  }

  const otherBankApp = /techcombank|\btcb\b|vietcombank|\bvcb\b|cake|vpbank|momo|viettel/i.test(appHint);
  const isBidvSmartBanking =
    !otherBankApp &&
    (/bidv|smartbanking|smb-tkthe/i.test(`${appHint} ${text}`) ||
      (/(?:Tài\s*khoản\s*thanh\s*toán|Tai\s*khoan\s*thanh\s*toan)/i.test(text) &&
        /(?:Số\s*dư\s*cuối|So\s*du\s*cuoi)/i.test(text)));
  if (!isBidvSmartBanking) return null;

  const amtMatch = text.match(
    /(?:Số\s*tiền\s*GD|So\s*tien\s*GD|Số\s*tiền|So\s*tien)\s*:?\s*([+-])\s*([\d.,]+)\s*(?:VND|vnđ|đ)/i
  );
  if (!amtMatch) return null;

  const balMatch = text.match(
    /(?:Số\s*dư(?:\s*cuối|\s*khả\s*dụng)?|So\s*du(?:\s*cuoi|\s*kha\s*dung)?|SD)\s*:?\s*([\d.,]+)\s*(?:VND|vnđ|đ)/i
  );
  const acctMatch = text.match(
    /(?:Tài\s*khoản\s*thanh\s*toán|Tai\s*khoan\s*thanh\s*toan|Tài\s*khoản|TK)\s*:?\s*([\dxX*]+)/i
  );
  const dtMatch = text.match(
    /(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})|(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\s+(\d{1,2}:\d{2}(?::\d{2})?)/
  );
  const noteMatch = text.match(
    /(?:Nội\s*dung(?:\s*giao\s*dịch)?|Noi\s*dung(?:\s*giao\s*dich)?|ND)\s*:?\s*([\s\S]+?)(?:\r?\n\s*(?:Mã\s*giao\s*dịch|Ma\s*giao\s*dich)\s*:|$)/i
  );

  const occurredAt = dtMatch
    ? dtMatch[1]
      ? toVietnamIso(dtMatch[2], dtMatch[1])
      : toVietnamIso(dtMatch[3], dtMatch[4])
    : resolveFallbackIso(fallbackIso);
  const rawNote = (noteMatch?.[1] || '').trim();

  return {
    provider: 'bidv',
    walletId: 'wallet_bidv',
    accountMask: acctMatch ? acctMatch[1] : '',
    direction: amtMatch[1] === '+' ? 'in' : 'out',
    amount: parseBankAmount(amtMatch[2]),
    balanceAfter: balMatch ? parseBankAmount(balMatch[1]) : null,
    occurredAt,
    rawNote,
    cleanNote: cleanBankNote(rawNote) || 'BIDV transaction',
    parserUsed: 'regex',
  };
}

/**
 * Parse Vietcombank (VCB) SMS / VCB Digibank OTT message.
 * Examples:
 * "SD TK 0011xxx1234 -150,000VND luc 03-12-2026 12:30:15. SD: 5,420,000VND. Ref MBVCB.12345.An trua"
 * "So du TK VCB 0011xxx1234 thay doi +25,000,000 VND luc 01/12/2026 09:00:00. So du: 30,000,000 VND. ND: Tra luong thang 12"
 */
function parseVcb(text, appHint = '') {
  if (!/(?:VCB|Vietcombank|SD\s+TK\s+\d)/i.test(`${appHint} ${text}`)) return null;
  if (/tai\s+BIDV|smartbanking/i.test(`${appHint} ${text}`)) return null;
  const m = text.match(
    /(?:(?:Số\s*dư|So\s*du|SD)\s+TK(?:\s+VCB)?|TK(?:\s+VCB)?)\s*([\dxX*]+).*?([+-])\s*([\d.,]+)\s*(?:VND|vnđ|đ).*?(?:lúc|luc|vào|vao)\s+(?:(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\s+(\d{1,2}:\d{2}(?::\d{2})?)|(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})).*?(?:SD|So\s*du|Số\s*dư)\s*:?\s*([\d.,]+)\s*(?:VND|vnđ|đ)\.?\s*(?:(?:Ref|ND|Noi\s*dung|Nội\s*dung)\s*:?\s*(.+))?/is
  );
  if (!m) return null;
  const datePart = m[4] || m[7];
  const timePart = m[5] || m[6];
  const rawNote = (m[9] || '').trim();
  return {
    provider: 'vcb',
    walletId: 'wallet_vcb',
    accountMask: m[1],
    direction: m[2] === '+' ? 'in' : 'out',
    amount: parseBankAmount(m[3]),
    balanceAfter: parseBankAmount(m[8]),
    occurredAt: toVietnamIso(datePart, timePart),
    rawNote,
    cleanNote: cleanBankNote(rawNote) || 'Vietcombank transaction',
    parserUsed: 'regex',
  };
}

/**
 * Parse Techcombank (TCB) SMS / Techcombank Mobile notification.
 * Examples:
 * "TK 1903xxx8899\nSo tien GD: -85,000 VND\nSo du: 12,300,000 VND\nNoi dung: Highlands Coffee"
 * "TK 1903xxx8899 -85,000VND luc 03/12/2026 08:15. So du: 12,300,000VND. ND: Grab"
 */
function parseTechcombank(text, appHint = '', fallbackIso = null) {
  const isTcb = /techcombank|tcb|so\s*tien\s*gd|\b190\d[\dxX*]+/i.test(`${appHint} ${text}`);
  if (!isTcb) return null;

  const multiline = text.match(
    /TK\s*([\dxX*]+)?[\s\S]*?(?:So\s*tien\s*GD|Số\s*tiền\s*GD|GD)\s*:?\s*([+-])\s*([\d.,]+)\s*(?:VND|đ)[\s\S]*?(?:So\s*du|Số\s*dư|SD)\s*:?\s*([\d.,]+)\s*(?:VND|đ)(?:[\s\S]*?(?:Noi\s*dung|Nội\s*dung|ND)\s*:?\s*(.+))?/i
  );
  if (multiline) {
    const dtMatch = text.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})|(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\s+(\d{1,2}:\d{2}(?::\d{2})?)/);
    let occurredAt = resolveFallbackIso(fallbackIso);
    if (dtMatch) {
      occurredAt = dtMatch[1]
        ? toVietnamIso(dtMatch[2], dtMatch[1])
        : toVietnamIso(dtMatch[3], dtMatch[4]);
    }
    const rawNote = (multiline[5] || '').trim();
    return {
      provider: 'techcombank',
      walletId: 'wallet_tcb',
      accountMask: multiline[1] || '',
      direction: multiline[2] === '+' ? 'in' : 'out',
      amount: parseBankAmount(multiline[3]),
      balanceAfter: parseBankAmount(multiline[4]),
      occurredAt,
      rawNote,
      cleanNote: cleanBankNote(rawNote) || 'Techcombank transaction',
      parserUsed: 'regex',
    };
  }
  return null;
}

/**
 * Parse Cake by VPBank notifications.
 * Examples:
 * "Tài khoản Cake 098xxx123 vừa thay đổi -120.000 đ lúc 19:20 02/12/2026. Số dư khả dụng: 3.450.000 đ. Nội dung: ShopeePay"
 * "Bạn vừa nhận +45.200đ tiền lãi tháng vào tài khoản Cake. Số dư: 3.495.200đ"
 */
function parseCake(text, appHint = '', fallbackIso = null) {
  if (!/cake|vpbank/i.test(`${appHint} ${text}`)) return null;
  const amtMatch = text.match(/([+-])\s*([\d.,]+)\s*(?:VND|vnđ|đ)/i);
  if (!amtMatch) return null;

  const balMatch = text.match(/(?:Số\s*dư(?:\s*khả\s*dụng)?|So\s*du|SD)\s*:?\s*([\d.,]+)\s*(?:VND|vnđ|đ)/i);
  const dtMatch = text.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})|(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\s+(\d{1,2}:\d{2}(?::\d{2})?)/);
  const noteMatch = text.match(/(?:Nội\s*dung|Noi\s*dung|ND)\s*:?\s*(.+)$/is);
  const maskMatch = text.match(/(?:Cake|TK)\s*([\dxX*]{4,})/i);

  const rawNote = noteMatch ? noteMatch[1].trim() : text.trim();
  const occurredAt = dtMatch
    ? dtMatch[1]
      ? toVietnamIso(dtMatch[2], dtMatch[1])
      : toVietnamIso(dtMatch[3], dtMatch[4])
    : resolveFallbackIso(fallbackIso);

  return {
    provider: 'cake',
    walletId: 'wallet_cake',
    accountMask: maskMatch ? maskMatch[1] : '',
    direction: amtMatch[1] === '+' ? 'in' : 'out',
    amount: parseBankAmount(amtMatch[2]),
    balanceAfter: balMatch ? parseBankAmount(balMatch[1]) : null,
    occurredAt,
    rawNote,
    cleanNote: cleanBankNote(rawNote) || 'Cake transaction',
    parserUsed: 'regex',
  };
}

/**
 * Parse MoMo wallet notifications.
 * Examples:
 * "Nạp tiền thành công +600.000đ vào Ví MoMo từ BIDV lúc 18:17 29/11/2026. Số dư ví: 1.250.000đ."
 * "Bạn đã thanh toán -35.000đ cho Highlands Coffee. Số dư: 1.215.000đ. Lời nhắn: Ca phe sua"
 */
function parseMomo(text, appHint = '', fallbackIso = null) {
  if (!/momo|ví\s*momo/i.test(`${appHint} ${text}`)) return null;
  // Ignore BIDV messages that merely mention "tai MoMo"
  if (/tai\s+BIDV/i.test(text)) return null;

  let amtMatch = text.match(/([+-])\s*([\d.,]+)\s*(?:VND|vnđ|đ)/i);
  let inferredDir = amtMatch ? (amtMatch[1] === '+' ? 'in' : 'out') : null;

  if (!amtMatch) {
    amtMatch = text.match(/(?:Số\s*tiền|Nạp\s*tiền|Nhận\s*tiền|Thanh\s*toán|Chuyển\s*tiền)\D{0,20}([\d.,]+)\s*(?:VND|vnđ|đ)/i);
    if (!amtMatch) return null;
    inferredDir = /nạp\s*tiền|nhận|hoàn\s*tiền|\+/i.test(text) ? 'in' : 'out';
  }

  const amountStr = amtMatch[2] || amtMatch[1];
  const balMatch = text.match(/(?:Số\s*dư(?:\s*ví)?|So\s*du)\s*:?\s*([\d.,]+)\s*(?:VND|vnđ|đ)/i);
  const dtMatch = text.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})|(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\s+(\d{1,2}:\d{2}(?::\d{2})?)/);
  const noteMatch = text.match(/(?:Lời\s*nhắn|Nội\s*dung|ND|cho)\s*:?\s*([^.\n]+)/i);

  const rawNote = noteMatch ? noteMatch[1].trim() : text.trim();
  const occurredAt = dtMatch
    ? dtMatch[1]
      ? toVietnamIso(dtMatch[2], dtMatch[1])
      : toVietnamIso(dtMatch[3], dtMatch[4])
    : resolveFallbackIso(fallbackIso);

  return {
    provider: 'momo',
    walletId: 'wallet_momo',
    accountMask: '',
    direction: inferredDir || 'out',
    amount: parseBankAmount(amountStr),
    balanceAfter: balMatch ? parseBankAmount(balMatch[1]) : null,
    occurredAt,
    rawNote,
    cleanNote: cleanBankNote(rawNote) || 'MoMo transaction',
    parserUsed: 'regex',
  };
}

/**
 * Parse Viettel Money / ViettelPay notifications.
 * Example:
 * "Viettel Money: TK 9704xxx -50,000 VND luc 14:10 03/12/2026. SD: 840,000 VND. ND: Nap dien thoai"
 */
function parseViettelMoney(text, appHint = '', fallbackIso = null) {
  if (!/viettel\s*money|viettelpay/i.test(`${appHint} ${text}`)) return null;
  const amtMatch = text.match(/([+-])\s*([\d.,]+)\s*(?:VND|vnđ|đ)/i);
  if (!amtMatch) return null;

  const balMatch = text.match(/(?:Số\s*dư|So\s*du|SD)\s*:?\s*([\d.,]+)\s*(?:VND|vnđ|đ)/i);
  const dtMatch = text.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})|(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\s+(\d{1,2}:\d{2}(?::\d{2})?)/);
  const noteMatch = text.match(/(?:Nội\s*dung|Noi\s*dung|ND)\s*:?\s*(.+)$/is);
  const maskMatch = text.match(/TK\s*([\dxX*]+)/i);

  const rawNote = noteMatch ? noteMatch[1].trim() : text.trim();
  const occurredAt = dtMatch
    ? dtMatch[1]
      ? toVietnamIso(dtMatch[2], dtMatch[1])
      : toVietnamIso(dtMatch[3], dtMatch[4])
    : resolveFallbackIso(fallbackIso);

  return {
    provider: 'viettel_money',
    walletId: 'wallet_viettel',
    accountMask: maskMatch ? maskMatch[1] : '',
    direction: amtMatch[1] === '+' ? 'in' : 'out',
    amount: parseBankAmount(amtMatch[2]),
    balanceAfter: balMatch ? parseBankAmount(balMatch[1]) : null,
    occurredAt,
    rawNote,
    cleanNote: cleanBankNote(rawNote) || 'Viettel Money transaction',
    parserUsed: 'regex',
  };
}

/**
 * Generic fallback for any unrecognized Vietnamese bank/e-wallet fluctuation message.
 */
function parseGenericVnBank(text, appHint = '', fallbackIso = null) {
  const amtMatch = text.match(/([+-])\s*([\d.,]+)\s*(?:VND|vnđ|đ)/i);
  if (!amtMatch) return null;
  const balMatch = text.match(/(?:Số\s*dư(?:\s*(?:cuối|khả\s*dụng|ví))?|So\s*du(?:\s*(?:cuoi|kha\s*dung|vi))?|SD)\s*:?\s*([\d.,]+)\s*(?:VND|vnđ|đ)/i);
  const dtMatch = text.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})|(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\s+(\d{1,2}:\d{2}(?::\d{2})?)/);
  const noteMatch = text.match(/(?:Nội\s*dung(?:\s*giao\s*dịch)?|Noi\s*dung(?:\s*giao\s*dich)?|ND|Ref)\s*:?\s*([\s\S]+?)(?:\r?\n\s*(?:Mã\s*giao\s*dịch|Ma\s*giao\s*dich)\s*:|$)/i);

  const hint = `${appHint} ${text}`.toLowerCase();
  let walletId = 'wallet_bidv';
  let provider = 'generic';
  if (hint.includes('bidv') || hint.includes('smartbanking')) { walletId = 'wallet_bidv'; provider = 'bidv'; }
  else if (hint.includes('vcb') || hint.includes('vietcombank')) { walletId = 'wallet_vcb'; provider = 'vcb'; }
  else if (hint.includes('techcombank') || hint.includes('tcb')) { walletId = 'wallet_tcb'; provider = 'techcombank'; }
  else if (hint.includes('cake')) { walletId = 'wallet_cake'; provider = 'cake'; }
  else if (hint.includes('momo')) { walletId = 'wallet_momo'; provider = 'momo'; }
  else if (hint.includes('viettel')) { walletId = 'wallet_viettel'; provider = 'viettel_money'; }

  const rawNote = noteMatch ? noteMatch[1].trim() : text.trim();
  const occurredAt = dtMatch
    ? dtMatch[1]
      ? toVietnamIso(dtMatch[2], dtMatch[1])
      : toVietnamIso(dtMatch[3], dtMatch[4])
    : resolveFallbackIso(fallbackIso);

  return {
    provider,
    walletId,
    accountMask: '',
    direction: amtMatch[1] === '+' ? 'in' : 'out',
    amount: parseBankAmount(amtMatch[2]),
    balanceAfter: balMatch ? parseBankAmount(balMatch[1]) : null,
    occurredAt,
    rawNote,
    cleanNote: cleanBankNote(rawNote) || 'Bank notification',
    parserUsed: 'generic_regex',
  };
}

export const DEDUP_FALLBACK_WINDOW_MS = 5 * 60 * 1000;

const WALLET_TO_BANK_CODE = {
  wallet_bidv: 'bidv',
  wallet_vcb: 'vcb',
  wallet_tcb: 'techcombank',
  wallet_cake: 'cake',
  wallet_momo: 'momo',
  wallet_viettel: 'viettel_money',
};

export function normalizeDedupText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeDedupAccountId(accountMask) {
  return String(accountMask || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9*]/g, '');
}

export function extractDateYyyyMmDd(isoString) {
  const raw = String(isoString || '').trim();
  if (/^\d{4}-\d{2}-\d{2}.*[+-]\d{2}:?\d{2}$/.test(raw)) {
    return raw.slice(0, 10);
  }
  const parsedMs = Date.parse(raw);
  const baseMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
  return new Date(baseMs + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export function parseTimestampMs(isoString) {
  if (!isoString) return NaN;
  const ms = Date.parse(String(isoString));
  return Number.isFinite(ms) ? ms : NaN;
}

function normalizeBankCode(parsed) {
  const rawProvider = String(parsed?.provider || '').trim().toLowerCase();
  if (rawProvider) {
    if (rawProvider === 'viettel_money') return 'viettel_money';
    return normalizeDedupText(rawProvider).replace(/\s+/g, '_') || 'generic';
  }
  const wid = String(parsed?.walletId || parsed?.wallet_id || '').trim();
  if (WALLET_TO_BANK_CODE[wid]) return WALLET_TO_BANK_CODE[wid];
  return normalizeDedupText(wid).replace(/\s+/g, '_') || 'generic';
}

function accountsCompatibleForCrossChannel(acctA, acctB) {
  if (!acctA || !acctB) return true;
  if (acctA === acctB) return true;
  const digitsA = acctA.replace(/\D/g, '');
  const digitsB = acctB.replace(/\D/g, '');
  if (digitsA.length >= 4 && digitsB.length >= 4 && digitsA.slice(-4) === digitsB.slice(-4)) {
    return true;
  }
  return false;
}

/**
 * Build deterministic fingerprint for notification deduplication.
 * Primary key (when postBalance is parsed): bankCode|accountId|signedAmount|postBalance|dateYYYYMMDD
 * Fallback key (when postBalance is missing): bankCode|signedAmount|normalizedMemo(<=60)
 */
export function buildNotificationDedupFingerprint(parsed) {
  const bankCode = normalizeBankCode(parsed);
  const accountId = normalizeDedupAccountId(parsed?.accountMask || parsed?.accountId || parsed?.account_mask || '');
  const absAmount = Math.abs(Math.round(Number(parsed?.amount) || 0));
  const direction = parsed?.direction === 'in' || parsed?.type === 'income' ? 'in' : 'out';
  const signedAmount = `${direction === 'in' ? '+' : '-'}${absAmount}`;

  const rawBal = parsed?.balanceAfter ?? parsed?.balance_after;
  const hasPostBalance =
    rawBal !== null && rawBal !== undefined && rawBal !== '' && Number.isFinite(Number(rawBal));
  const postBalance = hasPostBalance ? Math.round(Number(rawBal)) : null;

  const dateYYYYMMDD = extractDateYyyyMmDd(
    parsed?.occurredAt || parsed?.occurred_at || parsed?.createdAt || parsed?.created_at || parsed?.receivedAt
  );

  const rawMemo =
    parsed?.cleanNote ||
    parsed?.clean_note ||
    parsed?.rawNote ||
    parsed?.raw_note ||
    parsed?.note ||
    parsed?.rawBody ||
    parsed?.raw_body ||
    '';
  const normalizedMemo = normalizeDedupText(rawMemo);

  const primaryKey = hasPostBalance
    ? `${bankCode}|${accountId || ''}|${signedAmount}|${postBalance}|${dateYYYYMMDD}`
    : null;
  const fallbackKey = `${bankCode}|${signedAmount}|${normalizedMemo.slice(0, 60)}`;
  const dedupKey = hasPostBalance ? primaryKey : fallbackKey;
  const crossAccountKey = hasPostBalance
    ? `${bankCode}|*|${signedAmount}|${postBalance}|${dateYYYYMMDD}`
    : null;

  return {
    dedupKey,
    primaryKey,
    fallbackKey,
    crossAccountKey,
    hasPostBalance,
    bankCode,
    accountId,
    signedAmount,
    postBalance,
    dateYYYYMMDD,
    normalizedMemo,
  };
}

export function isDuplicateRecordMatch(candidate, existing, windowMs = DEDUP_FALLBACK_WINDOW_MS) {
  if (!candidate || !existing) return false;
  if (candidate.serverId && existing.serverId && candidate.serverId === existing.serverId) {
    return true;
  }

  const fpA = buildNotificationDedupFingerprint(candidate);
  const fpB = buildNotificationDedupFingerprint(existing);

  if (fpA.hasPostBalance && fpB.hasPostBalance) {
    if (fpA.dedupKey === fpB.dedupKey) return true;
    if (
      fpA.bankCode === fpB.bankCode &&
      fpA.signedAmount === fpB.signedAmount &&
      fpA.postBalance === fpB.postBalance &&
      fpA.dateYYYYMMDD === fpB.dateYYYYMMDD
    ) {
      return accountsCompatibleForCrossChannel(fpA.accountId, fpB.accountId);
    }
    return false;
  }

  if (fpA.fallbackKey !== fpB.fallbackKey) return false;

  const tA = parseTimestampMs(
    candidate.occurredAt || candidate.occurred_at || candidate.createdAt || candidate.created_at || candidate.receivedAt
  );
  const tB = parseTimestampMs(
    existing.occurredAt || existing.occurred_at || existing.createdAt || existing.created_at || existing.receivedAt
  );
  if (!Number.isFinite(tA) || !Number.isFinite(tB)) return false;
  return Math.abs(tA - tB) <= windowMs;
}

export function isDuplicateAgainstApprovedTx(candidate, tx, windowMs = DEDUP_FALLBACK_WINDOW_MS) {
  if (!candidate || !tx) return false;
  const fpA = buildNotificationDedupFingerprint(candidate);
  const tA = parseTimestampMs(candidate.occurredAt || candidate.createdAt || candidate.receivedAt);
  const tTx = parseTimestampMs(tx.occurredAt || tx.occurred_at || tx.createdAt || tx.created_at);

  const txKey = tx.dedupKey || tx.dedup_key;
  if (txKey) {
    if (fpA.hasPostBalance) {
      if (txKey === fpA.dedupKey) return true;
      const parts = String(txKey).split('|');
      if (parts.length === 5) {
        const [bankCode, accountId, signedAmount, postBalStr, dateYYYYMMDD] = parts;
        if (
          bankCode === fpA.bankCode &&
          signedAmount === fpA.signedAmount &&
          Number(postBalStr) === fpA.postBalance &&
          dateYYYYMMDD === fpA.dateYYYYMMDD &&
          accountsCompatibleForCrossChannel(fpA.accountId, accountId)
        ) {
          return true;
        }
      }
    } else if (txKey === fpA.fallbackKey) {
      if (Number.isFinite(tA) && Number.isFinite(tTx) && Math.abs(tA - tTx) <= windowMs) {
        return true;
      }
    }
  }

  if (tx.source !== 'notification_approved') return false;

  const txWalletId = tx.walletId || tx.wallet_id;
  const txToWalletId = tx.toWalletId || tx.to_wallet_id;
  const candWalletId = candidate.walletId || candidate.wallet_id;
  const walletMatches =
    candWalletId === txWalletId || (tx.type === 'transfer' && candWalletId === txToWalletId);
  if (!walletMatches) return false;

  const txDirection =
    tx.type === 'income'
      ? 'in'
      : tx.type === 'expense'
        ? 'out'
        : candWalletId === txToWalletId
          ? 'in'
          : 'out';
  const candDirection = candidate.direction === 'in' ? 'in' : 'out';
  if (txDirection !== candDirection) return false;

  const candAbs = Math.abs(Math.round(Number(candidate.amount) || 0));
  const txAbs = Math.abs(Math.round(Number(tx.parentAmount || tx.amount) || 0));
  if (candAbs !== txAbs || candAbs === 0) return false;

  const txBal = tx.balanceAfter ?? tx.balance_after;
  if (fpA.hasPostBalance && txBal !== null && txBal !== undefined && txBal !== '' && Number.isFinite(Number(txBal))) {
    return (
      Math.round(Number(txBal)) === fpA.postBalance &&
      extractDateYyyyMmDd(tx.occurredAt || tx.occurred_at) === fpA.dateYYYYMMDD
    );
  }

  const txMemo = normalizeDedupText(tx.rawNote || tx.rawBody || tx.note || '');
  if (
    fpA.normalizedMemo &&
    txMemo &&
    fpA.normalizedMemo.slice(0, 60) === txMemo.slice(0, 60) &&
    Number.isFinite(tA) &&
    Number.isFinite(tTx) &&
    Math.abs(tA - tTx) <= windowMs
  ) {
    return true;
  }

  return false;
}

export function deduplicatePendingRecords(records) {
  if (!Array.isArray(records)) return [];
  const pending = records.filter((r) => r && r.status === 'pending');
  if (pending.length <= 1) return pending;

  const chronological = [...pending].sort((a, b) => {
    const ka = String(a.createdAt || a.occurredAt || a.id || '');
    const kb = String(b.createdAt || b.occurredAt || b.id || '');
    return ka.localeCompare(kb);
  });

  const kept = [];
  const keptIds = new Set();
  for (const rec of chronological) {
    const dup = kept.some((existing) => isDuplicateRecordMatch(rec, existing));
    if (!dup) {
      kept.push(rec);
      keptIds.add(rec.id);
    }
  }

  return pending.filter((r) => keptIds.has(r.id));
}

export function deduplicateNotificationBatch(items) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const unique = [];
  const seenParsed = [];
  const seenUnparsed = new Set();

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rawBody = String(item.body || '').trim();
    if (!rawBody) continue;
    const parsed = parseBankNotification({
      app: item.app || '',
      title: item.title || '',
      body: rawBody,
      receivedAt: item.receivedAt || null,
    });
    if (!parsed) {
      const rawKey = item.id || item.serverId || item.dedupKey || `${item.app || ''}|${rawBody}`;
      if (!seenUnparsed.has(rawKey)) {
        seenUnparsed.add(rawKey);
        unique.push(item);
      }
      continue;
    }
    const candidate = {
      ...parsed,
      serverId: item.id || item.serverId || null,
      rawBody,
    };
    if (!seenParsed.some((existing) => isDuplicateRecordMatch(candidate, existing))) {
      seenParsed.push(candidate);
      unique.push(item);
    }
  }

  return unique;
}

/**
 * Parse a single bank/e-wallet notification or SMS string.
 * @param {{ app?: string, title?: string, body: string, receivedAt?: string | null }} input
 */
export function parseBankNotification(input) {
  const body = typeof input === 'string' ? input : `${input.title ? input.title + ' ' : ''}${input.body || ''}`.trim();
  const appHint = typeof input === 'string' ? '' : (input.app || '');
  const fallbackIso = typeof input === 'string' ? null : (input.receivedAt || null);

  if (!body) return null;

  const parsed =
    parseBidv(body, appHint, fallbackIso) ||
    parseVcb(body, appHint) ||
    parseTechcombank(body, appHint, fallbackIso) ||
    parseCake(body, appHint, fallbackIso) ||
    parseMomo(body, appHint, fallbackIso) ||
    parseViettelMoney(body, appHint, fallbackIso) ||
    parseGenericVnBank(body, appHint, fallbackIso);

  if (!parsed) return null;
  const fp = buildNotificationDedupFingerprint(parsed);
  return {
    ...parsed,
    dedupKey: fp.dedupKey,
  };
}
