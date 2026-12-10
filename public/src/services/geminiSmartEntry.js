import { classifyTransactionInstant } from '../lib/classifier/auto-classify.js';
import { isAndroidApp } from '../lib/native/android-bridge.js';
import { parseSmartTextMulti } from '../lib/parsers/smart-text.js';

export const GEMINI_KEY_STORAGE = 'iet_gemini_api_key';

function formatLocalOffsetIsoNow(date = new Date()) {
  const tzMin = -date.getTimezoneOffset();
  const sign = tzMin >= 0 ? '+' : '-';
  const absMin = Math.abs(tzMin);
  const tz = `${sign}${String(Math.floor(absMin / 60)).padStart(2, '0')}:${String(absMin % 60).padStart(2, '0')}`;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:00${tz}`;
}

export function getStoredGeminiApiKey() {
  try {
    if (typeof localStorage === 'undefined') return '';
    return String(localStorage.getItem(GEMINI_KEY_STORAGE) || '').trim();
  } catch (_) {
    return '';
  }
}

export function setStoredGeminiApiKey(key) {
  const clean = String(key || '').trim();
  try {
    if (typeof localStorage === 'undefined') return '';
    if (!clean) {
      localStorage.removeItem(GEMINI_KEY_STORAGE);
    } else {
      localStorage.setItem(GEMINI_KEY_STORAGE, clean);
    }
  } catch (_) {
    // ignore storage restrictions
  }
  return clean;
}

export function clearStoredGeminiApiKey() {
  return setStoredGeminiApiKey('');
}

export function hasGeminiApiKey() {
  return Boolean(getStoredGeminiApiKey());
}

export function buildGeminiSmartEntryPrompt({
  text = '',
  wallets = [],
  categories = [],
  defaultWalletId = null,
  nowDate = new Date(),
  hasImage = false,
} = {}) {
  const activeWallets = (wallets || []).filter((w) => !w.isArchived);
  const resolvedDefaultId =
    defaultWalletId && activeWallets.some((w) => w.id === defaultWalletId)
      ? defaultWalletId
      : activeWallets[0]?.id || '';
  const nowISO = formatLocalOffsetIsoNow(nowDate instanceof Date ? nowDate : new Date());

  const walletLines = activeWallets
    .map((w) => `- "${w.id}": ${w.name} (${w.type || 'wallet'})`)
    .join('\n');
  const categoryLines = (categories || [])
    .map((c) => `- "${c.id}": [${c.type}] ${c.nameVi} / ${c.nameEn}`)
    .join('\n');

  const lines = [
    'You are a smart financial parser for Vietnamese app "Sổ Thu Chi".',
    `Current local date/time: ${nowISO}`,
    hasImage ? 'Extract transaction(s) from the attached receipt/invoice/bank-transfer screenshot and any user note.' : '',
    'Return ONLY JSON matching: {"items":[{"type":"expense"|"income"|"transfer","amount":integer_vnd,"note":string,"categoryId":string,"walletId":string,"toWalletId":string|null,"dateISO":string,"confidence":number}]}',
    'Rules:',
    '1. Parse Vietnamese slang: k/n=1000, lít/lit/xị=100000, tr/trieu/m/củ=1000000, "1tr5"=1500000, split math "chia 4 người 1tr2"=300000. Amount must be integer VND > 0.',
    '2. Resolve relative dates ("hôm qua", "tối qua", "hôm kia") relative to Current local date/time as ISO string with local timezone.',
    '3. Multi-transaction inputs (e.g. "sáng ăn phở 45k, cafe 30k bidv") MUST produce separate entries in items[].',
    '4. STRICT WHITELIST: walletId and toWalletId MUST be chosen from Active wallets below (default to defaultWalletId if omitted). categoryId MUST be chosen from Active categories with matching type (null only when type="transfer").',
    `defaultWalletId: "${resolvedDefaultId}"`,
    `Active wallets:\n${walletLines || '(none)'}`,
    `Active categories:\n${categoryLines || '(none)'}`,
  ].filter(Boolean);

  if (text && String(text).trim()) {
    lines.push(`\nUser input: "${String(text).trim()}"`);
  }
  return lines.join('\n');
}

export function normalizeGeminiItems(
  rawItems,
  { wallets = [], categories = [], rules = [], defaultWalletId = null, nowDate = new Date() } = {}
) {
  if (!Array.isArray(rawItems)) return [];
  const activeWallets = (wallets || []).filter((w) => !w.isArchived);
  const walletIds = new Set(activeWallets.map((w) => String(w.id)));
  const fallbackWalletId = walletIds.has(String(defaultWalletId || ''))
    ? String(defaultWalletId)
    : activeWallets[0]?.id
      ? String(activeWallets[0].id)
      : null;

  const fallbackIso = formatLocalOffsetIsoNow(nowDate instanceof Date ? nowDate : new Date());
  const normalized = [];

  for (let i = 0; i < rawItems.length && normalized.length < 12; i++) {
    const raw = rawItems[i];
    const amount = Math.round(Number(raw?.amount) || 0);
    if (amount <= 0) continue;

    const rawType = String(raw?.type || '').toLowerCase();
    const type = rawType === 'income' || rawType === 'transfer' ? rawType : 'expense';
    const walletId = walletIds.has(String(raw?.walletId || '')) ? String(raw.walletId) : fallbackWalletId;
    if (!walletId) continue;

    let toWalletId = null;
    if (type === 'transfer') {
      const candTo = String(raw?.toWalletId || '');
      toWalletId = walletIds.has(candTo) && candTo !== walletId ? candTo : null;
      if (!toWalletId) {
        toWalletId = activeWallets.find((w) => w.id !== walletId)?.id || null;
      }
    }

    const note = String(raw?.note || '').trim().slice(0, 140) || (type === 'income' ? 'Thu nhập' : 'Chi tiêu');

    let categoryId = null;
    if (type !== 'transfer') {
      const compatibleCats = (categories || []).filter((c) => c.type === type);
      const validCat = compatibleCats.find((c) => c.id === String(raw?.categoryId || ''));
      if (validCat) {
        categoryId = validCat.id;
      } else {
        const cls = classifyTransactionInstant(note, type, rules, categories);
        const clsValid = compatibleCats.find((c) => c.id === cls?.categoryId);
        categoryId = clsValid ? clsValid.id : compatibleCats[0]?.id || null;
      }
    }

    const rawDate = typeof raw?.dateISO === 'string' ? raw.dateISO.trim() : '';
    const dateISO = rawDate && !Number.isNaN(Date.parse(rawDate)) ? rawDate : fallbackIso;
    const confidence = Math.max(0, Math.min(1, Number(raw?.confidence) || 0.9));

    normalized.push({
      _uid: `ai_${i}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      amount,
      note,
      categoryId,
      walletId,
      toWalletId,
      dateISO,
      confidence,
      source: 'gemini',
    });
  }

  return normalized;
}

export async function compressImageForGemini(file, { maxWidth = 1024, quality = 0.7 } = {}) {
  if (!file) throw new Error('No image selected');
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported image'));
    el.src = dataUrl;
  });

  const srcW = img.naturalWidth || img.width || 1024;
  const srcH = img.naturalHeight || img.height || 1024;
  const scale = srcW > maxWidth ? maxWidth / srcW : 1;
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const jpegDataUrl = canvas.toDataURL('image/jpeg', quality);
  const base64 = jpegDataUrl.split(',')[1] || '';
  return {
    base64,
    mimeType: 'image/jpeg',
    previewDataUrl: jpegDataUrl,
  };
}

export async function parseSmartEntryWithGemini({
  text = '',
  imageBase64 = null,
  imageMimeType = 'image/jpeg',
  wallets = [],
  categories = [],
  rules = [],
  defaultWalletId = null,
  webhookSecret = '',
  apiKey = null,
  nowDate = new Date(),
  timeoutMs = null,
  fetchFn = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
} = {}) {
  const cleanText = String(text || '').trim();
  const hasImage = Boolean(imageBase64);
  if (!cleanText && !hasImage) {
    return { usedAi: false, fallback: false, items: [] };
  }

  const runLocalFallback = (error = null) => {
    const localItems = cleanText
      ? parseSmartTextMulti(cleanText, { wallets, categories, rules, defaultWalletId, nowDate })
      : [];
    return {
      usedAi: false,
      fallback: true,
      items: localItems,
      error,
    };
  };

  const personalKey = apiKey !== null ? String(apiKey || '').trim() : getStoredGeminiApiKey();
  const canTryServer = !personalKey && !isAndroidApp() && Boolean(String(webhookSecret || '').trim());

  if (!fetchFn || (!personalKey && !canTryServer)) {
    return runLocalFallback('NO_API_KEY');
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return runLocalFallback('OFFLINE');
  }

  const activeWallets = (wallets || []).filter((w) => !w.isArchived);
  const resolvedDefaultId =
    defaultWalletId && activeWallets.some((w) => w.id === defaultWalletId)
      ? defaultWalletId
      : activeWallets[0]?.id || null;

  const effTimeout = Math.max(500, Number(timeoutMs) || (hasImage ? 10000 : 4000));
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), effTimeout) : null;

  try {
    let rawItems = [];

    if (personalKey) {
      const parts = [];
      if (hasImage) {
        parts.push({
          inlineData: {
            mimeType: imageMimeType || 'image/jpeg',
            data: imageBase64,
          },
        });
      }
      parts.push({
        text: buildGeminiSmartEntryPrompt({
          text: cleanText,
          wallets: activeWallets,
          categories,
          defaultWalletId: resolvedDefaultId,
          nowDate,
          hasImage,
        }),
      });

      const resp = await fetchFn(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(personalKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.1,
            },
          }),
        }
      );

      if (!resp.ok) {
        return runLocalFallback(`HTTP_${resp.status}`);
      }
      const data = await resp.json();
      const rawJson = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      const parsed = rawJson ? JSON.parse(rawJson) : null;
      rawItems = Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed) ? parsed : [];
    } else {
      const resp = await fetchFn('/api/ai-parse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${webhookSecret}`,
        },
        signal: controller?.signal,
        body: JSON.stringify({
          text: cleanText,
          imageBase64: hasImage ? imageBase64 : undefined,
          imageMimeType: hasImage ? imageMimeType : undefined,
          wallets: activeWallets.map((w) => ({ id: w.id, name: w.name, type: w.type })),
          categories: (categories || []).map((c) => ({ id: c.id, type: c.type, nameVi: c.nameVi, nameEn: c.nameEn })),
          defaultWalletId: resolvedDefaultId,
          nowISO: formatLocalOffsetIsoNow(nowDate),
        }),
      });

      if (!resp.ok) {
        return runLocalFallback(`HTTP_${resp.status}`);
      }
      const data = await resp.json();
      if (!data?.usedAi || !Array.isArray(data?.items)) {
        return runLocalFallback('SERVER_UNAVAILABLE');
      }
      rawItems = data.items;
    }

    const items = normalizeGeminiItems(rawItems, {
      wallets: activeWallets,
      categories,
      rules,
      defaultWalletId: resolvedDefaultId,
      nowDate,
    });

    if (items.length === 0) {
      return runLocalFallback('EMPTY_AI_RESULT');
    }

    return {
      usedAi: true,
      fallback: false,
      items,
      error: null,
    };
  } catch (err) {
    return runLocalFallback(err?.name === 'AbortError' ? 'TIMEOUT' : err?.message || 'ERROR');
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function testGeminiConnection({
  apiKey = null,
  webhookSecret = '',
  fetchFn = typeof fetch === 'function' ? fetch.bind(globalThis) : null,
} = {}) {
  const key = apiKey !== null ? String(apiKey || '').trim() : getStoredGeminiApiKey();
  if (!fetchFn) return { ok: false, mode: 'none', error: 'FETCH_UNAVAILABLE' };

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 4500) : null;

  try {
    if (key) {
      const resp = await fetchFn(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Reply JSON {"ok":true}' }] }],
            generationConfig: { responseMimeType: 'application/json' },
          }),
        }
      );
      return {
        ok: resp.ok,
        mode: 'personal_key',
        error: resp.ok ? null : `HTTP ${resp.status}`,
      };
    }

    if (!isAndroidApp() && webhookSecret) {
      const resp = await fetchFn('/api/ai-parse', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${webhookSecret}`,
        },
        signal: controller?.signal,
        body: JSON.stringify({ ping: true }),
      });
      if (!resp.ok) return { ok: false, mode: 'server', error: `HTTP ${resp.status}` };
      const data = await resp.json();
      return { ok: Boolean(data?.ok), mode: 'server', error: data?.ok ? null : 'NOT_CONFIGURED' };
    }

    return { ok: false, mode: 'none', error: 'NO_API_KEY' };
  } catch (err) {
    return {
      ok: false,
      mode: key ? 'personal_key' : 'server',
      error: err?.name === 'AbortError' ? 'Timeout' : err?.message || 'Error',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
