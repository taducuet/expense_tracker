import { WALLET_QUICK_PRESETS } from '../lib/db/seed.js';
import { formatVndPrivacy, formatVndPrivacyHtml } from '../lib/format/vnd.js';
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
    showBudgetSheet = false,
    editingBudgetId = null,
    budgetSheetCategoryId = '',
    showRecurringSheet = false,
    editingRecurringId = null,
    recurringSheetType = 'expense',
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
          <label class="toggle-row" style="min-height:44px;padding:8px 10px;border-radius:12px;background:var(--surface-elevated);">
            <div style="min-width:0;">
              <div style="font-size:0.8125rem;font-weight:600;color:var(--text-primary);">${escapeHtml(t(lang, 'excludeFromReportLabel'))}</div>
              <div class="text-muted" style="font-size:0.72rem;margin-top:2px;">${escapeHtml(t(lang, 'excludeFromReportHint'))}</div>
            </div>
            <input type="checkbox" class="toggle-switch" name="excludeFromExpenseReport" />
          </label>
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

        ${
          editingCategory.type === 'expense'
            ? `<label class="toggle-row" style="min-height:44px;padding:8px 10px;border-radius:12px;background:var(--surface-elevated);">
                <div style="min-width:0;">
                  <div style="font-size:0.8125rem;font-weight:600;color:var(--text-primary);">${escapeHtml(t(lang, 'excludeFromReportLabel'))}</div>
                  <div class="text-muted" style="font-size:0.72rem;margin-top:2px;">${escapeHtml(t(lang, 'excludeFromReportHint'))}</div>
                </div>
                <input
                  type="checkbox"
                  class="toggle-switch"
                  data-action="toggle-cat-exclude-report"
                  data-cat-id="${escapeHtml(editingCategory.id)}"
                  ${editingCategory.excludeFromExpenseReport ? 'checked' : ''}
                />
              </label>`
            : ''
        }

        <button type="button" class="btn btn-primary" data-action="close-modals">${escapeHtml(t(lang, 'close'))}</button>
      </div>
    `;
  }

  if (showBudgetSheet) {
    const editingBudget = editingBudgetId
      ? snapshot.budgets.find((b) => b.id === editingBudgetId)
      : null;
    const activeCatId =
      budgetSheetCategoryId !== undefined && budgetSheetCategoryId !== null
        ? budgetSheetCategoryId
        : editingBudget?.categoryId || '';
    const expenseCats = snapshot.categories.filter((c) => c.type === 'expense');

    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, editingBudget ? 'editBudgetTitle' : 'addBudget'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <form data-form="save-budget" style="display:flex;flex-direction:column;gap:12px;">
          <input type="hidden" name="budgetId" value="${escapeHtml(editingBudget?.id || '')}" />
          <input type="hidden" name="categoryId" value="${escapeHtml(activeCatId)}" />

          <div>
            <div class="field-label">${escapeHtml(t(lang, 'budgetCategoryLabel'))}</div>
            <div class="budget-cat-picker no-scrollbar" role="group" aria-label="${escapeHtml(t(lang, 'budgetCategoryLabel'))}">
              <button
                type="button"
                class="budget-cat-chip ${activeCatId === '' ? 'active' : ''}"
                data-action="pick-budget-category"
                data-cat-id=""
              >
                <span>${escapeHtml(t(lang, 'overallBudget'))}</span>
              </button>
              ${expenseCats
                .map(
                  (c) => `<button
                    type="button"
                    class="budget-cat-chip ${activeCatId === c.id ? 'active' : ''}"
                    data-action="pick-budget-category"
                    data-cat-id="${escapeHtml(c.id)}"
                  >
                    ${renderCategoryIcon(c, 18)}
                    <span>${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</span>
                  </button>`
                )
                .join('')}
            </div>
          </div>

          <div>
            <label class="field-label" for="budget-limit-input">${escapeHtml(t(lang, 'budgetLimitLabel'))}</label>
            ${renderCurrencyInput({
              id: 'budget-limit-input',
              name: 'limitAmount',
              value: editingBudget ? String(editingBudget.limitAmount) : '',
              placeholder: '5.000.000',
              allowNegative: false,
              required: true,
              autofocus: true,
              lang,
            })}
          </div>

          <div style="display:flex;gap:8px;align-items:center;">
            ${
              editingBudget
                ? `<button type="button" class="btn btn-danger-soft" data-action="delete-budget" data-budget-id="${escapeHtml(editingBudget.id)}">
                    ${icon('trash', 15)}
                    <span>${escapeHtml(t(lang, 'removeWallet'))}</span>
                  </button>`
                : ''
            }
            <button type="submit" class="btn btn-primary" style="flex:1;">${escapeHtml(t(lang, 'save'))}</button>
          </div>
        </form>
      </div>
    `;
  }

  if (showRecurringSheet) {
    const editingRule = editingRecurringId
      ? snapshot.recurringRules.find((r) => r.id === editingRecurringId)
      : null;
    const activeWallets = snapshot.wallets.filter((w) => !w.isArchived);
    const activeType = recurringSheetType || editingRule?.type || 'expense';
    const selectedWalletId = editingRule?.walletId || activeWallets[0]?.id || '';

    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, editingRule ? 'editRecurringTitle' : 'addRecurring'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <form data-form="add-recurring" style="display:flex;flex-direction:column;gap:12px;">
          <input type="hidden" name="ruleId" value="${escapeHtml(editingRule?.id || '')}" />
          <input type="hidden" name="type" value="${escapeHtml(activeType)}" />

          <div class="cat-filter-seg" role="group" aria-label="${escapeHtml(t(lang, 'entryTypeLabel'))}">
            <button
              type="button"
              class="cat-filter-btn ${activeType === 'expense' ? 'active' : ''}"
              data-action="pick-recurring-type"
              data-type="expense"
            >${escapeHtml(t(lang, 'typeExpense'))}</button>
            <button
              type="button"
              class="cat-filter-btn ${activeType === 'income' ? 'active' : ''}"
              data-action="pick-recurring-type"
              data-type="income"
            >${escapeHtml(t(lang, 'typeIncome'))}</button>
          </div>

          <div>
            <label class="field-label" for="recurring-title-input">${escapeHtml(t(lang, 'recurringTitleLabel'))}</label>
            <input
              id="recurring-title-input"
              class="input"
              name="title"
              data-initial-focus
              value="${escapeHtml(editingRule?.title || '')}"
              placeholder="${lang === 'vi' ? 'Tên khoản định kỳ (VD: Tiền nhà)' : 'Title (e.g. Rent)'}"
              required
            />
          </div>

          <div>
            <label class="field-label" for="recurring-amount-input">${escapeHtml(t(lang, 'amountLabel'))}</label>
            ${renderCurrencyInput({
              id: 'recurring-amount-input',
              name: 'amount',
              value: editingRule ? String(editingRule.amount) : '',
              placeholder: '300.000',
              allowNegative: false,
              required: true,
              lang,
            })}
          </div>

          <div class="sheet-grid-2">
            <div>
              <label class="field-label" for="recurring-wallet-select">${escapeHtml(t(lang, 'recurringWalletLabel'))}</label>
              <select id="recurring-wallet-select" class="select" name="walletId" aria-label="${escapeHtml(t(lang, 'recurringWalletLabel'))}">
                ${activeWallets
                  .map(
                    (w) => `<option value="${escapeHtml(w.id)}" ${w.id === selectedWalletId ? 'selected' : ''}>${escapeHtml(w.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div>
              <label class="field-label" for="recurring-day-input">${escapeHtml(t(lang, 'recurringDayLabel'))}</label>
              <input
                id="recurring-day-input"
                class="input tabular"
                type="number"
                inputmode="numeric"
                min="1"
                max="31"
                name="dayOfMonth"
                value="${escapeHtml(String(editingRule?.dayOfMonth || 1))}"
                required
              />
            </div>
          </div>

          <div style="display:flex;gap:8px;align-items:center;">
            ${
              editingRule
                ? `<button type="button" class="btn btn-danger-soft" data-action="delete-recurring" data-rule-id="${escapeHtml(editingRule.id)}">
                    ${icon('trash', 15)}
                    <span>${escapeHtml(t(lang, 'removeWallet'))}</span>
                  </button>`
                : ''
            }
            <button type="submit" class="btn btn-primary" style="flex:1;">${escapeHtml(t(lang, 'save'))}</button>
          </div>
        </form>
      </div>
    `;
  }

  return '';
}

export function renderWalletsPlanView(state, options = {}) {
  const { hideSegmented = false } = options;
  const {
    snapshot,
    currentMonthKey,
    planTab = 'budgets',
    categoryFilterType = 'expense',
    editingCategoryId = null,
  } = state;
  const lang = snapshot.settings.language || 'vi';
  const hideBalances = Boolean(snapshot.settings.hideBalances);

  const budgets = computeBudgetProgress(
    snapshot.budgets,
    snapshot.transactions,
    snapshot.categories,
    currentMonthKey
  );
  const walletMap = new Map(snapshot.wallets.map((w) => [w.id, w]));
  const expenseCats = snapshot.categories.filter((c) => c.type === 'expense');
  const incomeCats = snapshot.categories.filter((c) => c.type === 'income');
  const shownCats = categoryFilterType === 'income' ? incomeCats : expenseCats;

  let tabBody = '';
  if (planTab === 'budgets') {
    tabBody = `
      <section class="card">
        <div class="card-header">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'budgetsTitle'))}</h2>
          </div>
          ${
            budgets.length > 0
              ? `<button type="button" class="btn btn-primary btn-sm" data-action="open-budget-sheet">
                  ${icon('plus', 14)}
                  <span>${escapeHtml(t(lang, 'addBudget'))}</span>
                </button>`
              : ''
          }
        </div>

        ${
          budgets.length === 0
            ? `<div style="text-align:center;padding:24px 8px;">
                <p class="text-muted" style="margin:0 0 12px;font-size:0.75rem;">${escapeHtml(t(lang, 'noBudgetsEmpty'))}</p>
                <button type="button" class="btn btn-primary btn-sm" data-action="open-budget-sheet">
                  ${icon('plus', 14)}
                  <span>${escapeHtml(t(lang, 'addBudget'))}</span>
                </button>
              </div>`
            : `<div class="budget-plan-list">
                ${budgets
                  .map((b) => {
                    const barColor =
                      b.status === 'exceeded'
                        ? 'var(--ink-expense)'
                        : b.status === 'warning'
                          ? 'var(--ink-warning)'
                          : b.category?.color || 'var(--accent-primary)';
                    const title = b.category
                      ? lang === 'vi'
                        ? b.category.nameVi
                        : b.category.nameEn
                      : t(lang, 'overallBudget');
                    return `
                      <button
                        type="button"
                        class="budget-plan-row"
                        data-action="edit-budget"
                        data-budget-id="${escapeHtml(b.id)}"
                      >
                        <div class="budget-plan-top">
                          <div class="budget-plan-lead">
                            ${
                              b.category
                                ? renderCategoryIcon(b.category, 26)
                                : `<span class="budget-overall-badge">${icon('wallet', 14)}</span>`
                            }
                            <span class="budget-plan-name">${escapeHtml(title)}</span>
                          </div>
                          <div class="budget-plan-vals tabular">
                            <span class="${b.status === 'exceeded' ? 'text-expense' : ''}" style="font-weight:600;">${formatVndPrivacyHtml(b.spent, lang, hideBalances)}</span>
                            <span class="text-muted"> / ${formatVndPrivacyHtml(b.limitAmount, lang, hideBalances)}</span>
                          </div>
                        </div>
                        <div class="budget-plan-track">
                          <div class="budget-plan-fill" style="width:${Math.min(100, Math.round(b.pct))}%;background:${escapeHtml(barColor)};"></div>
                        </div>
                      </button>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </section>
    `;
  } else if (planTab === 'recurring') {
    const rules = snapshot.recurringRules || [];
    tabBody = `
      <section class="card">
        <div class="card-header">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'recurringTitle'))}</h2>
          </div>
          ${
            rules.length > 0
              ? `<button type="button" class="btn btn-primary btn-sm" data-action="open-recurring-sheet">
                  ${icon('plus', 14)}
                  <span>${escapeHtml(t(lang, 'addRecurring'))}</span>
                </button>`
              : ''
          }
        </div>

        ${
          rules.length === 0
            ? `<div style="text-align:center;padding:24px 8px;">
                <p class="text-muted" style="margin:0 0 12px;font-size:0.75rem;">${escapeHtml(t(lang, 'noRecurringEmpty'))}</p>
                <button type="button" class="btn btn-primary btn-sm" data-action="open-recurring-sheet">
                  ${icon('plus', 14)}
                  <span>${escapeHtml(t(lang, 'addRecurring'))}</span>
                </button>
              </div>`
            : `<div class="recurring-plan-list">
                ${rules
                  .map((rule) => {
                    const postedThisMonth = rule.lastPostedMonth === currentMonthKey;
                    const walletName = walletMap.get(rule.walletId)?.name || rule.walletId;
                    const isActive = rule.isActive !== false;
                    return `
                      <article class="recurring-plan-row ${isActive ? '' : 'is-paused'}">
                        <button
                          type="button"
                          class="recurring-row-trigger"
                          data-action="edit-recurring"
                          data-rule-id="${escapeHtml(rule.id)}"
                        >
                          <div class="recurring-row-main">
                            <span class="recurring-row-title">${escapeHtml(rule.title)}</span>
                            <span class="recurring-row-sub tabular">${escapeHtml(t(lang, 'recurringMonthlyPrefix', { day: rule.dayOfMonth || 1 }))} • ${escapeHtml(walletName)}</span>
                          </div>
                          <span class="recurring-row-amt tabular ${rule.type === 'income' ? 'text-income' : 'text-expense'}">
                            ${rule.type === 'income' ? '+' : '-'}${formatVndPrivacyHtml(rule.amount, lang, hideBalances)}
                          </span>
                        </button>
                        <div class="recurring-row-footer">
                          ${
                            postedThisMonth
                              ? `<span class="badge badge-income">${icon('check', 12)} ${escapeHtml(t(lang, 'postedShortBadge'))}</span>`
                              : `<button type="button" class="btn btn-tinted btn-sm" data-action="post-recurring" data-rule-id="${escapeHtml(rule.id)}">${escapeHtml(t(lang, 'postShortAction'))}</button>`
                          }
                          <input
                            type="checkbox"
                            role="switch"
                            class="toggle-switch toggle-switch--sm"
                            aria-label="${escapeHtml(rule.title)}"
                            data-action="toggle-recurring-active"
                            data-rule-id="${escapeHtml(rule.id)}"
                            ${isActive ? 'checked' : ''}
                          />
                        </div>
                      </article>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </section>
    `;
  } else {
    tabBody = `
      <section class="card">
        <div class="card-header">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'categoriesShortTitle'))}</h2>
          </div>
          <button type="button" class="btn btn-tinted btn-sm" data-action="toggle-add-category">
            <span>${escapeHtml(t(lang, 'addShort'))}</span>
          </button>
        </div>

        <div class="cat-filter-seg" role="tablist" aria-label="${escapeHtml(t(lang, 'categoriesShortTitle'))}">
          <button
            type="button"
            role="tab"
            aria-selected="${categoryFilterType === 'expense' ? 'true' : 'false'}"
            class="cat-filter-btn ${categoryFilterType === 'expense' ? 'active' : ''}"
            data-action="set-cat-filter"
            data-type="expense"
          >${escapeHtml(t(lang, 'typeExpense'))}</button>
          <button
            type="button"
            role="tab"
            aria-selected="${categoryFilterType === 'income' ? 'true' : 'false'}"
            class="cat-filter-btn ${categoryFilterType === 'income' ? 'active' : ''}"
            data-action="set-cat-filter"
            data-type="income"
          >${escapeHtml(t(lang, 'typeIncome'))}</button>
        </div>

        <div class="cat-tile-grid">
          ${shownCats
            .map(
              (c) => `<button
                type="button"
                class="cat-tile ${editingCategoryId === c.id ? 'active' : ''}"
                data-action="edit-category-icon"
                data-cat-id="${escapeHtml(c.id)}"
              >
                ${renderCategoryIcon(c, 28)}
                <span class="cat-tile-label">${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</span>
              </button>`
            )
            .join('')}
        </div>
      </section>
    `;
  }

  if (hideSegmented) {
    return tabBody;
  }

  return `
    <div class="plan-segmented" role="tablist" aria-label="${escapeHtml(t(lang, 'navWallets'))}">
      <button
        type="button"
        role="tab"
        aria-selected="${planTab === 'budgets' ? 'true' : 'false'}"
        class="plan-seg-btn ${planTab === 'budgets' ? 'active' : ''}"
        data-action="set-plan-tab"
        data-tab="budgets"
      >${escapeHtml(t(lang, 'planTabBudgets'))}</button>
      <button
        type="button"
        role="tab"
        aria-selected="${planTab === 'recurring' ? 'true' : 'false'}"
        class="plan-seg-btn ${planTab === 'recurring' ? 'active' : ''}"
        data-action="set-plan-tab"
        data-tab="recurring"
      >${escapeHtml(t(lang, 'planTabRecurring'))}</button>
      <button
        type="button"
        role="tab"
        aria-selected="${planTab === 'categories' ? 'true' : 'false'}"
        class="plan-seg-btn ${planTab === 'categories' ? 'active' : ''}"
        data-action="set-plan-tab"
        data-tab="categories"
      >${escapeHtml(t(lang, 'planTabCategories'))}</button>
    </div>

    ${tabBody}
  `;
}
