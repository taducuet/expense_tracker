/**
 * Sync engine:
 * 1. Pulls server-ingested bank/e-wallet notifications from GET /api/ingest/notification
 *    and stages them into local IndexedDB `notification_records` (`pending`).
 * 2. Flushes `sync_outbox` mutations to Supabase REST API when configured & online.
 */

import { deduplicateNotificationBatch } from '../parsers/bank-notifications.js';
import { ledgerStore } from './idb-store.js';
import { isAndroidApp } from '../native/android-bridge.js';

let syncInFlight = false;
let pollTimer = null;
let syncStatus = {
  lastError: null,
  updatedAt: null,
  webhookMode: null,
  cloudConfigured: false,
  lastPulledAt: null,
  lastPullError: null,
};

export function getSyncStatus() {
  return { ...syncStatus };
}

export async function pullServerNotifications() {
  if (isAndroidApp()) {
    if (syncStatus.webhookMode !== 'android_native') {
      syncStatus = {
        ...syncStatus,
        webhookMode: 'android_native',
        cloudConfigured: false,
        lastPullError: null,
      };
      ledgerStore.notify({ type: 'sync_status', syncStatus });
    }
    return {
      pulled: 0,
      createdRecords: [],
      mode: 'android_native',
      cloudConfigured: false,
    };
  }
  if (typeof fetch === 'undefined' || !navigator.onLine) {
    return {
      pulled: 0,
      createdRecords: [],
      mode: syncStatus.webhookMode,
      cloudConfigured: syncStatus.cloudConfigured,
    };
  }
  try {
    const settings = (await ledgerStore.getSnapshot()).settings;
    const headers = {};
    if (settings.webhookSecret) {
      headers.Authorization = `Bearer ${settings.webhookSecret}`;
    }
    const res = await fetch('/api/ingest/notification', { headers });
    if (!res.ok) {
      const prevMode = syncStatus.webhookMode;
      const prevPullErr = syncStatus.lastPullError;
      syncStatus = {
        ...syncStatus,
        webhookMode: 'unavailable',
        cloudConfigured: false,
        lastPullError: `HTTP ${res.status}`,
      };
      if (prevMode !== 'unavailable' || prevPullErr !== syncStatus.lastPullError) {
        ledgerStore.notify({ type: 'sync_status', syncStatus });
      }
      return { pulled: 0, createdRecords: [], mode: 'unavailable', cloudConfigured: false };
    }

    const data = await res.json();
    const items = Array.isArray(data?.items) ? data.items : [];
    const pendingItems = items.filter((item) => !item?.status || item.status === 'pending');
    const uniqueItems = deduplicateNotificationBatch(pendingItems);
    const nextMode = data?.mode || 'memory';
    const nextCloudConfigured = Boolean(data?.cloudConfigured);
    const createdRecords = [];

    for (const item of uniqueItems) {
      const result = await ledgerStore.ingestRawNotification({
        app: item.app || '',
        title: item.title || '',
        body: item.body || '',
        serverId: item.id || null,
        receivedAt: item.receivedAt || null,
      });
      if (result.status === 'created' && result.record) {
        createdRecords.push(result.record);
      }
    }

    const metaChanged =
      syncStatus.webhookMode !== nextMode ||
      syncStatus.cloudConfigured !== nextCloudConfigured ||
      syncStatus.lastPullError !== null;

    syncStatus = {
      ...syncStatus,
      webhookMode: nextMode,
      cloudConfigured: nextCloudConfigured,
      lastPulledAt: new Date().toISOString(),
      lastPullError: null,
    };

    if (metaChanged) {
      ledgerStore.notify({ type: 'sync_status', syncStatus });
    }
    if (createdRecords.length > 0) {
      ledgerStore.notify({ type: 'notifications_pulled', records: createdRecords });
    }

    return {
      pulled: createdRecords.length,
      createdRecords,
      mode: nextMode,
      cloudConfigured: nextCloudConfigured,
    };
  } catch (err) {
    const prevMode = syncStatus.webhookMode;
    syncStatus = {
      ...syncStatus,
      webhookMode: 'unavailable',
      cloudConfigured: false,
      lastPullError: err?.message || 'network',
    };
    if (prevMode !== 'unavailable') {
      ledgerStore.notify({ type: 'sync_status', syncStatus });
    }
    return { pulled: 0, createdRecords: [], mode: 'unavailable', cloudConfigured: false };
  }
}

function omitUndefined(obj) {
  const out = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Map camelCase IndexedDB record payloads to Supabase snake_case columns.
 * Omits client-only fields (`serverId`, `dedupKey`, `balanceAfter` on transactions, etc.)
 * so PostgREST does not reject unknown columns with HTTP 400.
 */
export function mapOutboxRecordToSupabase(table, payload, userId = '') {
  const p = payload && typeof payload === 'object' ? payload : {};
  const trimmedUserId = String(userId || '').trim();
  const withUser = (mapped) =>
    omitUndefined(trimmedUserId ? { ...mapped, user_id: trimmedUserId } : mapped);

  switch (table) {
    case 'wallets':
      return withUser({
        id: p.id,
        slug: p.slug,
        name: p.name,
        type: p.type,
        account_mask: p.accountMask ?? '',
        color: p.color ?? null,
        icon: p.icon !== undefined && p.icon !== null ? p.icon : undefined,
        opening_balance: p.openingBalance ?? 0,
        latest_bank_balance: p.latestBankBalance ?? null,
        latest_bank_balance_at: p.latestBankBalanceAt ?? null,
        sort_order: p.sortOrder ?? 0,
        is_archived: Boolean(p.isArchived),
        updated_at: p.updatedAt,
      });

    case 'categories':
      return withUser({
        id: p.id,
        type: p.type,
        name_vi: p.nameVi,
        name_en: p.nameEn,
        icon: p.icon,
        color: p.color,
        sort_order: p.sortOrder ?? 0,
        is_system: Boolean(p.isSystem),
        updated_at: p.updatedAt,
      });

    case 'category_rules':
      return withUser({
        id: p.id,
        keyword_normalized: p.keywordNormalized,
        category_id: p.categoryId,
        type: p.type,
        source: p.source ?? 'user_learned',
        hit_count: p.hitCount ?? 1,
        updated_at: p.updatedAt,
      });

    case 'notification_records':
      return withUser({
        id: p.id,
        provider: p.provider,
        source_app: p.sourceApp ?? p.provider,
        raw_title: p.rawTitle ?? '',
        raw_body: p.rawBody ?? '',
        dedupe_hash: p.dedupeHash ?? '',
        wallet_id: p.walletId ?? null,
        account_mask: p.accountMask ?? '',
        direction: p.direction,
        amount: p.amount,
        balance_after: p.balanceAfter ?? null,
        occurred_at: p.occurredAt,
        raw_note: p.rawNote ?? '',
        clean_note: p.cleanNote ?? '',
        suggested_category_id: p.suggestedCategoryId ?? null,
        is_suggested_transfer: Boolean(p.isSuggestedTransfer),
        suggested_target_wallet_id: p.suggestedTargetWalletId ?? null,
        paired_record_id: p.pairedRecordId ?? null,
        parser_used: p.parserUsed ?? 'regex',
        status: p.status ?? 'pending',
        approved_transaction_id: p.approvedTransactionId ?? null,
        created_at: p.createdAt,
        updated_at: p.updatedAt,
      });

    case 'transactions':
      return withUser({
        id: p.id,
        type: p.type,
        amount: p.amount,
        wallet_id: p.walletId ?? null,
        to_wallet_id: p.toWalletId ?? null,
        category_id: p.categoryId ?? null,
        note: p.note ?? '',
        occurred_at: p.occurredAt,
        source: p.source ?? 'manual',
        classification_state: p.classificationState ?? 'none',
        notification_record_id: p.notificationRecordId ?? null,
        created_at: p.createdAt,
        updated_at: p.updatedAt,
      });

    case 'budgets':
      return withUser({
        id: p.id,
        month_key: p.monthKey,
        category_id: p.categoryId ?? null,
        limit_amount: p.limitAmount,
        updated_at: p.updatedAt,
      });

    case 'recurring_rules':
      return withUser({
        id: p.id,
        title: p.title,
        type: p.type ?? 'expense',
        amount: p.amount,
        wallet_id: p.walletId,
        category_id: p.categoryId ?? null,
        day_of_month: p.dayOfMonth,
        auto_post: Boolean(p.autoPost),
        last_posted_month: p.lastPostedMonth ?? null,
        is_active: p.isActive !== false,
        updated_at: p.updatedAt,
      });

    default:
      return withUser({ ...p });
  }
}

function isPermanentPayloadErrorStatus(status) {
  return status >= 400 && status < 500 && status !== 401 && status !== 403 && status !== 408 && status !== 429;
}

export async function flushSupabaseOutbox(options = {}) {
  const {
    store = ledgerStore,
    fetchFn = typeof fetch !== 'undefined' ? fetch : null,
    isOnline,
  } = options;
  const online = isOnline !== undefined ? Boolean(isOnline) : typeof navigator !== 'undefined' ? navigator.onLine : true;

  const snap = await store.getSnapshot();
  const { supabaseUrl, supabaseAnonKey, supabaseUserId = '' } = snap.settings;
  if (!supabaseUrl || !supabaseAnonKey || !online || typeof fetchFn !== 'function') {
    return { flushed: 0, dropped: 0 };
  }

  const outbox = await store.getAll('sync_outbox');
  if (outbox.length === 0) return { flushed: 0, dropped: 0 };

  const tableMap = {
    wallets: 'wallets',
    categories: 'categories',
    category_rules: 'category_rules',
    notification_records: 'notification_records',
    transactions: 'transactions',
    budgets: 'budgets',
    recurring_rules: 'recurring_rules',
  };

  const baseUrl = String(supabaseUrl).replace(/\/+$/, '');
  const trimmedUserId = String(supabaseUserId || '').trim();
  const flushedIds = [];
  const droppedIds = [];
  let flushError = null;
  let lastDropError = null;

  for (const item of outbox) {
    const remoteTable = tableMap[item.table];
    if (!remoteTable) {
      flushedIds.push(item.id);
      continue;
    }
    try {
      if (item.op === 'delete') {
        const userFilter = trimmedUserId ? `&user_id=eq.${encodeURIComponent(trimmedUserId)}` : '';
        const res = await fetchFn(`${baseUrl}/rest/v1/${remoteTable}?id=eq.${encodeURIComponent(item.recordId)}${userFilter}`, {
          method: 'DELETE',
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${supabaseAnonKey}`,
          },
        });
        if (res.ok) {
          flushedIds.push(item.id);
        } else if (isPermanentPayloadErrorStatus(res.status)) {
          const detail = await res.text().catch(() => '');
          console.error(`[sync-engine] Dropping poison outbox item (HTTP ${res.status}):`, {
            id: item.id,
            table: item.table,
            op: item.op,
            detail: detail.slice(0, 200),
          });
          droppedIds.push(item.id);
          lastDropError = `HTTP ${res.status}`;
        } else {
          flushError = `HTTP ${res.status}`;
          break;
        }
      } else {
        const mappedPayload = mapOutboxRecordToSupabase(remoteTable, item.payload, trimmedUserId);
        const res = await fetchFn(`${baseUrl}/rest/v1/${remoteTable}`, {
          method: 'POST',
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${supabaseAnonKey}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates',
          },
          body: JSON.stringify(mappedPayload),
        });
        if (res.ok) {
          flushedIds.push(item.id);
        } else if (isPermanentPayloadErrorStatus(res.status)) {
          const detail = await res.text().catch(() => '');
          console.error(`[sync-engine] Dropping poison outbox item (HTTP ${res.status}):`, {
            id: item.id,
            table: item.table,
            op: item.op,
            detail: detail.slice(0, 200),
          });
          droppedIds.push(item.id);
          lastDropError = `HTTP ${res.status}`;
        } else {
          flushError = `HTTP ${res.status}`;
          break;
        }
      }
    } catch (err) {
      flushError = err?.message || 'network';
      break;
    }
  }

  const idsToClear = [...flushedIds, ...droppedIds];
  if (idsToClear.length > 0) {
    await store.clearOutboxItems(idsToClear);
  }
  if (flushedIds.length > 0) {
    await store.updateSettings({ lastSyncedAt: new Date().toISOString() }, false);
  }
  const reportedError = flushError || lastDropError;
  const prevErr = syncStatus.lastError;
  syncStatus = { ...syncStatus, lastError: reportedError, updatedAt: new Date().toISOString() };
  if (prevErr !== reportedError) {
    store.notify({ type: 'sync_status', syncStatus });
  }
  return { flushed: flushedIds.length, dropped: droppedIds.length, error: reportedError };
}

export async function runSyncCycle() {
  if (syncInFlight) {
    return {
      pullResult: { pulled: 0, createdRecords: [] },
      flushResult: { flushed: 0 },
    };
  }
  syncInFlight = true;
  try {
    const pullResult = await pullServerNotifications();
    const flushResult = await flushSupabaseOutbox();
    return { pullResult, flushResult };
  } finally {
    syncInFlight = false;
  }
}

export function startSyncLifecycle() {
  if (typeof window === 'undefined') return;
  runSyncCycle();
  window.addEventListener('online', () => runSyncCycle());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') runSyncCycle();
  });
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') runSyncCycle();
  }, 10000);
}
