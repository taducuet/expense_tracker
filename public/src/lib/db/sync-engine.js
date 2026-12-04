/**
 * Sync engine:
 * 1. Pulls server-ingested bank/e-wallet notifications from GET /api/ingest/notification
 *    and stages them into local IndexedDB `notification_records` (`pending`).
 * 2. Flushes `sync_outbox` mutations to Supabase REST API when configured & online.
 */

import { ledgerStore } from './idb-store.js';

let syncInFlight = false;
let pollTimer = null;
let syncStatus = { lastError: null, updatedAt: null };

export function getSyncStatus() {
  return { ...syncStatus };
}

export async function pullServerNotifications() {
  if (typeof fetch === 'undefined' || !navigator.onLine) return { pulled: 0 };
  try {
    const settings = (await ledgerStore.getSnapshot()).settings;
    const headers = {};
    if (settings.webhookSecret) {
      headers.Authorization = `Bearer ${settings.webhookSecret}`;
    }
    const res = await fetch('/api/ingest/notification', { headers });
    if (!res.ok) return { pulled: 0 };
    const data = await res.json();
    const items = Array.isArray(data?.items) ? data.items : [];
    let pulled = 0;

    for (const item of items) {
      const result = await ledgerStore.ingestRawNotification({
        app: item.app || '',
        title: item.title || '',
        body: item.body || '',
        serverId: item.id || null,
      });
      if (result.status === 'created') {
        pulled++;
      }
    }
    return { pulled };
  } catch (_) {
    return { pulled: 0 };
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
  syncStatus = { lastError: flushError, updatedAt: new Date().toISOString() };
  if (prevErr !== flushError) {
    ledgerStore.notify({ type: 'sync_status', syncStatus });
  }
  return { flushed: flushedIds.length, error: flushError };
}

export async function runSyncCycle() {
  if (syncInFlight) return;
  syncInFlight = true;
  try {
    await pullServerNotifications();
    await flushSupabaseOutbox();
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
