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

export async function flushSupabaseOutbox() {
  const snap = await ledgerStore.getSnapshot();
  const { supabaseUrl, supabaseAnonKey } = snap.settings;
  if (!supabaseUrl || !supabaseAnonKey || !navigator.onLine) {
    return { flushed: 0 };
  }

  const outbox = await ledgerStore.getAll('sync_outbox');
  if (outbox.length === 0) return { flushed: 0 };

  const tableMap = {
    wallets: 'wallets',
    categories: 'categories',
    category_rules: 'category_rules',
    notification_records: 'notification_records',
    transactions: 'transactions',
    budgets: 'budgets',
    recurring_rules: 'recurring_rules',
  };

  const flushedIds = [];
  let flushError = null;
  for (const item of outbox) {
    const remoteTable = tableMap[item.table];
    if (!remoteTable) {
      flushedIds.push(item.id);
      continue;
    }
    try {
      if (item.op === 'delete') {
        const res = await fetch(`${supabaseUrl}/rest/v1/${remoteTable}?id=eq.${encodeURIComponent(item.recordId)}`, {
          method: 'DELETE',
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${supabaseAnonKey}`,
          },
        });
        if (res.ok) flushedIds.push(item.id);
        else {
          flushError = `HTTP ${res.status}`;
          break;
        }
      } else {
        const res = await fetch(`${supabaseUrl}/rest/v1/${remoteTable}`, {
          method: 'POST',
          headers: {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${supabaseAnonKey}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates',
          },
          body: JSON.stringify(item.payload),
        });
        if (res.ok) flushedIds.push(item.id);
        else {
          flushError = `HTTP ${res.status}`;
          break;
        }
      }
    } catch (err) {
      flushError = err?.message || 'network';
      break;
    }
  }

  if (flushedIds.length > 0) {
    await ledgerStore.clearOutboxItems(flushedIds);
    await ledgerStore.updateSettings({ lastSyncedAt: new Date().toISOString() });
  }
  const prevErr = syncStatus.lastError;
  syncStatus = { ...syncStatus, lastError: flushError, updatedAt: new Date().toISOString() };
  if (prevErr !== flushError) {
    ledgerStore.notify({ type: 'sync_status', syncStatus });
  }
  return { flushed: flushedIds.length, error: flushError };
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
