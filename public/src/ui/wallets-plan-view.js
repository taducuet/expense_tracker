import { WALLET_QUICK_PRESETS } from '../lib/db/seed.js';
import { formatVndPrivacy } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { computeBudgetProgress, computeWalletSummaries } from '../lib/ledger/balances.js';
import { escapeHtml, formatMonthLabel } from './dom.js';
import {
  CATEGORY_COLOR_SWATCHES,
  CATEGORY_ICON_OPTIONS,
  WALLET_ICON_OPTIONS,
  renderCategoryIcon,
  renderWalletIcon,
} from './entity-icons.js';
import { icon } from './icons.js';

function normText(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

function getWalletTypeLabel(type, lang) {
  switch (type) {
    case 'bank':
      return t(lang, 'walletFilterBank');
    case 'ewallet':
      return t(lang, 'walletFilterEwallet');
    case 'savings':
      return t(lang, 'walletFilterSavings');
    case 'investment':
      return t(lang, 'walletFilterInvestment');
    case 'cash':
      return t(lang, 'walletFilterCash');
    default:
      return String(type || '').toUpperCase();
  }
}

export function renderWalletsPlanView(state) {
  const {
    snapshot,
    currentMonthKey,
    walletFilterType = 'all',
    walletSearchOpen = false,
    walletSearchQuery = '',
    walletsCollapsed = false,
    selectedWalletIcon = '',
    showAddCategory = false,
    selectedCatIcon = 'tag',
    selectedCatColor = '#0EA5E9',
    editingCategoryId = null,
  } = state;
  const lang = snapshot.settings.language || 'vi';
  const hideBalances = Boolean(snapshot.settings.hideBalances);

  const activeWallets = snapshot.wallets.filter((w) => !w.isArchived);
  const activeWalletIds = new Set(activeWallets.map((w) => w.id));
  const activeWalletNames = new Set(activeWallets.map((w) => normText(w.name)));
  const availablePresets = WALLET_QUICK_PRESETS.filter(
    (p) => (!p.id || !activeWalletIds.has(p.id)) && !activeWalletNames.has(normText(p.name))
  );

  const walletSummaries = computeWalletSummaries(
    activeWallets,
    snapshot.transactions,
    snapshot.notificationRecords
  );
  const totalAssets = walletSummaries.reduce((acc, w) => acc + w.approvedBalance, 0);

  const normQuery = normText(walletSearchQuery);
  const filteredWallets = walletSummaries.filter((w) => {
    const matchesType = walletFilterType === 'all' || w.type === walletFilterType;
    if (!matchesType) return false;
    if (!normQuery) return true;
    return (
      normText(w.name).includes(normQuery) ||
      normText(w.slug).includes(normQuery) ||
      normText(w.accountMask).includes(normQuery)
    );
  });
  const filteredTotal = filteredWallets.reduce((acc, w) => acc + w.approvedBalance, 0);

  const countByType = {
    all: walletSummaries.length,
    bank: walletSummaries.filter((w) => w.type === 'bank').length,
    ewallet: walletSummaries.filter((w) => w.type === 'ewallet').length,
    savings: walletSummaries.filter((w) => w.type === 'savings').length,
    investment: walletSummaries.filter((w) => w.type === 'investment').length,
    cash: walletSummaries.filter((w) => w.type === 'cash').length,
  };

  const filterTabs = [
    { id: 'all', label: t(lang, 'walletFilterAll') },
    { id: 'bank', label: t(lang, 'walletFilterBank') },
    { id: 'ewallet', label: t(lang, 'walletFilterEwallet') },
    { id: 'savings', label: t(lang, 'walletFilterSavings') },
    { id: 'investment', label: t(lang, 'walletFilterInvestment') },
    { id: 'cash', label: t(lang, 'walletFilterCash') },
  ];

  const budgets = computeBudgetProgress(
    snapshot.budgets,
    snapshot.transactions,
    snapshot.categories,
    currentMonthKey
  );
  const expenseCats = snapshot.categories.filter((c) => c.type === 'expense');
  const incomeCats = snapshot.categories.filter((c) => c.type === 'income');
  const walletMap = new Map(snapshot.wallets.map((w) => [w.id, w]));
  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));
  const editingCategory = editingCategoryId ? catMap.get(editingCategoryId) || null : null;
  const showForm = activeWallets.length === 0 || state.showAddWallet;

  return `
    <section class="card">
      <div class="assets-hero">
        <div class="assets-hero-left">
          <div class="assets-hero-label">
            <span>${escapeHtml(t(lang, 'totalAssets'))}</span>
            <button type="button" class="privacy-eye-btn" data-action="toggle-hide-balances" aria-pressed="${hideBalances ? 'true' : 'false'}" aria-label="${escapeHtml(t(lang, 'toggleHideBalance'))}">
              ${icon(hideBalances ? 'eyeOff' : 'eye', 17)}
            </button>
          </div>
          <div class="assets-hero-amount tabular">${escapeHtml(formatVndPrivacy(totalAssets, lang, hideBalances))}</div>
        </div>
        <div class="assets-hero-actions">
          ${
            activeWallets.length > 0
              ? `<button type="button" class="icon-btn ${walletSearchOpen ? 'is-active' : ''}" data-action="toggle-wallet-search" aria-pressed="${walletSearchOpen ? 'true' : 'false'}" aria-label="${escapeHtml(t(lang, 'searchWalletsPlaceholder'))}">
                  ${icon('search', 18)}
                </button>`
              : ''
          }
          ${
            activeWallets.length > 0
              ? `<button type="button" class="btn btn-secondary btn-sm" data-action="toggle-add-wallet">
                  ${icon('plus', 15)}
                  <span>${escapeHtml(t(lang, 'addWallet'))}</span>
                </button>`
              : ''
          }
        </div>
      </div>

      ${
        walletSearchOpen && activeWallets.length > 0
          ? `<div class="wallet-search-row">
              <input id="wallet-search-input" class="input" style="min-height:42px;flex:1;" data-action="wallet-search-input" value="${escapeHtml(walletSearchQuery)}" placeholder="${escapeHtml(t(lang, 'searchWalletsPlaceholder'))}" />
              ${
                walletSearchQuery
                  ? `<button type="button" class="icon-btn" data-action="clear-wallet-search" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 16)}</button>`
                  : ''
              }
            </div>`
          : ''
      }

      ${
        activeWallets.length > 0
          ? `<div class="wallet-filter-tabs" role="tablist" aria-label="${escapeHtml(t(lang, 'walletsTitle'))}">
              ${filterTabs
                .map((tab) => {
                  const isActive = walletFilterType === tab.id;
                  const count = countByType[tab.id] || 0;
                  return `<button type="button" role="tab" aria-selected="${isActive ? 'true' : 'false'}" class="wallet-filter-tab ${isActive ? 'active' : ''}" data-action="set-wallet-filter" data-filter-type="${escapeHtml(tab.id)}">
                    <span>${escapeHtml(tab.label)}</span>
                    ${count > 0 && tab.id !== 'all' ? `<span class="wallet-filter-count tabular">${count}</span>` : ''}
                  </button>`;
                })
                .join('')}
            </div>`
          : ''
      }

      ${
        activeWallets.length === 0
          ? `<div style="margin-bottom:12px;">
              <div style="font-weight:700;font-size:0.9375rem;">${escapeHtml(t(lang, 'noWalletsTitle'))}</div>
              <div class="text-muted" style="font-size:0.875rem;margin-top:4px;">${escapeHtml(t(lang, 'noWalletsDesc'))}</div>
            </div>`
          : ''
      }

      ${
        showForm
          ? `
        <form data-form="add-wallet" class="card" style="background:var(--bg-elevated);margin-bottom:14px;display:flex;flex-direction:column;gap:12px;">
          <input type="hidden" name="presetId" value="" />
          <input type="hidden" name="icon" value="${escapeHtml(selectedWalletIcon)}" />
          ${
            availablePresets.length > 0
              ? `<div>
                  <div class="field-label">${escapeHtml(t(lang, 'walletQuickPresets'))}</div>
                  <div class="wallet-preset-chips">
                    ${availablePresets
                      .map(
                        (p) => `<button type="button" class="wallet-preset-chip" data-action="fill-wallet-preset" data-preset-id="${escapeHtml(p.id || '')}" data-preset-name="${escapeHtml(p.name)}" data-preset-type="${escapeHtml(p.type)}" data-preset-icon="${escapeHtml(p.icon || '')}">${renderWalletIcon(p, 20)}<span>${escapeHtml(p.name)}</span></button>`
                      )
                      .join('')}
                  </div>
                </div>`
              : ''
          }
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;">
            <input id="add-wallet-name" class="input" name="name" placeholder="${escapeHtml(t(lang, 'walletNamePlaceholder'))}" required />
            <select class="select" name="type" aria-label="Wallet type">
              <option value="bank">${escapeHtml(t(lang, 'walletTypeBank'))}</option>
              <option value="ewallet">${escapeHtml(t(lang, 'walletTypeEwallet'))}</option>
              <option value="savings">${escapeHtml(t(lang, 'walletTypeSavings'))}</option>
              <option value="investment">${escapeHtml(t(lang, 'walletTypeInvestment'))}</option>
              <option value="cash">${escapeHtml(t(lang, 'walletTypeCash'))}</option>
            </select>
            <input class="input" name="openingBalance" type="number" inputmode="numeric" step="1000" placeholder="${escapeHtml(t(lang, 'openingBalance'))} (VND)" value="0" />
          </div>
          <div>
            <div class="field-label">${escapeHtml(t(lang, 'chooseIcon'))} (${lang === 'vi' ? 'tuỳ chọn cho ví khác' : 'optional custom icon'})</div>
            <div class="icon-picker-grid">
              <button type="button" class="icon-picker-btn ${!selectedWalletIcon ? 'active' : ''}" data-action="pick-wallet-icon" data-icon="" title="Auto">
                ${icon('sparkles', 16)}
              </button>
              ${WALLET_ICON_OPTIONS.map(
                (ic) => `<button type="button" class="icon-picker-btn ${selectedWalletIcon === ic ? 'active' : ''}" data-action="pick-wallet-icon" data-icon="${escapeHtml(ic)}" aria-label="${escapeHtml(ic)}">
                  ${icon(ic, 16)}
                </button>`
              ).join('')}
            </div>
          </div>
          <button type="submit" class="btn btn-primary btn-sm" style="align-self:flex-start;">
            ${icon('plus', 15)}
            <span>${escapeHtml(t(lang, 'save'))}</span>
          </button>
        </form>
      `
          : ''
      }

      ${
        activeWallets.length > 0
          ? `<div class="wallet-subtotal-row">
              <span>${escapeHtml(t(lang, 'totalMoney'))}</span>
              <strong class="tabular">${escapeHtml(formatVndPrivacy(filteredTotal, lang, hideBalances))}</strong>
            </div>
            <button type="button" class="wallet-group-toggle" data-action="toggle-wallets-collapsed" aria-expanded="${walletsCollapsed ? 'false' : 'true'}">
              <span class="wallet-group-title">
                ${icon(walletsCollapsed ? 'chevronDown' : 'chevronUp', 16)}
                <span>${escapeHtml(t(lang, 'walletsInUse'))} (${filteredWallets.length})</span>
              </span>
              <span class="tabular" style="font-weight:700;">${escapeHtml(formatVndPrivacy(filteredTotal, lang, hideBalances))}</span>
            </button>`
          : ''
      }

      ${
        activeWallets.length > 0 && !walletsCollapsed
          ? filteredWallets.length === 0
            ? `<div class="text-muted" style="padding:18px 8px;text-align:center;font-size:0.875rem;">${escapeHtml(t(lang, 'noWalletsMatchFilter'))}</div>`
            : `<div class="wallet-grid">
                ${filteredWallets
                  .map((w) => {
                    const hasGap = w.bankDiscrepancy !== null && w.bankDiscrepancy !== 0;
                    const balFormatted = hideBalances
                      ? formatVndPrivacy(w.approvedBalance, lang, true)
                      : formatVndPrivacy(w.approvedBalance, lang, false);
                    return `
                      <div class="wallet-card" style="background:var(--bg-elevated);">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                          <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                            ${renderWalletIcon(w, 44)}
                            <div style="min-width:0;">
                              <div style="font-weight:700;font-size:1rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(w.name)}</div>
                              <div class="text-muted" style="font-size:0.75rem;">${escapeHtml(getWalletTypeLabel(w.type, lang))}${w.accountMask ? ` • ${escapeHtml(w.accountMask)}` : ''}</div>
                            </div>
                          </div>
                          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                            ${w.pendingCount > 0 ? `<span class="badge badge-warning">${w.pendingCount} ${lang === 'vi' ? 'chờ duyệt' : 'pending'}</span>` : ''}
                            <button type="button" class="icon-btn" style="min-width:34px;min-height:34px;padding:0;" data-action="remove-wallet" data-wallet-id="${escapeHtml(w.id)}" aria-label="${escapeHtml(t(lang, 'removeWallet'))} ${escapeHtml(w.name)}">
                              ${icon('trash', 15)}
                            </button>
                          </div>
                        </div>

                        <div>
                          <div class="text-muted" style="font-size:0.75rem;">${escapeHtml(t(lang, 'approvedBalance'))}</div>
                          <div class="tabular" style="font-size:1.3125rem;font-weight:800;">${escapeHtml(balFormatted)}</div>
                        </div>

                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;border-top:1px solid var(--border-subtle);font-size:0.8125rem;">
                          ${
                            w.latestBankBalance !== null
                              ? `<div>
                                  <div class="text-muted">${escapeHtml(t(lang, 'bankReportedBalance'))}</div>
                                  <div class="tabular" style="font-weight:700;">${escapeHtml(formatVndPrivacy(w.latestBankBalance, lang, hideBalances))}</div>
                                </div>
                                <span class="badge ${hasGap ? 'badge-warning' : 'badge-income'}">
                                  ${hasGap ? escapeHtml(t(lang, 'walletMismatch', { diff: formatVndPrivacy(w.bankDiscrepancy, lang, hideBalances, { signed: true }) })) : escapeHtml(t(lang, 'walletMatched'))}
                                </span>`
                              : `<span class="text-muted">${escapeHtml(t(lang, 'walletNoBankSync'))}</span>`
                          }
                        </div>

                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.8125rem;">
                          <span class="text-muted">${escapeHtml(t(lang, 'openingBalance'))}: <strong class="tabular" style="white-space:nowrap;">${escapeHtml(formatVndPrivacy(w.openingBalance, lang, hideBalances))}</strong></span>
                          <button type="button" class="btn btn-ghost btn-sm" data-action="edit-opening" data-wallet-id="${escapeHtml(w.id)}">
                            ${escapeHtml(t(lang, 'editOpeningBalance'))}
                          </button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
          : ''
      }
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">${escapeHtml(t(lang, 'budgetsTitle'))} • ${escapeHtml(formatMonthLabel(currentMonthKey, lang))}</h2>
        </div>

        <div style="display:flex;flex-direction:column;gap:14px;margin-bottom:16px;">
          ${budgets
            .map((b) => {
              const label = b.category
                ? lang === 'vi'
                  ? b.category.nameVi
                  : b.category.nameEn
                : t(lang, 'overallBudget');
              const fillColor =
                b.status === 'exceeded'
                  ? 'var(--accent-expense)'
                  : b.status === 'warning'
                    ? 'var(--accent-warning)'
                    : 'var(--accent-income)';
              const iconBadge = b.category
                ? renderCategoryIcon(b.category, 26)
                : renderWalletIcon({ type: 'wallet', icon: 'wallet', color: '#1557D6' }, 26);
              return `
                <div>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px;">
                    <span style="display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:13px;">
                      ${iconBadge}
                      <span>${escapeHtml(label)}</span>
                    </span>
                    ${
                      b.status === 'exceeded'
                        ? `<span class="badge badge-expense">${escapeHtml(t(lang, 'budgetAlert100', { pct: b.pct }))}</span>`
                        : b.status === 'warning'
                          ? `<span class="badge badge-warning">${escapeHtml(t(lang, 'budgetAlert80', { pct: b.pct }))}</span>`
                          : `<span class="badge badge-muted tabular">${b.pct}%</span>`
                    }
                  </div>
                  <div class="progress-track">
                    <div class="progress-fill" style="width:${Math.min(100, b.pct)}%;background:${fillColor};"></div>
                  </div>
                  <div class="text-muted tabular" style="font-size:12px;margin-top:4px;">
                    ${escapeHtml(formatVndPrivacy(b.spent, lang, hideBalances))} / ${escapeHtml(formatVndPrivacy(b.limitAmount, lang, hideBalances))}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        <form data-form="save-budget" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;">
          <select class="select" name="categoryId" aria-label="Budget category">
            <option value="">${escapeHtml(t(lang, 'overallBudget'))}</option>
            ${expenseCats
              .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</option>`)
              .join('')}
          </select>
          <input class="input" name="limitAmount" type="number" inputmode="numeric" step="50000" min="10000" placeholder="VND" required />
          <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t(lang, 'save'))}</button>
        </form>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">${escapeHtml(t(lang, 'recurringTitle'))}</h2>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:16px;">
          ${snapshot.recurringRules
            .map((r) => {
              const wallet = walletMap.get(r.walletId);
              const cat = catMap.get(r.categoryId);
              const isPosted = r.lastPostedMonth === currentMonthKey;
              return `
                <div class="tx-row">
                  ${renderCategoryIcon(cat, 32)}
                  <div class="tx-main">
                    <div class="tx-title">${escapeHtml(r.title)}</div>
                    <div class="tx-meta">
                      <span>${lang === 'vi' ? `Ngày ${r.dayOfMonth}` : `Day ${r.dayOfMonth}`}</span>
                      ${
                        wallet
                          ? `<span class="tx-wallet-mini">${renderWalletIcon(wallet, 15)}<span>${escapeHtml(wallet.name)}</span></span>`
                          : ''
                      }
                      <span>•</span>
                      <span>${escapeHtml(cat ? (lang === 'vi' ? cat.nameVi : cat.nameEn) : '')}</span>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span class="tabular ${r.type === 'income' ? 'text-income' : 'text-expense'}" style="font-weight:700;font-size:13px;">
                      ${hideBalances ? '•••••• ₫' : `${r.type === 'income' ? '+' : '-'}${escapeHtml(formatVndPrivacy(r.amount, lang, false))}`}
                    </span>
                    ${
                      isPosted
                        ? `<span class="badge badge-income">${escapeHtml(t(lang, 'postedThisMonth'))}</span>`
                        : `<button type="button" class="btn btn-secondary btn-sm" data-action="post-recurring" data-rule-id="${escapeHtml(r.id)}">
                            ${escapeHtml(t(lang, 'postForMonth'))}
                          </button>`
                    }
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        ${
          activeWallets.length === 0
            ? `<div class="text-muted" style="font-size:0.875rem;">${escapeHtml(t(lang, 'needWalletForQuickAdd'))}</div>`
            : `<form data-form="add-recurring" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <input class="input" name="title" placeholder="${lang === 'vi' ? 'Tên khoản định kỳ (VD: Lương)' : 'Title (e.g. Salary)'}" required />
                <input class="input" name="amount" type="number" inputmode="numeric" step="10000" min="1000" placeholder="VND" required />
                <select class="select" name="type">
                  <option value="expense">${escapeHtml(t(lang, 'typeExpense'))}</option>
                  <option value="income">${escapeHtml(t(lang, 'typeIncome'))}</option>
                </select>
                <select class="select" name="walletId">
                  ${activeWallets.map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name)}</option>`).join('')}
                </select>
                <input class="input" name="dayOfMonth" type="number" inputmode="numeric" min="1" max="28" value="1" placeholder="Day (1-28)" />
                <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t(lang, 'addRecurring'))}</button>
              </form>`
        }
      </section>
    </div>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(t(lang, 'categoriesTitle'))}</h2>
          <div class="text-muted" style="font-size:0.8125rem;">${escapeHtml(t(lang, 'tapCategoryToEditIcon'))}</div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-action="toggle-add-category">
          ${icon(showAddCategory ? 'x' : 'plus', 15)}
          <span>${escapeHtml(showAddCategory ? t(lang, 'close') : t(lang, 'addCategory'))}</span>
        </button>
      </div>

      ${
        showAddCategory
          ? `<form data-form="add-category" class="card" style="background:var(--bg-elevated);margin-bottom:14px;display:flex;flex-direction:column;gap:12px;">
              <div style="display:grid;grid-template-columns:1fr auto;gap:8px;">
                <input class="input" name="name" placeholder="${escapeHtml(t(lang, 'categoryNamePlaceholder'))}" required />
                <select class="select" name="type" aria-label="${escapeHtml(t(lang, 'entryTypeLabel'))}" style="width:auto;">
                  <option value="expense">${escapeHtml(t(lang, 'typeExpense'))}</option>
                  <option value="income">${escapeHtml(t(lang, 'typeIncome'))}</option>
                </select>
              </div>
              <div>
                <div class="field-label">${escapeHtml(t(lang, 'chooseIcon'))}</div>
                <div class="icon-picker-grid">
                  ${CATEGORY_ICON_OPTIONS.map(
                    (ic) => `<button type="button" class="icon-picker-btn ${selectedCatIcon === ic ? 'active' : ''}" data-action="pick-cat-icon" data-icon="${escapeHtml(ic)}" aria-label="${escapeHtml(ic)}">
                      ${icon(ic, 16)}
                    </button>`
                  ).join('')}
                </div>
              </div>
              <div>
                <div class="field-label">${escapeHtml(t(lang, 'chooseColor'))}</div>
                <div class="color-swatch-row">
                  ${CATEGORY_COLOR_SWATCHES.map(
                    (clr) => `<button type="button" class="color-swatch-btn ${selectedCatColor === clr ? 'active' : ''}" style="background:${escapeHtml(clr)};" data-action="pick-cat-color" data-color="${escapeHtml(clr)}" aria-label="${escapeHtml(clr)}"></button>`
                  ).join('')}
                </div>
              </div>
              <button type="submit" class="btn btn-primary btn-sm" style="align-self:flex-start;">
                ${icon('check', 15)}
                <span>${escapeHtml(t(lang, 'addCategory'))}</span>
              </button>
            </form>`
          : ''
      }

      ${
        editingCategory
          ? `<div class="cat-inline-editor">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
                <span style="display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:0.9375rem;">
                  ${renderCategoryIcon(editingCategory, 28)}
                  <span>${escapeHtml(lang === 'vi' ? editingCategory.nameVi : editingCategory.nameEn)}</span>
                </span>
                <button type="button" class="icon-btn" style="min-width:32px;min-height:32px;padding:0;" data-action="edit-category-icon" data-cat-id="${escapeHtml(editingCategory.id)}" aria-label="${escapeHtml(t(lang, 'close'))}">
                  ${icon('x', 16)}
                </button>
              </div>
              <div class="field-label">${escapeHtml(t(lang, 'chooseIcon'))}</div>
              <div class="icon-picker-grid" style="margin-bottom:10px;">
                ${CATEGORY_ICON_OPTIONS.map(
                  (ic) => `<button type="button" class="icon-picker-btn ${editingCategory.icon === ic ? 'active' : ''}" data-action="update-cat-icon" data-cat-id="${escapeHtml(editingCategory.id)}" data-icon="${escapeHtml(ic)}" aria-label="${escapeHtml(ic)}">
                    ${icon(ic, 16)}
                  </button>`
                ).join('')}
              </div>
              <div class="field-label">${escapeHtml(t(lang, 'chooseColor'))}</div>
              <div class="color-swatch-row">
                ${CATEGORY_COLOR_SWATCHES.map(
                  (clr) => `<button type="button" class="color-swatch-btn ${editingCategory.color === clr ? 'active' : ''}" style="background:${escapeHtml(clr)};" data-action="update-cat-color" data-cat-id="${escapeHtml(editingCategory.id)}" data-color="${escapeHtml(clr)}" aria-label="${escapeHtml(clr)}"></button>`
                ).join('')}
              </div>
            </div>`
          : ''
      }

      <div style="display:flex;flex-direction:column;gap:12px;">
        <div>
          <div class="field-label">${escapeHtml(t(lang, 'typeExpense'))}</div>
          <div class="cat-manager-grid">
            ${expenseCats
              .map(
                (c) => `<button type="button" class="cat-manager-chip ${editingCategoryId === c.id ? 'active' : ''}" data-action="edit-category-icon" data-cat-id="${escapeHtml(c.id)}">
                  ${renderCategoryIcon(c, 26)}
                  <span>${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</span>
                </button>`
              )
              .join('')}
          </div>
        </div>
        <div>
          <div class="field-label">${escapeHtml(t(lang, 'typeIncome'))}</div>
          <div class="cat-manager-grid">
            ${incomeCats
              .map(
                (c) => `<button type="button" class="cat-manager-chip ${editingCategoryId === c.id ? 'active' : ''}" data-action="edit-category-icon" data-cat-id="${escapeHtml(c.id)}">
                  ${renderCategoryIcon(c, 26)}
                  <span>${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</span>
                </button>`
              )
              .join('')}
          </div>
        </div>
      </div>
    </section>
  `;
}
