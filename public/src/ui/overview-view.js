import { formatVndPrivacy } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import {
  computeBudgetProgress,
  computeCashflowSummary,
  computeWalletSummaries,
  toDateKey,
  toMonthKey,
} from '../lib/ledger/balances.js';
import { escapeHtml, formatDateHeading, formatMonthLabel, formatTimeShort } from './dom.js';
import { renderCategoryIcon, renderTransferIcon, renderWalletIcon } from './entity-icons.js';
import { icon } from './icons.js';

function resolveTxIcon(tx, cat) {
  if (tx.type === 'transfer') {
    return renderTransferIcon(38);
  }
  if (cat) {
    return renderCategoryIcon(cat, 38);
  }
  return renderCategoryIcon(
    { color: tx.type === 'income' ? '#10B981' : '#64748B', icon: tx.type === 'income' ? 'coins' : 'tag' },
    38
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

  const pendingCount = snapshot.notificationRecords.filter((r) => r.status === 'pending').length;
  const mismatchedWallets = walletSummaries.filter((w) => w.bankDiscrepancy !== null && w.bankDiscrepancy !== 0);

  const cashflow = computeCashflowSummary(snapshot.transactions, currentMonthKey);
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
    .slice(0, 20);

  const displayTxs =
    recentTxs.length > 0
      ? recentTxs
      : [...snapshot.transactions]
          .sort((a, b) => String(b.occurredAt || '').localeCompare(String(a.occurredAt || '')))
          .slice(0, 12);

  const groupedTxs = new Map();
  for (const tx of displayTxs) {
    const dk = toDateKey(tx.occurredAt);
    if (!groupedTxs.has(dk)) groupedTxs.set(dk, []);
    groupedTxs.get(dk).push(tx);
  }

  return `
    <section class="dash-hero-band" aria-label="${escapeHtml(t(lang, 'myAccountsTitle'))}">
      <div class="dash-hero-top">
        <h1 class="dash-hero-title">${escapeHtml(t(lang, 'myAccountsTitle'))}</h1>
        <div class="dash-hero-actions">
          <button
            type="button"
            class="dash-circle-btn${walletSearchOpen ? ' is-active' : ''}"
            data-action="toggle-wallet-search"
            aria-pressed="${walletSearchOpen ? 'true' : 'false'}"
            aria-label="${lang === 'vi' ? 'Tìm kiếm ví' : 'Search wallets'}"
          >
            ${icon('search', 18)}
          </button>
          <a
            href="/settings"
            class="dash-circle-btn"
            data-nav="settings"
            aria-label="${escapeHtml(t(lang, 'navSettings'))}"
          >
            ${icon('sliders', 18)}
          </a>
        </div>
      </div>

      <div class="dash-assets-card">
        <p class="dash-assets-label">${escapeHtml(t(lang, 'totalAssets'))}</p>
        <div class="dash-assets-row">
          <span class="dash-assets-amount tabular">${escapeHtml(formatVndPrivacy(totalAssets, lang, hideBalances))}</span>
          <button
            type="button"
            class="dash-eye-btn"
            data-action="toggle-hide-balances"
            aria-pressed="${hideBalances ? 'true' : 'false'}"
            aria-label="${escapeHtml(t(lang, 'toggleHideBalance'))}"
          >
            ${icon(hideBalances ? 'eyeOff' : 'eye', 20)}
          </button>
        </div>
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

    <div class="dash-total-bar">
      <span class="dash-total-label">${escapeHtml(t(lang, 'totalMoney'))}</span>
      <span class="dash-total-amount tabular">${escapeHtml(formatVndPrivacy(filteredTotal, lang, hideBalances))}</span>
    </div>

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

    <section class="dash-group-section" aria-label="${escapeHtml(t(lang, 'walletsInUse'))}">
      <button
        type="button"
        class="dash-group-toggle"
        data-action="toggle-wallets-collapsed"
        aria-expanded="${walletsCollapsed ? 'false' : 'true'}"
      >
        ${icon(walletsCollapsed ? 'chevronRight' : 'chevronDown', 18)}
        <span class="tabular">${escapeHtml(t(lang, 'walletsInUse'))} (${escapeHtml(formatVndPrivacy(filteredTotal, lang, hideBalances))})</span>
      </button>

      ${
        walletsCollapsed
          ? ''
          : filteredWallets.length === 0
            ? `<div class="card">
                <div class="empty-state">
                  <div class="text-muted" style="font-size:0.875rem;">
                    ${
                      walletSummaries.length === 0
                        ? lang === 'vi'
                          ? 'Chưa có ví hoặc tài khoản nào. Nhấn nút + để thêm.'
                          : 'No wallets yet. Tap + to create your first wallet.'
                        : lang === 'vi'
                          ? 'Không tìm thấy tài khoản khớp bộ lọc.'
                          : 'No accounts match the active filter.'
                    }
                  </div>
                  ${
                    walletSummaries.length === 0
                      ? `<button type="button" class="btn btn-primary btn-sm" data-action="toggle-add-wallet">${icon('plus', 16)}<span>${lang === 'vi' ? 'Thêm ví ngay' : 'Add wallet'}</span></button>`
                      : `<button type="button" class="btn btn-ghost btn-sm" data-action="set-wallet-filter" data-filter-type="all">${escapeHtml(t(lang, 'walletFilterAll'))}</button>`
                  }
                </div>
              </div>`
            : `<div class="dash-wallet-list">
                ${filteredWallets
                  .map(
                    (w) => `
                  <article class="dash-wallet-row" data-wallet-id="${escapeHtml(w.id)}">
                    ${renderWalletIcon(w, 42)}
                    <div class="dash-wallet-info">
                      <div class="dash-wallet-name">${escapeHtml(w.name)}</div>
                      <div class="dash-wallet-bal tabular">${escapeHtml(formatVndPrivacy(w.approvedBalance, lang, hideBalances))}</div>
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
                    <button
                      type="button"
                      class="dash-wallet-more"
                      data-action="open-wallet-menu"
                      data-wallet-id="${escapeHtml(w.id)}"
                      aria-label="${escapeHtml(t(lang, 'walletActionsTitle'))}: ${escapeHtml(w.name)}"
                    >
                      ${icon('moreVertical', 18)}
                    </button>
                  </article>
                `
                  )
                  .join('')}
              </div>`
      }
    </section>

    ${
      pendingCount > 0
        ? `<div class="alert-banner">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <span class="cat-badge-icon" style="width:36px;height:36px;background:var(--accent-warning-soft);color:var(--ink-warning);">${icon('bell', 18)}</span>
              <div style="min-width:0;">
                <div class="tabular" style="font-weight:700;font-size:0.9375rem;">
                  ${pendingCount} ${lang === 'vi' ? 'biến động chờ duyệt' : 'pending alerts'}
                </div>
                <div class="text-muted" style="font-size:0.8125rem;">
                  ${lang === 'vi' ? 'Kiểm tra và hạch toán vào sổ thu chi' : 'Review and approve into ledger'}
                </div>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-action="open-review">
              <span>${escapeHtml(t(lang, 'navReview'))}</span>
            </button>
          </div>`
        : ''
    }

    ${
      mismatchedWallets.length > 0
        ? `<div class="alert-banner alert-banner-danger">
            <div style="min-width:0;">
              <div style="font-weight:700;font-size:0.9375rem;">
                ${escapeHtml(t(lang, 'walletDiscrepancyAlert', { count: mismatchedWallets.length }))} — ${escapeHtml(mismatchedWallets[0].name)}
              </div>
              <div class="tabular" style="font-size:0.8125rem;">
                ${escapeHtml(
                  t(lang, 'walletMismatch', {
                    diff: formatVndPrivacy(mismatchedWallets[0].bankDiscrepancy, lang, hideBalances, { signed: true }),
                  })
                )}
              </div>
            </div>
            <a href="/wallets" class="btn btn-ghost btn-sm" data-nav="wallets">
              ${escapeHtml(t(lang, 'editOpeningBalance'))}
            </a>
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
            ${icon('chevronDown', 16)}
          </button>
        </div>
      </div>

      <div class="cal-summary-strip">
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarIncome'))}</div>
          <div class="cal-summary-val tabular text-income">${escapeHtml(formatVndPrivacy(cashflow.income, lang, hideBalances))}</div>
        </div>
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarExpense'))}</div>
          <div class="cal-summary-val tabular text-expense">${escapeHtml(formatVndPrivacy(cashflow.expense, lang, hideBalances))}</div>
        </div>
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarDiff'))}</div>
          <div class="cal-summary-val tabular ${cashflow.net >= 0 ? 'text-income' : 'text-expense'}">${escapeHtml(formatVndPrivacy(cashflow.net, lang, hideBalances, { signed: true }))}</div>
        </div>
      </div>
    </section>

    ${
      primaryBudget
        ? `<a href="/wallets" class="budget-strip-card" data-nav="wallets">
            <div class="budget-strip-top">
              <span class="budget-strip-title">
                ${
                  primaryBudget.category
                    ? escapeHtml(lang === 'vi' ? primaryBudget.category.nameVi : primaryBudget.category.nameEn)
                    : lang === 'vi'
                      ? 'Ngân sách chi tiêu tháng'
                      : 'Monthly Budget'
                }
              </span>
              <span class="budget-strip-nums tabular ${primaryBudget.status === 'exceeded' ? 'is-exceeded' : ''}">
                ${escapeHtml(formatVndPrivacy(primaryBudget.spent, lang, hideBalances, { compact: true }))} / ${escapeHtml(formatVndPrivacy(primaryBudget.limitAmount, lang, hideBalances, { compact: true }))} (${primaryBudget.pct}%)
              </span>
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
        <a href="/analytics" class="btn btn-ghost btn-sm" data-nav="analytics">
          ${icon('calendar', 15)}
          <span>${escapeHtml(t(lang, 'navAnalytics'))}</span>
        </a>
      </div>

      ${
        displayTxs.length === 0
          ? `<div class="empty-state">
              <div class="text-muted" style="font-size:0.875rem;">
                ${lang === 'vi' ? 'Chưa có giao dịch nào được ghi nhận.' : 'No transactions recorded yet.'}
              </div>
              <button type="button" class="btn btn-primary btn-sm" data-action="open-quick-add">
                ${icon('plus', 16)}
                <span>${escapeHtml(t(lang, 'navQuickRecord'))}</span>
              </button>
            </div>`
          : `<div class="stack" style="gap:10px;">
              ${Array.from(groupedTxs.entries())
                .map(
                  ([dk, txs]) => `
                <div>
                  <div class="date-group-heading">${escapeHtml(formatDateHeading(dk, lang))}</div>
                  <div class="day-tx-card">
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
                        const amtCls = isIncome ? 'is-income' : isTransfer ? 'is-transfer' : '';
                        return `
                          <button type="button" class="day-tx-row" data-action="open-tx-detail" data-tx-id="${escapeHtml(tx.id)}">
                            ${resolveTxIcon(tx, cat)}
                            <span class="tx-main">
                              <span class="tx-title" style="display:block;">${escapeHtml(tx.note || catLabel)}</span>
                              <span class="tx-meta">
                                <span>${escapeHtml(catLabel)}</span>
                                ${
                                  wallet && !isTransfer
                                    ? `<span class="tx-wallet-mini">${renderWalletIcon(wallet, 14)}<span>${escapeHtml(wallet.name)}</span></span>`
                                    : ''
                                }
                                <span>•</span>
                                <span class="tabular">${escapeHtml(formatTimeShort(tx.occurredAt))}</span>
                              </span>
                            </span>
                            <span class="day-tx-amount tabular ${amtCls}">
                              ${amtPrefix}${escapeHtml(formatVndPrivacy(tx.amount, lang, hideBalances))}
                            </span>
                          </button>
                        `;
                      })
                      .join('')}
                  </div>
                </div>
              `
                )
                .join('')}
            </div>`
      }
    </section>
  `;
}
