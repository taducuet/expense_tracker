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
    return res.status(200).json({ usedAi: false, categoryId: null });
  }

  const { note = '', type = 'expense', categories = [] } = req.body || {};
  if (!note || !Array.isArray(categories) || categories.length === 0) {
    return res.status(200).json({ usedAi: false, categoryId: null });
  }

  const list = categories.map((c) => `${c.id}: ${c.nameVi} / ${c.nameEn}`).join('\n');
  const prompt = `Pick the single best categoryId for this Vietnamese/English ${type} note.\nNote: "${note}"\nCategories:\n${list}\nReturn ONLY JSON: {"categoryId":"..."}`;

  try {
    const r = await fetch(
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
    if (!r.ok) return res.status(200).json({ usedAi: false, categoryId: null });
    const data = await r.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    const parsed = text ? JSON.parse(text) : null;
    const valid = categories.some((c) => c.id === parsed?.categoryId);
    return res.status(200).json({
      usedAi: valid,
      categoryId: valid ? parsed.categoryId : null,
    });
  } catch (_) {
    return res.status(200).json({ usedAi: false, categoryId: null });
  }
}
