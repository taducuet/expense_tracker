import crypto from 'node:crypto';

function verifyBearerAuth(req, expectedSecret, secretEnvName) {
  const isProduction = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
  if (!expectedSecret) {
    if (isProduction) {
      return { ok: false, status: 500, error: `Server misconfigured: missing ${secretEnvName}` };
    }
    return { ok: true };
  }
  const auth = String(req.headers?.authorization || '');
  const expected = `Bearer ${expectedSecret}`;
  const a = Buffer.from(auth, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
  return { ok: true };
}

function buildSystemInstruction(wallets, categories, defaultWalletId, nowISO, hasImage) {
  const walletList = (wallets || [])
    .slice(0, 30)
    .map((w) => `- "${w.id}": ${w.name} (${w.type || 'wallet'})`)
    .join('\n');
  const catList = (categories || [])
    .slice(0, 40)
    .map((c) => `- "${c.id}": [${c.type}] ${c.nameVi} / ${c.nameEn}`)
    .join('\n');

  return [
    'You are a Vietnamese personal finance transaction extractor for "Sổ Thu Chi".',
    `Current local date/time: ${nowISO || new Date().toISOString()}`,
    hasImage ? 'Extract transaction(s) visible in the receipt/bill/bank-transfer image and optional user caption.' : '',
    'Respond ONLY with JSON object: {"items":[{"type":"expense"|"income"|"transfer","amount":integer_vnd,"note":string,"categoryId":string,"walletId":string,"toWalletId":string|null,"dateISO":string,"confidence":number}]}',
    'Rules:',
    '1. Convert Vietnamese currency slang accurately: k/n=1000, lít/lit/xị=100000, tr/trieu/m/củ=1000000, "1tr5"=1500000, "chia N người X"=Math.round(X/N). Return integer VND > 0.',
    '2. Resolve relative Vietnamese dates ("hôm qua", "tối qua", "sáng nay", "hôm kia") relative to Current local date/time in ISO format with local timezone.',
    '3. Multi-transaction sentences (e.g. "sáng ăn phở 45k, cafe 30k bidv") MUST return multiple items in items[].',
    '4. STRICT WHITELIST: walletId and toWalletId MUST match one of the provided wallet IDs (use defaultWalletId if unspecified). categoryId MUST match one of the provided category IDs with matching type (null only when type="transfer").',
    `defaultWalletId: "${defaultWalletId || wallets?.[0]?.id || ''}"`,
    `Active wallets:\n${walletList || '(none)'}`,
    `Active categories:\n${catList || '(none)'}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function sanitizeItems(rawItems, wallets, categories, defaultWalletId, nowISO) {
  if (!Array.isArray(rawItems)) return [];
  const walletSet = new Set((wallets || []).map((w) => String(w.id)));
  const fallbackWalletId = walletSet.has(String(defaultWalletId || ''))
    ? String(defaultWalletId)
    : wallets?.[0]?.id
      ? String(wallets[0].id)
      : null;

  const out = [];
  for (const item of rawItems.slice(0, 12)) {
    const amount = Math.round(Number(item?.amount) || 0);
    if (amount <= 0) continue;

    const rawType = String(item?.type || '').toLowerCase();
    const type = rawType === 'income' || rawType === 'transfer' ? rawType : 'expense';
    const walletId = walletSet.has(String(item?.walletId || '')) ? String(item.walletId) : fallbackWalletId;
    if (!walletId) continue;

    let toWalletId = null;
    if (type === 'transfer') {
      const cand = String(item?.toWalletId || '');
      toWalletId = walletSet.has(cand) && cand !== walletId ? cand : null;
    }

    let categoryId = null;
    if (type !== 'transfer') {
      const compatible = (categories || []).filter((c) => c.type === type);
      const match = compatible.find((c) => c.id === String(item?.categoryId || ''));
      categoryId = match ? match.id : compatible[0]?.id || null;
    }

    const note = String(item?.note || '').trim().slice(0, 140) || (type === 'income' ? 'Thu nhập' : 'Chi tiêu');
    const dateISO =
      typeof item?.dateISO === 'string' && !Number.isNaN(Date.parse(item.dateISO))
        ? item.dateISO
        : nowISO || new Date().toISOString();
    const confidence = Math.max(0, Math.min(1, Number(item?.confidence) || 0.85));

    out.push({ type, amount, note, categoryId, walletId, toWalletId, dateISO, confidence });
  }
  return out;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const authCheck = verifyBearerAuth(req, process.env.WEBHOOK_SECRET, 'WEBHOOK_SECRET');
  if (!authCheck.ok) {
    return res.status(authCheck.status).json({ error: authCheck.error });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(200).json({ usedAi: false, items: [] });
  }

  const body = req.body || {};
  const fetchImpl = typeof globalThis.fetch === 'function' ? globalThis.fetch : null;
  if (!fetchImpl) {
    return res.status(200).json({ usedAi: false, items: [] });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), body.imageBase64 ? 9500 : 3800);

  try {
    if (body.ping) {
      const r = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Return {"ok":true}' }] }],
            generationConfig: { responseMimeType: 'application/json' },
          }),
        }
      );
      return res.status(200).json({ ok: r.ok, usedAi: r.ok });
    }

    const text = String(body.text || '').trim().slice(0, 1200);
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.slice(0, 2_800_000) : '';
    const imageMimeType = typeof body.imageMimeType === 'string' && body.imageMimeType.startsWith('image/')
      ? body.imageMimeType
      : 'image/jpeg';

    if (!text && !imageBase64) {
      return res.status(200).json({ usedAi: false, items: [] });
    }

    const wallets = Array.isArray(body.wallets) ? body.wallets : [];
    const categories = Array.isArray(body.categories) ? body.categories : [];
    const defaultWalletId = body.defaultWalletId || wallets[0]?.id || null;
    const nowISO = String(body.nowISO || new Date().toISOString());

    const parts = [];
    if (imageBase64) {
      parts.push({
        inlineData: {
          mimeType: imageMimeType,
          data: imageBase64,
        },
      });
    }
    parts.push({
      text: `${buildSystemInstruction(wallets, categories, defaultWalletId, nowISO, Boolean(imageBase64))}\n\nUser input: ${text || '(see attached receipt/transfer image)'}`,
    });

    const r = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.1,
          },
        }),
      }
    );

    if (!r.ok) {
      return res.status(200).json({ usedAi: false, items: [] });
    }

    const data = await r.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = rawText ? JSON.parse(rawText) : null;
    const items = sanitizeItems(parsed?.items, wallets, categories, defaultWalletId, nowISO);

    return res.status(200).json({
      usedAi: items.length > 0,
      items,
    });
  } catch (_) {
    return res.status(200).json({ usedAi: false, items: [] });
  } finally {
    clearTimeout(timeout);
  }
}
