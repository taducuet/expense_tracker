import { classifyTransactionInstant } from '../lib/classifier/auto-classify.js';
import { WALLET_QUICK_PRESETS } from '../lib/db/seed.js';
import { formatVnd, formatVndHtml } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { parseSmartText } from '../lib/parsers/smart-text.js';
import { escapeHtml } from './dom.js';
import { renderCurrencyInput } from './currency-input.js';
import { renderCategoryIcon, renderWalletIcon } from './entity-icons.js';
import { icon } from './icons.js';

export function renderSmartQuickAddPreview(state) {
  const { snapshot, quickAdd } = state;
  const lang = snapshot.settings.language || 'vi';
  const wallets = snapshot.wallets.filter((w) => !w.isArchived);
  const smartPreview = parseSmartText(quickAdd.smartText, wallets, quickAdd.walletId);
  const hasAmount = Boolean(smartPreview && smartPreview.amount);

  if (!hasAmount) {
    return {
      hasAmount: false,
      html: '',
    };
  }

  const smartWallet = wallets.find((w) => w.id === smartPreview.walletId) || null;
  const catId = classifyTransactionInstant(
    smartPreview.cleanNote,
    smartPreview.type,
    snapshot.rules,
    snapshot.categories
  ).categoryId;
  const predictedCat = snapshot.categories.find((c) => c.id === catId) || null;
  const catName = predictedCat
    ? lang === 'vi'
      ? predictedCat.nameVi
      : predictedCat.nameEn
    : t(lang, 'autoClassifiedHint');
  const amtCls = smartPreview.type === 'income' ? 'text-income' : 'text-expense';
  const sign = smartPreview.type === 'income' ? '+' : '-';

  return {
    hasAmount: true,
    html: `
      ${predictedCat ? renderCategoryIcon(predictedCat, 22) : ''}
      <span class="smart-preview-cat">${escapeHtml(catName)}</span>
      <span class="smart-preview-sep" aria-hidden="true">•</span>
      <strong class="tabular ${amtCls}" style="flex-shrink:0;">${sign}${formatVndHtml(smartPreview.amount, lang)}</strong>
      ${
        smartWallet
          ? `<span class="smart-preview-sep" aria-hidden="true">•</span><span class="smart-preview-wallet">${escapeHtml(smartWallet.name)}</span>`
          : ''
      }
    `,
  };
}

export function renderQuickAddSheet(state) {
  const { snapshot, quickAdd } = state;
  const lang = snapshot.settings.language || 'vi';
  const wallets = snapshot.wallets.filter((w) => !w.isArchived);

  if (wallets.length === 0) {
    return `
      <div class="sheet-body sheet-body--quick-add">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header qa-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="quick-add-title" class="card-title">${escapeHtml(t(lang, 'quickAddTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <div class="card" style="background:var(--surface-elevated);padding:14px;">
          <div style="font-weight:700;font-size:0.9375rem;">${escapeHtml(t(lang, 'needWalletForQuickAdd'))}</div>
          <div class="text-muted" style="font-size:0.875rem;margin-top:4px;">${escapeHtml(t(lang, 'noWalletsDesc'))}</div>
        </div>

        <form data-form="quick-create-wallet" style="display:flex;flex-direction:column;gap:10px;">
          <input type="hidden" name="presetId" value="" />
          <input type="hidden" name="icon" value="" />
          <div>
            <div class="field-label">${escapeHtml(t(lang, 'walletQuickPresets'))}</div>
            <div class="wallet-preset-chips">
              ${WALLET_QUICK_PRESETS.slice(0, 10)
                .map(
                  (p) => `<button type="button" class="wallet-preset-chip" data-action="fill-wallet-preset" data-preset-id="${escapeHtml(p.id || '')}" data-preset-name="${escapeHtml(p.name)}" data-preset-type="${escapeHtml(p.type)}" data-preset-icon="${escapeHtml(p.icon || '')}">${renderWalletIcon(p, 18)}<span>${escapeHtml(p.name)}</span></button>`
                )
                .join('')}
            </div>
          </div>
          <div>
            <label class="field-label" for="qa-create-wallet-name">${escapeHtml(t(lang, 'walletLabel'))}</label>
            <input id="qa-create-wallet-name" class="input" name="name" data-initial-focus placeholder="${escapeHtml(t(lang, 'walletNamePlaceholder'))}" required />
          </div>
          <div class="form-grid-2">
            <div>
              <label class="field-label" for="qa-create-wallet-type">${escapeHtml(t(lang, 'entryTypeLabel'))}</label>
              <select id="qa-create-wallet-type" class="select" name="type" aria-label="Wallet type">
                <option value="bank">${escapeHtml(t(lang, 'walletTypeBank'))}</option>
                <option value="ewallet">${escapeHtml(t(lang, 'walletTypeEwallet'))}</option>
                <option value="savings">${escapeHtml(t(lang, 'walletTypeSavings'))}</option>
                <option value="investment">${escapeHtml(t(lang, 'walletTypeInvestment'))}</option>
                <option value="cash">${escapeHtml(t(lang, 'walletTypeCash'))}</option>
              </select>
            </div>
            <div>
              <label class="field-label" for="qa-create-wallet-opening">${escapeHtml(t(lang, 'openingBalance'))} (VND)</label>
              ${renderCurrencyInput({
                id: 'qa-create-wallet-opening',
                name: 'openingBalance',
                value: '',
                placeholder: '0',
                allowNegative: true,
                lang,
              })}
            </div>
          </div>
          <button type="submit" class="btn btn-primary">
            ${icon('plus', 18)}
            <span>${escapeHtml(t(lang, 'createFirstWalletBtn'))}</span>
          </button>
        </form>
      </div>
    `;
  }

  const activeWalletId = wallets.some((w) => w.id === quickAdd.walletId) ? quickAdd.walletId : wallets[0].id;
  const otherWallets = wallets.filter((w) => w.id !== activeWalletId);
  const activeToWalletId = otherWallets.some((w) => w.id === quickAdd.toWalletId)
    ? quickAdd.toWalletId
    : otherWallets[0]?.id || null;

  const rawDigits = String(quickAdd.calcExpr || '').replace(/\D/g, '').slice(0, 12);
  const manualAmount = rawDigits ? parseInt(rawDigits, 10) : 0;
  const computedAmount =
    quickAdd.tab === 'smart'
      ? parseSmartText(quickAdd.smartText, wallets, activeWalletId)?.amount || 0
      : manualAmount;
  const amountColorClass =
    quickAdd.type === 'income'
      ? 'text-income'
      : quickAdd.type === 'transfer'
        ? 'text-transfer'
        : 'text-expense';

  const compatibleCats =
    quickAdd.type !== 'transfer'
      ? snapshot.categories.filter((c) => c.type === quickAdd.type)
      : [];
  let predictedCat = null;
  if (quickAdd.type !== 'transfer' && quickAdd.tab !== 'smart') {
    const catId =
      quickAdd.overrideCategoryId ||
      classifyTransactionInstant(quickAdd.note, quickAdd.type, snapshot.rules, snapshot.categories).categoryId;
    predictedCat = compatibleCats.find((c) => c.id === catId) || compatibleCats[0] || null;
  }

  const smartPreviewState = quickAdd.tab === 'smart' ? renderSmartQuickAddPreview(state) : null;
  const notePlaceholderShort =
    lang === 'vi' ? 'Ghi chú (VD: cà phê, ăn trưa, xăng...)' : 'Note (e.g. coffee, lunch, grab...)';
  const saveDisabled =
    computedAmount <= 0 || (quickAdd.type === 'transfer' && otherWallets.length === 0);

  return `
    <div class="sheet-body sheet-body--quick-add">
      <div class="sheet-drag-handle" aria-hidden="true"></div>
      <div class="card-header qa-header" style="margin-bottom:0;">
        <div class="card-header-main">
          <h2 id="quick-add-title" class="card-title">${escapeHtml(t(lang, 'quickAddTitle'))}</h2>
        </div>
        <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
      </div>

      <div class="segmented" role="tablist" aria-label="${escapeHtml(t(lang, 'quickAddTitle'))}">
        <button type="button" role="tab" aria-selected="${quickAdd.tab === 'calc' ? 'true' : 'false'}" class="${quickAdd.tab === 'calc' ? 'active' : ''}" data-action="qa-tab" data-tab="calc">
          <span>${escapeHtml(t(lang, 'tabCalculator'))}</span>
        </button>
        <button type="button" role="tab" aria-selected="${quickAdd.tab === 'smart' ? 'true' : 'false'}" class="${quickAdd.tab === 'smart' ? 'active' : ''}" data-action="qa-tab" data-tab="smart">
          <span>${escapeHtml(t(lang, 'tabSmartText'))}</span>
        </button>
      </div>

      ${
        quickAdd.tab === 'smart'
          ? `
        <form data-form="smart-quick-add" class="qa-smart-form">
          <div>
            <label class="field-label" for="qa-smart-input">${escapeHtml(t(lang, 'smartInputLabel'))}</label>
            <input
              id="qa-smart-input"
              class="input"
              name="smartText"
              data-action="qa-smart-input"
              data-initial-focus
              value="${escapeHtml(quickAdd.smartText)}"
              placeholder="${escapeHtml(t(lang, 'smartTextPlaceholder'))}"
            />
          </div>
          <div class="smart-preview-bar${smartPreviewState.hasAmount ? '' : ' is-hidden'}" data-role="smart-preview">
            ${smartPreviewState.html}
          </div>
          <button type="submit" class="btn btn-primary" data-role="smart-submit" ${!smartPreviewState.hasAmount ? 'disabled' : ''}>
            <span>${escapeHtml(t(lang, 'saveTransaction'))}</span>
          </button>
        </form>
      `
          : `
        <form data-form="manual-quick-add" class="qa-manual-form">
          <div class="segmented" role="group" aria-label="${escapeHtml(t(lang, 'entryTypeLabel'))}">
            <button type="button" aria-pressed="${quickAdd.type === 'expense' ? 'true' : 'false'}" class="${quickAdd.type === 'expense' ? 'active' : ''}" data-action="qa-type" data-type="expense"><span>${escapeHtml(t(lang, 'typeExpense'))}</span></button>
            <button type="button" aria-pressed="${quickAdd.type === 'income' ? 'true' : 'false'}" class="${quickAdd.type === 'income' ? 'active' : ''}" data-action="qa-type" data-type="income"><span>${escapeHtml(t(lang, 'typeIncome'))}</span></button>
            <button type="button" aria-pressed="${quickAdd.type === 'transfer' ? 'true' : 'false'}" class="${quickAdd.type === 'transfer' ? 'active' : ''}" data-action="qa-type" data-type="transfer"><span>${escapeHtml(t(lang, 'typeTransfer'))}</span></button>
          </div>

          <div class="qa-amount-field">
            <label class="field-label" for="qa-amount-input">${escapeHtml(t(lang, 'amountLabel'))}</label>
            ${renderCurrencyInput({
              id: 'qa-amount-input',
              name: 'amount',
              value: manualAmount > 0 ? manualAmount : rawDigits === '0' ? '0' : '',
              placeholder: '0',
              allowNegative: false,
              variant: 'hero',
              inputClass: amountColorClass,
              extraAttrs: 'data-action="qa-amount" data-initial-focus',
              lang,
            })}
          </div>

          <div class="wallet-pills" role="group" aria-label="${escapeHtml(t(lang, 'walletLabel'))}">
            ${wallets
              .map(
                (w) => `
              <button type="button" aria-pressed="${activeWalletId === w.id ? 'true' : 'false'}" class="wallet-pill ${activeWalletId === w.id ? 'active' : ''}" data-action="qa-wallet" data-wallet-id="${escapeHtml(w.id)}">
                ${renderWalletIcon(w, 20)}
                <span>${escapeHtml(w.name)}</span>
              </button>
            `
              )
              .join('')}
          </div>

          ${
            quickAdd.type === 'transfer'
              ? otherWallets.length === 0
                ? `<div class="text-warning" style="font-size:0.8125rem;font-weight:600;">${escapeHtml(t(lang, 'needTwoWalletsTransfer'))}</div>`
                : `<div style="display:flex;align-items:center;gap:8px;">
                    <label for="qa-to-wallet" class="text-muted" style="font-size:0.75rem;font-weight:700;white-space:nowrap;">${escapeHtml(t(lang, 'toWallet'))}:</label>
                    <select id="qa-to-wallet" class="select" data-action="qa-to-wallet">
                      ${otherWallets
                        .map(
                          (w) => `<option value="${escapeHtml(w.id)}" ${activeToWalletId === w.id ? 'selected' : ''}>${escapeHtml(w.name)}</option>`
                        )
                        .join('')}
                    </select>
                  </div>`
              : ''
          }

          <div>
            <label class="sr-only" for="qa-note-input">${escapeHtml(t(lang, 'noteLabel'))}</label>
            <input
              id="qa-note-input"
              class="input"
              data-action="qa-note"
              enterkeyhint="done"
              value="${escapeHtml(quickAdd.note)}"
              placeholder="${escapeHtml(notePlaceholderShort)}"
            />
          </div>

          ${
            quickAdd.type !== 'transfer' && predictedCat
              ? `<div class="cat-pills" role="group" data-role="qa-cat-pills" aria-label="${escapeHtml(t(lang, 'categoryLabel'))}">
                  ${compatibleCats
                    .map((c) => {
                      const isSel = c.id === predictedCat.id;
                      const catName = lang === 'vi' ? c.nameVi : c.nameEn;
                      return `<button type="button" class="cat-pill ${isSel ? 'active' : ''}" aria-pressed="${isSel ? 'true' : 'false'}" data-action="qa-cat-pick" data-cat-id="${escapeHtml(c.id)}">
                        ${renderCategoryIcon(c, 22)}
                        <span>${escapeHtml(catName)}</span>
                      </button>`;
                    })
                    .join('')}
                </div>`
              : ''
          }

          <button type="submit" class="btn btn-primary qa-save-btn" data-role="manual-submit" ${saveDisabled ? 'disabled' : ''}>
            <span>${escapeHtml(t(lang, 'saveTransaction'))}</span>
          </button>
        </form>
      `
      }
    </div>
  `;
}
