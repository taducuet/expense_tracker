import { formatVnd } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import {
  computeBudgetProgress,
  computeCashflowSummary,
  computeWalletSummaries,
  toDateKey,
  toMonthKey,
} from '../lib/ledger/balances.js';
import { escapeHtml, formatDateHeading, formatTimeShort } from './dom.js';
import { icon } from './icons.js';

function resolveTxIcon(tx, cat) {
  if (tx.type === 'transfer') return 'arrows';
  if (tx.type === 'income') return 'dollar';
  const note = String(tx.note || '');
  if (/ca\s*phe|cà\s*phê|\bcf\b|coffee|highlands|phuc\s*long|starbucks|katinat|tra\s*sua|trà\s*sữa/i.test(note)) {
    return 'coffee';
  }
  if (tx.categoryId === 'cat_bills' || /dien|điện|internet|wifi|evn|fpt|vnpt|nuoc|nước|cuoc|cước/i.test(note)) {
    return 'bolt';
  }
  if (tx.categoryId === 'cat_transport' || /bike|grab|xanh\s*sm|\bbe\b|taxi|xang|xăng|gui\s*xe/i.test(note)) {
    return 'bike';
  }
  return cat?.icon || 'tag';
}

export function renderOverviewView(state) {
  const { snapshot, currentMonthKey, syncStatus } = state;
  const lang = snapshot.settings.language || 'vi';

  const walletSummaries = computeWalletSummaries(
    snapshot.wallets,
    snapshot.transactions,
    snapshot.notificationRecords
  );
  const totalNetBalance = walletSummaries.reduce((acc, w) => acc + w.approvedBalance, 0);
  const cashflow = computeCashflowSummary(snapshot.transactions, currentMonthKey);
  const pendingRecords = snapshot.notificationRecords.filter((r) => r.status === 'pending');
  const budgets = computeBudgetProgress(
    snapshot.budgets,
    snapshot.transactions,
    snapshot.categories,
    currentMonthKey
  );
  const overallBudget = budgets.find((b) => !b.category) || budgets[0] || null;

  const monthTxs = snapshot.transactions
    .filter((tx) => toMonthKey(tx.occurredAt) === currentMonthKey)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));

  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));
  const walletMap = new Map(snapshot.wallets.map((w) => [w.id, w]));

  const grouped = new Map();
  for (const tx of monthTxs.slice(0, 30)) {
    const dk = toDateKey(tx.occurredAt);
    if (!grouped.has(dk)) grouped.set(dk, []);
    grouped.get(dk).push(tx);
  }

  return `
    ${
      snapshot.pendingSyncCount > 0 && syncStatus?.lastError
        ? `
      <div class="alert-banner alert-banner-danger" role="status">
        <div style="font-size:0.8125rem;font-weight:600;">
          ${escapeHtml(t(lang, 'syncErrorBanner', { count: snapshot.pendingSyncCount }))}
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-action="sync-now">${escapeHtml(t(lang, 'retrySync'))}</button>
      </div>`
        : ''
    }

    ${
      pendingRecords.length > 0
        ? `
      <div class="alert-banner">
        <div style="display:flex;align-items:center;gap:12px;min-width:0;">
          <div class="tx-icon" style="background:var(--badge-warning-solid-bg);color:var(--badge-warning-solid-fg);">${icon('bell', 20)}</div>
          <div style="min-width:0;">
            <div style="font-weight:700;font-size:0.875rem;">${escapeHtml(t(lang, 'pendingReviewBannerTitle', { count: pendingRecords.length }))}</div>
            <div class="text-secondary" style="font-size:0.75rem;">${escapeHtml(t(lang, 'pendingReviewBannerSub'))}</div>
          </div>
        </div>
        <a href="/review" class="btn btn-primary btn-sm" data-nav="review">${escapeHtml(t(lang, 'openReview'))}</a>
      </div>`
        : ''
    }

    <section class="hero-card">
      <div>
        <h1 class="hero-heading">${escapeHtml(t(lang, 'totalNetBalance'))}</h1>
        <div class="hero-amount tabular">${escapeHtml(formatVnd(totalNetBalance, lang))}</div>
      </div>
      <div class="hero-split-kpis">
        <div class="kpi-tonal-box income">
          <span class="kpi-label">${escapeHtml(t(lang, 'heroIncomeLabel'))}</span>
          <span class="kpi-value tabular text-income">+${escapeHtml(formatVnd(cashflow.income, lang))}</span>
        </div>
        <div class="kpi-tonal-box expense">
          <span class="kpi-label">${escapeHtml(t(lang, 'heroExpenseLabel'))}</span>
          <span class="kpi-value tabular text-expense">-${escapeHtml(formatVnd(cashflow.expense, lang))}</span>
        </div>
      </div>
    </section>

    ${
      overallBudget
        ? `
      <a href="/wallets" class="budget-strip-card" data-nav="wallets">
        <div class="budget-strip-top">
          <span class="budget-strip-title">${escapeHtml(t(lang, 'budgetsTitle'))}</span>
          <span class="budget-strip-nums tabular ${overallBudget.status === 'exceeded' ? 'is-exceeded' : ''}">
            ${escapeHtml(formatVnd(overallBudget.spent, lang, { compact: true, showSymbol: false }))} / ${escapeHtml(formatVnd(overallBudget.limitAmount, lang, { compact: true, showSymbol: false }))} (${overallBudget.pct}%)
          </span>
        </div>
        <div class="budget-strip-track" role="progressbar" aria-valuenow="${Math.min(100, overallBudget.pct)}" aria-valuemin="0" aria-valuemax="100" aria-label="${escapeHtml(t(lang, 'budgetsTitle'))}">
          <div class="budget-strip-fill ${overallBudget.status === 'exceeded' ? 'is-exceeded' : ''}" style="width:${Math.min(100, overallBudget.pct)}%;"></div>
        </div>
      </a>`
        : ''
    }

    ${
      monthTxs.length === 0
        ? `
      <section class="card" style="text-align:center;padding:28px 16px;">
        <div class="text-muted" style="font-size:0.875rem;">${escapeHtml(t(lang, 'noTransactionsMonth'))}</div>
      </section>`
        : Array.from(grouped.entries())
            .map(
              ([dateKey, items]) => `
              <section>
                <h2 class="date-group-heading">${escapeHtml(formatDateHeading(dateKey, lang))}</h2>
                <div class="day-tx-card">
                  ${items
                    .map((tx) => {
                      const cat = catMap.get(tx.categoryId);
                      const wallet = walletMap.get(tx.walletId);
                      const toWallet = tx.toWalletId ? walletMap.get(tx.toWalletId) : null;
                      const isTransfer = tx.type === 'transfer';
                      const isIncome = tx.type === 'income';
                      const catLabel = isTransfer
                        ? `${wallet?.name || ''} → ${toWallet?.name || ''}`
                        : cat
                          ? lang === 'vi'
                            ? cat.nameVi
                            : cat.nameEn
                          : t(lang, 'autoClassifiedHint');
                      const amtPrefix = isTransfer ? '' : isIncome ? '+' : '-';
                      const titleText = tx.note || catLabel;
                      const avatarCls = isIncome ? 'is-income' : isTransfer ? 'is-transfer' : '';
                      const amtCls = isIncome ? 'is-income' : isTransfer ? 'is-transfer' : '';

                      return `
                        <button type="button" class="day-tx-row" data-action="open-tx-detail" data-tx-id="${escapeHtml(tx.id)}">
                          <span class="day-tx-avatar ${avatarCls}">
                            ${icon(resolveTxIcon(tx, cat), 20)}
                          </span>
                          <span class="tx-main">
                            <span class="tx-title" style="display:block;">${escapeHtml(titleText)}</span>
                            <span class="tx-meta">
                              <span>${escapeHtml(catLabel)}</span>
                              <span>•</span>
                              <span class="tabular">${escapeHtml(formatTimeShort(tx.occurredAt))}</span>
                            </span>
                          </span>
                          <span class="day-tx-amount tabular ${amtCls}">
                            ${amtPrefix}${escapeHtml(formatVnd(tx.amount, lang))}
                          </span>
                        </button>
                      `;
                    })
                    .join('')}
                </div>
              </section>`
            )
            .join('')
    }
  `;
}
