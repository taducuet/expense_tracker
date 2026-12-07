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
function parseBidv(text, appHint = '') {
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
    : new Date().toISOString();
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
function parseTechcombank(text, appHint = '') {
  const isTcb = /techcombank|tcb|so\s*tien\s*gd|\b190\d[\dxX*]+/i.test(`${appHint} ${text}`);
  if (!isTcb) return null;

  const multiline = text.match(
    /TK\s*([\dxX*]+)?[\s\S]*?(?:So\s*tien\s*GD|Số\s*tiền\s*GD|GD)\s*:?\s*([+-])\s*([\d.,]+)\s*(?:VND|đ)[\s\S]*?(?:So\s*du|Số\s*dư|SD)\s*:?\s*([\d.,]+)\s*(?:VND|đ)(?:[\s\S]*?(?:Noi\s*dung|Nội\s*dung|ND)\s*:?\s*(.+))?/i
  );
  if (multiline) {
    const dtMatch = text.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})|(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})\s+(\d{1,2}:\d{2}(?::\d{2})?)/);
    let occurredAt = new Date().toISOString();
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
function parseCake(text, appHint = '') {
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
    : new Date().toISOString();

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
function parseMomo(text, appHint = '') {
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
    : new Date().toISOString();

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
function parseViettelMoney(text, appHint = '') {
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
    : new Date().toISOString();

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
function parseGenericVnBank(text, appHint = '') {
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
    : new Date().toISOString();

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

/**
 * Parse a single bank/e-wallet notification or SMS string.
 * @param {{ app?: string, title?: string, body: string }} input
 */
export function parseBankNotification(input) {
  const body = typeof input === 'string' ? input : `${input.title ? input.title + ' ' : ''}${input.body || ''}`.trim();
  const appHint = typeof input === 'string' ? '' : (input.app || '');

  if (!body) return null;

  return (
    parseBidv(body, appHint) ||
    parseVcb(body, appHint) ||
    parseTechcombank(body, appHint) ||
    parseCake(body, appHint) ||
    parseMomo(body, appHint) ||
    parseViettelMoney(body, appHint) ||
    parseGenericVnBank(body, appHint)
  );
}
