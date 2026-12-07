import crypto from 'node:crypto';
import { parseBankNotification } from '../../public/src/lib/parsers/bank-notifications.js';
import { detectSingleSidedTransfer } from '../../public/src/lib/parsers/transfer-matcher.js';

function supabaseHeaders(serviceKey) {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };
}

async function parseWithGeminiFallback(rawBody, apiKey) {
  if (!apiKey) return null;
  const prompt = `Extract Vietnamese bank/e-wallet transaction JSON from this message. Return ONLY JSON with keys: provider (bidv|vcb|techcombank|cake|momo|viettel_money|generic), direction (in|out), amount (integer VND), balanceAfter (integer or null), occurredAt (ISO-8601 +07:00), cleanNote (string). Message:\n${rawBody}`;
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    const parsed = JSON.parse(text);
    const walletMap = {
      bidv: 'wallet_bidv',
      vcb: 'wallet_vcb',
      techcombank: 'wallet_tcb',
      cake: 'wallet_cake',
      momo: 'wallet_momo',
      viettel_money: 'wallet_viettel',
    };
    return {
      provider: parsed.provider || 'generic',
      walletId: walletMap[parsed.provider] || 'wallet_bidv',
      accountMask: '',
      direction: parsed.direction === 'in' ? 'in' : 'out',
      amount: Math.round(Number(parsed.amount) || 0),
      balanceAfter: parsed.balanceAfter != null ? Math.round(Number(parsed.balanceAfter)) : null,
      occurredAt: parsed.occurredAt || new Date().toISOString(),
      rawNote: rawBody,
      cleanNote: parsed.cleanNote || rawBody,
      parserUsed: 'gemini',
    };
  } catch (_) {
    return null;
  }
}

export default async function handler(req, res) {
  const expectedSecret = process.env.WEBHOOK_SECRET;
  if (expectedSecret) {
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${expectedSecret}`) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const userId = process.env.APP_OWNER_USER_ID;
  const cloudConfigured = Boolean(supabaseUrl && serviceKey && userId);
  const memoryInbox = (globalThis.__ietMemoryInbox ||= []);

  if (req.method === 'GET') {
    if (!cloudConfigured) {
      const items = memoryInbox.map(({ id, app, title, body, receivedAt }) => ({
        id,
        app,
        title,
        body,
        receivedAt,
      }));
      return res.status(200).json({ items, mode: 'memory', cloudConfigured: false });
    }
    const r = await fetch(
      `${supabaseUrl}/rest/v1/notification_records?user_id=eq.${encodeURIComponent(userId)}&order=occurred_at.desc&limit=50`,
      { headers: supabaseHeaders(serviceKey) }
    );
    const rows = r.ok ? await r.json() : [];
    const items = rows.map((row) => ({
      id: row.id,
      app: row.source_app,
      title: row.raw_title,
      body: row.raw_body,
      receivedAt: row.created_at,
    }));
    return res.status(200).json({ items, mode: 'supabase', cloudConfigured: true });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const { app = '', title = '', body = '' } = req.body || {};
  const rawBody = String(body || '').trim();
  if (!rawBody) {
    return res.status(400).json({ error: 'Missing notification body' });
  }

  let parsed = parseBankNotification({ app, title, body: rawBody });
  if (!parsed) {
    parsed = await parseWithGeminiFallback(rawBody, process.env.GEMINI_API_KEY);
  }
  if (!parsed) {
    return res.status(422).json({ error: 'Could not parse notification message' });
  }

  const dedupeHash = crypto
    .createHash('sha256')
    .update(`${parsed.provider}|${parsed.amount}|${parsed.occurredAt}|${rawBody}`)
    .digest('hex');

  const transferHint = detectSingleSidedTransfer({ ...parsed, rawBody });

  // Always record ONLY into `notification_records` (status = 'pending'), NEVER `transactions`
  let persisted = false;
  if (cloudConfigured) {
    const id = `nrec_${crypto.randomUUID()}`;
    const recordPayload = {
      id,
      user_id: userId,
      provider: parsed.provider,
      source_app: app || parsed.provider,
      raw_title: title,
      raw_body: rawBody,
      dedupe_hash: dedupeHash,
      wallet_id: parsed.walletId,
      account_mask: parsed.accountMask || '',
      direction: parsed.direction,
      amount: parsed.amount,
      balance_after: parsed.balanceAfter,
      occurred_at: parsed.occurredAt,
      raw_note: parsed.rawNote,
      clean_note: parsed.cleanNote,
      is_suggested_transfer: transferHint.isSuggestedTransfer,
      suggested_target_wallet_id: transferHint.suggestedTargetWalletId,
      parser_used: parsed.parserUsed,
      status: 'pending',
    };

    const insertRes = await fetch(`${supabaseUrl}/rest/v1/notification_records`, {
      method: 'POST',
      headers: { ...supabaseHeaders(serviceKey), Prefer: 'resolution=ignore-duplicates' },
      body: JSON.stringify(recordPayload),
    });
    persisted = insertRes.ok;

    if (parsed.balanceAfter !== null && parsed.balanceAfter !== undefined) {
      await fetch(
        `${supabaseUrl}/rest/v1/wallets?id=eq.${encodeURIComponent(parsed.walletId)}&user_id=eq.${encodeURIComponent(userId)}`,
        {
          method: 'PATCH',
          headers: supabaseHeaders(serviceKey),
          body: JSON.stringify({
            latest_bank_balance: parsed.balanceAfter,
            latest_bank_balance_at: parsed.occurredAt,
          }),
        }
      );
    }
  } else {
    if (!memoryInbox.some((entry) => entry.dedupeHash === dedupeHash)) {
      memoryInbox.unshift({
        id: `mem_${crypto.randomUUID()}`,
        app: app || parsed.provider,
        title,
        body: rawBody,
        dedupeHash,
        receivedAt: new Date().toISOString(),
      });
      if (memoryInbox.length > 50) {
        memoryInbox.length = 50;
      }
    }
  }

  return res.status(200).json({
    ok: true,
    status: 'pending',
    persisted,
    mode: cloudConfigured ? 'supabase' : 'memory',
    cloudConfigured,
    dedupeHash,
    parsed,
    transferHint,
  });
}
