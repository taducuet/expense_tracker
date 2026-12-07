import { WALLET_QUICK_PRESETS } from '../lib/db/seed.js';
import { formatVndPrivacy } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { computeBudgetProgress, computeWalletSummaries } from '../lib/ledger/balances.js';
import { escapeHtml, formatMonthLabel } from './dom.js';
import { renderCurrencyInput } from './currency-input.js';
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

export function renderWalletActionSheet(state) {
  const {
    snapshot,
    showAddWallet = false,
    editingOpeningWalletId = null,
    walletMenuId = null,
    selectedWalletIcon = '',
    showAddCategory = false,
    selectedCatIcon = 'tag',
    selectedCatColor = '#0EA5E9',
    editingCategoryId = null,
  } = state;
  const lang = snapshot.settings.language || 'vi';
  const hideBalances = Boolean(snapshot.settings?.hideBalances);

  if (walletMenuId) {
    const walletSummary = computeWalletSummaries(
      snapshot.wallets,
      snapshot.transactions,
      snapshot.notificationRecords
    ).find((w) => w.id === walletMenuId);
    if (!walletSummary) return '';

    const statusBadge =
      walletSummary.bankDiscrepancy === null
        ? `<span class="badge badge-muted">${escapeHtml(t(lang, 'walletNoBankSync'))}</span>`
        : walletSummary.bankDiscrepancy === 0
          ? `<span class="badge badge-income">${icon('check', 13)}<span>${escapeHtml(t(lang, 'walletMatched'))}</span></span>`
          : `<span class="badge badge-warning tabular">${escapeHtml(
              t(lang, 'walletMismatch', {
                diff: formatVndPrivacy(walletSummary.bankDiscrepancy, lang, hideBalances, { signed: true }),
              })
            )}</span>`;

    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main" style="display:flex;align-items:center;gap:10px;min-width:0;">
            ${renderWalletIcon(walletSummary, 34)}
            <h2 class="card-title">${escapeHtml(walletSummary.name)}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <div class="stack" style="gap:8px;background:var(--surface-elevated);border:var(--border-card);border-radius:var(--radius-box);padding:12px 14px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span class="text-secondary" style="font-size:0.875rem;">${escapeHtml(t(lang, 'approvedBalance'))}</span>
            <strong class="tabular" style="font-size:1rem;">${escapeHtml(formatVndPrivacy(walletSummary.approvedBalance, lang, hideBalances))}</strong>
          </div>
          ${
            walletSummary.latestBankBalance !== null && walletSummary.latestBankBalance !== undefined
              ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <span class="text-secondary" style="font-size:0.875rem;">${escapeHtml(t(lang, 'bankReportedBalance'))}</span>
                  <strong class="tabular" style="font-size:0.9375rem;">${escapeHtml(formatVndPrivacy(walletSummary.latestBankBalance, lang, hideBalances))}</strong>
                </div>`
              : ''
          }
          <div style="padding-top:2px;">${statusBadge}</div>
        </div>

        <div class="stack" style="gap:8px;">
          <button type="button" class="btn btn-primary" style="width:100%;" data-action="edit-opening" data-wallet-id="${escapeHtml(walletSummary.id)}">
            <span>${escapeHtml(t(lang, 'editOpeningBalance'))}</span>
          </button>
          <button type="button" class="btn btn-danger-soft" style="width:100%;" data-action="remove-wallet" data-wallet-id="${escapeHtml(walletSummary.id)}">
            ${icon('trash', 16)}
            <span>${escapeHtml(t(lang, 'removeWallet'))}</span>
          </button>
        </div>
      </div>
    `;
  }

  if (editingOpeningWalletId) {
    const wallet = snapshot.wallets.find((w) => w.id === editingOpeningWalletId);
    if (!wallet) return '';
    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'editOpeningBalanceTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <div style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:var(--radius-box);background:var(--surface-elevated);border:var(--border-card);">
          ${renderWalletIcon(wallet, 36)}
          <div style="min-width:0;">
            <div style="font-weight:700;font-size:0.9375rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(wallet.name)}</div>
            <div class="text-muted" style="font-size:0.75rem;">${escapeHtml(getWalletTypeLabel(wallet.type, lang))}</div>
          </div>
        </div>

        <form data-form="edit-opening-balance" style="display:flex;flex-direction:column;gap:12px;">
          <input type="hidden" name="walletId" value="${escapeHtml(wallet.id)}" />
          <div>
            <label class="field-label" for="edit-opening-input">${escapeHtml(t(lang, 'openingBalance'))} (VND)</label>
            ${renderCurrencyInput({
              id: 'edit-opening-input',
              name: 'openingBalance',
              value: wallet.openingBalance ?? 0,
              placeholder: '0',
              required: true,
              allowNegative: true,
              emptyAsZero: true,
              extraAttrs: 'data-initial-focus',
              lang,
            })}
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-ghost" data-action="close-modals">${escapeHtml(t(lang, 'cancel'))}</button>
            <button type="submit" class="btn btn-primary">${escapeHtml(t(lang, 'save'))}</button>
          </div>
        </form>
      </div>
    `;
  }

  if (showAddWallet) {
    const activeWallets = snapshot.wallets.filter((w) => !w.isArchived);
    const activeWalletIds = new Set(activeWallets.map((w) => w.id));
    const activeWalletNames = new Set(activeWallets.map((w) => normText(w.name)));
    const availablePresets = WALLET_QUICK_PRESETS.filter(
      (p) => (!p.id || !activeWalletIds.has(p.id)) && !activeWalletNames.has(normText(p.name))
    );

    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'addWallet'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <form data-form="add-wallet" style="display:flex;flex-direction:column;gap:12px;">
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
          <div class="form-grid-2">
            <div>
              <label class="field-label" for="add-wallet-name">${escapeHtml(t(lang, 'walletLabel'))}</label>
              <input id="add-wallet-name" class="input" name="name" data-initial-focus placeholder="${escapeHtml(t(lang, 'walletNamePlaceholder'))}" required />
            </div>
            <div>
              <label class="field-label" for="add-wallet-type">${escapeHtml(t(lang, 'entryTypeLabel'))}</label>
              <select id="add-wallet-type" class="select" name="type" aria-label="Wallet type">
                <option value="bank">${escapeHtml(t(lang, 'walletTypeBank'))}</option>
                <option value="ewallet">${escapeHtml(t(lang, 'walletTypeEwallet'))}</option>
                <option value="savings">${escapeHtml(t(lang, 'walletTypeSavings'))}</option>
                <option value="investment">${escapeHtml(t(lang, 'walletTypeInvestment'))}</option>
                <option value="cash">${escapeHtml(t(lang, 'walletTypeCash'))}</option>
              </select>
            </div>
          </div>
          <div>
            <label class="field-label" for="add-wallet-opening">${escapeHtml(t(lang, 'openingBalance'))} (VND)</label>
            ${renderCurrencyInput({
              id: 'add-wallet-opening',
              name: 'openingBalance',
              value: '',
              placeholder: '0',
              allowNegative: true,
              lang,
            })}
          </div>
          <div>
            <div class="field-label">${escapeHtml(t(lang, 'chooseIcon'))} (${lang === 'vi' ? 'tuỳ chọn cho ví khác' : 'optional custom icon'})</div>
            <div class="icon-picker-grid">
              <button type="button" class="icon-picker-btn ${!selectedWalletIcon ? 'active' : ''}" data-action="pick-wallet-icon" data-icon="" title="Auto" aria-label="Auto icon">
                ${icon('sparkles', 16)}
              </button>
              ${WALLET_ICON_OPTIONS.map(
                (ic) => `<button type="button" class="icon-picker-btn ${selectedWalletIcon === ic ? 'active' : ''}" data-action="pick-wallet-icon" data-icon="${escapeHtml(ic)}" aria-label="${escapeHtml(ic)}">
                  ${icon(ic, 16)}
                </button>`
              ).join('')}
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-ghost" data-action="close-modals">${escapeHtml(t(lang, 'cancel'))}</button>
            <button type="submit" class="btn btn-primary">
              ${icon('plus', 16)}
              <span>${escapeHtml(t(lang, 'save'))}</span>
            </button>
          </div>
        </form>
      </div>
    `;
  }

  if (showAddCategory) {
    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'addCategory'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <form data-form="add-category" style="display:flex;flex-direction:column;gap:12px;">
          <div class="form-grid-2">
            <div>
              <label class="field-label" for="add-cat-name">${escapeHtml(t(lang, 'categoryLabel'))}</label>
              <input id="add-cat-name" class="input" name="name" data-initial-focus placeholder="${escapeHtml(t(lang, 'categoryNamePlaceholder'))}" required />
            </div>
            <div>
              <label class="field-label" for="add-cat-type">${escapeHtml(t(lang, 'entryTypeLabel'))}</label>
              <select id="add-cat-type" class="select" name="type" aria-label="${escapeHtml(t(lang, 'entryTypeLabel'))}">
                <option value="expense">${escapeHtml(t(lang, 'typeExpense'))}</option>
                <option value="income">${escapeHtml(t(lang, 'typeIncome'))}</option>
              </select>
            </div>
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
                (clr) => `<button type="button" class="color-swatch-btn ${selectedCatColor === clr ? 'active' : ''}" data-action="pick-cat-color" data-color="${escapeHtml(clr)}" aria-label="${escapeHtml(clr)}"><span class="color-swatch-dot" style="background:${escapeHtml(clr)};"></span></button>`
              ).join('')}
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-ghost" data-action="close-modals">${escapeHtml(t(lang, 'cancel'))}</button>
            <button type="submit" class="btn btn-primary">
              ${icon('check', 16)}
              <span>${escapeHtml(t(lang, 'addCategory'))}</span>
            </button>
          </div>
        </form>
      </div>
    `;
  }

  if (editingCategoryId) {
    const editingCategory = snapshot.categories.find((c) => c.id === editingCategoryId) || null;
    if (!editingCategory) return '';
    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'editCategoryTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <div style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:var(--radius-box);background:var(--surface-elevated);border:var(--border-card);">
          ${renderCategoryIcon(editingCategory, 32)}
          <span style="font-weight:700;font-size:0.9375rem;">${escapeHtml(lang === 'vi' ? editingCategory.nameVi : editingCategory.nameEn)}</span>
        </div>

        <div>
          <div class="field-label">${escapeHtml(t(lang, 'chooseIcon'))}</div>
          <div class="icon-picker-grid">
            ${CATEGORY_ICON_OPTIONS.map(
              (ic) => `<button type="button" class="icon-picker-btn ${editingCategory.icon === ic ? 'active' : ''}" data-action="update-cat-icon" data-cat-id="${escapeHtml(editingCategory.id)}" data-icon="${escapeHtml(ic)}" aria-label="${escapeHtml(ic)}">
                ${icon(ic, 16)}
              </button>`
            ).join('')}
          </div>
        </div>

        <div>
          <div class="field-label">${escapeHtml(t(lang, 'chooseColor'))}</div>
          <div class="color-swatch-row">
            ${CATEGORY_COLOR_SWATCHES.map(
              (clr) => `<button type="button" class="color-swatch-btn ${editingCategory.color === clr ? 'active' : ''}" data-action="update-cat-color" data-cat-id="${escapeHtml(editingCategory.id)}" data-color="${escapeHtml(clr)}" aria-label="${escapeHtml(clr)}"><span class="color-swatch-dot" style="background:${escapeHtml(clr)};"></span></button>`
            ).join('')}
          </div>
        </div>

        <button type="button" class="btn btn-primary" data-action="close-modals">${escapeHtml(t(lang, 'close'))}</button>
      </div>
    `;
  }

  return '';
}

export function renderWalletsPlanView(state) {
  const {
    snapshot,
    currentMonthKey,
    walletFilterType = 'all',
    walletSearchOpen = false,
    walletSearchQuery = '',
    walletsCollapsed = false,
    editingCategoryId = null,
  } = state;
  const lang = snapshot.settings.language || 'vi';
  const hideBalances = Boolean(snapshot.settings.hideBalances);

  const activeWallets = snapshot.wallets.filter((w) => !w.isArchived);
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

  return `
    <section class="card">
      <div class="assets-hero">
        <div class="assets-hero-left">
          <div class="assets-hero-label">
            <span>${escapeHtml(t(lang, 'totalAssets'))}</span>
            <button type="button" class="privacy-eye-btn" data-action="toggle-hide-balances" aria-pressed="${hideBalances ? 'true' : 'false'}" aria-label="${escapeHtml(t(lang, 'toggleHideBalance'))}">
              ${icon(hideBalances ? 'eyeOff' : 'eye', 18)}
            </button>
          </div>
          <div class="assets-hero-amount tabular">${escapeHtml(formatVndPrivacy(totalAssets, lang, hideBalances))}</div>
        </div>
        <div class="assets-hero-actions">
          ${
            activeWallets.length > 0
              ? `<button type="button" class="icon-btn ${walletSearchOpen ? 'is-active' : ''}" style="padding:0;" data-action="toggle-wallet-search" aria-pressed="${walletSearchOpen ? 'true' : 'false'}" aria-label="${escapeHtml(t(lang, 'searchWalletsPlaceholder'))}">
                  ${icon('search', 18)}
                </button>
                <button type="button" class="btn btn-primary btn-sm" data-action="toggle-add-wallet">
                  ${icon('plus', 16)}
                  <span>${escapeHtml(t(lang, 'addWallet'))}</span>
                </button>`
              : ''
          }
        </div>
      </div>

      ${
        walletSearchOpen && activeWallets.length > 0
          ? `<div class="wallet-search-row">
              <input id="wallet-search-input" class="input" style="flex:1;" data-action="wallet-search-input" value="${escapeHtml(walletSearchQuery)}" placeholder="${escapeHtml(t(lang, 'searchWalletsPlaceholder'))}" />
              ${
                walletSearchQuery
                  ? `<button type="button" class="icon-btn" style="padding:0;" data-action="clear-wallet-search" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>`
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
          ? `<div style="display:flex;flex-direction:column;gap:10px;padding:8px 0 4px;">
              <div style="font-weight:700;font-size:0.9375rem;">${escapeHtml(t(lang, 'noWalletsTitle'))}</div>
              <div class="text-muted" style="font-size:0.875rem;">${escapeHtml(t(lang, 'noWalletsDesc'))}</div>
              <button type="button" class="btn btn-primary" data-action="toggle-add-wallet" style="align-self:flex-start;">
                ${icon('plus', 18)}
                <span>${escapeHtml(t(lang, 'createFirstWalletBtn'))}</span>
              </button>
            </div>`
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
                <span>${escapeHtml(t(lang, 'walletsInUse'))} (<span class="tabular">${filteredWallets.length}</span>)</span>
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
                      <div class="wallet-card">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
                          <div style="display:flex;align-items:center;gap:12px;min-width:0;">
                            ${renderWalletIcon(w, 44)}
                            <div style="min-width:0;">
                              <div style="font-weight:700;font-size:1rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(w.name)}</div>
                              <div class="text-muted" style="font-size:0.75rem;">${escapeHtml(getWalletTypeLabel(w.type, lang))}${w.accountMask ? ` • ${escapeHtml(w.accountMask)}` : ''}</div>
                            </div>
                          </div>
                          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                            ${w.pendingCount > 0 ? `<span class="badge badge-warning tabular">${w.pendingCount} ${lang === 'vi' ? 'chờ duyệt' : 'pending'}</span>` : ''}
                            <button type="button" class="icon-btn" style="padding:0;" data-action="remove-wallet" data-wallet-id="${escapeHtml(w.id)}" aria-label="${escapeHtml(t(lang, 'removeWallet'))} ${escapeHtml(w.name)}">
                              ${icon('trash', 16)}
                            </button>
                          </div>
                        </div>

                        <div>
                          <div class="text-muted" style="font-size:0.75rem;">${escapeHtml(t(lang, 'approvedBalance'))}</div>
                          <div class="tabular" style="font-size:1.3125rem;font-weight:800;">${escapeHtml(balFormatted)}</div>
                        </div>

                        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;border-top:1px solid var(--border-subtle);font-size:0.8125rem;flex-wrap:wrap;">
                          ${
                            w.latestBankBalance !== null
                              ? `<div>
                                  <div class="text-muted">${escapeHtml(t(lang, 'bankReportedBalance'))}</div>
                                  <div class="tabular" style="font-weight:700;">${escapeHtml(formatVndPrivacy(w.latestBankBalance, lang, hideBalances))}</div>
                                </div>
                                <span class="badge tabular ${hasGap ? 'badge-warning' : 'badge-income'}">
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
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'budgetsTitle'))}</h2>
          </div>
          <span class="badge badge-muted tabular">${escapeHtml(formatMonthLabel(currentMonthKey, lang))}</span>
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
                    <span style="display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:0.8125rem;min-width:0;">
                      ${iconBadge}
                      <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(label)}</span>
                    </span>
                    ${
                      b.status === 'exceeded'
                        ? `<span class="badge badge-expense tabular">${escapeHtml(t(lang, 'budgetAlert100', { pct: b.pct }))}</span>`
                        : b.status === 'warning'
                          ? `<span class="badge badge-warning tabular">${escapeHtml(t(lang, 'budgetAlert80', { pct: b.pct }))}</span>`
                          : `<span class="badge badge-muted tabular">${b.pct}%</span>`
                    }
                  </div>
                  <div class="progress-track">
                    <div class="progress-fill" style="width:${Math.min(100, b.pct)}%;background:${fillColor};"></div>
                  </div>
                  <div class="text-muted tabular" style="font-size:0.75rem;margin-top:4px;">
                    ${escapeHtml(formatVndPrivacy(b.spent, lang, hideBalances))} / ${escapeHtml(formatVndPrivacy(b.limitAmount, lang, hideBalances))}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        <form data-form="save-budget" class="form-grid-2">
          <select class="select" name="categoryId" aria-label="Budget category">
            <option value="">${escapeHtml(t(lang, 'overallBudget'))}</option>
            ${expenseCats
              .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</option>`)
              .join('')}
          </select>
          ${renderCurrencyInput({
            id: 'budget-limit-input',
            name: 'limitAmount',
            value: '',
            placeholder: 'VND',
            required: true,
            allowNegative: false,
            ariaLabel: t(lang, 'budgetsTitle'),
            lang,
          })}
          <button type="submit" class="btn btn-primary btn-sm" style="grid-column:1 / -1;">${escapeHtml(t(lang, 'save'))}</button>
        </form>
      </section>

      <section class="card">
        <div class="card-header">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'recurringTitle'))}</h2>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:16px;">
          ${snapshot.recurringRules
            .map((r) => {
              const wallet = walletMap.get(r.walletId);
              const cat = catMap.get(r.categoryId);
              const isPosted = r.lastPostedMonth === currentMonthKey;
              return `
                <div class="tx-row" style="flex-wrap:wrap;justify-content:space-between;">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
                    ${renderCategoryIcon(cat, 32)}
                    <div class="tx-main">
                      <div class="tx-title">${escapeHtml(r.title)}</div>
                      <div class="tx-meta">
                        <span class="tabular">${lang === 'vi' ? `Ngày ${r.dayOfMonth}` : `Day ${r.dayOfMonth}`}</span>
                        ${
                          wallet
                            ? `<span class="tx-wallet-mini">${renderWalletIcon(wallet, 15)}<span>${escapeHtml(wallet.name)}</span></span>`
                            : ''
                        }
                        <span>•</span>
                        <span>${escapeHtml(cat ? (lang === 'vi' ? cat.nameVi : cat.nameEn) : '')}</span>
                      </div>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                    <span class="tabular ${r.type === 'income' ? 'text-income' : 'text-expense'}" style="font-weight:700;font-size:0.8125rem;">
                      ${hideBalances ? '•••••• ₫' : `${r.type === 'income' ? '+' : '-'}${escapeHtml(formatVndPrivacy(r.amount, lang, false))}`}
                    </span>
                    ${
                      isPosted
                        ? `<span class="badge badge-income">${escapeHtml(t(lang, 'postedThisMonth'))}</span>`
                        : `<button type="button" class="btn btn-tinted btn-sm" data-action="post-recurring" data-rule-id="${escapeHtml(r.id)}">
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
            : `<form data-form="add-recurring" class="form-grid-2">
                <input class="input" name="title" placeholder="${lang === 'vi' ? 'Tên khoản định kỳ (VD: Lương)' : 'Title (e.g. Salary)'}" required />
                ${renderCurrencyInput({
                  id: 'recurring-amount-input',
                  name: 'amount',
                  value: '',
                  placeholder: 'VND',
                  required: true,
                  allowNegative: false,
                  ariaLabel: t(lang, 'amountLabel'),
                  lang,
                })}
                <select class="select" name="type">
                  <option value="expense">${escapeHtml(t(lang, 'typeExpense'))}</option>
                  <option value="income">${escapeHtml(t(lang, 'typeIncome'))}</option>
                </select>
                <select class="select" name="walletId">
                  ${activeWallets.map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name)}</option>`).join('')}
                </select>
                <input class="input tabular" name="dayOfMonth" type="number" inputmode="numeric" min="1" max="28" value="1" placeholder="Day (1-28)" />
                <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t(lang, 'addRecurring'))}</button>
              </form>`
        }
      </section>
    </div>

    <section class="card">
      <div class="card-header" style="margin-bottom:4px;">
        <div class="card-header-main">
          <h2 class="card-title">${escapeHtml(t(lang, 'categoriesTitle'))}</h2>
        </div>
        <button type="button" class="btn btn-tinted btn-sm" data-action="toggle-add-category">
          ${icon('plus', 15)}
          <span>${escapeHtml(t(lang, 'addCategory'))}</span>
        </button>
      </div>
      <div class="text-muted" style="font-size:0.8125rem;margin-bottom:12px;">${escapeHtml(t(lang, 'tapCategoryToEditIcon'))}</div>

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
