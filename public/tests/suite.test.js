import { formatVnd, parseVndShorthand, evaluateCalcExpression } from '../src/lib/format/vnd.js';
import {
  buildNotificationDedupFingerprint,
  deduplicatePendingRecords,
  extractDateYyyyMmDd,
  isDuplicateRecordMatch,
  parseBankNotification,
} from '../src/lib/parsers/bank-notifications.js';
import {
  canDefaultRecordToTransfer,
  detectSingleSidedTransfer,
  findPairedTransferRecord,
} from '../src/lib/parsers/transfer-matcher.js';
import {
  buildSplitTransactionsPayload,
  formatSplitItemNote,
  parseItemizedNote,
} from '../src/lib/parsers/itemized-note.js';
import { parseSmartText, parseSmartTextMulti } from '../src/lib/parsers/smart-text.js';
import {
  clearStoredGeminiApiKey,
  getStoredGeminiApiKey,
  parseSmartEntryWithGemini,
  setStoredGeminiApiKey,
} from '../src/services/geminiSmartEntry.js';
import { classifyTransactionInstant, buildLearnedRule } from '../src/lib/classifier/auto-classify.js';
import {
  buildDailyReminderSnapshot,
  buildMonthlyCalendarGrid,
  computeWalletSummaries,
  computeWalletMonthlyDetail,
  computeCashflowSummary,
  computeBudgetProgress,
  computeMonthOverMonth,
  computeSavingsAccumulationSummary,
} from '../src/lib/ledger/balances.js';
import { DEFAULT_CATEGORIES, DEFAULT_CATEGORY_RULES, DEFAULT_WALLETS } from '../src/lib/db/seed.js';
import { LocalLedgerStore } from '../src/lib/db/idb-store.js';
import { flushSupabaseOutbox, mapOutboxRecordToSupabase } from '../src/lib/db/sync-engine.js';
import { isAndroidApp, getAndroidStatus, consumeAndroidNotifications } from '../src/lib/native/android-bridge.js';
import { renderCategoryIcon, renderWalletIcon } from '../src/ui/entity-icons.js';
import { formatWalletTransferTitle } from '../src/ui/wallet-detail-sheet.js';
import {
  parseCurrencyValue,
  formatCurrencyInput,
  computeQuickAmountSuggestions,
  computeCaretPosition,
} from '../src/ui/currency-input.js';
import {
  cleanBankMemo,
  clearLearnedKeywords,
  detectNoteTransferIntent,
  getQuickNoteTags,
  learnCategorization,
  loadLearnedKeywords,
  smartCategorize,
} from '../src/utils/smartCategorizer.js';
import { computeNiceChartMax, renderDailyCashflowChart, resolveMtdCutoffDay } from '../src/ui/charts.js';
import {
  splitAmountEvenly,
  validateExpenseAllocations,
  computeGroupLedger,
  formatGroupSettlementText,
} from '../src/lib/ledger/group-fund.js';

const results = [];

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

function assertEqual(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error(`${msg || 'Mismatch'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, error: err?.message || String(err) });
  }
}

// 1. VND formatting & shorthands
await test('VND format & shorthands (35k, 1tr5, 1m5, 500n, arithmetic)', () => {
  assertEqual(formatVnd(600000, 'vi'), '600.000 ₫');
  assertEqual(formatVnd(600000, 'en'), '600,000 ₫');
  assertEqual(parseVndShorthand('35k'), 35000);
  assertEqual(parseVndShorthand('1tr5'), 1500000);
  assertEqual(parseVndShorthand('1m250'), 1250000);
  assertEqual(parseVndShorthand('500n'), 500000);
  assertEqual(evaluateCalcExpression('35000+15000'), 50000);
  assertEqual(evaluateCalcExpression('100000-25000×2'), 50000);
});

// 2. Exact BIDV message parser
await test('BIDV exact notification parsing & single-sided MoMo transfer hint', () => {
  const bidvSample =
    'TK 215xxx3578 tai BIDV -600,000VND vao 18:17 29/11/2026. So du:22,630VND. ND: MB-TKThe PSP2607511900000418_TA MINH DUC, tai MoMo. ND TA MINH DUC Chuyen tien -CT';
  const parsed = parseBankNotification({ app: 'BIDV SmartBanking', body: bidvSample });
  assert(parsed !== null, 'BIDV message should parse');
  assertEqual(parsed.provider, 'bidv');
  assertEqual(parsed.walletId, 'wallet_bidv');
  assertEqual(parsed.accountMask, '215xxx3578');
  assertEqual(parsed.direction, 'out');
  assertEqual(parsed.amount, 600000);
  assertEqual(parsed.balanceAfter, 22630);
  assertEqual(parsed.occurredAt, '2026-11-29T18:17:00+07:00');
  const missingWalletHint = detectSingleSidedTransfer({ ...parsed, rawBody: bidvSample }, [DEFAULT_WALLETS[0]]);
  assertEqual(missingWalletHint.isSuggestedTransfer, false);
  assertEqual(missingWalletHint.suggestedTargetWalletId, null);
  const hint = detectSingleSidedTransfer(
    { ...parsed, rawBody: bidvSample },
    [DEFAULT_WALLETS[0], DEFAULT_WALLETS[4]]
  );
  assertEqual(hint.isSuggestedTransfer, true);
  assertEqual(hint.suggestedTargetWalletId, 'wallet_momo');
});

// 3. VCB, Techcombank, Cake, MoMo, Viettel Money parsers
await test('VCB, Techcombank, Cake, MoMo, Viettel Money parsers', () => {
  const vcb = parseBankNotification({
    body: 'SD TK 0011xxx1234 -150,000VND luc 03-12-2026 12:30:15. SD: 5,420,000VND. Ref MBVCB.12345.An trua com tam',
  });
  assertEqual(vcb.provider, 'vcb');
  assertEqual(vcb.amount, 150000);
  assertEqual(vcb.balanceAfter, 5420000);

  const tcb = parseBankNotification({
    app: 'Techcombank',
    body: 'TK 1903xxx8899\nSo tien GD: -85,000 VND\nSo du: 12,300,000 VND\nNoi dung: Highlands Coffee',
  });
  assertEqual(tcb.provider, 'techcombank');
  assertEqual(tcb.amount, 85000);
  assertEqual(tcb.balanceAfter, 12300000);

  const cake = parseBankNotification({
    app: 'Cake',
    body: 'Tài khoản Cake 098xxx123 vừa thay đổi +45.200 đ lúc 09:00 01/12/2026. Số dư khả dụng: 3.495.200 đ. Nội dung: Tra lai thang 11',
  });
  assertEqual(cake.provider, 'cake');
  assertEqual(cake.direction, 'in');
  assertEqual(cake.amount, 45200);
  assertEqual(cake.balanceAfter, 3495200);

  const momo = parseBankNotification({
    app: 'MoMo',
    body: 'Nạp tiền thành công +600.000đ vào Ví MoMo từ BIDV lúc 18:17 29/11/2026. Số dư ví: 1.250.000đ.',
  });
  assertEqual(momo.provider, 'momo');
  assertEqual(momo.direction, 'in');
  assertEqual(momo.amount, 600000);
  assertEqual(momo.balanceAfter, 1250000);

  const viettel = parseBankNotification({
    app: 'Viettel Money',
    body: 'Viettel Money: TK 9704xxx -50,000 VND luc 14:10 03/12/2026. SD: 840,000 VND. ND: Nap dien thoai',
  });
  assertEqual(viettel.provider, 'viettel_money');
  assertEqual(viettel.amount, 50000);
  assertEqual(viettel.balanceAfter, 840000);
});

// 4. Two-sided transfer pairing (+-5 min)
await test('Two-sided BIDV -600k and MoMo +600k pairing', () => {
  const recA = {
    id: 'r1',
    walletId: 'wallet_bidv',
    direction: 'out',
    amount: 600000,
    occurredAt: '2026-11-29T18:17:00+07:00',
    status: 'pending',
    pairedRecordId: null,
  };
  const recB = {
    id: 'r2',
    walletId: 'wallet_momo',
    direction: 'in',
    amount: 600000,
    occurredAt: '2026-11-29T18:17:30+07:00',
    status: 'pending',
    pairedRecordId: null,
  };
  const match = findPairedTransferRecord(recB, [recA]);
  assertEqual(match?.id, 'r1');
});

// 5. Smart text & instant auto-classify + user-edit learning
await test('Smart text parsing, instant auto-classify & user_learned rule priority', () => {
  const smart = parseSmartText('cà phê 35k momo', DEFAULT_WALLETS);
  assertEqual(smart.amount, 35000);
  assertEqual(smart.walletId, 'wallet_momo');
  assertEqual(smart.type, 'expense');

  const cls1 = classifyTransactionInstant(smart.cleanNote, smart.type, DEFAULT_CATEGORY_RULES, DEFAULT_CATEGORIES);
  assertEqual(cls1.categoryId, 'cat_food');
  assertEqual(cls1.confidence, 'high');

  const learned = buildLearnedRule('highlands tang ban', 'cat_family', 'expense');
  const cls2 = classifyTransactionInstant('highlands tang ban', 'expense', [...DEFAULT_CATEGORY_RULES, learned], DEFAULT_CATEGORIES);
  assertEqual(cls2.categoryId, 'cat_family');
});

// 6. Pure ledger selectors: balance, So du discrepancy, budget 80%/100%, MoM
await test('Ledger invariants: transfers excluded from cashflow, budgets & MoM calculations', () => {
  const wallets = [{ id: 'w1', openingBalance: 1000000, latestBankBalance: 350000, sortOrder: 1 }];
  const txs = [
    { id: 't1', type: 'income', amount: 10000000, walletId: 'w1', occurredAt: '2026-12-01T09:00:00+07:00', categoryId: 'cat_salary' },
    { id: 't2', type: 'expense', amount: 4500000, walletId: 'w1', occurredAt: '2026-12-02T12:00:00+07:00', categoryId: 'cat_food' },
    { id: 't3', type: 'transfer', amount: 600000, walletId: 'w1', toWalletId: 'w2', occurredAt: '2026-12-02T18:00:00+07:00', categoryId: null },
    { id: 't4', type: 'expense', amount: 3000000, walletId: 'w1', occurredAt: '2026-11-02T12:00:00+07:00', categoryId: 'cat_food' },
  ];
  const pendingRecs = [{ id: 'n1', walletId: 'w1', status: 'pending', amount: 500000 }];

  const [ws] = computeWalletSummaries(wallets, txs, pendingRecs);
  // 1,000,000 + 10,000,000 - 4,500,000 - 600,000 - 3,000,000 = 2,900,000 (pendingRecs ignored!)
  assertEqual(ws.approvedBalance, 2900000);
  assertEqual(ws.bankDiscrepancy, 350000 - 2900000);
  assertEqual(ws.pendingCount, 1);

  const cf = computeCashflowSummary(txs, '2026-12');
  assertEqual(cf.income, 10000000);
  assertEqual(cf.expense, 4500000); // transfer excluded!

  const [b] = computeBudgetProgress([{ id: 'b1', monthKey: 'default', categoryId: 'cat_food', limitAmount: 5000000 }], txs, DEFAULT_CATEGORIES, '2026-12');
  assertEqual(b.pct, 90);
  assertEqual(b.status, 'warning');

  const mom = computeMonthOverMonth(txs, DEFAULT_CATEGORIES, '2026-12');
  assertEqual(mom.currentTotal, 4500000);
  assertEqual(mom.previousTotal, 3000000);
  assertEqual(mom.totalPctDelta, 50);
});

// 7. Full IndexedDB integration test: 0 initial wallets, explicit wallet creation & strict record-vs-entry approval
await test('IndexedDB workflow: starts with 0 wallets; notification NEVER enters ledger until approved; paired transfer creates 1 tx', async () => {
  const testDbName = `iet_test_db_${Date.now()}`;
  const store = new LocalLedgerStore(testDbName);
  await store.init();

  let snap = await store.getSnapshot();
  assertEqual(snap.wallets.length, 0, 'Fresh DB must start with 0 wallets');

  await store.addWallet({ name: 'BIDV', type: 'bank', openingBalance: 622630 });
  await store.addWallet({ name: 'MoMo', type: 'ewallet', openingBalance: 0 });

  // Ingest BIDV (-600k, So du 22,630) and MoMo (+600k)
  const r1 = await store.ingestRawNotification({
    app: 'BIDV SmartBanking',
    body: 'TK 215xxx3578 tai BIDV -600,000VND vao 18:17 29/11/2026. So du:22,630VND. ND: MB-TKThe PSP2607511900000418_TA MINH DUC, tai MoMo. ND TA MINH DUC Chuyen tien -CT',
  });
  const r2 = await store.ingestRawNotification({
    app: 'MoMo',
    body: 'Nạp tiền thành công +600.000đ vào Ví MoMo từ BIDV lúc 18:17 29/11/2026. Số dư ví: 1.250.000đ.',
  });

  assertEqual(r1.status, 'created');
  assertEqual(r2.status, 'created');
  assertEqual(r2.paired, true);

  snap = await store.getSnapshot();
  assertEqual(snap.transactions.length, 0, 'Pending notifications must NOT create ledger transactions');
  let [bidvSum] = computeWalletSummaries(snap.wallets, snap.transactions, snap.notificationRecords);
  assertEqual(bidvSum.approvedBalance, 622630);
  assertEqual(bidvSum.latestBankBalance, 22630);
  assertEqual(bidvSum.bankDiscrepancy, -600000);

  // Approve r1 -> creates 1 transfer transaction under original 29/11/2026 timestamp & marks both r1, r2 approved
  const tx = await store.approveNotificationRecord(r1.record.id);
  assertEqual(tx.type, 'transfer');
  assertEqual(tx.walletId, 'wallet_bidv');
  assertEqual(tx.toWalletId, 'wallet_momo');
  assertEqual(tx.occurredAt, '2026-11-29T18:17:00+07:00');

  snap = await store.getSnapshot();
  assertEqual(snap.transactions.length, 1);
  assertEqual(snap.notificationRecords.filter((r) => r.status === 'pending').length, 0);

  const summaries = computeWalletSummaries(snap.wallets, snap.transactions, snap.notificationRecords);
  bidvSum = summaries.find((w) => w.id === 'wallet_bidv');
  const momoSum = summaries.find((w) => w.id === 'wallet_momo');
  assertEqual(bidvSum.approvedBalance, 22630);
  assertEqual(bidvSum.bankDiscrepancy, 0);
  assertEqual(momoSum.approvedBalance, 600000);

  // Clean up test DB
  store.db?.close();
  indexedDB.deleteDatabase(testDbName);
});

// 8. Dynamic smart-text wallet matching ("tech", custom wallets, fallback) & legacy wallet migration
await test('Smart text matches "tech" to Techcombank, custom wallets, fallback & legacy wallet migration', async () => {
  const wallets = [
    { id: 'wallet_cash', name: 'Tiền mặt / Cash', slug: 'cash', isArchived: false },
    { id: 'wallet_tcb', name: 'Techcombank', slug: 'techcombank', isArchived: false },
  ];
  const techCanonical = parseSmartText('Ăn trưa 40k tech', wallets, 'wallet_cash');
  assertEqual(techCanonical.walletId, 'wallet_tcb');
  assertEqual(techCanonical.amount, 40000);
  assertEqual(techCanonical.cleanNote, 'Ăn trưa');

  const customWallets = [
    { id: 'w_cash_1', name: 'Tiền mặt', slug: 'tien_mat', isArchived: false },
    { id: 'w_tcb_custom', name: 'Techcombank', slug: 'techcombank', isArchived: false },
    { id: 'w_tpb_custom', name: 'TPBank', slug: 'tpbank', isArchived: false },
  ];
  const techCustom = parseSmartText('Ăn trưa 40k tech', customWallets, 'w_cash_1');
  assertEqual(techCustom.walletId, 'w_tcb_custom');
  assertEqual(techCustom.cleanNote, 'Ăn trưa');

  const tpCustom = parseSmartText('cà phê 35k tpbank', customWallets, 'w_cash_1');
  assertEqual(tpCustom.walletId, 'w_tpb_custom');
  assertEqual(tpCustom.amount, 35000);
  assertEqual(tpCustom.cleanNote, 'cà phê');

  const fallback = parseSmartText('bánh mì 20k', [customWallets[2]], 'non_existent_wallet');
  assertEqual(fallback.walletId, 'w_tpb_custom');
  assertEqual(fallback.amount, 20000);

  // Legacy migration test: unused 0-balance defaults removed, used/non-zero wallets preserved
  const migDbName = `iet_mig_db_${Date.now()}`;
  await new Promise((resolve, reject) => {
    const req = indexedDB.open(migDbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['wallets', 'categories', 'category_rules', 'notification_records', 'transactions', 'budgets', 'recurring_rules', 'settings', 'sync_outbox']) {
        if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['wallets', 'transactions', 'settings'], 'readwrite');
      for (const w of DEFAULT_WALLETS) {
        tx.objectStore('wallets').put(
          w.id === 'wallet_cash' ? { ...w, openingBalance: 50000 } : { ...w }
        );
      }
      tx.objectStore('transactions').put({
        id: 'tx_keep',
        type: 'expense',
        amount: 40000,
        walletId: 'wallet_tcb',
        occurredAt: '2026-12-01T12:00:00+07:00',
      });
      tx.objectStore('settings').put({ id: 'user_settings', language: 'vi', theme: 'dark' });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });

  const migStore = new LocalLedgerStore(migDbName);
  await migStore.init();
  const migSnap = await migStore.getSnapshot();
  const keptIds = migSnap.wallets.map((w) => w.id).sort();
  assertEqual(JSON.stringify(keptIds), JSON.stringify(['wallet_cash', 'wallet_tcb']));
  assertEqual(migSnap.settings.walletsMigratedV2, true);
  migStore.db?.close();
  indexedDB.deleteDatabase(migDbName);
});

// 9. Real Android VCB Digibank & BIDV SmartBanking push notifications + SWIFT transfer pairing
await test('Real VCB Digibank & BIDV SmartBanking push notifications parse & pair as transfer', async () => {
  const realVcb = parseBankNotification({
    app: 'VCB Digibank',
    title: 'Thông báo VCB',
    body: 'Số dư TK VCB 9973267521 +2,000 VND lúc 07-12-2026 10:02:22. Số dư 33,459 VND. Ref TA MINH DUC Chuyen tien#SP#020097048812071002222026ajkt261039.5389.73196.100222',
  });
  assert(realVcb !== null, 'Real VCB Digibank notification should parse');
  assertEqual(realVcb.provider, 'vcb');
  assertEqual(realVcb.walletId, 'wallet_vcb');
  assertEqual(realVcb.accountMask, '9973267521');
  assertEqual(realVcb.direction, 'in');
  assertEqual(realVcb.amount, 2000);
  assertEqual(realVcb.balanceAfter, 33459);
  assertEqual(realVcb.occurredAt, '2026-12-07T10:02:22+07:00');
  assertEqual(realVcb.cleanNote, 'TA MINH DUC Chuyen tien');

  const bidvBody = [
    'Thời gian giao dịch: 10:02 07/12/2026',
    'Tài khoản thanh toán: 2152863578',
    'Số tiền GD: -2,000 VND',
    'Số dư cuối: 20,630 VND',
    'Nội dung giao dịch: SMB-TkThe :9973267521, tai BFTVVNVX. TA MINH DUC Chuyen tien-020097048812071002222026ajkt261039',
    'Mã giao dịch: 8681boos-8EAN1NAfv',
  ].join('\n');

  const realBidv = parseBankNotification({
    app: 'SmartBanking',
    title: 'SmartBanking',
    body: bidvBody,
  });
  assert(realBidv !== null, 'Real BIDV SmartBanking notification should parse');
  assertEqual(realBidv.provider, 'bidv');
  assertEqual(realBidv.walletId, 'wallet_bidv');
  assertEqual(realBidv.accountMask, '2152863578');
  assertEqual(realBidv.direction, 'out');
  assertEqual(realBidv.amount, 2000);
  assertEqual(realBidv.balanceAfter, 20630);
  assertEqual(realBidv.occurredAt, '2026-12-07T10:02:00+07:00');

  const vcbWithMask = { ...DEFAULT_WALLETS[1], accountMask: '9973267521' };
  const singleHint = detectSingleSidedTransfer(
    { ...realBidv, rawBody: bidvBody },
    [DEFAULT_WALLETS[0], vcbWithMask]
  );
  assertEqual(singleHint.isSuggestedTransfer, true);
  assertEqual(singleHint.suggestedTargetWalletId, 'wallet_vcb');

  const pairDbName = `iet_pair_real_${Date.now()}`;
  const store = new LocalLedgerStore(pairDbName);
  await store.init();
  const r1 = await store.ingestRawNotification({ app: 'SmartBanking', body: bidvBody });
  const r2 = await store.ingestRawNotification({
    app: 'VCB Digibank',
    title: 'Thông báo VCB',
    body: 'Số dư TK VCB 9973267521 +2,000 VND lúc 07-12-2026 10:02:22. Số dư 33,459 VND. Ref TA MINH DUC Chuyen tien#SP#020097048812071002222026ajkt261039.5389.73196.100222',
  });
  assertEqual(r1.status, 'created');
  assertEqual(r2.status, 'created');
  assertEqual(r2.paired, true);
  assertEqual(r2.record.suggestedTargetWalletId, 'wallet_bidv');
  store.db?.close();
  indexedDB.deleteDatabase(pairDbName);
});

// 10. Native Android bridge detection, status parsing & on-device notification queue drain
await test('Native AndroidLedgerBridge drains BIDV & VCB notifications into paired pending transfer', async () => {
  const prevBridge = globalThis.window?.AndroidLedgerBridge;
  try {
    const queued = [
      {
        id: 'and_bidv_1',
        app: 'SmartBanking',
        title: 'SmartBanking',
        body: [
          'Thời gian giao dịch: 10:37 07/12/2026',
          'Tài khoản thanh toán: 2152863578',
          'Số tiền GD: -2,000 VND',
          'Số dư cuối: 18,630 VND',
          'Nội dung giao dịch: SMB-TkThe :9973267521, tai BFTVVNVX. TA MINH DUC Chuyen tien-020097048812071037132026l2bt404503',
          'Mã giao dịch: 8681HTJe-8EAPIqzrU',
        ].join('\n'),
      },
      {
        id: 'and_vcb_1',
        app: 'VCB Digibank',
        title: 'Thông báo VCB',
        body: 'Số dư TK VCB 9973267521 +2,000 VND lúc 07-12-2026 10:37:13. Số dư 35,459 VND. Ref TA MINH DUC Chuyen tien#SP#020097048812071037132026l2bt404503.5389.87920.103713',
      },
    ];
    let drainedOnce = false;
    window.AndroidLedgerBridge = {
      getStatus: () =>
        JSON.stringify({
          notificationAccessGranted: true,
          postNotificationsGranted: true,
          batteryOptimizationIgnored: true,
          pendingCount: drainedOnce ? 0 : queued.length,
          appVersion: '1.0.0',
        }),
      consumePendingNotifications: () => {
        if (drainedOnce) return '[]';
        drainedOnce = true;
        return JSON.stringify(queued);
      },
    };

    assertEqual(isAndroidApp(), true);
    const st = getAndroidStatus();
    assertEqual(st.isAndroid, true);
    assertEqual(st.notificationAccessGranted, true);
    assertEqual(st.pendingCount, 2);

    const items = consumeAndroidNotifications();
    assertEqual(items.length, 2);
    assertEqual(consumeAndroidNotifications().length, 0);

    const dbName = `iet_android_bridge_${Date.now()}`;
    const store = new LocalLedgerStore(dbName);
    await store.init();
    const res1 = await store.ingestRawNotification({
      app: items[0].app,
      title: items[0].title,
      body: items[0].body,
      serverId: items[0].id,
    });
    const res2 = await store.ingestRawNotification({
      app: items[1].app,
      title: items[1].title,
      body: items[1].body,
      serverId: items[1].id,
    });
    assertEqual(res1.status, 'created');
    assertEqual(res2.status, 'created');
    assertEqual(res2.paired, true);
    assertEqual(res2.record.suggestedTargetWalletId, 'wallet_bidv');
    assertEqual(res1.record.balanceAfter, 18630);
    assertEqual(res2.record.balanceAfter, 35459);

    store.db?.close();
    indexedDB.deleteDatabase(dbName);
  } finally {
    if (prevBridge === undefined) {
      delete window.AndroidLedgerBridge;
    } else {
      window.AndroidLedgerBridge = prevBridge;
    }
  }
});

// 11. Monthly Cashflow Calendar grid, branded wallet/category icons, hideBalances & custom category/wallet icons
await test('Monthly Calendar grid (T2..CN), branded wallet/category icons & custom icon/privacy persistence', async () => {
  const txs = [
    { id: 'c1', type: 'income', amount: 15000000, walletId: 'wallet_bidv', occurredAt: '2026-12-01T09:00:00+07:00', categoryId: 'cat_salary' },
    { id: 'c2', type: 'expense', amount: 120000, walletId: 'wallet_cake', occurredAt: '2026-12-06T12:15:00+07:00', categoryId: 'cat_food' },
    { id: 'c3', type: 'transfer', amount: 500000, walletId: 'wallet_bidv', toWalletId: 'wallet_cake', occurredAt: '2026-12-06T14:00:00+07:00', categoryId: null },
  ];
  const cal = buildMonthlyCalendarGrid('2026-12', txs);
  assertEqual(cal.leadingBlanks, 1, 'Dec 1, 2026 is Tuesday -> 1 leading blank in Mon-Sun grid');
  assertEqual(cal.daysInMonth, 31);
  assertEqual(cal.totalIncome, 15000000);
  assertEqual(cal.totalExpense, 120000);
  assertEqual(cal.days[0].income, 15000000);
  assertEqual(cal.days[5].expense, 120000);
  assertEqual(cal.days[5].txCount, 2, 'Day 6 should retain transfer in cell transactions list');

  const bidvSvg = renderWalletIcon({ id: 'wallet_bidv', name: 'BIDV', type: 'bank' }, 44);
  const cakeSvg = renderWalletIcon({ id: 'wallet_cake', name: 'Cake by VPBank', type: 'bank' }, 44);
  const customSvg = renderWalletIcon({ name: 'Quỹ du lịch', type: 'savings', icon: 'plane', color: '#10B981' }, 44);
  const catSvg = renderCategoryIcon({ icon: 'coffee', color: '#F97316' }, 32);
  assert(bidvSvg.includes('data-brand="bidv"') && bidvSvg.includes('BIDV'), 'BIDV branded badge renders');
  assert(cakeSvg.includes('data-brand="cake"') && cakeSvg.includes('CAKE'), 'CAKE branded badge renders');
  assert(customSvg.includes('is-generic') && customSvg.includes('<svg'), 'Custom wallet icon renders');
  assert(catSvg.includes('#F97316') && catSvg.includes('<svg'), 'Category badge icon renders');

  const dbName = `iet_icons_cal_${Date.now()}`;
  const store = new LocalLedgerStore(dbName);
  await store.init();
  const customWallet = await store.addWallet({ name: 'Quỹ riêng', type: 'investment', icon: 'gem', openingBalance: 1000000 });
  assertEqual(customWallet.icon, 'gem');
  await store.updateSettings({ hideBalances: true });
  const createdCat = await store.addCategory({ type: 'expense', nameVi: 'Thú cưng', nameEn: 'Pets', icon: 'paw', color: '#EC4899' });
  await store.updateCategory(createdCat.id, { icon: 'heart', color: '#EF4444' });

  const snap = await store.getSnapshot();
  assertEqual(snap.settings.hideBalances, true);
  const savedWallet = snap.wallets.find((w) => w.id === customWallet.id);
  const savedCat = snap.categories.find((c) => c.id === createdCat.id);
  assertEqual(savedWallet?.icon, 'gem');
  assertEqual(savedCat?.icon, 'heart');
  assertEqual(savedCat?.color, '#EF4444');

  store.db?.close();
  indexedDB.deleteDatabase(dbName);
});

// 12. Banking CurrencyInput parsing, formatting, caret preservation, and quick suggestions
await test('CurrencyInput exact parsing, vi-VN formatting, allowNegative & quick suggestions', () => {
  assertEqual(parseCurrencyValue('17218723'), 17218723);
  assertEqual(parseCurrencyValue('17.218.723'), 17218723);
  assertEqual(parseCurrencyValue('17,218,723 VND'), 17218723);
  assertEqual(parseCurrencyValue('1'), 1);
  assertEqual(formatCurrencyInput('17218723'), '17.218.723');
  assertEqual(formatCurrencyInput('17,218,723 VND'), '17.218.723');
  assertEqual(formatCurrencyInput('-250000', { allowNegative: true }), '-250.000');
  assertEqual(parseCurrencyValue('-250.000 đ', { allowNegative: true }), -250000);
  assertEqual(parseCurrencyValue('-250.000 đ', { allowNegative: false }), 250000);

  // Mid-string caret preservation when inserting a digit
  const caret = computeCaretPosition('1721.872', 3, '172.187', false);
  assertEqual(caret, 3);

  const sugg = computeQuickAmountSuggestions('172');
  assertEqual(sugg.length, 3);
  assertEqual(sugg[0].value, 172000);
  assertEqual(sugg[0].label, '172.000');
  assertEqual(sugg[1].label, '1.720.000');
  assertEqual(sugg[2].label, '17.200.000');
  assertEqual(computeQuickAmountSuggestions('17218').length, 0);
});

// 13. Data Management: clearHistory (both toggle modes) and resetAllData persistence
await test('LocalLedgerStore.clearHistory & resetAllData persistence semantics', async () => {
  const dbName = `iet_data_mgmt_${Date.now()}`;
  const store = new LocalLedgerStore(dbName);
  await store.init();
  await store.updateSettings({ language: 'en', theme: 'light' });
  const w = await store.addWallet({ name: 'Test BIDV', type: 'bank', openingBalance: 1000000 });
  await store.addManualTransaction({ type: 'expense', amount: 250000, walletId: w.id, note: 'Test expense' });
  await store.ingestRawNotification({
    app: 'BIDV',
    body: 'TK 215xxx3578 tai BIDV -100,000VND vao 18:17 29/11/2026. So du:500,000VND. ND: Cafe',
  });

  // 1) clearHistory keeping current balance as new openingBalance (toggle OFF)
  await store.clearHistory({ resetWalletBalances: false });
  let snap = await store.getSnapshot();
  assertEqual(snap.transactions.length, 0, 'Transactions should be empty after clearHistory');
  assertEqual(snap.notificationRecords.length, 0, 'Notifications should be empty after clearHistory');
  const wAfterKeep = snap.wallets.find((item) => item.id === w.id);
  assertEqual(wAfterKeep.openingBalance, 750000, 'Current balance preserved as openingBalance when toggle OFF');
  assertEqual(wAfterKeep.latestBankBalance, null, 'Bank balance snapshot cleared');
  assertEqual(snap.settings.language, 'en', 'Language setting preserved');

  // 2) clearHistory resetting to stored openingBalance (toggle ON)
  await store.addManualTransaction({ type: 'expense', amount: 150000, walletId: w.id, note: 'Second expense' });
  await store.clearHistory({ resetWalletBalances: true });
  snap = await store.getSnapshot();
  assertEqual(snap.transactions.length, 0);
  const wAfterResetBal = snap.wallets.find((item) => item.id === w.id);
  assertEqual(wAfterResetBal.openingBalance, 750000, 'Opening balance retained when toggle ON');

  // 3) resetAllData wipes wallets, transactions, budgets, settings and stays clean across reload
  await store.resetAllData();
  snap = await store.getSnapshot();
  assertEqual(snap.wallets.length, 0, 'Wallets cleared after resetAllData');
  assertEqual(snap.transactions.length, 0);
  assertEqual(snap.notificationRecords.length, 0);
  assertEqual(snap.budgets.length, 0, 'Budgets cleared after resetAllData');
  assert(snap.categories.length > 0, 'System categories preserved');
  assertEqual(snap.settings.theme, 'dark', 'Settings reverted to DEFAULT_SETTINGS');

  // Simulate page reload re-init
  const reloadedStore = new LocalLedgerStore(dbName);
  await reloadedStore.init();
  const reloadedSnap = await reloadedStore.getSnapshot();
  assertEqual(reloadedSnap.wallets.length, 0, 'Wallets remain empty across reload');
  assertEqual(reloadedSnap.budgets.length, 0, 'Budgets remain empty across reload (skipDefaultBudgetsSeed)');

  store.db?.close();
  reloadedStore.db?.close();
  indexedDB.deleteDatabase(dbName);
});

// 14. Smart Auto-Category, Vietnamese normalization, Quick Tags & Auto-Learn
await test('smartCategorizer matches VN diacritics, learns merchants, cleans SMS, and builds quick tags', () => {
  clearLearnedKeywords();

  assertEqual(
    cleanBankMemo('Số dư cuối: 17,193,723 VND Nội dung giao dịch: SMB-TkThe :0398576073, tai MSCBVNVX. TA MINH DUC Chuyen tien'),
    'MSCBVNVX. TA MINH DUC Chuyen tien'
  );

  // Expense & income diacritic-insensitive matches + "be" boundary check against "benh vien"
  assertEqual(smartCategorize({ note: 'ăn tối', type: 'expense', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_food');
  assertEqual(smartCategorize({ note: 'an toi com tam', type: 'expense', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_food');
  assertEqual(smartCategorize({ note: 'đổ xăng', type: 'expense', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_transport');
  assertEqual(smartCategorize({ note: 'mua đồ shopee', type: 'expense', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_shopping');
  assertEqual(smartCategorize({ note: 'đóng tiền nước tháng 12', type: 'expense', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_bills');
  assertEqual(smartCategorize({ note: 'wifi viettel', type: 'expense', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_bills');
  assertEqual(smartCategorize({ note: 'khám bệnh viện', type: 'expense', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_health');
  assertEqual(smartCategorize({ note: 'chơi bi a', type: 'expense', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_entertainment');
  assertEqual(smartCategorize({ note: 'biếu mẹ', type: 'expense', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_family');
  assertEqual(smartCategorize({ note: 'lương tháng 12', type: 'income', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_salary');
  assertEqual(smartCategorize({ note: 'hoàn tiền thẻ', type: 'income', categories: DEFAULT_CATEGORIES }).categoryId, 'cat_interest');

  // Auto-learn note & real merchant counterparty into localStorage (sender boilerplate must NOT learn)
  learnCategorization({
    note: 'Cắt tóc',
    rawText: 'SMB-TkThe :0398576073, tai BARBER SHOP 30SHINE',
    categoryId: 'cat_entertainment',
    type: 'expense',
  });
  const learnedMap = loadLearnedKeywords();
  assert(Boolean(learnedMap['expense:cat toc']), 'Note should be persisted to learnedKeywords');
  assertEqual(
    smartCategorize({
      note: '',
      rawText: 'Nội dung giao dịch: SMB-TkThe :0398576073, tai BARBER SHOP 30SHINE',
      type: 'expense',
      categories: DEFAULT_CATEGORIES,
    }).categoryId,
    'cat_entertainment',
    'Second SMS from learned merchant should auto-categorize'
  );

  // Generic sender transfer boilerplate must NOT learn a bogus merchant key
  learnCategorization({
    note: 'Ăn trưa',
    rawText: 'VBAAVNVX. TA MINH DUC Chuyen tien',
    categoryId: 'cat_food',
    type: 'expense',
  });
  const afterSenderMap = loadLearnedKeywords();
  assert(!afterSenderMap['expense:merchant:ta minh duc'], 'Sender boilerplate must not create merchant rule');

  const tags = getQuickNoteTags({
    type: 'expense',
    occurredAt: '2026-12-07T19:45:00+07:00',
    transactions: [
      { type: 'expense', note: 'Trà đá' },
      { type: 'expense', note: 'Trà đá' },
      { type: 'expense', note: 'Số dư cuối: 17,193,723 VND Nội dung' },
    ],
    lang: 'vi',
  });
  assert(tags.includes('Ăn tối') && tags.includes('Trà đá'), 'Quick tags should include time-of-day and frequent clean note');
  assert(!tags.some((tag) => tag.includes('17,193,723')), 'Quick tags must ignore bank boilerplate notes');

  clearLearnedKeywords();
});

// 15. Bank notification rawNote/rawBody preservation & budget/recurring CRUD helpers
await test('IDB preserves rawNote/rawBody on approval and supports budget/recurring edit & delete', async () => {
  const dbName = `iet_plan_review_${Date.now()}`;
  const store = new LocalLedgerStore(dbName);
  await store.init();
  await store.addWallet({ id: 'wallet_bidv', name: 'BIDV', type: 'bank', openingBalance: 17218723 });

  const rawSms =
    'Tài khoản thanh toán: 2152863578\nSố tiền GD: -25,000 VND\nSố dư cuối: 17,193,723 VND\nNội dung giao dịch: SMB-TkThe :0398576073, tai MSCBVNVX. TA MINH DUC Chuyen tien';
  const ing = await store.ingestRawNotification({ app: 'BIDV', body: rawSms });
  assertEqual(ing.status, 'created');
  const approvedTx = await store.approveNotificationRecord(ing.record.id, {
    asTransfer: false,
    categoryId: 'cat_food',
    note: 'ăn tối',
  });
  assertEqual(approvedTx.note, 'ăn tối');
  assertEqual(approvedTx.categoryId, 'cat_food');
  assertEqual(approvedTx.rawBody, rawSms);
  assert(approvedTx.rawNote.includes('TA MINH DUC'), 'rawNote should retain bank SMS memo');

  const budget = await store.saveBudget({ monthKey: 'default', categoryId: 'cat_food', limitAmount: 4000000 });
  const rule = await store.saveRecurringRule({ title: 'Tiền trọ', amount: 3500000, walletId: 'wallet_bidv', dayOfMonth: 31 });
  assertEqual(rule.dayOfMonth, 31);
  await store.toggleRecurringRuleActive(rule.id, false);
  let snap = await store.getSnapshot();
  assertEqual(snap.recurringRules.find((r) => r.id === rule.id)?.isActive, false);

  await store.deleteBudget(budget.id);
  await store.deleteRecurringRule(rule.id);
  snap = await store.getSnapshot();
  assert(!snap.budgets.some((b) => b.id === budget.id), 'Budget should be deleted');
  assert(!snap.recurringRules.some((r) => r.id === rule.id), 'Recurring rule should be deleted');

  store.db?.close();
  indexedDB.deleteDatabase(dbName);
});

// 16. Chart auto-scaling (computeNiceChartMax) and Month-to-Date pace cutoff (resolveMtdCutoffDay)
await test('Charts compute nice 1.25x Y-axis max and MTD cutoff stops current month at today', () => {
  assertEqual(computeNiceChartMax(0), 50000);
  assertEqual(computeNiceChartMax(25000), 40000);
  assertEqual(computeNiceChartMax(45000), 60000);
  assertEqual(computeNiceChartMax(150000), 200000);
  assertEqual(computeNiceChartMax(70000), 100000);
  assertEqual(computeNiceChartMax(1200000), 1500000);

  const sampleDayMap = new Map([[7, { day: 7, income: 0, expense: 25000 }]]);
  const chartHtml = renderDailyCashflowChart(sampleDayMap, 'vi', { daysInMonth: 31 });
  assert(chartHtml.includes('data-max-val="40000"'), 'Daily 25k chart must auto-scale Y max to 40000');

  const refDate = new Date(2026, 11, 8, 9, 0, 0);
  const paceSample = Array.from({ length: 31 }, (_, i) => ({
    day: i + 1,
    currentCum: i + 1 >= 7 ? 25000 : 0,
    previousCum: 0,
  }));

  assertEqual(resolveMtdCutoffDay('2026-12', paceSample, refDate), 8);
  assertEqual(resolveMtdCutoffDay('2026-11', paceSample, refDate), 30);
  assertEqual(resolveMtdCutoffDay('2027-01', paceSample, refDate), 0);
});

// 17. Deterministic dedupKey fingerprint & multi-channel / 5-min fallback matching
await test('Deterministic dedupKey fingerprint (primary postBalance, repeat purchase allowed, 5-min fallback, +07:00 date)', () => {
  const bidvOtt = {
    app: 'BIDV SmartBanking',
    title: 'SmartBanking',
    body: `Thời gian giao dịch: 08:30 08/12/2026
Tài khoản thanh toán: 2152863578
Số tiền GD: -40,000 VND
Số dư cuối: 17,153,723 VND
Nội dung giao dịch: SMB-TkThe :9973267521, tai BFTVVNVX. Tạ Minh Đức chuyển khoản nhà!`,
  };
  const bidvSms = {
    app: 'Messages',
    title: 'BIDV',
    body: 'TK 215xxx3578 tai BIDV -40,000VND vao 08:30 08/12/2026. So du: 17,153,723VND. ND: Ta Minh Duc chuyen khoan nha',
  };
  const pOtt = parseBankNotification(bidvOtt);
  const pSms = parseBankNotification(bidvSms);
  assert(pOtt && pSms, 'Both BIDV variants should parse');
  assertEqual(pOtt.dedupKey, 'bidv|2152863578|-40000|17153723|2026-12-08');
  assert(isDuplicateRecordMatch(pOtt, pSms), 'Same BIDV alert via OTT & SMS must match');

  const secondPurchase = parseBankNotification({
    app: 'BIDV SmartBanking',
    body: `Thời gian giao dịch: 08:31 08/12/2026
Tài khoản thanh toán: 2152863578
Số tiền GD: -40,000 VND
Số dư cuối: 17,113,723 VND
Nội dung giao dịch: SMB-TkThe :9973267521, tai BFTVVNVX. Ta Minh Duc chuyen khoan nha`,
  });
  assert(!isDuplicateRecordMatch(pOtt, secondPurchase), 'Repeat purchase with different postBalance must be allowed');

  const noBal1 = parseBankNotification({
    app: 'MoMo',
    body: 'Bạn đã thanh toán -35.000đ cho Highlands Coffee',
    receivedAt: '2026-12-08T01:30:00.000Z',
  });
  const noBal2Min = parseBankNotification({
    app: 'MoMo',
    body: 'Bạn đã thanh toán -35.000đ cho Highlands Coffee!',
    receivedAt: '2026-12-08T01:32:00.000Z',
  });
  const noBal6Min = parseBankNotification({
    app: 'MoMo',
    body: 'Bạn đã thanh toán -35.000đ cho Highlands Coffee',
    receivedAt: '2026-12-08T01:36:00.000Z',
  });
  const fpNoBal1 = buildNotificationDedupFingerprint(noBal1);
  assertEqual(fpNoBal1.hasPostBalance, false);
  assert(isDuplicateRecordMatch(noBal1, noBal2Min), 'Missing postBalance within 5 min must dedup');
  assert(!isDuplicateRecordMatch(noBal1, noBal6Min), 'Missing postBalance outside 5 min must be allowed');

  assertEqual(extractDateYyyyMmDd('2026-12-08T00:30:00+07:00'), '2026-12-08');
  assertEqual(extractDateYyyyMmDd('2026-12-07T17:30:00.000Z'), '2026-12-08');
});

// 18. LocalLedgerStore multi-layer dedup (concurrent race, handled non-resurrection, init cleanup)
await test('LocalLedgerStore multi-layer dedup (concurrent race, approved/dismissed non-resurrection, init cleanup)', async () => {
  const dbName = `iet_test_dedup_${Date.now()}`;
  const store = new LocalLedgerStore(dbName);
  await store.init();
  await store.addWallet({ presetId: 'wallet_bidv', name: 'BIDV', type: 'bank', openingBalance: 17193723 });

  const bidvOtt = {
    app: 'BIDV SmartBanking',
    title: 'SmartBanking',
    body: `Thời gian giao dịch: 08:30 08/12/2026
Tài khoản thanh toán: 2152863578
Số tiền GD: -40,000 VND
Số dư cuối: 17,153,723 VND
Nội dung giao dịch: Ta Minh Duc chuyen khoan nha`,
  };
  const bidvSms = {
    app: 'Messages',
    title: 'BIDV',
    body: 'TK 215xxx3578 tai BIDV -40,000VND vao 08:30 08/12/2026. So du: 17,153,723VND. ND: Ta Minh Duc chuyen khoan nha',
  };

  // Concurrent ingestion race
  const [resA, resB] = await Promise.all([
    store.ingestRawNotification(bidvOtt),
    store.ingestRawNotification(bidvOtt),
  ]);
  assertEqual(resA.status, 'created');
  assertEqual(resB.status, 'duplicate');
  let snap = await store.getSnapshot();
  assertEqual(snap.notificationRecords.filter((r) => r.status === 'pending').length, 1);

  // Approve, then re-ingest via SMS variant -> must NOT resurrect
  await store.approveNotificationRecord(resA.record.id, { categoryId: 'cat_food', note: 'ăn sáng' });
  const afterApproveSms = await store.ingestRawNotification(bidvSms);
  assertEqual(afterApproveSms.status, 'duplicate');
  snap = await store.getSnapshot();
  assertEqual(snap.notificationRecords.filter((r) => r.status === 'pending').length, 0);

  // Genuine second purchase (-40,000, balance 17,113,723), dismiss, then retry -> must NOT resurrect
  const secondBidv = {
    app: 'BIDV SmartBanking',
    body: `Thời gian giao dịch: 08:35 08/12/2026
Tài khoản thanh toán: 2152863578
Số tiền GD: -40,000 VND
Số dư cuối: 17,113,723 VND
Nội dung giao dịch: Cafe sang`,
  };
  const res2 = await store.ingestRawNotification(secondBidv);
  assertEqual(res2.status, 'created');
  await store.ignoreNotificationRecord(res2.record.id);
  const retryIgnored = await store.ingestRawNotification(secondBidv);
  assertEqual(retryIgnored.status, 'duplicate');

  // Inject pre-existing legacy duplicate pending records WITHOUT dedupKey into IDB and test init cleanup
  const legacyEarliest = {
    id: 'nrec_legacy_1',
    provider: 'bidv',
    walletId: 'wallet_bidv',
    accountMask: '2152863578',
    direction: 'out',
    amount: 25000,
    balanceAfter: 17088723,
    occurredAt: '2026-12-08T19:45:00.000+07:00',
    rawNote: 'Tra sua',
    cleanNote: 'Tra sua',
    dedupeHash: 'legacy_hash_1',
    status: 'pending',
    createdAt: '2026-12-08T12:45:01.000Z',
  };
  const legacyTwin = {
    id: 'nrec_legacy_2',
    provider: 'bidv',
    walletId: 'wallet_bidv',
    accountMask: '215xxx3578',
    direction: 'out',
    amount: 25000,
    balanceAfter: 17088723,
    occurredAt: '2026-12-08T19:45:02.050+07:00',
    rawNote: 'Tra sua',
    cleanNote: 'Tra sua',
    dedupeHash: 'legacy_hash_2',
    status: 'pending',
    createdAt: '2026-12-08T12:45:02.050Z',
  };

  assertEqual(deduplicatePendingRecords([legacyTwin, legacyEarliest]).length, 1);
  assertEqual(deduplicatePendingRecords([legacyTwin, legacyEarliest])[0].id, 'nrec_legacy_1');

  await new Promise((resolve, reject) => {
    const tx = store.db.transaction('notification_records', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.objectStore('notification_records').put(legacyEarliest);
    tx.objectStore('notification_records').put(legacyTwin);
  });
  store.db?.close();

  const freshStore = new LocalLedgerStore(dbName);
  await freshStore.init();
  snap = await freshStore.getSnapshot();
  const remainingPending = snap.notificationRecords.filter((r) => r.status === 'pending');
  assertEqual(remainingPending.length, 1);
  assertEqual(remainingPending[0].id, 'nrec_legacy_1');
  assertEqual(remainingPending[0].dedupKey, 'bidv|2152863578|-25000|17088723|2026-12-08');

  freshStore.db?.close();
  indexedDB.deleteDatabase(dbName);
});

// 19. Supabase outbox snake_case schema mapper & permanent 4xx vs retryable 5xx handling
await test('Supabase outbox snake_case mapper, user_id omission/inclusion, and 4xx poison-item drop', async () => {
  const walletMapped = mapOutboxRecordToSupabase(
    'wallets',
    {
      id: 'wallet_bidv',
      slug: 'bidv',
      name: 'BIDV',
      type: 'bank',
      accountMask: '215xxx3578',
      openingBalance: 17193723,
      latestBankBalance: 17153723,
      latestBankBalanceAt: '2026-12-08T08:30:00+07:00',
      sortOrder: 1,
      isArchived: false,
      updatedAt: '2026-12-08T01:30:00Z',
    },
    'user_uid_1'
  );
  assertEqual(walletMapped.user_id, 'user_uid_1');
  assertEqual(walletMapped.opening_balance, 17193723);
  assertEqual(walletMapped.latest_bank_balance, 17153723);
  assertEqual(walletMapped.account_mask, '215xxx3578');
  assertEqual(walletMapped.sort_order, 1);
  assert(!('openingBalance' in walletMapped), 'CamelCase openingBalance must not leak');

  const nrecMapped = mapOutboxRecordToSupabase('notification_records', {
    id: 'nrec_1',
    provider: 'bidv',
    sourceApp: 'SmartBanking',
    rawTitle: 'BIDV',
    rawBody: '-40,000 VND',
    dedupeHash: 'h_1',
    dedupKey: 'bidv|215|-40000|17153723|2026-12-08',
    serverId: 'srv_1',
    walletId: 'wallet_bidv',
    direction: 'out',
    amount: 40000,
    balanceAfter: 17153723,
    occurredAt: '2026-12-08T08:30:00+07:00',
    status: 'pending',
    createdAt: '2026-12-08T01:30:00Z',
  });
  assert(!('user_id' in nrecMapped), 'Empty userId must omit user_id');
  assert(!('dedupKey' in nrecMapped), 'Client-only dedupKey must be stripped');
  assert(!('serverId' in nrecMapped), 'Client-only serverId must be stripped');
  assertEqual(nrecMapped.dedupe_hash, 'h_1');
  assertEqual(nrecMapped.balance_after, 17153723);

  const txMapped = mapOutboxRecordToSupabase('transactions', {
    id: 'tx_1',
    type: 'expense',
    amount: 40000,
    walletId: 'wallet_bidv',
    categoryId: 'cat_food',
    note: 'An sang',
    occurredAt: '2026-12-08T08:30:00+07:00',
    source: 'notification_approved',
    classificationState: 'auto_local',
    notificationRecordId: 'nrec_1',
    dedupKey: 'k_1',
    balanceAfter: 17153723,
    rawNote: 'raw',
    rawBody: 'body',
  }, 'u_2');
  assertEqual(txMapped.wallet_id, 'wallet_bidv');
  assertEqual(txMapped.category_id, 'cat_food');
  assertEqual(txMapped.notification_record_id, 'nrec_1');
  assertEqual(txMapped.user_id, 'u_2');
  assert(!('dedupKey' in txMapped) && !('balanceAfter' in txMapped) && !('rawBody' in txMapped));

  const budgetMapped = mapOutboxRecordToSupabase('budgets', {
    id: 'b_1',
    monthKey: '2026-12',
    categoryId: 'cat_food',
    limitAmount: 5000000,
  });
  assertEqual(budgetMapped.month_key, '2026-12');
  assertEqual(budgetMapped.limit_amount, 5000000);

  const ruleMapped = mapOutboxRecordToSupabase('recurring_rules', {
    id: 'rec_1',
    title: 'Rent',
    type: 'expense',
    amount: 4500000,
    walletId: 'wallet_bidv',
    categoryId: 'cat_housing',
    dayOfMonth: 5,
    autoPost: false,
    isActive: true,
  });
  assertEqual(ruleMapped.day_of_month, 5);
  assertEqual(ruleMapped.is_active, true);

  // Flush outbox integration: 400 poison budget dropped, valid wallet still flushes with snake_case body
  const dbName = `iet_test_outbox_${Date.now()}`;
  const store = new LocalLedgerStore(dbName);
  await store.init();
  await store.updateSettings({
    supabaseUrl: 'https://mock.supabase.co',
    supabaseAnonKey: 'anon_key_123',
    supabaseUserId: 'user_abc',
  });
  const initOutbox = await store.getAll('sync_outbox');
  await store.clearOutboxItems(initOutbox.map((i) => i.id));

  await store.saveBudget({ monthKey: '2026-12', categoryId: 'cat_food', limitAmount: 3000000 });
  await store.addWallet({ presetId: 'wallet_bidv', name: 'BIDV', type: 'bank', openingBalance: 100000 });

  const postedBodies = [];
  const res400Then200 = await flushSupabaseOutbox({
    store,
    isOnline: true,
    fetchFn: async (url, opts) => {
      if (url.includes('/rest/v1/budgets')) {
        return { ok: false, status: 400, text: async () => '{"code":"PGRST204","message":"bad column"}' };
      }
      if (url.includes('/rest/v1/wallets') && opts?.method === 'POST') {
        postedBodies.push(JSON.parse(opts.body));
        return { ok: true, status: 201, text: async () => '' };
      }
      return { ok: true, status: 200, text: async () => '' };
    },
  });

  assertEqual(res400Then200.dropped, 1);
  assertEqual(res400Then200.flushed, 1);
  assertEqual(postedBodies[0].opening_balance, 100000);
  assertEqual(postedBodies[0].user_id, 'user_abc');
  assert(!('openingBalance' in postedBodies[0]));

  const outboxAfterFirst = await store.getAll('sync_outbox');
  assertEqual(outboxAfterFirst.length, 0);

  // Transient 500 must NOT drop item from outbox
  await store.addManualTransaction({ type: 'expense', amount: 25000, walletId: 'wallet_bidv', note: 'Pho' });
  const res500 = await flushSupabaseOutbox({
    store,
    isOnline: true,
    fetchFn: async () => ({ ok: false, status: 500, text: async () => 'server error' }),
  });
  assertEqual(res500.flushed, 0);
  assertEqual(res500.dropped, 0);
  assertEqual(res500.error, 'HTTP 500');
  const outboxAfter500 = await store.getAll('sync_outbox');
  assertEqual(outboxAfter500.length, 1);

  store.db?.close();
  indexedDB.deleteDatabase(dbName);
});

await test('buildDailyReminderSnapshot aggregates local-day spend/income, active wallets & privacy', async () => {
  const nowDate = new Date(2026, 11, 8, 21, 30, 0); // Dec 8, 2026 21:30 local
  const todayMorningLocal = new Date(2026, 11, 8, 8, 15, 0).toISOString();
  const todayEveningLocal = new Date(2026, 11, 8, 19, 45, 0).toISOString();
  const yesterdayLocal = new Date(2026, 11, 7, 23, 0, 0).toISOString();

  const snapshot = {
    settings: { hideBalances: true },
    wallets: [
      { id: 'w1', name: 'BIDV', openingBalance: 14_000_000, sortOrder: 1, isArchived: false },
      { id: 'w2', name: 'Tiền mặt', openingBalance: 500_000, sortOrder: 2, isArchived: false },
      { id: 'w3', name: 'Old', openingBalance: 9_999_999, sortOrder: 3, isArchived: true },
    ],
    transactions: [
      { id: 't1', type: 'expense', amount: 125_000, walletId: 'w1', occurredAt: todayMorningLocal },
      { id: 't2', type: 'income', amount: 200_000, walletId: 'w1', occurredAt: todayEveningLocal },
      { id: 't3', type: 'transfer', amount: 100_000, walletId: 'w1', toWalletId: 'w2', occurredAt: todayEveningLocal },
      { id: 't4', type: 'expense', amount: 500_000, walletId: 'w1', occurredAt: yesterdayLocal },
    ],
    notificationRecords: [
      { id: 'n1', status: 'pending', dedupKey: 'k1' },
      { id: 'n2', status: 'ignored', dedupKey: 'k2' },
    ],
  };

  const out = buildDailyReminderSnapshot(snapshot, { nowDate, pendingCount: 2 });
  assertEqual(out.dateYYYYMMDD, '2026-12-08');
  assertEqual(out.totalExpense, 125_000);
  assertEqual(out.totalIncome, 200_000);
  assertEqual(out.txCount, 3);
  assertEqual(out.pendingCount, 2);
  assertEqual(out.hideBalance, true);
  // BIDV: 14,000,000 - 125,000 + 200,000 - 100,000 - 500,000 = 13,475,000
  // Tiền mặt: 500,000 + 100,000 = 600,000; Total active = 14,075,000 (archived excluded)
  assertEqual(out.wallets.length, 2);
  assertEqual(out.wallets[0].name, 'BIDV');
  assertEqual(out.wallets[0].balance, 13_475_000);
  assertEqual(out.wallets[1].name, 'Tiền mặt');
  assertEqual(out.wallets[1].balance, 600_000);
  assertEqual(out.totalBalance, 14_075_000);
});

await test('updateTransaction reconciles wallet balances and preserves raw bank SMS metadata', async () => {
  const dbName = `iet_test_edit_${Date.now()}`;
  const store = new LocalLedgerStore(dbName);
  await store.init();
  await store.resetAllData();

  const wBidv = await store.addWallet({ name: 'BIDV', type: 'bank', openingBalance: 1_000_000 });
  const wMomo = await store.addWallet({ name: 'MoMo', type: 'ewallet', openingBalance: 200_000 });

  await store.put('transactions', {
    id: 'tx_bank_1',
    type: 'transfer',
    amount: 300_000,
    walletId: wBidv.id,
    toWalletId: wMomo.id,
    categoryId: null,
    note: 'Chuyển nhầm',
    rawNote: 'RAW_BANK_SMS_NOTE',
    rawBody: 'Thời gian giao dịch: 07:15 10/12/2026 Số tiền GD: -300,000 VND',
    occurredAt: '2026-12-10T07:15:00+07:00',
    source: 'notification_approved',
    dedupKey: 'bidv|215| -300000',
    notificationRecordId: 'rec_1',
    createdAt: '2026-12-10T07:15:05Z',
  });

  // Convert from transfer(300k BIDV->MoMo) to expense(125k MoMo, Ăn uống)
  const updated = await store.updateTransaction('tx_bank_1', {
    type: 'expense',
    amount: 125_000,
    walletId: wMomo.id,
    categoryId: 'cat_food',
    note: 'Ăn sáng',
    occurredAt: '2026-12-10T08:00:00+07:00',
  });

  assertEqual(updated.type, 'expense');
  assertEqual(updated.amount, 125_000);
  assertEqual(updated.toWalletId, null);
  assertEqual(updated.rawBody, 'Thời gian giao dịch: 07:15 10/12/2026 Số tiền GD: -300,000 VND');
  assertEqual(updated.rawNote, 'RAW_BANK_SMS_NOTE');
  assertEqual(updated.dedupKey, 'bidv|215| -300000');

  const snap = await store.getSnapshot();
  const sums = computeWalletSummaries(snap.wallets, snap.transactions, snap.notificationRecords);
  const bidvSum = sums.find((w) => w.id === wBidv.id);
  const momoSum = sums.find((w) => w.id === wMomo.id);
  assertEqual(bidvSum.approvedBalance, 1_000_000); // Reverted old transfer cleanly
  assertEqual(momoSum.approvedBalance, 75_000); // 200k initial + 0 transfer - 125k expense

  store.db?.close();
  indexedDB.deleteDatabase(dbName);
});

await test('parseVndShorthand and parseSmartTextMulti handle slang, split math, relative dates & multi-tx', () => {
  assertEqual(parseVndShorthand('2lit'), 200_000);
  assertEqual(parseVndShorthand('5xi'), 500_000);

  const wallets = [
    { id: 'w_bidv', name: 'BIDV', type: 'bank', isArchived: false },
    { id: 'w_cash', name: 'Tiền mặt', type: 'cash', isArchived: false },
  ];
  const nowDate = new Date(2026, 11, 10, 14, 0, 0);

  const multi = parseSmartTextMulti('sáng ăn phở 45k, cafe 30k bidv', {
    wallets,
    categories: DEFAULT_CATEGORIES,
    rules: DEFAULT_CATEGORY_RULES,
    defaultWalletId: 'w_cash',
    nowDate,
  });
  assertEqual(multi.length, 2);
  assertEqual(multi[0].amount, 45_000);
  assertEqual(multi[0].categoryId, 'cat_food');
  assertEqual(multi[0].walletId, 'w_bidv');
  assertEqual(multi[1].amount, 30_000);
  assertEqual(multi[1].walletId, 'w_bidv');

  const split = parseSmartTextMulti('hôm qua ăn lẩu chia 4 người 1tr2', {
    wallets,
    categories: DEFAULT_CATEGORIES,
    rules: DEFAULT_CATEGORY_RULES,
    defaultWalletId: 'w_cash',
    nowDate,
  });
  assertEqual(split.length, 1);
  assertEqual(split[0].amount, 300_000);
  assertEqual(split[0].dateISO.slice(0, 10), '2026-12-09');
});

await test('parseSmartEntryWithGemini validates AI JSON strictly and falls back on timeout', async () => {
  clearStoredGeminiApiKey();
  setStoredGeminiApiKey('test-key-xyz');
  assertEqual(getStoredGeminiApiKey(), 'test-key-xyz');

  const wallets = [{ id: 'w_bidv', name: 'BIDV', type: 'bank', isArchived: false }];
  const nowDate = new Date(2026, 11, 10, 10, 0, 0);

  // Mock Gemini returning 2 items, one with hallucinated walletId/categoryId that must be sanitized
  const aiRes = await parseSmartEntryWithGemini({
    text: 'sáng ăn phở 45k, cafe 30k',
    wallets,
    categories: DEFAULT_CATEGORIES,
    rules: DEFAULT_CATEGORY_RULES,
    defaultWalletId: 'w_bidv',
    nowDate,
    fetchFn: async () => ({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    items: [
                      {
                        type: 'expense',
                        amount: 45000,
                        note: 'Ăn phở sáng',
                        categoryId: 'cat_food',
                        walletId: 'w_bidv',
                        dateISO: '2026-12-10T07:30:00+07:00',
                        confidence: 0.96,
                      },
                      {
                        type: 'expense',
                        amount: 30000,
                        note: 'Cafe sáng',
                        categoryId: 'nonexistent_cat',
                        walletId: 'nonexistent_wallet',
                        dateISO: '2026-12-10T08:00:00+07:00',
                      },
                    ],
                  }),
                },
              ],
            },
          },
        ],
      }),
    }),
  });

  assertEqual(aiRes.usedAi, true);
  assertEqual(aiRes.items.length, 2);
  assertEqual(aiRes.items[1].walletId, 'w_bidv');
  assertEqual(aiRes.items[1].categoryId, 'cat_food'); // Classified locally from 'Cafe sáng'

  // Simulate timeout / network abort -> automatic local fallback
  const fallbackRes = await parseSmartEntryWithGemini({
    text: 'ăn bún bò 55k',
    wallets,
    categories: DEFAULT_CATEGORIES,
    rules: DEFAULT_CATEGORY_RULES,
    defaultWalletId: 'w_bidv',
    nowDate,
    timeoutMs: 500,
    fetchFn: async () => {
      const e = new Error('Aborted');
      e.name = 'AbortError';
      throw e;
    },
  });

  assertEqual(fallbackRes.usedAi, false);
  assertEqual(fallbackRes.fallback, true);
  assertEqual(fallbackRes.items.length, 1);
  assertEqual(fallbackRes.items[0].amount, 55_000);
  clearStoredGeminiApiKey();
});

await test('parseItemizedNote detects shared prefix, VN shorthands, and maps items to distinct categories', async () => {
  clearLearnedKeywords();
  const res = parseItemizedNote('Siêu thị: gillet 35k, dầu gội: 165k, trứng gà 48k', 248_000, {
    type: 'expense',
    categories: DEFAULT_CATEGORIES,
    idbRules: DEFAULT_CATEGORY_RULES,
  });

  assertEqual(res.detected, true);
  assertEqual(res.prefix, 'Siêu thị');
  assertEqual(res.items.length, 3);
  assertEqual(res.sum, 248_000);
  assertEqual(res.remaining, 0);
  assertEqual(res.isExact, true);
  assertEqual(res.items[0].label, 'Gillet');
  assertEqual(res.items[0].amount, 35_000);
  assertEqual(res.items[0].categoryId, 'cat_personal_care');
  assertEqual(res.items[1].label, 'Dầu gội');
  assertEqual(res.items[1].amount, 165_000);
  assertEqual(res.items[1].categoryId, 'cat_personal_care');
  assertEqual(res.items[2].label, 'Trứng gà');
  assertEqual(res.items[2].amount, 48_000);
  assertEqual(res.items[2].categoryId, 'cat_food');

  // Under-allocated single priced item under prefix
  const under = parseItemizedNote('Siêu thị: trứng gà 48k', 248_000, {
    type: 'expense',
    categories: DEFAULT_CATEGORIES,
  });
  assertEqual(under.detected, false);
  assertEqual(under.prefix, 'Siêu thị');
  assertEqual(under.items.length, 1);
  assertEqual(under.remaining, 200_000);
  assertEqual(under.items[0].categoryId, 'cat_food');

  // Supports semicolon/newline/+ separators & plain numbers while NOT stripping item-level colons as prefix
  const alt = parseItemizedNote('dầu gội: 165000 + 2 trứng gà 48.000đ; rau 35k', 248_000, {
    type: 'expense',
    categories: DEFAULT_CATEGORIES,
  });
  assertEqual(alt.detected, true);
  assertEqual(alt.prefix, '');
  assertEqual(alt.items.length, 3);
  assertEqual(alt.items[0].label, 'Dầu gội');
  assertEqual(alt.items[0].amount, 165_000);
  assertEqual(alt.items[1].amount, 48_000);
  assertEqual(alt.items[2].amount, 35_000);
  assertEqual(alt.items[2].categoryId, 'cat_food');
  assertEqual(alt.isExact, true);
});

await test('buildSplitTransactionsPayload supports unmerged rows and mergeSameCategory grouping', async () => {
  const rows = [
    { label: 'Gillet', amount: 35_000, categoryId: 'cat_shopping' },
    { label: 'Dầu gội', amount: 165_000, categoryId: 'cat_shopping' },
    { label: 'Trứng gà', amount: 48_000, categoryId: 'cat_food' },
  ];

  const unmerged = buildSplitTransactionsPayload({
    items: rows,
    prefix: 'Siêu thị',
    mergeSameCategory: false,
    totalAmount: 248_000,
  });
  assertEqual(unmerged.length, 3);
  assertEqual(unmerged[0].note, 'Siêu thị: Gillet');
  assertEqual(unmerged[2].note, 'Siêu thị: Trứng gà');
  assertEqual(formatSplitItemNote('Trứng gà', 'Siêu thị'), 'Siêu thị: Trứng gà');

  const merged = buildSplitTransactionsPayload({
    items: rows,
    prefix: 'Siêu thị',
    mergeSameCategory: true,
    totalAmount: 248_000,
  });
  assertEqual(merged.length, 2);
  assertEqual(merged[0].categoryId, 'cat_shopping');
  assertEqual(merged[0].amount, 200_000);
  assertEqual(merged[0].note, 'Siêu thị: Gillet, Dầu gội');
  assertEqual(merged[1].categoryId, 'cat_food');
  assertEqual(merged[1].amount, 48_000);
  assertEqual(merged[1].note, 'Siêu thị: Trứng gà');

  let threwMismatch = false;
  try {
    buildSplitTransactionsPayload({ items: rows, prefix: '', mergeSameCategory: false, totalAmount: 200_000 });
  } catch (_) {
    threwMismatch = true;
  }
  assert(threwMismatch, 'Mismatched split sum must throw');
});

await test('approveNotificationRecordSplit & splitExistingTransaction keep balances, metadata, and dedup intact', async () => {
  const dbName = `test_split_store_${Date.now()}`;
  const store = new LocalLedgerStore(dbName);
  await store.init();
  await store.addWallet({ presetId: 'wallet_bidv', name: 'BIDV', type: 'bank', openingBalance: 22_894_663 });

  const sms =
    'Tài khoản thanh toán: 2152863578\nSố tiền GD: -248,000 VND\nSố dư cuối: 22,646,663 VND\nNội dung giao dịch: CONG TY TNHH HA DANG';
  const ing = await store.ingestRawNotification({
    app: 'com.bidv.smartbanking',
    title: 'BIDV SmartBanking',
    body: sms,
    receivedAt: '2026-12-15T19:26:00+07:00',
  });
  assertEqual(ing.status, 'created');
  const recId = ing.record.id;

  // Must reject invalid split sum before touching wallet or notification status
  let rejectedBadSum = false;
  try {
    await store.approveNotificationRecordSplit(recId, [
      { note: 'A', amount: 100_000, categoryId: 'cat_shopping' },
      { note: 'B', amount: 100_000, categoryId: 'cat_food' },
    ]);
  } catch (_) {
    rejectedBadSum = true;
  }
  assert(rejectedBadSum, 'approveNotificationRecordSplit must reject sum != 248000');

  const splitRes = await store.approveNotificationRecordSplit(recId, [
    { note: 'Siêu thị: Gillet', rawLabel: 'Gillet', amount: 35_000, categoryId: 'cat_shopping' },
    { note: 'Siêu thị: Dầu gội', rawLabel: 'Dầu gội', amount: 165_000, categoryId: 'cat_shopping' },
    { note: 'Siêu thị: Trứng gà', rawLabel: 'Trứng gà', amount: 48_000, categoryId: 'cat_food' },
  ]);
  assert(Boolean(splitRes.splitGroupId), 'Expected splitGroupId');
  assertEqual(splitRes.transactions.length, 3);
  assertEqual(splitRes.transactions[0].parentAmount, 248_000);
  assertEqual(splitRes.transactions[0].rawBankSms, sms);

  const snap = await store.getSnapshot();
  const summaries = computeWalletSummaries(snap.wallets, snap.transactions, snap.notificationRecords);
  const bidv = summaries.find((w) => w.id === 'wallet_bidv');
  assertEqual(bidv.approvedBalance, 22_646_663);
  assertEqual(bidv.bankDiscrepancy, 0);

  const cf = computeCashflowSummary(snap.transactions, '2026-12');
  assertEqual(cf.expense, 248_000);
  assertEqual(cf.byCategory.get('cat_shopping'), 200_000);
  assertEqual(cf.byCategory.get('cat_food'), 48_000);

  // Delayed retry of same bank notification must still be blocked cleanly via dedupKey
  const retry = await store.ingestRawNotification({
    app: 'com.bidv.smartbanking',
    title: 'BIDV SmartBanking',
    body: sms,
    receivedAt: '2026-12-15T19:27:00+07:00',
  });
  assertEqual(retry.status, 'duplicate');

  // Retroactive split on a manual transaction preserves total expense & balance
  const manualTx = await store.addManualTransaction({
    type: 'expense',
    amount: 100_000,
    walletId: 'wallet_bidv',
    categoryId: 'cat_other_exp',
    note: 'Đi tạp hóa',
    occurredAt: '2026-12-15T20:00:00+07:00',
  });
  const retro = await store.splitExistingTransaction(manualTx.id, [
    { note: 'Kem đánh răng', rawLabel: 'Kem đánh răng', amount: 40_000, categoryId: 'cat_shopping' },
    { note: 'Sữa tươi', rawLabel: 'Sữa tươi', amount: 60_000, categoryId: 'cat_food' },
  ]);
  assertEqual(retro.transactions.length, 2);

  const snapAfter = await store.getSnapshot();
  const summariesAfter = computeWalletSummaries(snapAfter.wallets, snapAfter.transactions, snapAfter.notificationRecords);
  assertEqual(summariesAfter.find((w) => w.id === 'wallet_bidv').approvedBalance, 22_546_663);
  const cfAfter = computeCashflowSummary(snapAfter.transactions, '2026-12');
  assertEqual(cfAfter.expense, 348_000);
  assert(!snapAfter.transactions.some((t) => t.id === manualTx.id), 'Original transaction must be replaced by split items');

  if (typeof indexedDB !== 'undefined' && indexedDB.deleteDatabase) {
    indexedDB.deleteDatabase(dbName);
  }
});

// 27. False-positive "Chuyển ví" prevention & strict self-transfer gating
await test('Prevent false-positive Chuyển ví on external Chuyen tien / Techcombank alerts', async () => {
  const extTcbSms = [
    'Thời gian giao dịch: 20:05 17/12/2026',
    'Tài khoản thanh toán: 2152863578',
    'Số tiền GD: -425,000 VND',
    'Số dư cuối: 22,050,663 VND',
    'Nội dung giao dịch: TA MINH DUC, tai Techcombank - Chuyen tien',
  ].join('\n');

  const parsed = parseBankNotification({ app: 'SmartBanking', title: 'SmartBanking', body: extTcbSms });
  assert(parsed !== null, 'External Techcombank BIDV SMS should parse');
  assertEqual(parsed.walletId, 'wallet_bidv');
  assertEqual(parsed.amount, 425000);
  assertEqual(parsed.direction, 'out');

  const activeWalletsWithOtherMask = [
    DEFAULT_WALLETS[0],
    { ...DEFAULT_WALLETS[2], accountMask: '190011223344' },
    DEFAULT_WALLETS[4],
  ];
  const extHint = detectSingleSidedTransfer({ ...parsed, rawBody: extTcbSms }, activeWalletsWithOtherMask);
  assertEqual(extHint.isSuggestedTransfer, false);
  assertEqual(extHint.suggestedTargetWalletId, null);

  assertEqual(
    canDefaultRecordToTransfer(
      { walletId: 'wallet_bidv', isSuggestedTransfer: true, suggestedTargetWalletId: null },
      activeWalletsWithOtherMask
    ),
    false
  );
  assertEqual(
    canDefaultRecordToTransfer(
      { walletId: 'wallet_bidv', isSuggestedTransfer: true, suggestedTargetWalletId: '' },
      activeWalletsWithOtherMask
    ),
    false
  );
  assertEqual(
    canDefaultRecordToTransfer(
      { walletId: 'wallet_bidv', isSuggestedTransfer: true, suggestedTargetWalletId: 'wallet_missing' },
      activeWalletsWithOtherMask
    ),
    false
  );
  assertEqual(
    canDefaultRecordToTransfer(
      { walletId: 'wallet_bidv', isSuggestedTransfer: true, suggestedTargetWalletId: 'wallet_momo' },
      [DEFAULT_WALLETS[0], { ...DEFAULT_WALLETS[4], isArchived: true }]
    ),
    false
  );
  assertEqual(
    canDefaultRecordToTransfer(
      { walletId: 'wallet_bidv', isSuggestedTransfer: true, suggestedTargetWalletId: 'wallet_bidv' },
      activeWalletsWithOtherMask
    ),
    false
  );
  assertEqual(
    canDefaultRecordToTransfer(
      { walletId: 'wallet_bidv', isSuggestedTransfer: true, suggestedTargetWalletId: 'wallet_momo' },
      activeWalletsWithOtherMask
    ),
    true
  );

  const momoTopupSms =
    'TK 215xxx3578 tai BIDV -200,000VND vao 20:10 17/12/2026. So du:21,850,663VND. ND: Nap vi MoMo';
  const parsedMomo = parseBankNotification({ app: 'SmartBanking', body: momoTopupSms });
  assert(parsedMomo !== null);
  const momoActiveHint = detectSingleSidedTransfer(
    { ...parsedMomo, rawBody: momoTopupSms },
    [DEFAULT_WALLETS[0], DEFAULT_WALLETS[4]]
  );
  assertEqual(momoActiveHint.isSuggestedTransfer, true);
  assertEqual(momoActiveHint.suggestedTargetWalletId, 'wallet_momo');

  const momoArchivedHint = detectSingleSidedTransfer(
    { ...parsedMomo, rawBody: momoTopupSms },
    [DEFAULT_WALLETS[0], { ...DEFAULT_WALLETS[4], isArchived: true }]
  );
  assertEqual(momoArchivedHint.isSuggestedTransfer, false);
  assertEqual(momoArchivedHint.suggestedTargetWalletId, null);

  const dbName = `iet_no_false_transfer_${Date.now()}`;
  const store = new LocalLedgerStore(dbName);
  await store.init();
  const ing = await store.ingestRawNotification({ app: 'SmartBanking', body: extTcbSms });
  assertEqual(ing.status, 'created');
  assertEqual(ing.record.isSuggestedTransfer, false);
  assertEqual(ing.record.suggestedTargetWalletId, null);

  const approvedTx = await store.approveNotificationRecord(ing.record.id);
  assert(approvedTx !== null, 'Should approve external SMS cleanly without throwing');
  assertEqual(approvedTx.type, 'expense');
  assertEqual(approvedTx.walletId, 'wallet_bidv');
  assertEqual(approvedTx.amount, 425000);

  store.db?.close();
  if (typeof indexedDB !== 'undefined' && indexedDB.deleteDatabase) {
    indexedDB.deleteDatabase(dbName);
  }
});

// 28. Shopping / home keywords & explicit note transfer intent
await test('Shopping/home Vietnamese keywords & explicit note transfer intent', () => {
  clearLearnedKeywords();

  for (const kw of ['Mua chăn', 'chăn', 'ga', 'gối', 'nệm', 'đồ dùng', 'gia dụng']) {
    const res = smartCategorize({ note: kw, type: 'expense', categories: DEFAULT_CATEGORIES });
    assertEqual(res.matched, true, `Expected matched=true for "${kw}"`);
    assertEqual(res.categoryId, 'cat_shopping', `Expected cat_shopping for "${kw}"`);
  }

  for (const kw of ['trọ', 'tiền trọ']) {
    const res = smartCategorize({ note: kw, type: 'expense', categories: DEFAULT_CATEGORIES });
    assertEqual(res.matched, true, `Expected matched=true for "${kw}"`);
    assertEqual(res.categoryId, 'cat_housing', `Expected cat_housing for "${kw}"`);
  }

  for (const kw of ['trứng gà', 'gà rán']) {
    const res = smartCategorize({ note: kw, type: 'expense', categories: DEFAULT_CATEGORIES });
    assertEqual(res.matched, true, `Expected matched=true for "${kw}"`);
    assertEqual(res.categoryId, 'cat_food', `Expected cat_food for "${kw}"`);
  }

  const intentTransfer = detectNoteTransferIntent('chuyển ví', DEFAULT_WALLETS, 'wallet_bidv');
  assertEqual(intentTransfer.isTransferIntent, true);

  const intentMomo = detectNoteTransferIntent('nạp momo', DEFAULT_WALLETS, 'wallet_bidv');
  assertEqual(intentMomo.isTransferIntent, true);
  assertEqual(intentMomo.targetWalletId, 'wallet_momo');

  const intentCash = detectNoteTransferIntent('rút tiền mặt', DEFAULT_WALLETS, 'wallet_bidv');
  assertEqual(intentCash.isTransferIntent, true);
  assertEqual(intentCash.targetWalletId, 'wallet_cash');

  const intentTcb = detectNoteTransferIntent('chuyển sang techcombank', DEFAULT_WALLETS, 'wallet_bidv');
  assertEqual(intentTcb.isTransferIntent, true);
  assertEqual(intentTcb.targetWalletId, 'wallet_tcb');

  const nonIntentShopping = detectNoteTransferIntent('Mua chăn', DEFAULT_WALLETS, 'wallet_bidv');
  assertEqual(nonIntentShopping.isTransferIntent, false);
  assertEqual(nonIntentShopping.targetWalletId, null);

  const nonIntentPhrase = detectNoteTransferIntent('Chuyển tiền mua chăn', DEFAULT_WALLETS, 'wallet_bidv');
  assertEqual(nonIntentPhrase.isTransferIntent, false);
  assertEqual(nonIntentPhrase.targetWalletId, null);
});

// 29. Wallet Detail monthly cashflow, transfer directionality & top expense categories
await test('Wallet-specific monthly detail cashflow, transfer inflow/outflow & top expense categories', () => {
  const txs = [
    { id: 't1', type: 'income', amount: 10_000_000, walletId: 'wallet_bidv', categoryId: 'cat_salary', occurredAt: '2026-12-05T09:00:00+07:00' },
    { id: 't2', type: 'expense', amount: 300_000, walletId: 'wallet_bidv', categoryId: 'cat_food', occurredAt: '2026-12-10T12:00:00+07:00' },
    { id: 't3', type: 'expense', amount: 100_000, walletId: 'wallet_bidv', categoryId: 'cat_food', occurredAt: '2026-12-11T19:00:00+07:00' },
    { id: 't4', type: 'expense', amount: 250_000, walletId: 'wallet_bidv', categoryId: 'cat_shopping', occurredAt: '2026-12-12T15:00:00+07:00' },
    { id: 't5', type: 'expense', amount: 150_000, walletId: 'wallet_bidv', categoryId: 'cat_transport', occurredAt: '2026-12-13T08:00:00+07:00' },
    { id: 't6', type: 'expense', amount: 120_000, walletId: 'wallet_bidv', categoryId: 'cat_bills', occurredAt: '2026-12-14T08:00:00+07:00' },
    { id: 't7', type: 'expense', amount: 80_000, walletId: 'wallet_bidv', categoryId: 'cat_health', occurredAt: '2026-12-15T08:00:00+07:00' },
    // Outgoing transfer from BIDV to MoMo -> BIDV outflow, MoMo inflow, excluded from topCategories
    {
      id: 't8',
      type: 'transfer',
      amount: 40_000,
      walletId: 'wallet_bidv',
      toWalletId: 'wallet_momo',
      categoryId: null,
      note: 'TKThe :970422921389830',
      occurredAt: '2026-12-18T17:27:00+07:00',
    },
    // Incoming transfer from Cash to BIDV -> BIDV inflow
    {
      id: 't9',
      type: 'transfer',
      amount: 500_000,
      walletId: 'wallet_cash',
      toWalletId: 'wallet_bidv',
      categoryId: null,
      note: 'Nộp tiền mặt',
      occurredAt: '2026-12-16T10:00:00+07:00',
    },
    // Out-of-month transaction -> must be excluded
    {
      id: 't10',
      type: 'expense',
      amount: 999_000,
      walletId: 'wallet_bidv',
      categoryId: 'cat_food',
      occurredAt: '2026-11-28T10:00:00+07:00',
    },
  ];

  const bidv = computeWalletMonthlyDetail('wallet_bidv', txs, DEFAULT_CATEGORIES, '2026-12');
  assertEqual(bidv.income, 10_500_000);
  assertEqual(bidv.expense, 1_040_000);
  assertEqual(bidv.net, 9_460_000);
  assertEqual(bidv.expenseOnlyTotal, 1_000_000);
  assertEqual(bidv.transferIn, 500_000);
  assertEqual(bidv.transferOut, 40_000);
  assertEqual(bidv.entries.length, 9);
  assertEqual(bidv.topCategories.length, 4);
  assertEqual(bidv.topCategories[0].category.id, 'cat_food');
  assertEqual(bidv.topCategories[0].amount, 400_000);
  assertEqual(bidv.topCategories[0].pct, 40);
  assertEqual(bidv.topCategories[1].category.id, 'cat_shopping');
  assertEqual(bidv.topCategories[1].pct, 25);
  assertEqual(bidv.topCategories[2].category.id, 'cat_transport');
  assertEqual(bidv.topCategories[2].pct, 15);
  assertEqual(bidv.topCategories[3].category.id, 'cat_bills');
  assertEqual(bidv.topCategories[3].pct, 12);

  const bidvOutEntry = bidv.entries.find((e) => e.tx.id === 't8');
  assertEqual(bidvOutEntry.flowDirection, 'out');
  assertEqual(bidvOutEntry.signedAmount, -40_000);
  assertEqual(bidvOutEntry.isTransferOut, true);

  const bidvInEntry = bidv.entries.find((e) => e.tx.id === 't9');
  assertEqual(bidvInEntry.flowDirection, 'in');
  assertEqual(bidvInEntry.signedAmount, 500_000);
  assertEqual(bidvInEntry.isTransferIn, true);

  const momo = computeWalletMonthlyDetail('wallet_momo', txs, DEFAULT_CATEGORIES, '2026-12');
  assertEqual(momo.income, 40_000);
  assertEqual(momo.expense, 0);
  assertEqual(momo.net, 40_000);
  assertEqual(momo.transferIn, 40_000);
  assertEqual(momo.topCategories.length, 0);
  assertEqual(momo.entries.length, 1);
  assertEqual(momo.entries[0].flowDirection, 'in');
  assertEqual(momo.entries[0].signedAmount, 40_000);

  const walletMap = new Map(DEFAULT_WALLETS.map((w) => [w.id, w]));
  assertEqual(formatWalletTransferTitle(txs[7], 'wallet_bidv', walletMap, 'vi'), 'Chuyển đến MoMo');
  assertEqual(formatWalletTransferTitle(txs[7], 'wallet_bidv', walletMap, 'en'), 'Transfer to MoMo');
  assertEqual(formatWalletTransferTitle(txs[7], 'wallet_momo', walletMap, 'vi'), 'Nhận từ BIDV');
  assertEqual(formatWalletTransferTitle(txs[7], 'wallet_momo', walletMap, 'en'), 'Received from BIDV');
});

// 30. Default savings/debt categories, excludeFromExpenseReport math, migration V3 & unmatched fallback
await test('Default savings/debt categories, excludeFromExpenseReport & unmatched fallback fix', async () => {
  const catSavings = DEFAULT_CATEGORIES.find((c) => c.id === 'cat_savings');
  const catDebt = DEFAULT_CATEGORIES.find((c) => c.id === 'cat_debt');
  const catBills = DEFAULT_CATEGORIES.find((c) => c.id === 'cat_bills');
  const catFamily = DEFAULT_CATEGORIES.find((c) => c.id === 'cat_family');

  assert(Boolean(catSavings), 'DEFAULT_CATEGORIES must include cat_savings');
  assertEqual(catSavings.nameVi, 'Tích lũy & Tiết kiệm');
  assertEqual(catSavings.icon, 'piggyBank');
  assertEqual(catSavings.excludeFromExpenseReport, false);

  assert(Boolean(catDebt), 'DEFAULT_CATEGORIES must include cat_debt');
  assertEqual(catDebt.nameVi, 'Vay & Trả nợ');
  assertEqual(catDebt.icon, 'repeat');
  assertEqual(catBills.nameVi, 'Hóa đơn');
  assertEqual(catFamily.nameVi, 'Gia đình');

  clearLearnedKeywords();

  for (const kw of ['Tiền phường tháng 12', 'đóng họ', 'gửi tiết kiệm', 'mua vàng', 'bỏ heo', 'đóng hụi']) {
    const res = smartCategorize({ note: kw, type: 'expense', categories: DEFAULT_CATEGORIES });
    assertEqual(res.matched, true, `Expected matched=true for "${kw}"`);
    assertEqual(res.categoryId, 'cat_savings', `Expected cat_savings for "${kw}"`);
  }

  for (const kw of ['trả nợ', 'cho vay', 'trả góp', 'thanh toán thẻ tín dụng']) {
    const res = smartCategorize({ note: kw, type: 'expense', categories: DEFAULT_CATEGORIES });
    assertEqual(res.matched, true, `Expected matched=true for "${kw}"`);
    assertEqual(res.categoryId, 'cat_debt', `Expected cat_debt for "${kw}"`);
  }

  for (const kw of ['bốc họ', 'hốt hụi', 'lấy phường']) {
    const res = smartCategorize({ note: kw, type: 'income', categories: DEFAULT_CATEGORIES });
    assertEqual(res.matched, true, `Expected matched=true for "${kw}"`);
    assertEqual(res.categoryId, 'cat_other_inc', `Expected cat_other_inc for "${kw}"`);
  }

  // Even if stale learnedKeywords has `expense:merchant:ta minh duc` -> cat_food,
  // unmatched note on sender boilerplate MUST fall back to cat_other_exp with matched: false.
  localStorage.setItem(
    'learnedKeywords',
    JSON.stringify({
      'expense:merchant:ta minh duc': { categoryId: 'cat_food', count: 10, updatedAt: new Date().toISOString() },
    })
  );
  const unmatchedRes = smartCategorize({
    note: 'Linh tinh tháng 12',
    rawText: 'VBAAVNVX. TA MINH DUC Chuyen tien',
    type: 'expense',
    categories: DEFAULT_CATEGORIES,
  });
  assertEqual(unmatchedRes.categoryId, 'cat_other_exp');
  assertEqual(unmatchedRes.matched, false);

  const emptyNoteSenderRes = smartCategorize({
    note: '',
    rawText: 'VBAAVNVX. TA MINH DUC Chuyen tien',
    type: 'expense',
    categories: DEFAULT_CATEGORIES,
  });
  assertEqual(emptyNoteSenderRes.categoryId, 'cat_other_exp');
  assertEqual(emptyNoteSenderRes.matched, false);
  clearLearnedKeywords();

  // Verify V3 + V4 migrations: cat_savings defaults to excludeFromExpenseReport: false
  // so Tiền phường tháng 12 IS included in Tổng chi, Calendar, Budgets, and MoM by default.
  const dbName = `iet_cat_v3_mig_${Date.now()}`;
  await new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ['wallets', 'categories', 'category_rules', 'notification_records', 'transactions', 'budgets', 'recurring_rules', 'settings', 'sync_outbox']) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['categories', 'settings'], 'readwrite');
      tx.objectStore('categories').put({ id: 'cat_bills', type: 'expense', nameVi: 'Hóa đơn & Viễn thông', nameEn: 'Bills & Telecom', icon: 'receipt', color: '#8B5CF6', sortOrder: 4, isSystem: true });
      tx.objectStore('categories').put({ id: 'cat_family', type: 'expense', nameVi: 'Gia đình & Hiếu hỉ', nameEn: 'Family & Gifts', icon: 'gift', color: '#D946EF', sortOrder: 8, isSystem: true });
      tx.objectStore('categories').put({ id: 'cat_other_exp', type: 'expense', nameVi: 'Chi khác', nameEn: 'Other Expense', icon: 'tag', color: '#64748B', sortOrder: 10, isSystem: true });
      tx.objectStore('categories').put({ id: 'cat_savings', type: 'expense', nameVi: 'Tích lũy & Tiết kiệm', nameEn: 'Savings & Accumulation', icon: 'piggyBank', color: '#10B981', sortOrder: 10, isSystem: true, excludeFromExpenseReport: true });
      tx.objectStore('settings').put({ id: 'user_settings', language: 'vi', theme: 'dark', walletsMigratedV2: true });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });

  const store = new LocalLedgerStore(dbName);
  await store.init();
  const snap = await store.getSnapshot();
  assert(snap.categories.some((c) => c.id === 'cat_savings' && c.excludeFromExpenseReport === false), 'V4 migration must set cat_savings excludeFromExpenseReport to false');
  assert(snap.categories.some((c) => c.id === 'cat_debt'), 'Migration must add cat_debt');
  assertEqual(snap.categories.find((c) => c.id === 'cat_bills').nameVi, 'Hóa đơn');
  assertEqual(snap.categories.find((c) => c.id === 'cat_family').nameVi, 'Gia đình');
  assert(snap.rules.some((r) => r.keywordNormalized === 'tien phuong' && r.categoryId === 'cat_savings'), 'Migration must seed tien phuong rule');

  await store.addWallet({ id: 'wallet_bidv', name: 'BIDV', type: 'bank', openingBalance: 21_960_663 });
  await store.addManualTransaction({ type: 'expense', amount: 6_000_000, walletId: 'wallet_bidv', categoryId: 'cat_savings', note: 'Tiền phường tháng 12', occurredAt: '2026-12-20T21:16:00+07:00' });
  await store.addManualTransaction({ type: 'expense', amount: 50_000, walletId: 'wallet_bidv', categoryId: 'cat_food', note: 'Phở', occurredAt: '2026-12-20T08:00:00+07:00' });

  const s1 = await store.getSnapshot();
  const bidvSum = computeWalletSummaries(s1.wallets, s1.transactions, s1.notificationRecords).find((w) => w.id === 'wallet_bidv');
  assertEqual(bidvSum.approvedBalance, 15_910_663, 'Wallet balance MUST deduct cat_savings');

  const cf1 = computeCashflowSummary(s1.transactions, '2026-12', s1.categories);
  assertEqual(cf1.expense, 6_050_000, 'Cashflow expense must include cat_savings by default');
  const cal1 = buildMonthlyCalendarGrid('2026-12', s1.transactions, s1.categories);
  assertEqual(cal1.totalExpense, 6_050_000, 'Calendar totalExpense must include cat_savings by default');
  assertEqual(cal1.days[19].expense, 6_050_000, 'Day 20 calendar cell must include 6,000,000 tiền phường');
  const bud1 = computeBudgetProgress([{ id: 'b1', monthKey: 'default', categoryId: null, limitAmount: 5_000_000 }], s1.transactions, s1.categories, '2026-12');
  assertEqual(bud1[0].spent, 6_050_000, 'Overall budget must include cat_savings by default');
  const mom1 = computeMonthOverMonth(s1.transactions, s1.categories, '2026-12');
  assertEqual(mom1.currentTotal, 6_050_000, 'MoM total must include cat_savings by default');
  assert(mom1.categoryDeltas.some((d) => d.category.id === 'cat_savings'), 'MoM deltas must include cat_savings by default');

  // Toggling excludeFromExpenseReport ON still excludes from reports/budgets while keeping wallet balance exact
  await store.updateCategory('cat_savings', { excludeFromExpenseReport: true });
  const s2 = await store.getSnapshot();
  const cf2 = computeCashflowSummary(s2.transactions, '2026-12', s2.categories);
  assertEqual(cf2.expense, 50_000, 'Toggling excludeFromExpenseReport on must exclude cat_savings from reports');

  store.db?.close();
  if (typeof indexedDB !== 'undefined' && indexedDB.deleteDatabase) {
    indexedDB.deleteDatabase(dbName);
  }
});

// 31. Dedicated Savings & Accumulation summary (monthly, all-time + savings wallets, no double-count & payouts)
await test('computeSavingsAccumulationSummary totals, savings wallets without double-count & payouts', () => {
  const wallets = [
    { id: 'wallet_bidv', name: 'BIDV', type: 'bank', openingBalance: 20_000_000, isArchived: false },
    { id: 'wallet_saving', name: 'Sổ tiết kiệm', type: 'savings', openingBalance: 10_000_000, isArchived: false },
    { id: 'wallet_inv', name: 'Quỹ tích lũy', type: 'investment', openingBalance: 2_000_000, isArchived: false },
  ];
  const txs = [
    { id: 's1', type: 'expense', amount: 6_000_000, walletId: 'wallet_bidv', categoryId: 'cat_savings', note: 'Tiền phường t12', occurredAt: '2026-12-20T21:16:00+07:00' },
    { id: 's2', type: 'expense', amount: 5_000_000, walletId: 'wallet_bidv', categoryId: 'cat_savings', note: 'Tiền phường t11', occurredAt: '2026-11-20T20:00:00+07:00' },
    // Internal transfer BIDV -> Sổ tiết kiệm: must NOT be double-counted in allTimeTxTotal
    { id: 's3', type: 'transfer', amount: 3_000_000, walletId: 'wallet_bidv', toWalletId: 'wallet_saving', categoryId: null, note: 'Gửi tiết kiệm', occurredAt: '2026-12-10T10:00:00+07:00' },
    // Payout income ("Bốc họ") appears in history as positive payout entry
    { id: 's4', type: 'income', amount: 12_000_000, walletId: 'wallet_bidv', categoryId: 'cat_other_inc', note: 'Bốc họ cuối năm', occurredAt: '2026-12-22T09:00:00+07:00' },
    // Unrelated food expense ignored
    { id: 's5', type: 'expense', amount: 50_000, walletId: 'wallet_bidv', categoryId: 'cat_food', note: 'Phở', occurredAt: '2026-12-18T08:00:00+07:00' },
  ];

  const summary = computeSavingsAccumulationSummary(wallets, txs, DEFAULT_CATEGORIES, [], '2026-12');
  assertEqual(summary.monthTotal, 6_000_000);
  assertEqual(summary.allTimeTxTotal, 11_000_000);
  assertEqual(summary.walletSavingsTotal, 15_000_000); // 10M + 3M transfer + 2M investment
  assertEqual(summary.allTimeTotal, 26_000_000); // 11M txs + 15M wallets (no double-count of 3M transfer)
  assertEqual(summary.payoutTotal, 12_000_000);
  assertEqual(summary.savingsWallets.length, 2);
  assertEqual(summary.entries.length, 3);
  assertEqual(summary.entries[0].kind, 'payout');
  assertEqual(summary.entries[0].tx.id, 's4');
  assertEqual(summary.entries[1].kind, 'contribution');
  assertEqual(summary.entries[1].tx.id, 's1');
  assertEqual(summary.monthlyBreakdown.length, 2);
  assertEqual(summary.monthlyBreakdown[0].monthKey, '2026-12');
  assertEqual(summary.monthlyBreakdown[0].contributed, 6_000_000);
  assertEqual(summary.monthlyBreakdown[0].payouts, 12_000_000);
  assertEqual(summary.monthlyBreakdown[1].monthKey, '2026-11');
  assertEqual(summary.monthlyBreakdown[1].contributed, 5_000_000);
});

// 32. 7 new Vietnamese personal finance categories, updated smartCategorizer rules & safe V5 migration
await test('7 new categories, updated smartCategorizer rules & non-destructive V5 migration', async () => {
  const expectedNew = [
    ['cat_vehicle', 'expense', 'Xe cộ & Bảo dưỡng', 'wrench'],
    ['cat_personal_care', 'expense', 'Chăm sóc cá nhân', 'sparkles'],
    ['cat_subscriptions', 'expense', 'Dịch vụ & Đăng ký', 'creditCard'],
    ['cat_travel', 'expense', 'Du lịch', 'plane'],
    ['cat_work', 'expense', 'Công việc', 'briefcase'],
    ['cat_side_income', 'income', 'Thu nhập phụ', 'laptop'],
    ['cat_debt_repay', 'income', 'Thu nợ & Hoàn ứng', 'arrowDownLeft'],
  ];
  for (const [id, type, nameVi, iconName] of expectedNew) {
    const found = DEFAULT_CATEGORIES.find((c) => c.id === id);
    assert(Boolean(found), `Missing default category ${id}`);
    assertEqual(found.type, type, `Type mismatch for ${id}`);
    assertEqual(found.nameVi, nameVi, `Name mismatch for ${id}`);
    assertEqual(found.icon, iconName, `Icon mismatch for ${id}`);
  }

  clearLearnedKeywords();

  const cases = [
    ['expense', 'Sửa xe', '', 'cat_vehicle'],
    ['expense', 'thay nhớt', '', 'cat_vehicle'],
    ['expense', 'bảo dưỡng', '', 'cat_vehicle'],
    ['expense', 'rửa xe', '', 'cat_vehicle'],
    ['expense', 'vá xe', '', 'cat_vehicle'],
    ['expense', 'thay lốp', '', 'cat_vehicle'],
    ['expense', 'phụ tùng', '', 'cat_vehicle'],
    ['expense', 'bảo hiểm xe', '', 'cat_vehicle'],
    ['expense', 'đăng kiểm', '', 'cat_vehicle'],
    ['expense', 'gara oto', '', 'cat_vehicle'],
    ['expense', '', 'HKD SC NTL TRUONG HAI MOTOR, tai VPBank', 'cat_vehicle'],
    ['expense', 'đổ xăng', '', 'cat_transport'],
    ['expense', 'Grab đi làm', '', 'cat_transport'],
    ['expense', 'xe buýt', '', 'cat_transport'],
    ['expense', 'vé tàu', '', 'cat_transport'],
    ['expense', 'gửi xe', '', 'cat_transport'],
    ['expense', 'Cắt tóc', '', 'cat_personal_care'],
    ['expense', 'Dầu gội', '', 'cat_personal_care'],
    ['expense', 'sữa rửa mặt', '', 'cat_personal_care'],
    ['expense', 'gillet', '', 'cat_personal_care'],
    ['expense', 'dao cạo', '', 'cat_personal_care'],
    ['expense', 'kem đánh răng', '', 'cat_personal_care'],
    ['expense', 'mỹ phẩm', '', 'cat_personal_care'],
    ['expense', 'skincare', '', 'cat_personal_care'],
    ['expense', 'nước hoa', '', 'cat_personal_care'],
    ['expense', 'spa', '', 'cat_personal_care'],
    ['expense', 'Netflix', '', 'cat_subscriptions'],
    ['expense', 'Spotify', '', 'cat_subscriptions'],
    ['expense', 'iCloud', '', 'cat_subscriptions'],
    ['expense', 'YouTube Premium', '', 'cat_subscriptions'],
    ['expense', 'ChatGPT Plus', '', 'cat_subscriptions'],
    ['expense', 'Gemini', '', 'cat_subscriptions'],
    ['expense', 'Claude Pro', '', 'cat_subscriptions'],
    ['expense', 'Google One', '', 'cat_subscriptions'],
    ['expense', 'Adobe', '', 'cat_subscriptions'],
    ['expense', 'domain', '', 'cat_subscriptions'],
    ['expense', 'hosting', '', 'cat_subscriptions'],
    ['expense', 'gia hạn gói tháng', '', 'cat_subscriptions'],
    ['expense', 'Du lịch Đà Lạt', '', 'cat_travel'],
    ['expense', 'khách sạn', '', 'cat_travel'],
    ['expense', 'homestay', '', 'cat_travel'],
    ['expense', 'vé máy bay', '', 'cat_travel'],
    ['expense', 'Agoda', '', 'cat_travel'],
    ['expense', 'Booking', '', 'cat_travel'],
    ['expense', 'Traveloka', '', 'cat_travel'],
    ['expense', 'resort', '', 'cat_travel'],
    ['expense', 'Tiếp khách', '', 'cat_work'],
    ['expense', 'văn phòng phẩm', '', 'cat_work'],
    ['expense', 'in ấn', '', 'cat_work'],
    ['expense', 'công tác', '', 'cat_work'],
    ['expense', 'phần mềm', '', 'cat_work'],
    ['income', 'Freelance thiết kế', '', 'cat_side_income'],
    ['income', 'làm thêm cuối tuần', '', 'cat_side_income'],
    ['income', 'bán đồ cũ', '', 'cat_side_income'],
    ['income', 'hoa hồng', '', 'cat_side_income'],
    ['income', 'bạn trả nợ', '', 'cat_debt_repay'],
    ['income', 'công ty hoàn ứng', '', 'cat_debt_repay'],
    ['income', 'chia bill', '', 'cat_debt_repay'],
    ['income', 'trả tiền ăn trưa', '', 'cat_debt_repay'],
    ['income', 'thu nợ', '', 'cat_debt_repay'],
  ];
  for (const [txType, note, rawText, expectedCatId] of cases) {
    const res = smartCategorize({ note, rawText, type: txType, categories: DEFAULT_CATEGORIES });
    assertEqual(res.matched, true, `Expected matched=true for [${txType}] "${note || rawText}"`);
    assertEqual(res.categoryId, expectedCatId, `Expected ${expectedCatId} for [${txType}] "${note || rawText}", got ${res.categoryId}`);
  }

  // Safe non-destructive V5 migration test
  const dbName = `iet_cat_v5_mig_${Date.now()}`;
  await new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const sName of ['wallets', 'categories', 'transactions', 'notification_records', 'category_rules', 'budgets', 'recurring_rules', 'settings', 'sync_outbox']) {
        if (!db.objectStoreNames.contains(sName)) db.createObjectStore(sName, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['categories', 'category_rules', 'settings'], 'readwrite');
      tx.objectStore('categories').put({ id: 'cat_transport', type: 'expense', nameVi: 'Di chuyển', nameEn: 'Transport', icon: 'car', color: '#0EA5E9', sortOrder: 2, isSystem: true });
      tx.objectStore('categories').put({ id: 'cat_custom_travel', type: 'expense', nameVi: 'Du lịch', nameEn: 'Trips', icon: 'plane', color: '#0891B2', sortOrder: 11, isSystem: false });
      tx.objectStore('categories').put({ id: 'cat_other_exp', type: 'expense', nameVi: 'Chi khác', nameEn: 'Other Expense', icon: 'tag', color: '#64748B', sortOrder: 12, isSystem: true });
      tx.objectStore('categories').put({ id: 'cat_other_inc', type: 'income', nameVi: 'Thu khác', nameEn: 'Other Income', icon: 'tag', color: '#3B82F6', sortOrder: 16, isSystem: true });
      tx.objectStore('category_rules').put({ id: 'rule_seed_old_sua', keywordNormalized: 'sua xe', categoryId: 'cat_transport', type: 'expense', source: 'seed', hitCount: 1 });
      tx.objectStore('category_rules').put({ id: 'rule_user_netflix', keywordNormalized: 'netflix', categoryId: 'cat_entertainment', type: 'expense', source: 'user_learned', hitCount: 4 });
      tx.objectStore('settings').put({
        id: 'user_settings',
        language: 'vi',
        theme: 'dark',
        walletsMigratedV2: true,
        categoriesMigratedV3: true,
        categoriesMigratedV4: true,
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });

  const store = new LocalLedgerStore(dbName);
  await store.init();
  const snap = await store.getSnapshot();

  assert(snap.categories.some((c) => c.id === 'cat_custom_travel' && c.nameEn === 'Trips'), 'Custom Du lịch must stay untouched');
  assert(!snap.categories.some((c) => c.id === 'cat_travel'), 'Must not duplicate existing Du lịch category');
  for (const id of ['cat_vehicle', 'cat_personal_care', 'cat_subscriptions', 'cat_work', 'cat_side_income', 'cat_debt_repay']) {
    assert(snap.categories.some((c) => c.id === id), `V5 migration must add missing category ${id}`);
  }
  assertEqual(snap.categories.find((c) => c.id === 'cat_other_exp').sortOrder, 17);
  assertEqual(snap.categories.find((c) => c.id === 'cat_other_inc').sortOrder, 23);

  const suaXeRule = snap.rules.find((r) => r.type === 'expense' && r.keywordNormalized === 'sua xe');
  assertEqual(suaXeRule.categoryId, 'cat_vehicle', 'Old seeded sua xe rule must migrate to cat_vehicle');
  const netflixRule = snap.rules.find((r) => r.type === 'expense' && r.keywordNormalized === 'netflix');
  assertEqual(netflixRule.categoryId, 'cat_entertainment', 'user_learned netflix rule must NOT be overwritten');
  const homestayRule = snap.rules.find((r) => r.type === 'expense' && r.keywordNormalized === 'homestay');
  assertEqual(homestayRule.categoryId, 'cat_custom_travel', 'New travel seed rule should bind to preserved custom Du lịch ID');

  const resolvedCustomTravel = smartCategorize({
    note: 'homestay đà lạt',
    type: 'expense',
    categories: snap.categories,
  });
  assertEqual(resolvedCustomTravel.categoryId, 'cat_custom_travel');

  store.db?.close();
  if (typeof indexedDB !== 'undefined' && indexedDB.deleteDatabase) {
    indexedDB.deleteDatabase(dbName);
  }
});

// 33. Group Fund pure math, allocation validation, ledger & Zalo settlement text
await test('Group Fund pure math (splitAmountEvenly, validateExpenseAllocations, computeGroupLedger, formatGroupSettlementText)', () => {
  // Exact integer VND rounding without losing 1 ₫
  const s1 = splitAmountEvenly(100_000, ['m1', 'm2', 'm3']);
  assertEqual(s1.length, 3);
  assertEqual(s1[0].amount, 33_334);
  assertEqual(s1[1].amount, 33_333);
  assertEqual(s1[2].amount, 33_333);
  assertEqual(s1.reduce((acc, r) => acc + r.amount, 0), 100_000);

  const s2 = splitAmountEvenly(10, ['a', 'b', 'c']);
  assertEqual(s2.map((r) => r.amount).join(','), '4,3,3');

  const s3 = splitAmountEvenly(248_000, ['a', 'b', 'c', 'd', 'e']);
  assertEqual(s3.every((r) => r.amount === 49_600), true);
  assertEqual(splitAmountEvenly(50_000, []).length, 0);

  // Allocation validation — equal & custom (exact, under, over, empty)
  const vEqual = validateExpenseAllocations({
    totalAmount: 100_000,
    splitMode: 'equal',
    selectedMemberIds: ['m1', 'm2', 'm3'],
    personalNotes: { m1: '  Phở bò  ' },
  });
  assertEqual(vEqual.valid, true);
  assertEqual(vEqual.status, 'exact');
  assertEqual(vEqual.allocSum, 100_000);
  assertEqual(vEqual.allocations[0].personalNote, 'Phở bò');

  const vCustomUnder = validateExpenseAllocations({
    totalAmount: 200_000,
    splitMode: 'custom',
    selectedMemberIds: ['m1', 'm2'],
    customAmounts: { m1: 45_000, m2: 55_000 },
  });
  assertEqual(vCustomUnder.valid, false);
  assertEqual(vCustomUnder.status, 'under');
  assertEqual(vCustomUnder.diff, 100_000);

  const vCustomOver = validateExpenseAllocations({
    totalAmount: 100_000,
    splitMode: 'custom',
    selectedMemberIds: ['m1', 'm2'],
    customAmounts: { m1: 70_000, m2: 50_000 },
  });
  assertEqual(vCustomOver.valid, false);
  assertEqual(vCustomOver.status, 'over');
  assertEqual(vCustomOver.diff, -20_000);

  const vCustomExact = validateExpenseAllocations({
    totalAmount: 200_000,
    splitMode: 'custom',
    selectedMemberIds: ['m1', 'm2', 'm4'],
    customAmounts: { m1: 45_000, m2: 55_000, m4: 100_000 },
    personalNotes: { m1: 'Phở bò tái', m4: 'Phở + trà đá' },
  });
  assertEqual(vCustomExact.valid, true);
  assertEqual(vCustomExact.status, 'exact');
  assertEqual(vCustomExact.diff, 0);

  const vEmpty = validateExpenseAllocations({ totalAmount: 100_000, selectedMemberIds: [] });
  assertEqual(vEmpty.valid, false);
  assertEqual(vEmpty.status, 'empty');

  // computeGroupLedger — N/N & A<N badges, personal notes, negative member count
  const group = {
    id: 'grp_1',
    name: 'Quỹ phòng trọ',
    defaultContribution: 500_000,
    members: [
      { id: 'm1', name: 'An', isArchived: false, sortOrder: 1 },
      { id: 'm2', name: 'Bình', isArchived: false, sortOrder: 2 },
      { id: 'm3', name: 'Cường', isArchived: false, sortOrder: 3 },
      { id: 'm4', name: 'Dũng', isArchived: false, sortOrder: 4 },
    ],
  };
  const entries = [
    { id: 'e1', groupId: 'grp_1', kind: 'contribution', memberId: 'm1', amount: 500_000, title: 'Đóng quỹ T12', occurredAt: '2026-12-01T10:00:00Z' },
    { id: 'e2', groupId: 'grp_1', kind: 'contribution', memberId: 'm2', amount: 500_000, title: 'Đóng quỹ T12', occurredAt: '2026-12-01T10:00:00Z' },
    { id: 'e3', groupId: 'grp_1', kind: 'contribution', memberId: 'm3', amount: 500_000, title: 'Đóng quỹ T12', occurredAt: '2026-12-01T10:00:00Z' },
    { id: 'e4', groupId: 'grp_1', kind: 'contribution', memberId: 'm4', amount: 100_000, title: 'Đóng lẻ', occurredAt: '2026-12-02T10:00:00Z' },
    {
      id: 'e5', groupId: 'grp_1', kind: 'expense', title: 'Tiền điện', amount: 200_000, splitMode: 'equal',
      allocations: [
        { memberId: 'm1', amount: 50_000, personalNote: '' },
        { memberId: 'm2', amount: 50_000, personalNote: '' },
        { memberId: 'm3', amount: 50_000, personalNote: '' },
        { memberId: 'm4', amount: 50_000, personalNote: '' },
      ],
      occurredAt: '2026-12-05T12:00:00Z',
    },
    {
      id: 'e6', groupId: 'grp_1', kind: 'expense', title: 'Ăn sáng', amount: 200_000, splitMode: 'custom',
      allocations: [
        { memberId: 'm1', amount: 45_000, personalNote: 'Phở bò tái' },
        { memberId: 'm2', amount: 55_000, personalNote: 'Phở đặc biệt' },
        { memberId: 'm4', amount: 100_000, personalNote: 'Phở + trà đá' },
      ],
      occurredAt: '2026-12-06T08:00:00Z',
    },
    // Entry belonging to another group must be ignored
    { id: 'e_other', groupId: 'grp_other', kind: 'contribution', memberId: 'x1', amount: 999_000, title: 'Other', occurredAt: '2026-12-07T08:00:00Z' },
  ];

  const ledger = computeGroupLedger(group, entries);
  assertEqual(ledger.totalCollected, 1_600_000);
  assertEqual(ledger.totalSpent, 400_000);
  assertEqual(ledger.fundBalance, 1_200_000);
  assertEqual(ledger.negativeMemberCount, 1);

  const expAll = ledger.annotatedEntries.find((a) => a.entry.id === 'e5');
  assertEqual(expAll.isAllMembers, true);
  assertEqual(expAll.participantCount, 4);
  assertEqual(expAll.activeMemberCount, 4);

  const expSub = ledger.annotatedEntries.find((a) => a.entry.id === 'e6');
  assertEqual(expSub.isAllMembers, false);
  assertEqual(expSub.participantCount, 3);
  assertEqual(expSub.participantNames.join(', '), 'An, Bình, Dũng');

  const an = ledger.memberLedgers.find((r) => r.member.id === 'm1');
  assertEqual(an.balance, 405_000);
  assertEqual(an.history[0].title, 'Ăn sáng');
  assertEqual(an.history[0].personalNote, 'Phở bò tái');
  assertEqual(an.history[0].signedAmount, -45_000);

  const dung = ledger.memberLedgers.find((r) => r.member.id === 'm4');
  assertEqual(dung.balance, -50_000);

  const zaloVi = formatGroupSettlementText(group, ledger, 'vi', new Date(2026, 11, 26));
  assert(zaloVi.includes('Quỹ phòng trọ'), 'Zalo text must include group name');
  assert(zaloVi.includes('26/12/2026'), 'Zalo text must include formatted date');
  assert(zaloVi.includes('1.200.000 ₫'), 'Zalo text must include fund balance');
  assert(zaloVi.includes('Dũng: -50.000 ₫ (Cần đóng thêm 50.000 ₫)'), 'Zalo text must highlight negative member debt');
});

// 34. IndexedDB v1->v2 upgrade, Group CRUD, member archive safety & strict personal ledger isolation
await test('IndexedDB v1->v2 upgrade, group CRUD, member archiving & personal ledger isolation', async () => {
  const dbName = `iet_groups_v2_${Date.now()}`;
  await new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const sName of ['wallets', 'categories', 'transactions', 'notification_records', 'category_rules', 'budgets', 'recurring_rules', 'settings', 'sync_outbox']) {
        if (!db.objectStoreNames.contains(sName)) db.createObjectStore(sName, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['wallets', 'transactions', 'settings'], 'readwrite');
      tx.objectStore('wallets').put({ id: 'wallet_bidv', name: 'BIDV', type: 'bank', openingBalance: 10_000_000, isArchived: false, sortOrder: 1 });
      tx.objectStore('transactions').put({ id: 'tx_keep', type: 'expense', amount: 80_000, walletId: 'wallet_bidv', categoryId: 'cat_food', note: 'Cơm trưa', occurredAt: '2026-12-10T12:00:00+07:00' });
      tx.objectStore('settings').put({ id: 'user_settings', language: 'vi', theme: 'dark', walletsMigratedV2: true, categoriesMigratedV3: true, categoriesMigratedV4: true, categoriesMigratedV5: true });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });

  const store = new LocalLedgerStore(dbName);
  await store.init();
  assert(store.db.objectStoreNames.contains('groups'), 'v2 upgrade must create groups store');
  assert(store.db.objectStoreNames.contains('group_entries'), 'v2 upgrade must create group_entries store');

  const s0 = await store.getSnapshot();
  assertEqual(s0.wallets.length, 1, 'v2 upgrade must preserve wallets');
  assertEqual(s0.transactions.length, 1, 'v2 upgrade must preserve transactions');
  assertEqual(s0.groups.length, 0);
  const outboxBefore = await store.getAll('sync_outbox');

  // Create group with 4 members
  const grp = await store.createGroup({ name: 'Quỹ phòng trọ', defaultContribution: 500_000, memberNames: ['An', 'Bình', 'Cường', 'Dũng'] });
  const [mAn, mBinh, mCuong, mDung] = grp.members;

  // Batch & single contributions
  const batch = await store.addGroupContributions(grp.id, [
    { memberId: mAn.id, amount: 500_000, title: 'Đóng quỹ T12', occurredAt: '2026-12-01T10:00:00Z' },
    { memberId: mBinh.id, amount: 500_000, title: 'Đóng quỹ T12', occurredAt: '2026-12-01T10:00:00Z' },
  ]);
  assertEqual(batch.length, 2);
  assert(Boolean(batch[0].batchId) && batch[0].batchId === batch[1].batchId, 'Batch contributions must share batchId');

  const single = await store.addGroupContributions(grp.id, [
    { memberId: mDung.id, amount: 100_000, title: 'Đóng lẻ', occurredAt: '2026-12-02T10:00:00Z' },
  ]);
  await store.updateGroupContribution(single[0].id, { amount: 150_000, title: 'Đóng lẻ thêm' });

  // Expense sum validation rejects mismatch
  let threwMismatch = false;
  try {
    await store.addGroupExpense(grp.id, {
      title: 'Invalid',
      amount: 100_000,
      splitMode: 'custom',
      allocations: [{ memberId: mAn.id, amount: 60_000 }],
    });
  } catch {
    threwMismatch = true;
  }
  assertEqual(threwMismatch, true, 'addGroupExpense must reject mismatched allocation sum');

  // Valid expense & edit
  const exp = await store.addGroupExpense(grp.id, {
    title: 'Ăn sáng',
    amount: 200_000,
    splitMode: 'custom',
    allocations: [
      { memberId: mAn.id, amount: 80_000, personalNote: 'Phở' },
      { memberId: mDung.id, amount: 120_000, personalNote: 'Bún' },
    ],
  });
  await store.updateGroupExpense(exp.id, {
    amount: 220_000,
    allocations: [
      { memberId: mAn.id, amount: 90_000, personalNote: 'Phở bò tái' },
      { memberId: mDung.id, amount: 130_000, personalNote: 'Bún + trà' },
    ],
  });

  // Update group: remove referenced member mDung (must archive!) and unreferenced mCuong (must delete!)
  const updatedGrp = await store.updateGroup(grp.id, {
    name: 'Quỹ trọ Q4',
    members: [
      { id: mAn.id, name: 'An Nguyễn' },
      { id: mBinh.id, name: 'Bình' },
    ],
  });
  assertEqual(updatedGrp.name, 'Quỹ trọ Q4');
  assert(!updatedGrp.members.some((m) => m.id === mCuong.id), 'Unreferenced removed member should be deleted');
  const archivedDung = updatedGrp.members.find((m) => m.id === mDung.id);
  assert(Boolean(archivedDung && archivedDung.isArchived === true), 'Referenced removed member must be archived to preserve ledger');

  // Personal ledger & sync_outbox MUST stay untouched
  const s1 = await store.getSnapshot();
  const cf = computeCashflowSummary(s1.transactions, '2026-12', s1.categories);
  assertEqual(cf.expense, 80_000, 'Group entries must not affect personal cashflow reports');
  assertEqual(cf.income, 0);
  const outboxAfter = await store.getAll('sync_outbox');
  assertEqual(outboxAfter.length, outboxBefore.length, 'Group writes must never enqueue to personal sync_outbox');

  // Delete single entry recalculates cleanly
  await store.deleteGroupEntry(batch[1].id);
  const s2 = await store.getSnapshot();
  const led2 = computeGroupLedger(s2.groups[0], s2.groupEntries);
  assertEqual(led2.totalCollected, 650_000); // 500k An + 150k Dung
  assertEqual(led2.totalSpent, 220_000);
  assertEqual(led2.fundBalance, 430_000);

  // clearHistory preserves groups & group_entries
  await store.clearHistory({ resetBalances: true });
  const s3 = await store.getSnapshot();
  assertEqual(s3.transactions.length, 0);
  assertEqual(s3.groups.length, 1, 'clearHistory must preserve groups');
  assertEqual(s3.groupEntries.length, 3, 'clearHistory must preserve group_entries');

  // Create & delete a second group
  const grp2 = await store.createGroup({ name: 'Đi Đà Lạt', defaultContribution: 0, memberNames: ['X'] });
  assertEqual((await store.getSnapshot()).groups.length, 2);
  await store.deleteGroup(grp2.id);
  assertEqual((await store.getSnapshot()).groups.length, 1);

  // resetAllData clears groups & group_entries
  await store.resetAllData();
  const s4 = await store.getSnapshot();
  assertEqual(s4.groups.length, 0, 'resetAllData must clear groups');
  assertEqual(s4.groupEntries.length, 0, 'resetAllData must clear group_entries');

  store.db?.close();
  if (typeof indexedDB !== 'undefined' && indexedDB.deleteDatabase) {
    indexedDB.deleteDatabase(dbName);
  }
});

const passed = results.filter((r) => r.ok).length;
const failed = results.filter((r) => !r.ok).length;

const summaryEl = document.getElementById('summary');
summaryEl.className = `summary ${failed === 0 ? 'pass' : 'fail'}`;
summaryEl.textContent = `${passed}/${results.length} tests passed (${failed} failed)`;

const resultsEl = document.getElementById('results');
resultsEl.innerHTML = results
  .map(
    (r) => `<div class="case ${r.ok ? 'pass' : 'fail'}">
      <strong>${r.ok ? 'PASS' : 'FAIL'}</strong>: ${r.name}${r.error ? ` — ${r.error}` : ''}
    </div>`
  )
  .join('');

window.__TEST_RESULTS__ = { passed, failed, total: results.length, results };
