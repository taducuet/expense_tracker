/**
 * Local-First IndexedDB persistence store + offline mutation queue.
 * Strictly isolates `notification_records` from approved `transactions`.
 */

import {
  DEFAULT_BUDGETS,
  DEFAULT_CATEGORIES,
  DEFAULT_CATEGORY_RULES,
  DEFAULT_SETTINGS,
  DEFAULT_WALLETS,
} from './seed.js';
import {
  buildNotificationDedupFingerprint,
  DEDUP_FALLBACK_WINDOW_MS,
  isDuplicateAgainstApprovedTx,
  isDuplicateRecordMatch,
  parseBankNotification,
} from '../parsers/bank-notifications.js';
import {
  canDefaultRecordToTransfer,
  detectSingleSidedTransfer,
  findPairedTransferRecord,
} from '../parsers/transfer-matcher.js';
import { buildLearnedRule, classifyTransactionInstant } from '../classifier/auto-classify.js';
import { computeWalletSummaries } from '../ledger/balances.js';
import { cleanBankMemo } from '../../utils/smartCategorizer.js';

function normalizeWalletName(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const PRESET_ALIASES_FOR_WALLET = {
  wallet_bidv: ['bidv'],
  wallet_vcb: ['vcb', 'vietcombank'],
  wallet_tcb: ['techcombank', 'tcb', 'techcom', 'tech'],
  wallet_cake: ['cake', 'cake by vpbank', 'vpbank'],
  wallet_momo: ['momo', 'vi momo'],
  wallet_viettel: ['viettel money', 'viettelpay', 'viettel'],
  wallet_cash: ['tien mat', 'cash', 'tien mat cash'],
};

const TYPE_DEFAULT_COLORS = {
  bank: '#2563EB',
  ewallet: '#A855F7',
  cash: '#F59E0B',
  savings: '#10B981',
  investment: '#8B5CF6',
};

const STORE_NAMES = [
  'wallets',
  'categories',
  'category_rules',
  'notification_records',
  'transactions',
  'budgets',
  'recurring_rules',
  'settings',
  'sync_outbox',
  'groups',
  'group_entries',
];

export function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function computeDedupeHash(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `h_${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

function openIdb(dbName) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORE_NAMES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txRequest(db, storeName, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export class LocalLedgerStore {
  constructor(dbName = 'iet_pwa_db_v1') {
    this.dbName = dbName;
    this.db = null;
    this.listeners = new Set();
    this.initPromise = null;
    this.inFlightDedupKeys = new Set();
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notify(event = { type: 'change' }) {
    for (const fn of this.listeners) {
      try {
        fn(event);
      } catch (_) {
        // ignore listener errors
      }
    }
  }

  async init() {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      this.db = await openIdb(this.dbName);
      await this.seedIfEmpty();
      await this.migrateLegacyDefaultWallets();
      await this.migrateDefaultCategoriesV3();
      await this.migrateDefaultCategoriesV4();
      await this.migrateDefaultCategoriesV5();
      await this.cleanupDuplicatePendingNotifications();
      return this;
    })();
    return this.initPromise;
  }

  async getAll(storeName) {
    await this.init();
    return txRequest(this.db, storeName, 'readonly', (s) => s.getAll());
  }

  async getById(storeName, id) {
    await this.init();
    return txRequest(this.db, storeName, 'readonly', (s) => s.get(id));
  }

  async _putDirect(storeName, record, queueSync = true) {
    const withTs = { ...record, updatedAt: record.updatedAt || new Date().toISOString() };
    await txRequest(this.db, storeName, 'readwrite', (s) => s.put(withTs));
    if (queueSync && storeName !== 'sync_outbox') {
      await txRequest(this.db, 'sync_outbox', 'readwrite', (s) =>
        s.put({
          id: `${storeName}:${withTs.id}`,
          table: storeName,
          recordId: withTs.id,
          op: 'upsert',
          payload: withTs,
          createdAt: new Date().toISOString(),
        })
      );
    }
    return withTs;
  }

  async put(storeName, record, queueSync = true) {
    await this.init();
    return this._putDirect(storeName, record, queueSync);
  }

  async _removeDirect(storeName, id, queueSync = true) {
    await txRequest(this.db, storeName, 'readwrite', (s) => s.delete(id));
    if (queueSync && storeName !== 'sync_outbox') {
      await txRequest(this.db, 'sync_outbox', 'readwrite', (s) =>
        s.put({
          id: `${storeName}:${id}`,
          table: storeName,
          recordId: id,
          op: 'delete',
          payload: { id },
          createdAt: new Date().toISOString(),
        })
      );
    }
  }

  async remove(storeName, id, queueSync = true) {
    await this.init();
    return this._removeDirect(storeName, id, queueSync);
  }

  async seedIfEmpty() {
    const [existingCats, existingRules, existingSettings, existingBudgets] =
      await Promise.all([
        txRequest(this.db, 'categories', 'readonly', (s) => s.getAll()),
        txRequest(this.db, 'category_rules', 'readonly', (s) => s.getAll()),
        txRequest(this.db, 'settings', 'readonly', (s) => s.get('user_settings')),
        txRequest(this.db, 'budgets', 'readonly', (s) => s.getAll()),
      ]);

    const storesToSeed = [];
    if (existingCats.length === 0) storesToSeed.push(['categories', DEFAULT_CATEGORIES]);
    if (existingRules.length === 0) storesToSeed.push(['category_rules', DEFAULT_CATEGORY_RULES]);
    if (!existingSettings) storesToSeed.push(['settings', [DEFAULT_SETTINGS]]);
    if (existingBudgets.length === 0 && !existingSettings?.skipDefaultBudgetsSeed) {
      storesToSeed.push(['budgets', DEFAULT_BUDGETS]);
    }

    if (storesToSeed.length === 0) return;

    const nowIso = new Date().toISOString();
    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(
        storesToSeed.map(([name]) => name),
        'readwrite'
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      for (const [storeName, records] of storesToSeed) {
        const store = tx.objectStore(storeName);
        for (const rec of records) {
          store.put({ ...rec, updatedAt: rec.updatedAt || nowIso });
        }
      }
    });
  }

  async migrateLegacyDefaultWallets() {
    const settings = await txRequest(this.db, 'settings', 'readonly', (s) => s.get('user_settings'));
    if (settings?.walletsMigratedV2) return;

    const [wallets, transactions, notificationRecords, recurringRules] = await Promise.all([
      txRequest(this.db, 'wallets', 'readonly', (s) => s.getAll()),
      txRequest(this.db, 'transactions', 'readonly', (s) => s.getAll()),
      txRequest(this.db, 'notification_records', 'readonly', (s) => s.getAll()),
      txRequest(this.db, 'recurring_rules', 'readonly', (s) => s.getAll()),
    ]);

    const referencedIds = new Set();
    for (const tx of transactions) {
      if (tx.walletId) referencedIds.add(tx.walletId);
      if (tx.toWalletId) referencedIds.add(tx.toWalletId);
    }
    for (const rec of notificationRecords) {
      if (rec.walletId) referencedIds.add(rec.walletId);
      if (rec.suggestedTargetWalletId) referencedIds.add(rec.suggestedTargetWalletId);
    }

    const defaultIds = new Set(DEFAULT_WALLETS.map((w) => w.id));
    const remainingWalletIds = new Set();
    const walletIdsToDelete = [];

    for (const w of wallets) {
      const isUnusedDefault =
        defaultIds.has(w.id) &&
        !referencedIds.has(w.id) &&
        (w.openingBalance || 0) === 0 &&
        w.latestBankBalance == null;
      if (isUnusedDefault) {
        walletIdsToDelete.push(w.id);
      } else {
        remainingWalletIds.add(w.id);
      }
    }

    const legacyRecIds = new Set(['rec_rent', 'rec_internet']);
    const recIdsToDelete = recurringRules
      .filter((r) => legacyRecIds.has(r.id) && r.lastPostedMonth === null && !remainingWalletIds.has(r.walletId))
      .map((r) => r.id);

    const nowIso = new Date().toISOString();
    const storeNames = ['settings'];
    if (walletIdsToDelete.length > 0) storeNames.push('wallets');
    if (recIdsToDelete.length > 0) storeNames.push('recurring_rules');

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeNames, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);

      if (walletIdsToDelete.length > 0) {
        const wStore = tx.objectStore('wallets');
        for (const id of walletIdsToDelete) wStore.delete(id);
      }
      if (recIdsToDelete.length > 0) {
        const rStore = tx.objectStore('recurring_rules');
        for (const id of recIdsToDelete) rStore.delete(id);
      }
      tx.objectStore('settings').put({
        ...(settings || DEFAULT_SETTINGS),
        id: 'user_settings',
        walletsMigratedV2: true,
        updatedAt: nowIso,
      });
    });
  }

  async migrateDefaultCategoriesV3() {
    const settings = await txRequest(this.db, 'settings', 'readonly', (s) => s.get('user_settings'));
    if (settings?.categoriesMigratedV3) return;

    const [existingCats, existingRules] = await Promise.all([
      txRequest(this.db, 'categories', 'readonly', (s) => s.getAll()),
      txRequest(this.db, 'category_rules', 'readonly', (s) => s.getAll()),
    ]);

    const nowIso = new Date().toISOString();
    const catById = new Map(existingCats.map((c) => [c.id, c]));
    const catsToPut = [];

    for (const defId of ['cat_savings', 'cat_debt']) {
      if (!catById.has(defId)) {
        const def = DEFAULT_CATEGORIES.find((c) => c.id === defId);
        if (def) catsToPut.push({ ...def, updatedAt: nowIso });
      }
    }

    const billsCat = catById.get('cat_bills');
    if (billsCat && (billsCat.nameVi === 'Hóa đơn & Viễn thông' || billsCat.nameEn === 'Bills & Telecom')) {
      catsToPut.push({
        ...billsCat,
        nameVi: billsCat.nameVi === 'Hóa đơn & Viễn thông' ? 'Hóa đơn' : billsCat.nameVi,
        nameEn: billsCat.nameEn === 'Bills & Telecom' ? 'Bills' : billsCat.nameEn,
        updatedAt: nowIso,
      });
    }

    const familyCat = catById.get('cat_family');
    if (familyCat && (familyCat.nameVi === 'Gia đình & Hiếu hỉ' || familyCat.nameEn === 'Family & Gifts')) {
      catsToPut.push({
        ...familyCat,
        nameVi: familyCat.nameVi === 'Gia đình & Hiếu hỉ' ? 'Gia đình' : familyCat.nameVi,
        nameEn: familyCat.nameEn === 'Family & Gifts' ? 'Family' : familyCat.nameEn,
        updatedAt: nowIso,
      });
    }

    const otherExpCat = catById.get('cat_other_exp');
    if (otherExpCat && otherExpCat.sortOrder === 10) {
      catsToPut.push({
        ...otherExpCat,
        sortOrder: 12,
        updatedAt: nowIso,
      });
    }

    const existingRuleKeys = new Set(
      existingRules.map((r) => `${r.type || ''}:${r.keywordNormalized || ''}`)
    );
    const rulesToPut = [];
    for (const r of DEFAULT_CATEGORY_RULES) {
      const key = `${r.type}:${r.keywordNormalized}`;
      if (!existingRuleKeys.has(key)) {
        rulesToPut.push({ ...r, updatedAt: nowIso });
      }
    }

    const storeNames = ['settings'];
    if (catsToPut.length > 0) storeNames.push('categories');
    if (rulesToPut.length > 0) storeNames.push('category_rules');

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeNames, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);

      if (catsToPut.length > 0) {
        const cStore = tx.objectStore('categories');
        for (const c of catsToPut) cStore.put(c);
      }
      if (rulesToPut.length > 0) {
        const rStore = tx.objectStore('category_rules');
        for (const r of rulesToPut) rStore.put(r);
      }
      tx.objectStore('settings').put({
        ...(settings || DEFAULT_SETTINGS),
        id: 'user_settings',
        categoriesMigratedV3: true,
        updatedAt: nowIso,
      });
    });
  }

  async migrateDefaultCategoriesV4() {
    const settings = await txRequest(this.db, 'settings', 'readonly', (s) => s.get('user_settings'));
    if (settings?.categoriesMigratedV4) return;

    const catSavings = await txRequest(this.db, 'categories', 'readonly', (s) => s.get('cat_savings'));
    const nowIso = new Date().toISOString();
    const shouldUpdateSavings = Boolean(catSavings && catSavings.excludeFromExpenseReport === true);
    const storeNames = shouldUpdateSavings ? ['categories', 'settings'] : ['settings'];

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeNames, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);

      if (shouldUpdateSavings) {
        tx.objectStore('categories').put({
          ...catSavings,
          excludeFromExpenseReport: false,
          updatedAt: nowIso,
        });
      }
      tx.objectStore('settings').put({
        ...(settings || DEFAULT_SETTINGS),
        id: 'user_settings',
        categoriesMigratedV4: true,
        updatedAt: nowIso,
      });
    });
  }

  async migrateDefaultCategoriesV5() {
    const settings = await txRequest(this.db, 'settings', 'readonly', (s) => s.get('user_settings'));
    if (settings?.categoriesMigratedV5) return;

    const [existingCats, existingRules] = await Promise.all([
      txRequest(this.db, 'categories', 'readonly', (s) => s.getAll()),
      txRequest(this.db, 'category_rules', 'readonly', (s) => s.getAll()),
    ]);

    const normName = (str) =>
      String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'd')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

    const nowIso = new Date().toISOString();
    const catById = new Map(existingCats.map((c) => [c.id, c]));
    const catByTypeAndName = new Map();
    for (const c of existingCats) {
      const nVi = normName(c.nameVi);
      const nEn = normName(c.nameEn);
      if (nVi) catByTypeAndName.set(`${c.type}:${nVi}`, c);
      if (nEn) catByTypeAndName.set(`${c.type}:${nEn}`, c);
    }

    const resolvedCatIdMap = new Map();
    const catsToPut = [];
    for (const def of DEFAULT_CATEGORIES) {
      const byId = catById.get(def.id);
      const byNameVi = catByTypeAndName.get(`${def.type}:${normName(def.nameVi)}`);
      const byNameEn = catByTypeAndName.get(`${def.type}:${normName(def.nameEn)}`);
      const matched = byId || byNameVi || byNameEn || null;
      if (matched) {
        resolvedCatIdMap.set(def.id, matched.id);
      } else {
        resolvedCatIdMap.set(def.id, def.id);
        catsToPut.push({ ...def, updatedAt: nowIso });
      }
    }

    const otherExpCat = catById.get('cat_other_exp');
    if (otherExpCat && (otherExpCat.sortOrder || 0) <= 16) {
      catsToPut.push({ ...otherExpCat, sortOrder: 17, updatedAt: nowIso });
    }
    const otherIncCat = catById.get('cat_other_inc');
    if (otherIncCat && (otherIncCat.sortOrder || 0) <= 22) {
      catsToPut.push({ ...otherIncCat, sortOrder: 23, updatedAt: nowIso });
    }

    const existingRuleByKey = new Map(
      existingRules.map((r) => [`${r.type || ''}:${r.keywordNormalized || ''}`, r])
    );
    const rulesToPut = [];
    for (const r of DEFAULT_CATEGORY_RULES) {
      const key = `${r.type}:${r.keywordNormalized}`;
      const targetCatId = resolvedCatIdMap.get(r.categoryId) || r.categoryId;
      const existing = existingRuleByKey.get(key);
      if (!existing) {
        rulesToPut.push({ ...r, categoryId: targetCatId, updatedAt: nowIso });
      } else if (existing.source === 'seed' && existing.categoryId !== targetCatId) {
        rulesToPut.push({ ...existing, categoryId: targetCatId, updatedAt: nowIso });
      }
    }

    const storeNames = ['settings'];
    if (catsToPut.length > 0) storeNames.push('categories');
    if (rulesToPut.length > 0) storeNames.push('category_rules');

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(storeNames, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);

      if (catsToPut.length > 0) {
        const cStore = tx.objectStore('categories');
        for (const c of catsToPut) cStore.put(c);
      }
      if (rulesToPut.length > 0) {
        const rStore = tx.objectStore('category_rules');
        for (const r of rulesToPut) rStore.put(r);
      }
      tx.objectStore('settings').put({
        ...(settings || DEFAULT_SETTINGS),
        id: 'user_settings',
        categoriesMigratedV5: true,
        updatedAt: nowIso,
      });
    });
  }

  async cleanupDuplicatePendingNotifications() {
    const [records, transactions] = await Promise.all([
      txRequest(this.db, 'notification_records', 'readonly', (s) => s.getAll()),
      txRequest(this.db, 'transactions', 'readonly', (s) => s.getAll()),
    ]);

    if (!Array.isArray(records) || records.length === 0) {
      return { removedCount: 0 };
    }

    const handled = records.filter((r) => r && (r.status === 'approved' || r.status === 'ignored'));
    const pending = records
      .filter((r) => r && r.status === 'pending')
      .sort((a, b) => {
        const ka = String(a.createdAt || a.occurredAt || a.id || '');
        const kb = String(b.createdAt || b.occurredAt || b.id || '');
        return ka.localeCompare(kb);
      });

    if (pending.length === 0) {
      return { removedCount: 0 };
    }

    const keptPending = [];
    const duplicatesToRemove = [];
    const removedIds = new Set();

    for (const rec of pending) {
      const dupHandled = handled.some((h) => isDuplicateRecordMatch(rec, h));
      const dupTx = transactions.some((tx) => isDuplicateAgainstApprovedTx(rec, tx));
      const dupPending = keptPending.some((k) => isDuplicateRecordMatch(rec, k));

      if (dupHandled || dupTx || dupPending) {
        removedIds.add(rec.id);
        duplicatesToRemove.push(rec);
      } else {
        keptPending.push(rec);
      }
    }

    for (const dup of duplicatesToRemove) {
      await this._removeDirect('notification_records', dup.id, true);
    }

    for (const rec of keptPending) {
      const fp = buildNotificationDedupFingerprint(rec);
      const stalePaired = rec.pairedRecordId && removedIds.has(rec.pairedRecordId);
      if (!rec.dedupKey || stalePaired) {
        const patched = {
          ...rec,
          dedupKey: rec.dedupKey || fp.dedupKey,
          ...(stalePaired ? { pairedRecordId: null } : {}),
        };
        await this._putDirect('notification_records', patched, true);
      }
    }

    return { removedCount: duplicatesToRemove.length };
  }

  async getSnapshot() {
    await this.init();
    const [wallets, categories, rules, notificationRecords, transactions, budgets, recurringRules, settingsArr, outbox, groups, groupEntries] =
      await Promise.all([
        this.getAll('wallets'),
        this.getAll('categories'),
        this.getAll('category_rules'),
        this.getAll('notification_records'),
        this.getAll('transactions'),
        this.getAll('budgets'),
        this.getAll('recurring_rules'),
        this.getAll('settings'),
        this.getAll('sync_outbox'),
        this.getAll('groups'),
        this.getAll('group_entries'),
      ]);

    return {
      wallets: wallets.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
      categories: categories.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
      rules,
      notificationRecords: notificationRecords.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
      transactions: transactions.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
      budgets,
      recurringRules,
      groups: groups.sort((a, b) =>
        String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
      ),
      groupEntries: groupEntries.sort((a, b) => {
        const oa = String(a.occurredAt || '');
        const ob = String(b.occurredAt || '');
        if (ob !== oa) return ob.localeCompare(oa);
        return String(b.createdAt || b.id || '').localeCompare(String(a.createdAt || a.id || ''));
      }),
      settings: settingsArr.find((s) => s.id === 'user_settings') || DEFAULT_SETTINGS,
      pendingSyncCount: outbox.length,
    };
  }

  async updateSettings(patch, queueSync = true) {
    const current = (await this.getById('settings', 'user_settings')) || DEFAULT_SETTINGS;
    const next = { ...current, ...patch, id: 'user_settings', updatedAt: new Date().toISOString() };
    await this.put('settings', next, queueSync);
    this.notify({ type: 'settings', settings: next });
    return next;
  }

  async updateWalletOpeningBalance(walletId, openingBalance) {
    const w = await this.getById('wallets', walletId);
    if (!w) return null;
    const next = await this.put('wallets', { ...w, openingBalance: Math.round(Number(openingBalance) || 0) });
    this.notify({ type: 'wallets' });
    return next;
  }

  async addWallet({ name, type = 'bank', color = null, icon = null, openingBalance = 0, accountMask = '', presetId = null }) {
    const wallets = await this.getAll('wallets');
    const cleanName = String(name || '').trim();
    const normName = normalizeWalletName(cleanName);

    let preset = presetId ? DEFAULT_WALLETS.find((p) => p.id === presetId) : null;
    if (!preset && normName) {
      const matchedId = Object.entries(PRESET_ALIASES_FOR_WALLET).find(([, aliases]) =>
        aliases.includes(normName)
      )?.[0];
      if (matchedId) preset = DEFAULT_WALLETS.find((p) => p.id === matchedId) || null;
      if (!preset) {
        preset = DEFAULT_WALLETS.find((p) => normalizeWalletName(p.name) === normName) || null;
      }
    }

    const cleanOpening = Math.round(Number(openingBalance) || 0);
    const cleanIcon = icon ? String(icon).trim() : null;
    if (preset) {
      const existingPreset = wallets.find((w) => w.id === preset.id);
      if (existingPreset && existingPreset.isArchived) {
        const restored = await this.put('wallets', {
          ...existingPreset,
          name: cleanName || existingPreset.name,
          type: type || existingPreset.type,
          color: color || existingPreset.color || preset.color,
          icon: cleanIcon ?? existingPreset.icon ?? preset.icon ?? null,
          openingBalance: cleanOpening,
          sortOrder: wallets.length + 1,
          isArchived: false,
        });
        this.notify({ type: 'wallets' });
        return restored;
      }
      if (!existingPreset) {
        const wallet = {
          id: preset.id,
          slug: preset.slug,
          name: cleanName || preset.name,
          type: type || preset.type,
          accountMask,
          color: color || preset.color,
          icon: cleanIcon ?? preset.icon ?? null,
          openingBalance: cleanOpening,
          latestBankBalance: null,
          latestBankBalanceAt: null,
          sortOrder: wallets.length + 1,
          isArchived: false,
        };
        await this.put('wallets', wallet);
        this.notify({ type: 'wallets' });
        return wallet;
      }
    }

    const slug = (normName || cleanName.toLowerCase()).replace(/[^a-z0-9]+/g, '_');
    const wallet = {
      id: generateId('wallet'),
      slug,
      name: cleanName,
      type,
      accountMask,
      color: color || TYPE_DEFAULT_COLORS[type] || '#0EA5E9',
      icon: cleanIcon,
      openingBalance: cleanOpening,
      latestBankBalance: null,
      latestBankBalanceAt: null,
      sortOrder: wallets.length + 1,
      isArchived: false,
    };
    await this.put('wallets', wallet);
    this.notify({ type: 'wallets' });
    return wallet;
  }

  async deleteOrArchiveWallet(walletId) {
    const wallet = await this.getById('wallets', walletId);
    if (!wallet) return null;
    const [transactions, records] = await Promise.all([
      this.getAll('transactions'),
      this.getAll('notification_records'),
    ]);
    const isReferenced =
      transactions.some((tx) => tx.walletId === walletId || tx.toWalletId === walletId) ||
      records.some((r) => r.walletId === walletId || r.suggestedTargetWalletId === walletId);
    if (isReferenced) {
      const archived = await this.put('wallets', { ...wallet, isArchived: true });
      this.notify({ type: 'wallets' });
      return { action: 'archived', wallet: archived };
    }
    await this.remove('wallets', walletId);
    this.notify({ type: 'wallets' });
    return { action: 'deleted', wallet };
  }

  /**
   * Capture a bank/e-wallet notification into `notification_records` ONLY.
   * NEVER creates an entry in `transactions`.
   */
  async ingestRawNotification({ app = '', title = '', body = '', serverId = null, receivedAt = null }) {
    const rawBody = String(body || '').trim();
    if (!rawBody) return { status: 'empty' };

    const parsed = parseBankNotification({ app, title, body: rawBody, receivedAt });
    if (!parsed || !parsed.amount) {
      return { status: 'unparsed', rawBody };
    }

    const fp = buildNotificationDedupFingerprint({ ...parsed, rawBody });
    const parsedMs = Date.parse(parsed.occurredAt);
    const occurredMs = Number.isFinite(parsedMs) ? parsedMs : Date.now();
    const hashSeed = fp.hasPostBalance
      ? fp.dedupKey
      : `${fp.fallbackKey}|${Math.floor(occurredMs / DEDUP_FALLBACK_WINDOW_MS)}`;
    const dedupeHash = computeDedupeHash(hashSeed);

    const lockKeys = [fp.dedupKey];
    if (fp.crossAccountKey) {
      lockKeys.push(fp.crossAccountKey);
    }
    if (lockKeys.some((k) => this.inFlightDedupKeys.has(k))) {
      return { status: 'duplicate', inFlight: true, dedupKey: fp.dedupKey };
    }
    for (const k of lockKeys) {
      this.inFlightDedupKeys.add(k);
    }

    try {
      const [existingRecords, existingTransactions] = await Promise.all([
        this.getAll('notification_records'),
        this.getAll('transactions'),
      ]);

      const candidate = {
        ...parsed,
        serverId,
        rawBody,
        dedupKey: fp.dedupKey,
      };

      const duplicate = existingRecords.find(
        (r) =>
          r.dedupeHash === dedupeHash ||
          (serverId && r.serverId === serverId) ||
          isDuplicateRecordMatch(candidate, r)
      );
      if (duplicate) {
        return { status: 'duplicate', record: duplicate, dedupKey: fp.dedupKey };
      }

      const approvedDupTx = existingTransactions.find((tx) =>
        isDuplicateAgainstApprovedTx(candidate, tx)
      );
      if (approvedDupTx) {
        return { status: 'duplicate', transaction: approvedDupTx, dedupKey: fp.dedupKey };
      }

      // Auto-provision ONLY the matched bank/e-wallet if user hasn't created it yet
      if (parsed.walletId) {
        const existingWallet = await this.getById('wallets', parsed.walletId);
        if (!existingWallet) {
          const preset = DEFAULT_WALLETS.find((w) => w.id === parsed.walletId);
          if (preset) {
            await this.put('wallets', { ...preset });
          }
        } else if (existingWallet.isArchived) {
          await this.put('wallets', { ...existingWallet, isArchived: false });
        }
      }

      const [rules, categories, allWallets] = await Promise.all([
        this.getAll('category_rules'),
        this.getAll('categories'),
        this.getAll('wallets'),
      ]);

      const activeWallets = allWallets.filter((w) => !w.isArchived);
      const txType = parsed.direction === 'in' ? 'income' : 'expense';
      const cls = classifyTransactionInstant(parsed.cleanNote || parsed.rawNote, txType, rules, categories);
      const singleTransfer = detectSingleSidedTransfer({ ...parsed, rawBody }, activeWallets);

      const newRecord = {
        id: generateId('nrec'),
        serverId,
        provider: parsed.provider,
        sourceApp: app || parsed.provider,
        rawTitle: title,
        rawBody,
        dedupeHash,
        dedupKey: fp.dedupKey,
        walletId: parsed.walletId,
        accountMask: parsed.accountMask || '',
        direction: parsed.direction,
        amount: parsed.amount,
        balanceAfter: parsed.balanceAfter,
        occurredAt: parsed.occurredAt,
        rawNote: parsed.rawNote,
        cleanNote: parsed.cleanNote,
        suggestedCategoryId: cls.categoryId,
        isSuggestedTransfer: singleTransfer.isSuggestedTransfer,
        suggestedTargetWalletId: singleTransfer.suggestedTargetWalletId,
        pairedRecordId: null,
        parserUsed: parsed.parserUsed,
        status: 'pending',
        approvedTransactionId: null,
        createdAt: new Date().toISOString(),
      };

      // Check for two-sided self-transfer pairing (+-5 min, same amount, opposite direction, different wallet)
      const pair = findPairedTransferRecord(newRecord, existingRecords);
      if (pair) {
        newRecord.pairedRecordId = pair.id;
        newRecord.isSuggestedTransfer = true;
        newRecord.suggestedTargetWalletId = pair.walletId;

        const updatedPair = {
          ...pair,
          pairedRecordId: newRecord.id,
          isSuggestedTransfer: true,
          suggestedTargetWalletId: newRecord.walletId,
        };
        await this.put('notification_records', updatedPair);
      }

      await this.put('notification_records', newRecord);

      // Update wallet's latestBankBalance (Số dư) and account mask from real parsed alerts
      if (parsed.balanceAfter !== null && parsed.balanceAfter !== undefined) {
        const wallet = await this.getById('wallets', parsed.walletId);
        if (wallet) {
          const shouldUpdateBal =
            !wallet.latestBankBalanceAt || newRecord.occurredAt >= wallet.latestBankBalanceAt;
          const nextMask = wallet.accountMask || parsed.accountMask || '';
          if (shouldUpdateBal || nextMask !== wallet.accountMask) {
            await this.put('wallets', {
              ...wallet,
              accountMask: nextMask,
              ...(shouldUpdateBal
                ? {
                    latestBankBalance: parsed.balanceAfter,
                    latestBankBalanceAt: newRecord.occurredAt,
                  }
                : {}),
            });
          }
        }
      }

      this.notify({ type: 'notification_ingested', record: newRecord });
      return { status: 'created', record: newRecord, paired: Boolean(pair) };
    } finally {
      for (const k of lockKeys) {
        this.inFlightDedupKeys.delete(k);
      }
    }
  }

  /**
   * Explicitly approve a notification record -> creates an official ledger transaction.
   */
  async approveNotificationRecord(recordId, overrides = {}) {
    const record = await this.getById('notification_records', recordId);
    if (!record || record.status === 'approved') return null;

    const recordDedupKey = record.dedupKey || buildNotificationDedupFingerprint(record).dedupKey;
    const asTransfer =
      overrides.asTransfer !== undefined
        ? Boolean(overrides.asTransfer)
        : canDefaultRecordToTransfer(record, await this.getAll('wallets'));
    const rawNote = record.rawNote || record.cleanNote || '';
    const rawBody = record.rawBody || '';
    const fallbackNote = cleanBankMemo(record.cleanNote || rawNote || rawBody) || record.cleanNote || '';
    const trimmedOverride = overrides.note !== undefined ? String(overrides.note).trim() : '';
    const resolvedNote = trimmedOverride || fallbackNote;
    let tx;

    if (asTransfer) {
      const targetWalletId = overrides.toWalletId || record.suggestedTargetWalletId;
      if (!targetWalletId || targetWalletId === record.walletId) {
        throw new Error('Target wallet required for transfer');
      }
      const fromWalletId = record.direction === 'out' ? record.walletId : targetWalletId;
      const toWalletId = record.direction === 'out' ? targetWalletId : record.walletId;

      tx = {
        id: generateId('tx'),
        type: 'transfer',
        amount: Math.round(Number(overrides.amount || record.amount)),
        walletId: fromWalletId,
        toWalletId,
        categoryId: null,
        note: resolvedNote,
        rawNote,
        rawBody,
        occurredAt: overrides.occurredAt || record.occurredAt,
        source: 'notification_approved',
        classificationState: 'none',
        notificationRecordId: record.id,
        dedupKey: recordDedupKey,
        balanceAfter: record.balanceAfter ?? null,
        createdAt: new Date().toISOString(),
      };
    } else {
      const txType = overrides.type || (record.direction === 'in' ? 'income' : 'expense');
      const categoryId = overrides.categoryId || record.suggestedCategoryId;

      tx = {
        id: generateId('tx'),
        type: txType,
        amount: Math.round(Number(overrides.amount || record.amount)),
        walletId: overrides.walletId || record.walletId,
        toWalletId: null,
        categoryId,
        note: resolvedNote,
        rawNote,
        rawBody,
        occurredAt: overrides.occurredAt || record.occurredAt,
        source: 'notification_approved',
        classificationState:
          overrides.categoryId && overrides.categoryId !== record.suggestedCategoryId
            ? 'user_confirmed'
            : 'auto_local',
        notificationRecordId: record.id,
        dedupKey: recordDedupKey,
        balanceAfter: record.balanceAfter ?? null,
        createdAt: new Date().toISOString(),
      };

      if (overrides.categoryId && (trimmedOverride || overrides.categoryId !== record.suggestedCategoryId)) {
        await this.upsertLearnedRule(resolvedNote, overrides.categoryId, txType);
      }
    }

    await this.put('transactions', tx);
    await this.put('notification_records', {
      ...record,
      dedupKey: recordDedupKey,
      status: 'approved',
      approvedTransactionId: tx.id,
    });

    // If paired two-sided transfer, mark the counterpart record approved too so we don't double-count
    if (asTransfer && record.pairedRecordId) {
      const paired = await this.getById('notification_records', record.pairedRecordId);
      if (paired && paired.status === 'pending') {
        await this.put('notification_records', {
          ...paired,
          dedupKey: paired.dedupKey || buildNotificationDedupFingerprint(paired).dedupKey,
          status: 'approved',
          approvedTransactionId: tx.id,
        });
      }
    }

    this.notify({ type: 'approved', transaction: tx });
    return tx;
  }

  /**
   * Approve a pending bank notification split into multiple categorized transactions.
   * Sum of splitItems MUST strictly equal record.amount to guarantee accounting integrity.
   */
  async approveNotificationRecordSplit(recordId, splitItems = []) {
    const record = await this.getById('notification_records', recordId);
    if (!record || record.status === 'approved') return null;

    const totalAmount = Math.round(Number(record.amount) || 0);
    if (totalAmount <= 0) throw new Error('Invalid notification amount');

    const categories = await this.getAll('categories');
    const txType = record.direction === 'in' ? 'income' : 'expense';
    const compatibleCats = categories.filter((c) => c.type === txType);
    const defaultCatId =
      record.suggestedCategoryId && compatibleCats.some((c) => c.id === record.suggestedCategoryId)
        ? record.suggestedCategoryId
        : compatibleCats[0]?.id || null;

    const cleaned = [];
    for (const item of splitItems || []) {
      const amount = Math.round(Number(item?.amount) || 0);
      if (amount <= 0) continue;
      const validCat = compatibleCats.find((c) => c.id === item?.categoryId);
      cleaned.push({
        amount,
        note: String(item?.note ?? item?.label ?? '').trim(),
        rawLabel: String(item?.rawLabel ?? item?.label ?? item?.note ?? '').trim(),
        categoryId: validCat ? validCat.id : defaultCatId,
      });
    }

    if (cleaned.length === 0) {
      throw new Error('Split requires at least 1 item');
    }
    const splitSum = cleaned.reduce((acc, item) => acc + item.amount, 0);
    if (splitSum !== totalAmount) {
      throw new Error(`Split sum (${splitSum}) must equal bill total (${totalAmount})`);
    }

    const recordDedupKey = record.dedupKey || buildNotificationDedupFingerprint(record).dedupKey;
    const rawNote = record.rawNote || record.cleanNote || '';
    const rawBody = record.rawBody || '';
    const rawBankSms = rawBody || rawNote;
    const fallbackNote = cleanBankMemo(record.cleanNote || rawNote || rawBody) || record.cleanNote || '';
    const splitGroupId = generateId('split');
    const nowIso = new Date().toISOString();

    const createdTxs = [];
    for (let i = 0; i < cleaned.length; i++) {
      const item = cleaned[i];
      const note = item.note || fallbackNote;
      const tx = {
        id: generateId('tx'),
        type: txType,
        amount: item.amount,
        walletId: record.walletId,
        toWalletId: null,
        categoryId: item.categoryId,
        note,
        rawNote,
        rawBody,
        rawBankSms,
        splitGroupId,
        parentAmount: totalAmount,
        splitIndex: i + 1,
        splitTotal: cleaned.length,
        occurredAt: record.occurredAt,
        source: 'notification_approved',
        classificationState: 'user_confirmed',
        notificationRecordId: record.id,
        dedupKey: recordDedupKey,
        balanceAfter: record.balanceAfter ?? null,
        createdAt: nowIso,
      };
      await this.put('transactions', tx);
      createdTxs.push(tx);

      if (item.categoryId && item.rawLabel) {
        await this.upsertLearnedRule(item.rawLabel, item.categoryId, txType);
      }
    }

    await this.put('notification_records', {
      ...record,
      dedupKey: recordDedupKey,
      status: 'approved',
      approvedTransactionId: createdTxs[0].id,
      approvedTransactionIds: createdTxs.map((t) => t.id),
      splitGroupId,
    });

    this.notify({ type: 'approved_split', transactions: createdTxs, splitGroupId });
    return { splitGroupId, transactions: createdTxs };
  }

  async approveAllPending() {
    const records = (await this.getAll('notification_records'))
      .filter((r) => r.status === 'pending')
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));

    const created = [];
    for (const r of records) {
      // Re-fetch to skip any already marked approved by a paired transfer
      const fresh = await this.getById('notification_records', r.id);
      if (fresh && fresh.status === 'pending') {
        const tx = await this.approveNotificationRecord(fresh.id);
        if (tx) created.push(tx);
      }
    }
    return created;
  }

  async ignoreNotificationRecord(recordId) {
    const record = await this.getById('notification_records', recordId);
    if (!record) return null;
    const dedupKey = record.dedupKey || buildNotificationDedupFingerprint(record).dedupKey;
    const next = await this.put('notification_records', { ...record, dedupKey, status: 'ignored' });
    this.notify({ type: 'ignored', record: next });
    return next;
  }

  async upsertLearnedRule(note, categoryId, type) {
    if (!note || !categoryId || type === 'transfer') return null;
    const candidate = buildLearnedRule(note, categoryId, type);
    if (!candidate) return null;

    const existingRules = await this.getAll('category_rules');
    const match = existingRules.find(
      (r) => r.keywordNormalized === candidate.keywordNormalized && r.type === type
    );
    const saved = await this.put('category_rules', {
      ...candidate,
      id: match ? match.id : candidate.id,
      hitCount: match ? (match.hitCount || 1) + 1 : 1,
    });
    return saved;
  }

  /**
   * Instant non-blocking manual/smart-text entry + auto-classification.
   */
  async addManualTransaction({
    type = 'expense',
    amount,
    walletId = null,
    toWalletId = null,
    categoryId = null,
    note = '',
    occurredAt = null,
    source = 'manual',
  }) {
    const cleanAmt = Math.round(Number(amount) || 0);
    if (cleanAmt <= 0) throw new Error('Amount must be > 0');

    const [allWallets, rules, categories] = await Promise.all([
      this.getAll('wallets'),
      this.getAll('category_rules'),
      this.getAll('categories'),
    ]);

    const activeWallets = allWallets.filter((w) => !w.isArchived);
    const resolvedWalletId =
      walletId && activeWallets.some((w) => w.id === walletId)
        ? walletId
        : activeWallets[0]?.id || null;
    if (!resolvedWalletId) throw new Error('Wallet required');

    let finalCategoryId = categoryId;
    let classificationState = categoryId ? 'user_confirmed' : 'auto_local';
    let confidence = 'high';

    if (type !== 'transfer' && !finalCategoryId) {
      const cls = classifyTransactionInstant(note, type, rules, categories);
      finalCategoryId = cls.categoryId;
      confidence = cls.confidence;
    }

    const tx = {
      id: generateId('tx'),
      type,
      amount: cleanAmt,
      walletId: resolvedWalletId,
      toWalletId: type === 'transfer' ? toWalletId : null,
      categoryId: type === 'transfer' ? null : finalCategoryId,
      note: String(note || '').trim(),
      occurredAt: occurredAt || new Date().toISOString(),
      source,
      classificationState: type === 'transfer' ? 'none' : classificationState,
      notificationRecordId: null,
      createdAt: new Date().toISOString(),
    };

    await this.put('transactions', tx);
    this.notify({ type: 'transaction_added', transaction: tx });

    // Optional silent background Gemini classification refinement when confidence is low
    if (confidence === 'low' && type !== 'transfer' && tx.note && typeof fetch !== 'undefined' && navigator.onLine) {
      this.refineWithAiBackground(tx, categories).catch(() => {});
    }

    return tx;
  }

  async refineWithAiBackground(tx, categories) {
    try {
      const settings = await this.getById('settings', 'user_settings');
      const webhookSecret = String(settings?.webhookSecret || '').trim();
      if (!webhookSecret) return;

      const res = await fetch('/api/ai/classify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${webhookSecret}`,
        },
        body: JSON.stringify({
          note: tx.note,
          type: tx.type,
          categories: categories
            .filter((c) => c.type === tx.type)
            .map((c) => ({ id: c.id, nameVi: c.nameVi, nameEn: c.nameEn })),
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.usedAi && data?.categoryId && data.categoryId !== tx.categoryId) {
        const latest = await this.getById('transactions', tx.id);
        if (latest && latest.classificationState === 'auto_local') {
          await this.put('transactions', {
            ...latest,
            categoryId: data.categoryId,
            classificationState: 'ai_refined',
          });
          this.notify({ type: 'ai_refined', txId: tx.id });
        }
      }
    } catch (_) {
      // silent background failure
    }
  }

  async updateTransactionCategory(txId, newCategoryId) {
    const tx = await this.getById('transactions', txId);
    if (!tx || tx.type === 'transfer') return null;

    const updated = await this.put('transactions', {
      ...tx,
      categoryId: newCategoryId,
      classificationState: 'user_confirmed',
    });

    const learnedRule = await this.upsertLearnedRule(tx.note, newCategoryId, tx.type);
    this.notify({ type: 'transaction_updated', transaction: updated, learnedRule });
    return { transaction: updated, learnedRule };
  }

  async updateTransaction(txId, patch = {}) {
    const tx = await this.getById('transactions', txId);
    if (!tx) return null;

    const cleanAmt = Math.round(Number(patch.amount ?? tx.amount) || 0);
    if (cleanAmt <= 0) throw new Error('Amount must be > 0');

    const [allWallets, rules, categories] = await Promise.all([
      this.getAll('wallets'),
      this.getAll('category_rules'),
      this.getAll('categories'),
    ]);

    const activeWallets = allWallets.filter((w) => !w.isArchived);
    const nextType =
      patch.type === 'income' || patch.type === 'expense' || patch.type === 'transfer'
        ? patch.type
        : tx.type;

    const candidateWalletId = patch.walletId ?? tx.walletId;
    const nextWalletId =
      candidateWalletId && allWallets.some((w) => w.id === candidateWalletId)
        ? candidateWalletId
        : activeWallets[0]?.id || tx.walletId;
    if (!nextWalletId) throw new Error('Wallet required');

    const nextNote = patch.note !== undefined ? String(patch.note).trim() : String(tx.note || '').trim();
    const nextOccurredAt = patch.occurredAt || tx.occurredAt || new Date().toISOString();

    let nextToWalletId = null;
    let nextCategoryId = null;

    if (nextType === 'transfer') {
      const candidateTo = patch.toWalletId !== undefined ? patch.toWalletId : tx.toWalletId;
      if (!candidateTo || candidateTo === nextWalletId || !allWallets.some((w) => w.id === candidateTo)) {
        throw new Error('Target wallet required for transfer');
      }
      nextToWalletId = candidateTo;
    } else {
      const candidateCatId = patch.categoryId !== undefined ? patch.categoryId : tx.categoryId;
      const validCat = categories.find((c) => c.id === candidateCatId && c.type === nextType);
      if (validCat) {
        nextCategoryId = validCat.id;
      } else {
        const cls = classifyTransactionInstant(nextNote, nextType, rules, categories);
        nextCategoryId =
          cls?.categoryId ||
          categories.find((c) => c.type === nextType)?.id ||
          null;
      }
    }

    const updated = await this.put('transactions', {
      ...tx,
      type: nextType,
      amount: cleanAmt,
      walletId: nextWalletId,
      toWalletId: nextType === 'transfer' ? nextToWalletId : null,
      categoryId: nextType === 'transfer' ? null : nextCategoryId,
      note: nextNote,
      occurredAt: nextOccurredAt,
      classificationState: nextType === 'transfer' ? 'none' : 'user_confirmed',
    });

    let learnedRule = null;
    if (
      nextType !== 'transfer' &&
      nextNote &&
      nextCategoryId &&
      (nextCategoryId !== tx.categoryId || nextType !== tx.type)
    ) {
      learnedRule = await this.upsertLearnedRule(nextNote, nextCategoryId, nextType);
    }

    this.notify({ type: 'transaction_updated', transaction: updated, learnedRule });
    return updated;
  }

  /**
   * Retroactively split an existing non-transfer transaction into multiple categorized items.
   * Sum of splitItems MUST strictly equal tx.amount so wallet balance remains unchanged.
   */
  async splitExistingTransaction(txId, splitItems = []) {
    const tx = await this.getById('transactions', txId);
    if (!tx || tx.type === 'transfer') return null;

    const totalAmount = Math.round(Number(tx.amount) || 0);
    if (totalAmount <= 0) throw new Error('Amount must be > 0');

    const categories = await this.getAll('categories');
    const compatibleCats = categories.filter((c) => c.type === tx.type);
    const defaultCatId =
      tx.categoryId && compatibleCats.some((c) => c.id === tx.categoryId)
        ? tx.categoryId
        : compatibleCats[0]?.id || null;

    const cleaned = [];
    for (const item of splitItems || []) {
      const amount = Math.round(Number(item?.amount) || 0);
      if (amount <= 0) continue;
      const validCat = compatibleCats.find((c) => c.id === item?.categoryId);
      cleaned.push({
        amount,
        note: String(item?.note ?? item?.label ?? '').trim(),
        rawLabel: String(item?.rawLabel ?? item?.label ?? item?.note ?? '').trim(),
        categoryId: validCat ? validCat.id : defaultCatId,
      });
    }

    if (cleaned.length === 0) {
      throw new Error('Split requires at least 1 item');
    }
    const splitSum = cleaned.reduce((acc, item) => acc + item.amount, 0);
    if (splitSum !== totalAmount) {
      throw new Error(`Split sum (${splitSum}) must equal transaction total (${totalAmount})`);
    }

    const splitGroupId = tx.splitGroupId || generateId('split');
    const parentAmount = Math.round(Number(tx.parentAmount || totalAmount) || totalAmount);
    const rawBankSms = tx.rawBankSms || tx.rawBody || tx.rawNote || '';
    const nowIso = new Date().toISOString();

    const createdTxs = [];
    for (let i = 0; i < cleaned.length; i++) {
      const item = cleaned[i];
      const nextTx = {
        id: generateId('tx'),
        type: tx.type,
        amount: item.amount,
        walletId: tx.walletId,
        toWalletId: null,
        categoryId: item.categoryId,
        note: item.note || String(tx.note || '').trim(),
        rawNote: tx.rawNote || '',
        rawBody: tx.rawBody || '',
        rawBankSms,
        splitGroupId,
        parentAmount,
        splitIndex: i + 1,
        splitTotal: cleaned.length,
        occurredAt: tx.occurredAt || nowIso,
        source: tx.source || 'manual',
        classificationState: 'user_confirmed',
        notificationRecordId: tx.notificationRecordId ?? null,
        dedupKey: tx.dedupKey ?? null,
        balanceAfter: tx.balanceAfter ?? null,
        createdAt: tx.createdAt || nowIso,
      };
      await this.put('transactions', nextTx);
      createdTxs.push(nextTx);

      if (item.categoryId && item.rawLabel) {
        await this.upsertLearnedRule(item.rawLabel, item.categoryId, tx.type);
      }
    }

    await this.remove('transactions', tx.id);

    if (tx.notificationRecordId) {
      const rec = await this.getById('notification_records', tx.notificationRecordId);
      if (rec) {
        await this.put('notification_records', {
          ...rec,
          approvedTransactionId: createdTxs[0].id,
          approvedTransactionIds: createdTxs.map((t) => t.id),
          splitGroupId,
        });
      }
    }

    this.notify({
      type: 'transaction_split',
      originalTxId: tx.id,
      transactions: createdTxs,
      splitGroupId,
    });
    return { splitGroupId, transactions: createdTxs };
  }

  async deleteTransaction(txId) {
    await this.remove('transactions', txId);
    this.notify({ type: 'transaction_deleted', txId });
  }

  async saveBudget({ id = null, monthKey = 'default', categoryId = null, limitAmount }) {
    const budgets = await this.getAll('budgets');
    const existing = budgets.find((b) => b.monthKey === monthKey && b.categoryId === categoryId);
    const budget = {
      id: id || existing?.id || generateId('budget'),
      monthKey,
      categoryId,
      limitAmount: Math.round(Number(limitAmount) || 0),
    };
    await this.put('budgets', budget);
    this.notify({ type: 'budgets' });
    return budget;
  }

  async deleteBudget(budgetId) {
    if (!budgetId) return false;
    await this.remove('budgets', budgetId);
    this.notify({ type: 'budgets' });
    return true;
  }

  async saveRecurringRule(rule) {
    const next = {
      id: rule.id || generateId('rec'),
      title: rule.title,
      type: rule.type || 'expense',
      amount: Math.round(Number(rule.amount) || 0),
      walletId: rule.walletId || 'wallet_bidv',
      categoryId: rule.categoryId || 'cat_bills',
      dayOfMonth: Math.min(Math.max(Math.round(Number(rule.dayOfMonth) || 1), 1), 31),
      autoPost: Boolean(rule.autoPost),
      lastPostedMonth: rule.lastPostedMonth || null,
      isActive: rule.isActive !== false,
    };
    await this.put('recurring_rules', next);
    this.notify({ type: 'recurring' });
    return next;
  }

  async toggleRecurringRuleActive(ruleId, isActive) {
    const rule = await this.getById('recurring_rules', ruleId);
    if (!rule) return null;
    const next = { ...rule, isActive: Boolean(isActive) };
    await this.put('recurring_rules', next);
    this.notify({ type: 'recurring' });
    return next;
  }

  async deleteRecurringRule(ruleId) {
    if (!ruleId) return false;
    await this.remove('recurring_rules', ruleId);
    this.notify({ type: 'recurring' });
    return true;
  }

  async postRecurringForMonth(ruleId, monthKey) {
    const rule = await this.getById('recurring_rules', ruleId);
    if (!rule) return null;
    const [yearStr, monthStr] = String(monthKey || '').split('-');
    const daysInMonth =
      yearStr && monthStr ? new Date(Number(yearStr), Number(monthStr), 0).getDate() || 28 : 28;
    const day = String(Math.min(Math.max(Number(rule.dayOfMonth) || 1, 1), daysInMonth)).padStart(2, '0');
    const occurredAt = `${monthKey}-${day}T09:00:00+07:00`;
    const tx = await this.addManualTransaction({
      type: rule.type,
      amount: rule.amount,
      walletId: rule.walletId,
      categoryId: rule.categoryId,
      note: rule.title,
      occurredAt,
      source: 'recurring',
    });
    await this.put('recurring_rules', { ...rule, lastPostedMonth: monthKey });
    this.notify({ type: 'recurring_posted', transaction: tx });
    return tx;
  }

  async addCategory({ type, nameVi, nameEn, icon = 'tag', color = '#64748B', excludeFromExpenseReport = false }) {
    const categories = await this.getAll('categories');
    const cat = {
      id: generateId('cat'),
      type,
      nameVi: nameVi.trim(),
      nameEn: (nameEn || nameVi).trim(),
      icon,
      color,
      sortOrder: categories.length + 1,
      isSystem: false,
      excludeFromExpenseReport: type === 'expense' ? Boolean(excludeFromExpenseReport) : false,
    };
    await this.put('categories', cat);
    this.notify({ type: 'categories' });
    return cat;
  }

  async updateCategory(categoryId, patch = {}) {
    const existing = await this.getById('categories', categoryId);
    if (!existing) return null;
    const next = {
      ...existing,
      ...(patch.nameVi !== undefined ? { nameVi: String(patch.nameVi).trim() || existing.nameVi } : {}),
      ...(patch.nameEn !== undefined ? { nameEn: String(patch.nameEn).trim() || existing.nameEn } : {}),
      ...(patch.icon !== undefined ? { icon: String(patch.icon) || existing.icon } : {}),
      ...(patch.color !== undefined ? { color: String(patch.color) || existing.color } : {}),
      ...(patch.excludeFromExpenseReport !== undefined
        ? { excludeFromExpenseReport: Boolean(patch.excludeFromExpenseReport) }
        : {}),
    };
    await this.put('categories', next);
    this.notify({ type: 'categories' });
    return next;
  }

  async clearOutboxItems(ids) {
    for (const id of ids) {
      await this.remove('sync_outbox', id, false);
    }
    this.notify({ type: 'sync' });
  }

  /**
   * Delete all transactions & notification alerts while retaining wallets, categories, rules, and settings.
   * Optionally resets wallet opening balances or preserves each wallet's current computed balance as its new openingBalance.
   */
  async clearHistory({ resetWalletBalances = true } = {}) {
    await this.init();
    const [wallets, transactions, notificationRecords, recurringRules, userSettings, outbox] =
      await Promise.all([
        this.getAll('wallets'),
        this.getAll('transactions'),
        this.getAll('notification_records'),
        this.getAll('recurring_rules'),
        this.getById('settings', 'user_settings'),
        this.getAll('sync_outbox'),
      ]);

    const summaryById = new Map(
      computeWalletSummaries(wallets, transactions, notificationRecords).map((w) => [w.id, w])
    );
    const cloudEnabled = Boolean(userSettings?.supabaseUrl && userSettings?.supabaseAnonKey);
    const nowIso = new Date().toISOString();

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(
        ['transactions', 'notification_records', 'wallets', 'recurring_rules', 'sync_outbox'],
        'readwrite'
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);

      tx.objectStore('transactions').clear();
      tx.objectStore('notification_records').clear();

      const wStore = tx.objectStore('wallets');
      const rStore = tx.objectStore('recurring_rules');
      const oStore = tx.objectStore('sync_outbox');

      for (const w of wallets) {
        const nextOpening = resetWalletBalances
          ? Math.round(Number(w.openingBalance) || 0)
          : Math.round(summaryById.get(w.id)?.approvedBalance ?? (Number(w.openingBalance) || 0));
        const nextWallet = {
          ...w,
          openingBalance: nextOpening,
          latestBankBalance: null,
          latestBankBalanceAt: null,
          updatedAt: nowIso,
        };
        wStore.put(nextWallet);
        if (cloudEnabled) {
          oStore.put({
            id: `wallets:${nextWallet.id}`,
            table: 'wallets',
            recordId: nextWallet.id,
            op: 'upsert',
            payload: nextWallet,
            createdAt: nowIso,
          });
        }
      }

      for (const rule of recurringRules) {
        if (rule.lastPostedMonth !== null) {
          const nextRule = { ...rule, lastPostedMonth: null, updatedAt: nowIso };
          rStore.put(nextRule);
          if (cloudEnabled) {
            oStore.put({
              id: `recurring_rules:${nextRule.id}`,
              table: 'recurring_rules',
              recordId: nextRule.id,
              op: 'upsert',
              payload: nextRule,
              createdAt: nowIso,
            });
          }
        }
      }

      for (const item of outbox) {
        if (item.table === 'transactions' || item.table === 'notification_records') {
          oStore.delete(item.id);
        }
      }

      if (cloudEnabled) {
        for (const item of transactions) {
          oStore.put({
            id: `transactions:${item.id}`,
            table: 'transactions',
            recordId: item.id,
            op: 'delete',
            payload: { id: item.id },
            createdAt: nowIso,
          });
        }
        for (const item of notificationRecords) {
          oStore.put({
            id: `notification_records:${item.id}`,
            table: 'notification_records',
            recordId: item.id,
            op: 'delete',
            payload: { id: item.id },
            createdAt: nowIso,
          });
        }
      }
    });

    this.notify({ type: 'history_cleared', resetWalletBalances });
    return {
      clearedTransactions: transactions.length,
      clearedNotifications: notificationRecords.length,
    };
  }

  /**
   * Erase all wallets, transactions, notification records, budgets, recurring rules, and custom categories/rules,
   * leaving clean system categories/rules/settings in an empty onboarding state.
   */
  async resetAllData() {
    await this.init();
    const nowIso = new Date().toISOString();

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE_NAMES, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);

      for (const storeName of STORE_NAMES) {
        tx.objectStore(storeName).clear();
      }

      const catStore = tx.objectStore('categories');
      for (const cat of DEFAULT_CATEGORIES) {
        catStore.put({ ...cat, updatedAt: cat.updatedAt || nowIso });
      }

      const ruleStore = tx.objectStore('category_rules');
      for (const rule of DEFAULT_CATEGORY_RULES) {
        ruleStore.put({ ...rule, updatedAt: rule.updatedAt || nowIso });
      }

      tx.objectStore('settings').put({
        ...DEFAULT_SETTINGS,
        id: 'user_settings',
        walletsMigratedV2: true,
        skipDefaultBudgetsSeed: true,
        updatedAt: nowIso,
      });
    });

    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem('learnedKeywords');
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const key = localStorage.key(i);
          if (key && key.startsWith('iet_')) {
            localStorage.removeItem(key);
          }
        }
      } catch (_) {
        // ignore storage errors
      }
    }

    this.notify({ type: 'data_reset' });
    return { ok: true };
  }

  /* --------------------------------------------------------------------------
   * Group Fund ("Quỹ nhóm") CRUD — Strictly Isolated from Personal Ledger
   * -------------------------------------------------------------------------- */

  async createGroup({ name, defaultContribution = 0, memberNames = [] } = {}) {
    await this.init();
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Group name is required');
    const cleanMembers = (Array.isArray(memberNames) ? memberNames : [])
      .map((m) => (typeof m === 'string' ? m.trim() : String(m?.name || '').trim()))
      .filter(Boolean)
      .map((mName, idx) => ({
        id: generateId('mem'),
        name: mName,
        isArchived: false,
        sortOrder: idx + 1,
      }));
    if (cleanMembers.length === 0) throw new Error('At least 1 member is required');

    const nowIso = new Date().toISOString();
    const group = {
      id: generateId('grp'),
      name: cleanName,
      defaultContribution: Math.max(0, Math.round(Number(defaultContribution) || 0)),
      members: cleanMembers,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await this._putDirect('groups', group, false);
    this.notify({ type: 'groups', groupId: group.id });
    return group;
  }

  async updateGroup(groupId, { name, defaultContribution, members } = {}) {
    await this.init();
    const existing = await this.getById('groups', groupId);
    if (!existing) return null;

    const cleanName = name !== undefined ? String(name || '').trim() : existing.name;
    if (!cleanName) throw new Error('Group name is required');
    const nextDefaultContrib =
      defaultContribution !== undefined
        ? Math.max(0, Math.round(Number(defaultContribution) || 0))
        : existing.defaultContribution || 0;

    let nextMembers = existing.members || [];
    if (Array.isArray(members)) {
      const allEntries = (await this.getAll('group_entries')).filter((e) => e.groupId === groupId);
      const referencedMemberIds = new Set();
      for (const entry of allEntries) {
        if (entry.kind === 'contribution' && entry.memberId) {
          referencedMemberIds.add(entry.memberId);
        } else if (entry.kind === 'expense' && Array.isArray(entry.allocations)) {
          for (const alloc of entry.allocations) {
            if (alloc?.memberId) referencedMemberIds.add(alloc.memberId);
          }
        }
      }

      const incomingIds = new Set();
      const keptMembers = [];
      let order = 1;
      for (const raw of members) {
        const mName = String(raw?.name || '').trim();
        if (!mName) continue;
        const mId = raw?.id && !String(raw.id).startsWith('tmp_') ? raw.id : generateId('mem');
        incomingIds.add(mId);
        keptMembers.push({
          id: mId,
          name: mName,
          isArchived: false,
          sortOrder: order++,
        });
      }
      if (keptMembers.length === 0) throw new Error('At least 1 active member is required');

      for (const oldMember of existing.members || []) {
        if (!incomingIds.has(oldMember.id) && referencedMemberIds.has(oldMember.id)) {
          keptMembers.push({
            ...oldMember,
            isArchived: true,
            sortOrder: order++,
          });
        }
      }
      nextMembers = keptMembers;
    }

    const updated = {
      ...existing,
      name: cleanName,
      defaultContribution: nextDefaultContrib,
      members: nextMembers,
      updatedAt: new Date().toISOString(),
    };
    await this._putDirect('groups', updated, false);
    this.notify({ type: 'groups', groupId });
    return updated;
  }

  async deleteGroup(groupId) {
    await this.init();
    const existing = await this.getById('groups', groupId);
    if (!existing) return false;
    const entriesToDelete = (await this.getAll('group_entries')).filter((e) => e.groupId === groupId);

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(['groups', 'group_entries'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      tx.objectStore('groups').delete(groupId);
      const entryStore = tx.objectStore('group_entries');
      for (const entry of entriesToDelete) {
        entryStore.delete(entry.id);
      }
    });

    this.notify({ type: 'groups', groupId, deleted: true });
    return true;
  }

  async addGroupContributions(groupId, items = []) {
    await this.init();
    const group = await this.getById('groups', groupId);
    if (!group) throw new Error('Group not found');
    const cleanItems = (Array.isArray(items) ? items : [])
      .map((item) => ({
        memberId: item?.memberId || '',
        amount: Math.round(Number(item?.amount) || 0),
        title: String(item?.title || '').trim(),
        occurredAt: item?.occurredAt || new Date().toISOString(),
      }))
      .filter((item) => item.memberId && item.amount > 0);
    if (cleanItems.length === 0) throw new Error('At least 1 valid contribution is required');

    const nowIso = new Date().toISOString();
    const batchId = cleanItems.length > 1 ? generateId('gbatch') : null;
    const created = cleanItems.map((item) => ({
      id: generateId('gent'),
      groupId,
      kind: 'contribution',
      batchId,
      memberId: item.memberId,
      amount: item.amount,
      title: item.title || 'Đóng quỹ nhóm',
      occurredAt: item.occurredAt,
      createdAt: nowIso,
      updatedAt: nowIso,
    }));

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(['groups', 'group_entries'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      const eStore = tx.objectStore('group_entries');
      for (const rec of created) eStore.put(rec);
      tx.objectStore('groups').put({ ...group, updatedAt: nowIso });
    });

    this.notify({ type: 'group_entries', groupId });
    return created;
  }

  async updateGroupContribution(entryId, { memberId, amount, title, occurredAt } = {}) {
    await this.init();
    const existing = await this.getById('group_entries', entryId);
    if (!existing || existing.kind !== 'contribution') return null;
    const nextAmount = amount !== undefined ? Math.round(Number(amount) || 0) : existing.amount;
    if (nextAmount <= 0) throw new Error('Amount must be greater than 0');

    const nowIso = new Date().toISOString();
    const updated = {
      ...existing,
      memberId: memberId || existing.memberId,
      amount: nextAmount,
      title: title !== undefined ? String(title || '').trim() || 'Đóng quỹ nhóm' : existing.title,
      occurredAt: occurredAt || existing.occurredAt,
      updatedAt: nowIso,
    };

    const group = await this.getById('groups', existing.groupId);
    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(['groups', 'group_entries'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      tx.objectStore('group_entries').put(updated);
      if (group) tx.objectStore('groups').put({ ...group, updatedAt: nowIso });
    });

    this.notify({ type: 'group_entries', groupId: existing.groupId });
    return updated;
  }

  async addGroupExpense(groupId, { title, amount, splitMode = 'equal', allocations = [], occurredAt } = {}) {
    await this.init();
    const group = await this.getById('groups', groupId);
    if (!group) throw new Error('Group not found');
    const cleanTotal = Math.round(Number(amount) || 0);
    if (cleanTotal <= 0) throw new Error('Expense amount must be greater than 0');

    const cleanAllocs = (Array.isArray(allocations) ? allocations : [])
      .map((a) => ({
        memberId: a?.memberId || '',
        amount: Math.max(0, Math.round(Number(a?.amount) || 0)),
        personalNote: String(a?.personalNote || '').trim(),
      }))
      .filter((a) => a.memberId);
    if (cleanAllocs.length === 0) throw new Error('Select at least 1 participant');
    const allocSum = cleanAllocs.reduce((acc, a) => acc + a.amount, 0);
    if (allocSum !== cleanTotal) {
      throw new Error(`Allocation sum (${allocSum}) must equal expense amount (${cleanTotal})`);
    }

    const nowIso = new Date().toISOString();
    const entry = {
      id: generateId('gent'),
      groupId,
      kind: 'expense',
      title: String(title || '').trim() || 'Chi tiêu nhóm',
      amount: cleanTotal,
      splitMode: splitMode === 'custom' ? 'custom' : 'equal',
      allocations: cleanAllocs,
      occurredAt: occurredAt || nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(['groups', 'group_entries'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      tx.objectStore('group_entries').put(entry);
      tx.objectStore('groups').put({ ...group, updatedAt: nowIso });
    });

    this.notify({ type: 'group_entries', groupId });
    return entry;
  }

  async updateGroupExpense(entryId, { title, amount, splitMode, allocations, occurredAt } = {}) {
    await this.init();
    const existing = await this.getById('group_entries', entryId);
    if (!existing || existing.kind !== 'expense') return null;

    const cleanTotal = amount !== undefined ? Math.round(Number(amount) || 0) : existing.amount;
    if (cleanTotal <= 0) throw new Error('Expense amount must be greater than 0');

    const rawAllocs = Array.isArray(allocations) ? allocations : existing.allocations;
    const cleanAllocs = (rawAllocs || [])
      .map((a) => ({
        memberId: a?.memberId || '',
        amount: Math.max(0, Math.round(Number(a?.amount) || 0)),
        personalNote: String(a?.personalNote || '').trim(),
      }))
      .filter((a) => a.memberId);
    if (cleanAllocs.length === 0) throw new Error('Select at least 1 participant');
    const allocSum = cleanAllocs.reduce((acc, a) => acc + a.amount, 0);
    if (allocSum !== cleanTotal) {
      throw new Error(`Allocation sum (${allocSum}) must equal expense amount (${cleanTotal})`);
    }

    const nowIso = new Date().toISOString();
    const updated = {
      ...existing,
      title: title !== undefined ? String(title || '').trim() || 'Chi tiêu nhóm' : existing.title,
      amount: cleanTotal,
      splitMode: (splitMode || existing.splitMode) === 'custom' ? 'custom' : 'equal',
      allocations: cleanAllocs,
      occurredAt: occurredAt || existing.occurredAt,
      updatedAt: nowIso,
    };

    const group = await this.getById('groups', existing.groupId);
    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(['groups', 'group_entries'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      tx.objectStore('group_entries').put(updated);
      if (group) tx.objectStore('groups').put({ ...group, updatedAt: nowIso });
    });

    this.notify({ type: 'group_entries', groupId: existing.groupId });
    return updated;
  }

  async deleteGroupEntry(entryId) {
    await this.init();
    const existing = await this.getById('group_entries', entryId);
    if (!existing) return false;
    const group = await this.getById('groups', existing.groupId);
    const nowIso = new Date().toISOString();

    await new Promise((resolve, reject) => {
      const tx = this.db.transaction(['groups', 'group_entries'], 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      tx.objectStore('group_entries').delete(entryId);
      if (group) tx.objectStore('groups').put({ ...group, updatedAt: nowIso });
    });

    this.notify({ type: 'group_entries', groupId: existing.groupId });
    return true;
  }
}

export const ledgerStore = new LocalLedgerStore();
