import crypto from 'node:crypto';
import {
  buildNotificationDedupFingerprint,
  DEDUP_FALLBACK_WINDOW_MS,
  isDuplicateAgainstApprovedTx,
  isDuplicateRecordMatch,
  parseBankNotification,
} from '../../public/src/lib/parsers/bank-notifications.js';
import { detectSingleSidedTransfer } from '../../public/src/lib/parsers/transfer-matcher.js';

const RECENT_DEDUP_TTL_MS = 10 * 60 * 1000;

function supabaseHeaders(serviceKey) {
  return {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };
}

function normalizeSupabaseRecordRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    provider: row.provider,
    walletId: row.wallet_id,
    accountMask: row.account_mask || '',
    direction: row.direction,
    amount: row.amount,
    balanceAfter: row.balance_after,
    occurredAt: row.occurred_at,
    rawNote: row.raw_note || '',
    cleanNote: row.clean_note || '',
    rawBody: row.raw_body || '',
    dedupeHash: row.dedupe_hash || '',
    status: row.status || 'pending',
    createdAt: row.created_at,
  };
}

function normalizeSupabaseTxRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    amount: row.amount,
    walletId: row.wallet_id ?? row.walletId,
    toWalletId: row.to_wallet_id ?? row.toWalletId,
    source: row.source,
    occurredAt: row.occurred_at ?? row.occurredAt,
    createdAt: row.created_at ?? row.createdAt,
    note: row.note || '',
    rawNote: row.raw_note ?? row.rawNote ?? '',
    rawBody: row.raw_body ?? row.rawBody ?? '',
    balanceAfter: row.balance_after ?? row.balanceAfter ?? null,
    dedupKey: row.dedup_key ?? row.dedupKey ?? null,
  };
}

function pruneRecentDedupCache(cache, nowMs) {
  for (const [key, entry] of cache.entries()) {
    if (!entry || nowMs - entry.cachedAt > RECENT_DEDUP_TTL_MS) {
      cache.delete(key);
    }
  }
  if (cache.size > 250) {
    const excess = cache.size - 200;
    let count = 0;
    for (const key of cache.keys()) {
      cache.delete(key);
      count += 1;
      if (count >= excess) break;
    }
  }
}

async function parseWithGeminiFallback(rawBody, apiKey, fallbackIso = null) {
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
    const occurredAt =
      parsed.occurredAt ||
      (fallbackIso && Number.isFinite(Date.parse(String(fallbackIso)))
        ? String(fallbackIso)
        : new Date().toISOString());
    const result = {
      provider: parsed.provider || 'generic',
      walletId: walletMap[parsed.provider] || 'wallet_bidv',
      accountMask: '',
      direction: parsed.direction === 'in' ? 'in' : 'out',
      amount: Math.round(Number(parsed.amount) || 0),
      balanceAfter: parsed.balanceAfter != null ? Math.round(Number(parsed.balanceAfter)) : null,
      occurredAt,
      rawNote: rawBody,
      cleanNote: parsed.cleanNote || rawBody,
      parserUsed: 'gemini',
    };
    return {
      ...result,
      dedupKey: buildNotificationDedupFingerprint(result).dedupKey,
    };
  } catch (_) {
    return null;
  }
}

export default async function handler(req, res) {
  const expectedSecret = process.env.WEBHOOK_SECRET;
  const isProduction = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
  if (!expectedSecret) {
    if (isProduction) {
      return res.status(500).json({ error: 'Server misconfigured: missing WEBHOOK_SECRET' });
    }
  } else {
    const auth = String(req.headers?.authorization || '');
    const expected = `Bearer ${expectedSecret}`;
    const a = Buffer.from(auth, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const userId = process.env.APP_OWNER_USER_ID;
  const cloudConfigured = Boolean(supabaseUrl && serviceKey && userId);
  const memoryInbox = (globalThis.__ietMemoryInbox ||= []);
  const inFlightDedupKeys = (globalThis.__ietInFlightDedupKeys ||= new Set());
  const recentDedupCache = (globalThis.__ietRecentDedupCache ||= new Map());
  const scopeKey = cloudConfigured ? `sb:${userId}` : 'mem';

  if (req.method === 'GET') {
    if (!cloudConfigured) {
      const items = memoryInbox.map(({ id, app, title, body, receivedAt, status, dedupKey }) => ({
        id,
        app,
        title,
        body,
        receivedAt,
        status: status || 'pending',
        dedupKey: dedupKey || null,
      }));
      return res.status(200).json({ items, mode: 'memory', cloudConfigured: false });
    }
    const r = await fetch(
      `${supabaseUrl}/rest/v1/notification_records?user_id=eq.${encodeURIComponent(userId)}&order=occurred_at.desc&limit=50`,
      { headers: supabaseHeaders(serviceKey) }
    );
    const rows = r.ok ? await r.json() : [];
    const items = rows.map((row) => {
      const norm = normalizeSupabaseRecordRow(row);
      return {
        id: row.id,
        app: row.source_app,
        title: row.raw_title,
        body: row.raw_body,
        receivedAt: row.created_at,
        status: row.status || 'pending',
        dedupKey: buildNotificationDedupFingerprint(norm).dedupKey,
      };
    });
    return res.status(200).json({ items, mode: 'supabase', cloudConfigured: true });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const { app = '', title = '', body = '', receivedAt = null } = req.body || {};
  const rawBody = String(body || '').trim();
  if (!rawBody) {
    return res.status(400).json({ error: 'Missing notification body' });
  }

  let parsed = parseBankNotification({ app, title, body: rawBody, receivedAt });
  if (!parsed) {
    parsed = await parseWithGeminiFallback(rawBody, process.env.GEMINI_API_KEY, receivedAt);
  }
  if (!parsed) {
    return res.status(422).json({ error: 'Could not parse notification message' });
  }

  const fp = buildNotificationDedupFingerprint({ ...parsed, rawBody });
  const parsedMs = Date.parse(parsed.occurredAt);
  const occurredMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
  const hashSeed = fp.hasPostBalance
    ? fp.dedupKey
    : `${fp.fallbackKey}|${Math.floor(occurredMs / DEDUP_FALLBACK_WINDOW_MS)}`;
  const dedupeHash = crypto.createHash('sha256').update(hashSeed).digest('hex');

  const candidate = {
    ...parsed,
    rawBody,
    dedupKey: fp.dedupKey,
  };

  const makeDuplicateResponse = (mode) =>
    res.status(200).json({
      ok: true,
      duplicate: true,
      ignored: true,
      persisted: false,
      mode,
      cloudConfigured,
      dedupKey: fp.dedupKey,
      dedupeHash,
    });

  // Synchronous in-flight concurrency lock so parallel webhook invocations cannot race
  const lockKeys = [`${scopeKey}|${fp.dedupKey}`];
  if (fp.crossAccountKey) {
    lockKeys.push(`${scopeKey}|${fp.crossAccountKey}`);
  }
  if (lockKeys.some((k) => inFlightDedupKeys.has(k))) {
    return makeDuplicateResponse(cloudConfigured ? 'supabase' : 'memory');
  }
  for (const k of lockKeys) {
    inFlightDedupKeys.add(k);
  }

  const transferHint = detectSingleSidedTransfer({ ...parsed, rawBody });
  let persisted = false;

  try {
    const nowMs = Date.now();
    pruneRecentDedupCache(recentDedupCache, nowMs);

    for (const [entryKey, entry] of recentDedupCache.entries()) {
      if (!entryKey.startsWith(`${scopeKey}|`)) continue;
      if (isDuplicateRecordMatch(candidate, entry.candidate)) {
        return makeDuplicateResponse(cloudConfigured ? 'supabase' : 'memory');
      }
    }

    const cacheCandidate = () => {
      const uniqueCacheKey = `${scopeKey}|${fp.dedupKey}|${dedupeHash}`;
      recentDedupCache.set(uniqueCacheKey, {
        candidate,
        occurredMs,
        cachedAt: Date.now(),
      });
    };

    // Always record ONLY into `notification_records` (status = 'pending'), NEVER `transactions`
    if (cloudConfigured) {
      const orFilter = `or=(dedupe_hash.eq.${encodeURIComponent(dedupeHash)},and(provider.eq.${encodeURIComponent(parsed.provider)},amount.eq.${parsed.amount},direction.eq.${encodeURIComponent(parsed.direction)}))`;
      const [existingRecs, existingTxs] = await Promise.all([
        fetch(
          `${supabaseUrl}/rest/v1/notification_records?user_id=eq.${encodeURIComponent(userId)}&${orFilter}&order=created_at.desc&limit=30`,
          { headers: supabaseHeaders(serviceKey) }
        )
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => []),
        fetch(
          `${supabaseUrl}/rest/v1/transactions?user_id=eq.${encodeURIComponent(userId)}&amount=eq.${parsed.amount}&source=eq.notification_approved&order=occurred_at.desc&limit=30`,
          { headers: supabaseHeaders(serviceKey) }
        )
          .then((r) => (r.ok ? r.json() : []))
          .catch(() => []),
      ]);

      const dupRecord = (Array.isArray(existingRecs) ? existingRecs : []).find((row) => {
        if (row?.dedupe_hash === dedupeHash) return true;
        return isDuplicateRecordMatch(candidate, normalizeSupabaseRecordRow(row));
      });
      if (dupRecord) {
        cacheCandidate();
        return makeDuplicateResponse('supabase');
      }

      const dupApprovedTx = (Array.isArray(existingTxs) ? existingTxs : []).find((row) =>
        isDuplicateAgainstApprovedTx(candidate, normalizeSupabaseTxRow(row))
      );
      if (dupApprovedTx) {
        cacheCandidate();
        return makeDuplicateResponse('supabase');
      }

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
        headers: {
          ...supabaseHeaders(serviceKey),
          Prefer: 'resolution=ignore-duplicates,return=representation',
        },
        body: JSON.stringify(recordPayload),
      });
      persisted = insertRes.ok;

      if (insertRes.ok) {
        let insertedRows = null;
        try {
          insertedRows = await insertRes.json();
        } catch (_) {
          insertedRows = null;
        }
        if (Array.isArray(insertedRows) && insertedRows.length === 0) {
          cacheCandidate();
          return makeDuplicateResponse('supabase');
        }
      }

      cacheCandidate();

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
      const dupMem = memoryInbox.find(
        (entry) => entry.dedupeHash === dedupeHash || isDuplicateRecordMatch(candidate, entry)
      );
      if (dupMem) {
        cacheCandidate();
        return makeDuplicateResponse('memory');
      }

      memoryInbox.unshift({
        id: `mem_${crypto.randomUUID()}`,
        app: app || parsed.provider,
        title,
        body: rawBody,
        rawBody,
        dedupeHash,
        dedupKey: fp.dedupKey,
        provider: parsed.provider,
        walletId: parsed.walletId,
        accountMask: parsed.accountMask || '',
        direction: parsed.direction,
        amount: parsed.amount,
        balanceAfter: parsed.balanceAfter,
        occurredAt: parsed.occurredAt,
        rawNote: parsed.rawNote,
        cleanNote: parsed.cleanNote,
        status: 'pending',
        receivedAt: new Date().toISOString(),
      });
      if (memoryInbox.length > 50) {
        memoryInbox.length = 50;
      }
      cacheCandidate();
    }
  } finally {
    for (const k of lockKeys) {
      inFlightDedupKeys.delete(k);
    }
  }

  return res.status(200).json({
    ok: true,
    status: 'pending',
    duplicate: false,
    persisted,
    mode: cloudConfigured ? 'supabase' : 'memory',
    cloudConfigured,
    dedupKey: fp.dedupKey,
    dedupeHash,
    parsed,
    transferHint,
  });
}
