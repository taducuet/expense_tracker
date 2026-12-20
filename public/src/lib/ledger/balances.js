/**
 * Pure deterministic ledger selectors for wallet balances, Số dư discrepancies,
 * monthly cashflow, budget alerts (80% / 100%), and Month-over-Month comparisons.
 *
 * INVARIANT: Pending and ignored notification_records NEVER affect approvedBalance
 * or income/expense reports. Only user-approved `transactions` do.
 */

/**
 * Return 'YYYY-MM' in Asia/Ho_Chi_Minh (+07:00) for an ISO timestamp.
 * @param {string} isoString
 * @returns {string}
 */
export function toMonthKey(isoString) {
  if (!isoString) return '';
  const m = String(isoString).match(/^(\d{4}-\d{2})/);
  if (m) return m[1];
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${mo}`;
}

/**
 * Return 'YYYY-MM-DD' date key for grouping transactions or rollover records.
 * @param {string} isoString
 * @returns {string}
 */
export function toDateKey(isoString) {
  if (!isoString) return '';
  const m = String(isoString).match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

/**
 * Return previous month key 'YYYY-MM'.
 * @param {string} monthKey
 * @returns {string}
 */
export function getPreviousMonthKey(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

/**
 * Compute per-wallet approved balance vs latest bank-reported Số dư.
 * @param {Array<object>} wallets
 * @param {Array<object>} transactions - Approved ledger entries ONLY
 * @param {Array<object>} notificationRecords
 */
export function computeWalletSummaries(wallets, transactions = [], notificationRecords = []) {
  const deltaByWallet = new Map();
  for (const w of wallets) {
    deltaByWallet.set(w.id, 0);
  }

  for (const tx of transactions) {
    const amt = Math.round(Number(tx.amount) || 0);
    if (tx.type === 'income') {
      deltaByWallet.set(tx.walletId, (deltaByWallet.get(tx.walletId) || 0) + amt);
    } else if (tx.type === 'expense') {
      deltaByWallet.set(tx.walletId, (deltaByWallet.get(tx.walletId) || 0) - amt);
    } else if (tx.type === 'transfer') {
      deltaByWallet.set(tx.walletId, (deltaByWallet.get(tx.walletId) || 0) - amt);
      if (tx.toWalletId) {
        deltaByWallet.set(tx.toWalletId, (deltaByWallet.get(tx.toWalletId) || 0) + amt);
      }
    }
  }

  const pendingCounts = new Map();
  for (const rec of notificationRecords) {
    if (rec.status === 'pending' && rec.walletId) {
      pendingCounts.set(rec.walletId, (pendingCounts.get(rec.walletId) || 0) + 1);
    }
  }

  return wallets
    .filter((w) => !w.isArchived)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
    .map((w) => {
      const approvedBalance = Math.round(Number(w.openingBalance) || 0) + (deltaByWallet.get(w.id) || 0);
      const hasBankBalance = w.latestBankBalance !== null && w.latestBankBalance !== undefined;
      const bankDiscrepancy = hasBankBalance ? Math.round(w.latestBankBalance) - approvedBalance : null;
      return {
        ...w,
        approvedBalance,
        bankDiscrepancy,
        pendingCount: pendingCounts.get(w.id) || 0,
      };
    });
}

/**
 * Return a Set of category IDs marked `excludeFromExpenseReport: true`.
 * @param {Array<object>} [categories=[]]
 * @returns {Set<string>}
 */
function buildExcludedExpenseCategorySet(categories = []) {
  const excluded = new Set();
  for (const c of Array.isArray(categories) ? categories : []) {
    if (c && c.excludeFromExpenseReport === true && c.id) {
      excluded.add(c.id);
    }
  }
  return excluded;
}

/**
 * Compute monthly income, expense, net cashflow (strictly excluding transfers and excluded categories), and category breakdown.
 * @param {Array<object>} transactions
 * @param {string} monthKey
 * @param {Array<object>} [categories=[]]
 */
export function computeCashflowSummary(transactions = [], monthKey, categories = []) {
  let income = 0;
  let expense = 0;
  const byCategory = new Map();
  const byDay = new Map();
  const excludedCatIds = buildExcludedExpenseCategorySet(categories);

  for (const tx of transactions) {
    if (toMonthKey(tx.occurredAt) !== monthKey) continue;
    if (tx.type === 'transfer') continue;

    const amt = Math.round(Number(tx.amount) || 0);
    const day = Number(toDateKey(tx.occurredAt).slice(8, 10)) || 1;
    const dayBucket = byDay.get(day) || { day, income: 0, expense: 0 };

    if (tx.type === 'income') {
      income += amt;
      dayBucket.income += amt;
      byDay.set(day, dayBucket);
    } else if (tx.type === 'expense') {
      const catId = tx.categoryId || 'cat_other_exp';
      if (excludedCatIds.has(catId)) continue;
      expense += amt;
      dayBucket.expense += amt;
      byCategory.set(catId, (byCategory.get(catId) || 0) + amt);
      byDay.set(day, dayBucket);
    }
  }

  return {
    monthKey,
    income,
    expense,
    net: income - expense,
    savingsRate: income > 0 ? Math.round(((income - expense) / income) * 100) : 0,
    byCategory,
    byDay,
  };
}

/**
 * Build a Monday-first (T2..CN) monthly calendar grid aggregating daily income/expense
 * (strictly excluding transfers and excluded categories from totals) while attaching all day transactions for drill-down.
 * @param {string} monthKey - 'YYYY-MM'
 * @param {Array<object>} [transactions=[]]
 * @param {Array<object>} [categories=[]]
 */
export function buildMonthlyCalendarGrid(monthKey, transactions = [], categories = []) {
  const [year, month] = String(monthKey || '').split('-').map(Number);
  if (!year || !month) {
    return {
      monthKey: '',
      year: 0,
      month: 0,
      daysInMonth: 0,
      leadingBlanks: 0,
      days: [],
      totalIncome: 0,
      totalExpense: 0,
      net: 0,
      monthTransactions: [],
    };
  }

  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDow = new Date(year, month - 1, 1).getDay(); // 0=Sun..6=Sat
  const leadingBlanks = (firstDow + 6) % 7; // Mon=0..Sun=6
  const excludedCatIds = buildExcludedExpenseCategorySet(categories);

  const days = [];
  for (let day = 1; day <= daysInMonth; day++) {
    days.push({
      day,
      dateKey: `${monthKey}-${String(day).padStart(2, '0')}`,
      income: 0,
      expense: 0,
      txCount: 0,
      transactions: [],
    });
  }

  const monthTransactions = transactions
    .filter((tx) => toMonthKey(tx.occurredAt) === monthKey)
    .sort((a, b) => String(b.occurredAt || '').localeCompare(String(a.occurredAt || '')));

  let totalIncome = 0;
  let totalExpense = 0;

  for (const tx of monthTransactions) {
    const day = Number(toDateKey(tx.occurredAt).slice(8, 10));
    const cell = day >= 1 && day <= daysInMonth ? days[day - 1] : null;
    if (!cell) continue;

    const amt = Math.round(Number(tx.amount) || 0);
    cell.transactions.push(tx);
    cell.txCount += 1;

    if (tx.type === 'income') {
      cell.income += amt;
      totalIncome += amt;
    } else if (tx.type === 'expense') {
      if (excludedCatIds.has(tx.categoryId || 'cat_other_exp')) continue;
      cell.expense += amt;
      totalExpense += amt;
    }
  }

  return {
    monthKey,
    year,
    month,
    daysInMonth,
    leadingBlanks,
    days,
    totalIncome,
    totalExpense,
    net: totalIncome - totalExpense,
    monthTransactions,
  };
}

/**
 * Compute monthly budget progress and 80%/100% alert status.
 */
export function computeBudgetProgress(budgets = [], transactions = [], categories = [], monthKey) {
  const cashflow = computeCashflowSummary(transactions, monthKey, categories);
  const activeBudgets = new Map();

  // 'default' budgets apply unless overridden by a month-specific budget
  for (const b of budgets) {
    if (b.monthKey === 'default') {
      activeBudgets.set(b.categoryId || '__overall__', b);
    }
  }
  for (const b of budgets) {
    if (b.monthKey === monthKey) {
      activeBudgets.set(b.categoryId || '__overall__', b);
    }
  }

  const catMap = new Map(categories.map((c) => [c.id, c]));
  const results = [];

  for (const b of activeBudgets.values()) {
    const spent = b.categoryId ? (cashflow.byCategory.get(b.categoryId) || 0) : cashflow.expense;
    const limit = Math.round(Number(b.limitAmount) || 0);
    const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0;
    const status = pct >= 100 ? 'exceeded' : pct >= 80 ? 'warning' : 'ok';
    results.push({
      ...b,
      category: b.categoryId ? catMap.get(b.categoryId) || null : null,
      spent,
      remaining: limit - spent,
      pct,
      status,
    });
  }

  return results.sort((a, b) => (a.categoryId === null ? -1 : b.categoryId === null ? 1 : b.pct - a.pct));
}

/**
 * Compute Month-over-Month cumulative spending pace and per-category deltas.
 */
export function computeMonthOverMonth(transactions = [], categories = [], currentMonthKey) {
  const prevMonthKey = getPreviousMonthKey(currentMonthKey);
  const current = computeCashflowSummary(transactions, currentMonthKey, categories);
  const previous = computeCashflowSummary(transactions, prevMonthKey, categories);

  // Build cumulative 1..31 curves
  const paceSeries = [];
  let cumCurr = 0;
  let cumPrev = 0;
  for (let d = 1; d <= 31; d++) {
    cumCurr += current.byDay.get(d)?.expense || 0;
    cumPrev += previous.byDay.get(d)?.expense || 0;
    paceSeries.push({ day: d, currentCum: cumCurr, previousCum: cumPrev });
  }

  const expenseCats = categories.filter((c) => c.type === 'expense' && !c.excludeFromExpenseReport);
  const categoryDeltas = [];
  for (const cat of expenseCats) {
    const currAmt = current.byCategory.get(cat.id) || 0;
    const prevAmt = previous.byCategory.get(cat.id) || 0;
    if (currAmt === 0 && prevAmt === 0) continue;
    const diff = currAmt - prevAmt;
    const pctDelta = prevAmt > 0 ? Math.round((diff / prevAmt) * 100) : currAmt > 0 ? 100 : 0;
    categoryDeltas.push({
      category: cat,
      currentAmount: currAmt,
      previousAmount: prevAmt,
      diff,
      pctDelta,
    });
  }
  categoryDeltas.sort((a, b) => b.currentAmount - a.currentAmount);

  const totalDiff = current.expense - previous.expense;
  const totalPctDelta =
    previous.expense > 0 ? Math.round((totalDiff / previous.expense) * 100) : current.expense > 0 ? 100 : 0;

  return {
    currentMonthKey,
    prevMonthKey,
    currentTotal: current.expense,
    previousTotal: previous.expense,
    totalDiff,
    totalPctDelta,
    paceSeries,
    categoryDeltas,
  };
}

function toLocalDateKey(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (!Number.isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return toDateKey(isoString);
}

/**
 * Build lightweight daily summary + all active wallet balances snapshot
 * synced to native Android SharedPreferences for the daily reminder alarm.
 */
export function buildDailyReminderSnapshot(snapshot, options = {}) {
  const nowDate = options.nowDate instanceof Date ? options.nowDate : new Date();
  const dateYYYYMMDD = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-${String(nowDate.getDate()).padStart(2, '0')}`;
  const transactions = Array.isArray(snapshot?.transactions) ? snapshot.transactions : [];
  const walletsRaw = Array.isArray(snapshot?.wallets) ? snapshot.wallets : [];
  const categories = Array.isArray(snapshot?.categories) ? snapshot.categories : [];
  const notificationRecords = Array.isArray(snapshot?.notificationRecords) ? snapshot.notificationRecords : [];
  const excludedCatIds = buildExcludedExpenseCategorySet(categories);

  let totalExpense = 0;
  let totalIncome = 0;
  let txCount = 0;

  for (const tx of transactions) {
    if (toLocalDateKey(tx.occurredAt) !== dateYYYYMMDD) continue;
    txCount += 1;
    const amt = Math.round(Number(tx.amount) || 0);
    if (tx.type === 'expense') {
      if (!excludedCatIds.has(tx.categoryId || 'cat_other_exp')) {
        totalExpense += amt;
      }
    } else if (tx.type === 'income') {
      totalIncome += amt;
    }
  }

  const walletSummaries = computeWalletSummaries(walletsRaw, transactions, notificationRecords);
  const wallets = walletSummaries.map((w) => ({
    name: String(w.name || ''),
    balance: Math.round(Number(w.approvedBalance) || 0),
  }));
  const totalBalance = wallets.reduce((sum, w) => sum + w.balance, 0);
  const pendingCount =
    typeof options.pendingCount === 'number'
      ? Math.max(0, Math.round(options.pendingCount))
      : notificationRecords.filter((r) => r.status === 'pending').length;

  return {
    dateYYYYMMDD,
    totalExpense,
    totalIncome,
    txCount,
    pendingCount,
    totalBalance,
    wallets,
    hideBalance: Boolean(snapshot?.settings?.hideBalances),
  };
}

/**
 * Compute wallet-specific monthly cashflow (including transfer inflow/outflow),
 * top 4 expense categories, and chronologically sorted transaction entries.
 * @param {string} walletId
 * @param {Array<object>} [transactions=[]]
 * @param {Array<object>} [categories=[]]
 * @param {string} monthKey
 */
export function computeWalletMonthlyDetail(walletId, transactions = [], categories = [], monthKey) {
  if (!walletId) {
    return {
      walletId: '',
      monthKey: monthKey || '',
      income: 0,
      expense: 0,
      net: 0,
      expenseOnlyTotal: 0,
      transferIn: 0,
      transferOut: 0,
      topCategories: [],
      entries: [],
    };
  }

  const walletMonthTxs = (Array.isArray(transactions) ? transactions : [])
    .filter(
      (tx) =>
        tx &&
        toMonthKey(tx.occurredAt) === monthKey &&
        (tx.walletId === walletId || (tx.type === 'transfer' && tx.toWalletId === walletId))
    )
    .sort((a, b) => String(b.occurredAt || '').localeCompare(String(a.occurredAt || '')));

  let income = 0;
  let expense = 0;
  let expenseOnlyTotal = 0;
  let transferIn = 0;
  let transferOut = 0;
  const byExpenseCategory = new Map();
  const entries = [];

  for (const tx of walletMonthTxs) {
    const amt = Math.round(Number(tx.amount) || 0);
    if (tx.type === 'income' && tx.walletId === walletId) {
      income += amt;
      entries.push({
        tx,
        flowDirection: 'in',
        signedAmount: amt,
        isTransferOut: false,
        isTransferIn: false,
      });
    } else if (tx.type === 'expense' && tx.walletId === walletId) {
      expense += amt;
      expenseOnlyTotal += amt;
      const catId = tx.categoryId || 'cat_other_exp';
      byExpenseCategory.set(catId, (byExpenseCategory.get(catId) || 0) + amt);
      entries.push({
        tx,
        flowDirection: 'out',
        signedAmount: -amt,
        isTransferOut: false,
        isTransferIn: false,
      });
    } else if (tx.type === 'transfer') {
      if (tx.walletId === walletId && tx.toWalletId !== walletId) {
        expense += amt;
        transferOut += amt;
        entries.push({
          tx,
          flowDirection: 'out',
          signedAmount: -amt,
          isTransferOut: true,
          isTransferIn: false,
        });
      } else if (tx.toWalletId === walletId && tx.walletId !== walletId) {
        income += amt;
        transferIn += amt;
        entries.push({
          tx,
          flowDirection: 'in',
          signedAmount: amt,
          isTransferOut: false,
          isTransferIn: true,
        });
      }
    }
  }

  const catMap = new Map((Array.isArray(categories) ? categories : []).map((c) => [c.id, c]));
  const topCategories = Array.from(byExpenseCategory.entries())
    .map(([catId, amount]) => {
      const category = catMap.get(catId) || {
        id: catId,
        type: 'expense',
        nameVi: 'Chi khác',
        nameEn: 'Other Expense',
        icon: 'tag',
        color: '#64748B',
      };
      return {
        category,
        amount,
        pct: expenseOnlyTotal > 0 ? Math.round((amount / expenseOnlyTotal) * 100) : 0,
      };
    })
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 4);

  return {
    walletId,
    monthKey,
    income,
    expense,
    net: income - expense,
    expenseOnlyTotal,
    transferIn,
    transferOut,
    topCategories,
    entries,
  };
}

function normSavingsText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSavingsPayoutTx(tx) {
  if (!tx || tx.type !== 'income') return false;
  const text = normSavingsText(tx.note || tx.rawNote || '');
  if (!text) return false;
  return /\b(boc ho|hot hui|lay phuong|lay hui|nhan phuong|rut tiet kiem|tat toan tiet kiem|rut tich luy|nhan ho)\b/.test(
    text
  );
}

/**
 * Compute monthly and all-time Tích lũy & Tiết kiệm summary across `cat_savings` transactions,
 * savings/investment wallet balances (avoiding double-counting internal transfers), and payout incomes.
 */
export function computeSavingsAccumulationSummary(
  wallets = [],
  transactions = [],
  categories = [],
  notificationRecords = [],
  currentMonthKey = ''
) {
  const walletSummaries = computeWalletSummaries(
    Array.isArray(wallets) ? wallets : [],
    Array.isArray(transactions) ? transactions : [],
    Array.isArray(notificationRecords) ? notificationRecords : []
  );
  const savingsWallets = walletSummaries.filter((w) => w.type === 'savings' || w.type === 'investment');
  const walletSavingsTotal = savingsWallets.reduce((sum, w) => sum + (Number(w.approvedBalance) || 0), 0);

  const sortedTxs = [...(Array.isArray(transactions) ? transactions : [])].sort((a, b) =>
    String(b?.occurredAt || '').localeCompare(String(a?.occurredAt || ''))
  );

  let monthTotal = 0;
  let allTimeTxTotal = 0;
  let payoutTotal = 0;
  const entries = [];
  const monthBuckets = new Map();

  const ensureBucket = (mk) => {
    const key = mk || 'unknown';
    if (!monthBuckets.has(key)) {
      monthBuckets.set(key, { monthKey: key, contributed: 0, payouts: 0, count: 0 });
    }
    return monthBuckets.get(key);
  };

  for (const tx of sortedTxs) {
    if (!tx) continue;
    const amt = Math.round(Number(tx.amount) || 0);
    const mk = toMonthKey(tx.occurredAt);

    if (tx.type === 'expense' && tx.categoryId === 'cat_savings') {
      allTimeTxTotal += amt;
      if (currentMonthKey && mk === currentMonthKey) {
        monthTotal += amt;
      }
      entries.push({
        tx,
        kind: 'contribution',
        signedAmount: amt,
        monthKey: mk,
      });
      const bucket = ensureBucket(mk);
      bucket.contributed += amt;
      bucket.count += 1;
    } else if (isSavingsPayoutTx(tx)) {
      payoutTotal += amt;
      entries.push({
        tx,
        kind: 'payout',
        signedAmount: amt,
        monthKey: mk,
      });
      const bucket = ensureBucket(mk);
      bucket.payouts += amt;
      bucket.count += 1;
    }
  }

  const monthlyBreakdown = Array.from(monthBuckets.values()).sort((a, b) =>
    String(b.monthKey || '').localeCompare(String(a.monthKey || ''))
  );

  return {
    monthKey: currentMonthKey,
    monthTotal,
    allTimeTxTotal,
    walletSavingsTotal,
    allTimeTotal: allTimeTxTotal + walletSavingsTotal,
    payoutTotal,
    savingsWallets,
    monthlyBreakdown,
    entries,
    recentPreview: entries.slice(0, 3),
  };
}
