import { formatVndPrivacy, formatVndPrivacyHtml } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import {
  computeBudgetProgress,
  computeCashflowSummary,
  computeWalletSummaries,
  toDateKey,
  toMonthKey,
} from '../lib/ledger/balances.js';
import { deduplicatePendingRecords } from '../lib/parsers/bank-notifications.js';
import { escapeHtml, formatMonthLabel, formatTimeShort } from './dom.js';
import { renderCategoryIcon, renderTransferIcon, renderWalletIcon } from './entity-icons.js';
import { icon } from './icons.js';

function resolveTxIcon(tx, cat) {
  if (tx.type === 'transfer') {
    return renderTransferIcon(34);
  }
  if (cat) {
    return renderCategoryIcon(cat, 34);
  }
  return renderCategoryIcon(
    { color: tx.type === 'income' ? '#10B981' : '#64748B', icon: tx.type === 'income' ? 'coins' : 'tag' },
    34
  );
}

function normalizeSearchText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

function formatDateGroupLabel(dateKey, lang) {
  if (!dateKey) return '';
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const yest = new Date(now.getTime() - 86400000);
  const yestKey = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;

  if (dateKey === todayKey) return t(lang, 'todayLabel');
  if (dateKey === yestKey) return t(lang, 'yesterdayLabel');
  const [y, m, d] = dateKey.split('-');
  return Number(y) === now.getFullYear() ? `${d}/${m}` : `${d}/${m}/${y}`;
}

export function renderOverviewView(state) {
  const {
    snapshot,
    currentMonthKey,
    walletFilterType = 'all',
    walletSearchOpen = false,
    walletSearchQuery = '',
    walletsCollapsed = false,
    monthMenuOpen = false,
  } = state;

  const lang = snapshot.settings.language || 'vi';
  const hideBalances = Boolean(snapshot.settings.hideBalances);

  const walletSummaries = computeWalletSummaries(
    snapshot.wallets,
    snapshot.transactions,
    snapshot.notificationRecords
  );
  const totalAssets = walletSummaries.reduce((sum, w) => sum + (Number(w.approvedBalance) || 0), 0);

  const normalizedQuery = normalizeSearchText(walletSearchQuery);
  const filteredWallets = walletSummaries.filter((w) => {
    const matchesType = walletFilterType === 'all' || w.type === walletFilterType;
    if (!matchesType) return false;
    if (!normalizedQuery) return true;
    return normalizeSearchText(w.name).includes(normalizedQuery);
  });
  const filteredTotal = filteredWallets.reduce((sum, w) => sum + (Number(w.approvedBalance) || 0), 0);

  const filterChips = [
    { id: 'all', label: t(lang, 'walletFilterAll') },
    { id: 'bank', label: t(lang, 'walletFilterBank') },
    { id: 'savings', label: t(lang, 'walletFilterSavings') },
    { id: 'investment', label: t(lang, 'walletFilterInvestment') },
    { id: 'ewallet', label: t(lang, 'walletFilterEwallet') },
    { id: 'cash', label: t(lang, 'walletFilterCash') },
  ];

  const pendingCount = deduplicatePendingRecords(snapshot.notificationRecords).length;
  const mismatchedWallets = walletSummaries.filter((w) => w.bankDiscrepancy !== null && w.bankDiscrepancy !== 0);

  const cashflow = computeCashflowSummary(snapshot.transactions, currentMonthKey, snapshot.categories);
  const budgetItems = computeBudgetProgress(
    snapshot.budgets,
    snapshot.transactions,
    snapshot.categories,
    currentMonthKey
  );
  const primaryBudget = budgetItems[0] || null;

  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));
  const walletMap = new Map(snapshot.wallets.map((w) => [w.id, w]));

  const recentTxs = [...snapshot.transactions]
    .sort((a, b) => String(b.occurredAt || '').localeCompare(String(a.occurredAt || '')))
    .filter((tx) => toMonthKey(tx.occurredAt) === currentMonthKey)
    .slice(0, 12);

  const displayTxs =
    recentTxs.length > 0
      ? recentTxs
      : [...snapshot.transactions]
          .sort((a, b) => String(b.occurredAt || '').localeCompare(String(a.occurredAt || '')))
          .slice(0, 8);

  const groupedTxs = new Map();
  for (const tx of displayTxs) {
    const dk = toDateKey(tx.occurredAt);
    if (!groupedTxs.has(dk)) groupedTxs.set(dk, []);
    groupedTxs.get(dk).push(tx);
  }

  return `
    <section class="dash-hero-band" aria-label="${escapeHtml(t(lang, 'myAccountsTitle'))}">
      <div class="dash-assets-card">
        <div class="dash-assets-main">
          <div style="min-width:0;flex:1;">
            <p class="dash-assets-label">${escapeHtml(t(lang, 'totalAssets'))}</p>
            <div class="dash-assets-amount tabular">${formatVndPrivacyHtml(totalAssets, lang, hideBalances)}</div>
          </div>
          <button
            type="button"
            class="dash-eye-btn"
            data-action="toggle-hide-balances"
            aria-pressed="${hideBalances ? 'true' : 'false'}"
            aria-label="${escapeHtml(t(lang, 'toggleHideBalance'))}"
          >
            ${icon(hideBalances ? 'eyeOff' : 'eye', 18)}
          </button>
        </div>

        <button
          type="button"
          class="dash-inuse-strip"
          data-action="toggle-wallets-collapsed"
          aria-expanded="${walletsCollapsed ? 'false' : 'true'}"
        >
          <span class="dash-inuse-left">
            <span class="dash-inuse-dot" aria-hidden="true"></span>
            <span>${escapeHtml(t(lang, 'walletsInUse'))}:</span>
            <span class="dash-inuse-val tabular">${formatVndPrivacyHtml(filteredTotal, lang, hideBalances)}</span>
          </span>
          ${icon(walletsCollapsed ? 'chevronDown' : 'chevronUp', 16)}
        </button>
      </div>

      <div class="dash-filter-pills" role="tablist" aria-label="${lang === 'vi' ? 'Loại tài khoản' : 'Account type'}">
        ${filterChips
          .map(
            (chip) => `
          <button
            type="button"
            role="tab"
            aria-selected="${walletFilterType === chip.id ? 'true' : 'false'}"
            class="dash-filter-pill ${walletFilterType === chip.id ? 'active' : ''}"
            data-action="set-wallet-filter"
            data-filter-type="${escapeHtml(chip.id)}"
          >
            ${escapeHtml(chip.label)}
          </button>
        `
          )
          .join('')}
      </div>
    </section>

    ${
      walletSearchOpen
        ? `<div class="dash-search-bar">
            <input
              id="wallet-search-input"
              type="search"
              class="input"
              value="${escapeHtml(walletSearchQuery)}"
              data-action="wallet-search-input"
              placeholder="${lang === 'vi' ? 'Tìm ví, ngân hàng (BIDV, Cake...)' : 'Search wallets, banks...'}"
              aria-label="${lang === 'vi' ? 'Tìm kiếm ví' : 'Search wallets'}"
            />
            ${
              walletSearchQuery
                ? `<button type="button" class="btn btn-ghost btn-sm" data-action="clear-wallet-search" aria-label="${lang === 'vi' ? 'Xóa tìm kiếm' : 'Clear search'}">${icon('x', 16)}</button>`
                : ''
            }
          </div>`
        : ''
    }

    ${
      walletsCollapsed
        ? ''
        : filteredWallets.length === 0
          ? `<div class="card dash-empty-card">
              <span class="text-muted" style="font-size:0.75rem;">
                ${
                  walletSummaries.length === 0
                    ? lang === 'vi'
                      ? 'Chưa có ví hoặc tài khoản nào'
                      : 'No wallets yet'
                    : lang === 'vi'
                      ? 'Không có tài khoản khớp bộ lọc'
                      : 'No accounts match filter'
                }
              </span>
              ${
                walletSummaries.length === 0
                  ? `<button type="button" class="btn btn-primary btn-sm" data-action="toggle-add-wallet">${icon('plus', 15)}<span>${escapeHtml(t(lang, 'addWallet'))}</span></button>`
                  : `<button type="button" class="btn btn-ghost btn-sm" data-action="set-wallet-filter" data-filter-type="all">${escapeHtml(t(lang, 'walletFilterAll'))}</button>`
              }
            </div>`
          : `<div class="dash-section-head">
              <span class="dash-section-label">${escapeHtml(t(lang, 'walletsTitle'))}</span>
              <button type="button" class="dash-inline-add-btn" data-action="toggle-add-wallet">
                ${icon('plus', 14)}
                <span>${escapeHtml(lang === 'vi' ? 'Thêm' : 'Add')}</span>
              </button>
            </div>
            <div class="dash-wallets-card">
              <div class="dash-wallet-list" aria-label="${escapeHtml(t(lang, 'walletsInUse'))}">
                ${filteredWallets
                  .map(
                    (w) => `
                  <article
                    class="dash-wallet-row"
                    data-action="open-wallet-detail"
                    data-wallet-id="${escapeHtml(w.id)}"
                    role="button"
                    tabindex="0"
                    aria-label="${escapeHtml(t(lang, 'walletDetailOpenAria', { name: w.name }))}"
                  >
                    ${renderWalletIcon(w, 34)}
                    <div class="dash-wallet-info">
                      <div class="dash-wallet-name">${escapeHtml(w.name)}</div>
                      ${
                        w.bankDiscrepancy !== null && w.bankDiscrepancy !== 0
                          ? `<div class="dash-wallet-sub tabular">${escapeHtml(
                              t(lang, 'walletMismatch', {
                                diff: formatVndPrivacy(w.bankDiscrepancy, lang, hideBalances, { signed: true }),
                              })
                            )}</div>`
                          : ''
                      }
                    </div>
                    <div class="dash-wallet-bal tabular">${formatVndPrivacyHtml(w.approvedBalance, lang, hideBalances)}</div>
                    <button
                      type="button"
                      class="dash-wallet-more"
                      data-action="open-wallet-menu"
                      data-wallet-id="${escapeHtml(w.id)}"
                      aria-label="${escapeHtml(t(lang, 'walletActionsTitle'))}: ${escapeHtml(w.name)}"
                    >
                      ${icon('moreVertical', 16)}
                    </button>
                  </article>
                `
                  )
                  .join('')}
              </div>
            </div>`
    }

    ${
      pendingCount > 0
        ? `<div class="dash-alert dash-alert--warning" role="status">
            <div class="dash-alert-lead">
              <span class="dash-alert-icon dash-alert-icon--warning">${icon('bell', 16)}</span>
              <div class="dash-alert-text">
                <div class="dash-alert-title tabular">${pendingCount} ${lang === 'vi' ? 'biến động chờ duyệt' : 'pending alerts'}</div>
                <div class="dash-alert-sub">${escapeHtml(t(lang, 'pendingAlertsSubShort'))}</div>
              </div>
            </div>
            <button type="button" class="dash-alert-cta dash-alert-cta--warning" data-action="open-review">
              ${escapeHtml(t(lang, 'shortReviewAction'))}
            </button>
          </div>`
        : ''
    }

    ${
      mismatchedWallets.length > 0
        ? `<div class="dash-alert dash-alert--danger" role="status">
            <div class="dash-alert-lead">
              <span class="dash-alert-icon dash-alert-icon--danger">${icon('alertTriangle', 16)}</span>
              <div class="dash-alert-text">
                <div class="dash-alert-title">${escapeHtml(t(lang, 'walletDiscrepancyAlert', { count: mismatchedWallets.length }))} — ${escapeHtml(mismatchedWallets[0].name)}</div>
                <div class="dash-alert-sub dash-alert-sub--danger tabular">${escapeHtml(
                  t(lang, 'walletMismatch', {
                    diff: formatVndPrivacy(mismatchedWallets[0].bankDiscrepancy, lang, hideBalances, { signed: true }),
                  })
                )}</div>
              </div>
            </div>
            <button type="button" class="dash-alert-cta dash-alert-cta--danger" data-action="edit-opening" data-wallet-id="${escapeHtml(mismatchedWallets[0].id)}">
              ${escapeHtml(t(lang, 'shortFixAction'))}
            </button>
          </div>`
        : ''
    }

    <section class="card" aria-label="${lang === 'vi' ? 'Dòng tiền tháng' : 'Monthly cashflow'}">
      <div class="card-header">
        <h2 class="card-title">${lang === 'vi' ? 'Dòng tiền tháng' : 'Monthly Cashflow'}</h2>
        <div class="month-pill-wrap">
          <button
            type="button"
            class="month-pill-btn"
            data-action="toggle-month-menu"
            aria-expanded="${monthMenuOpen ? 'true' : 'false'}"
            aria-haspopup="dialog"
          >
            <span>${escapeHtml(formatMonthLabel(currentMonthKey, lang))}</span>
            ${icon('chevronDown', 14)}
          </button>
        </div>
      </div>

      <div class="cal-summary-strip">
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarIncome'))}</div>
          <div class="cal-summary-val tabular text-income">${formatVndPrivacyHtml(cashflow.income, lang, hideBalances)}</div>
        </div>
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarExpense'))}</div>
          <div class="cal-summary-val tabular text-expense">${formatVndPrivacyHtml(cashflow.expense, lang, hideBalances)}</div>
        </div>
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarDiff'))}</div>
          <div class="cal-summary-val tabular ${cashflow.net >= 0 ? 'text-transfer' : 'text-expense'}">${formatVndPrivacyHtml(cashflow.net, lang, hideBalances, { signed: true })}</div>
        </div>
      </div>
    </section>

    ${
      primaryBudget
        ? `<a href="/wallets" class="budget-strip-card" data-nav="wallets">
            <div class="budget-strip-top">
              <span class="card-title">
                ${
                  primaryBudget.category
                    ? escapeHtml(lang === 'vi' ? primaryBudget.category.nameVi : primaryBudget.category.nameEn)
                    : lang === 'vi'
                      ? 'Ngân sách chi tiêu tháng'
                      : 'Monthly Budget'
                }
              </span>
              <span class="budget-strip-pct tabular ${primaryBudget.status === 'exceeded' ? 'is-exceeded' : ''}">
                ${primaryBudget.pct}%
              </span>
            </div>
            <div class="budget-strip-meta">
              <span>${escapeHtml(t(lang, 'spentLabel'))} <strong class="budget-strip-spent tabular">${formatVndPrivacyHtml(primaryBudget.spent, lang, hideBalances)}</strong></span>
              <span class="tabular">/ ${formatVndPrivacyHtml(primaryBudget.limitAmount, lang, hideBalances)}</span>
            </div>
            <div class="budget-strip-track">
              <div class="budget-strip-fill ${primaryBudget.status === 'exceeded' ? 'is-exceeded' : ''}" style="width:${Math.min(100, Math.max(0, primaryBudget.pct))}%"></div>
            </div>
          </a>`
        : ''
    }

    <section class="card" aria-label="${lang === 'vi' ? 'Giao dịch gần đây' : 'Recent transactions'}">
      <div class="card-header">
        <h2 class="card-title">${lang === 'vi' ? 'Giao dịch gần đây' : 'Recent Transactions'}</h2>
        <a href="/analytics" class="dash-link-btn" data-nav="analytics">
          <span>${escapeHtml(t(lang, 'navAnalytics'))}</span>
          ${icon('chevronRight', 14)}
        </a>
      </div>

      ${
        displayTxs.length === 0
          ? `<div class="dash-empty-inline">
              <span class="text-muted" style="font-size:0.75rem;">
                ${lang === 'vi' ? 'Chưa có giao dịch nào được ghi nhận.' : 'No transactions recorded yet.'}
              </span>
              <button type="button" class="btn btn-primary btn-sm" data-action="open-quick-add">
                ${icon('plus', 15)}
                <span>${escapeHtml(t(lang, 'navQuickRecord'))}</span>
              </button>
            </div>`
          : `<div class="dash-tx-list">
              ${Array.from(groupedTxs.entries())
                .map(
                  ([dk, txs]) => `
                <div class="dash-tx-group-label">${escapeHtml(formatDateGroupLabel(dk, lang))}</div>
                ${txs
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
                    const amtPrefix = hideBalances ? '' : isTransfer ? '' : isIncome ? '+' : '-';
                    const amtCls = isIncome ? 'is-income' : isTransfer ? 'is-transfer' : 'is-expense';
                    const timePart = formatTimeShort(tx.occurredAt);
                    const metaLine = [catLabel, timePart].filter(Boolean).join(' • ');
                    return `
                      <button type="button" class="day-tx-row" data-action="open-tx-detail" data-tx-id="${escapeHtml(tx.id)}">
                        ${resolveTxIcon(tx, cat)}
                        <span class="tx-main">
                          <span class="tx-title" style="display:block;">${escapeHtml(tx.note || catLabel)}</span>
                          <span class="tx-meta">${escapeHtml(metaLine)}</span>
                        </span>
                        <span class="day-tx-amount tabular ${amtCls}">
                          ${amtPrefix}${formatVndPrivacyHtml(tx.amount, lang, hideBalances)}
                        </span>
                      </button>
                    `;
                  })
                  .join('')}
              `
                )
                .join('')}
            </div>`
      }
    </section>
  `;
}
