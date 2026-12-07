import { classifyTransactionInstant } from '../lib/classifier/auto-classify.js';
import { DEFAULT_WALLETS } from '../lib/db/seed.js';
import { evaluateCalcExpression, formatVnd } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { parseSmartText } from '../lib/parsers/smart-text.js';
import { escapeHtml } from './dom.js';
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
      html: `<div class="text-muted" style="font-size:0.875rem;">${escapeHtml(t(lang, 'smartTextPreviewEmpty'))}</div>`,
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

  return {
    hasAmount: true,
    html: `<div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
        <span class="tabular ${smartPreview.type === 'income' ? 'text-income' : 'text-expense'}" style="font-size:20px;font-weight:800;">
          ${smartPreview.type === 'income' ? '+' : '-'}${escapeHtml(formatVnd(smartPreview.amount, lang))}
        </span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <span class="badge badge-muted">${escapeHtml(smartWallet?.name || '')}</span>
          ${
            predictedCat
              ? `<span class="badge badge-transfer">${escapeHtml(lang === 'vi' ? predictedCat.nameVi : predictedCat.nameEn)}</span>`
              : ''
          }
        </div>
      </div>
      <div class="text-secondary" style="font-size:0.875rem;margin-top:6px;">${escapeHtml(smartPreview.cleanNote)}</div>`,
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
          <h2 id="quick-add-title" class="card-title">${escapeHtml(t(lang, 'quickAddTitle'))}</h2>
          <button type="button" class="icon-btn" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <div class="card" style="background:var(--bg-elevated);padding:14px;">
          <div style="font-weight:700;font-size:0.9375rem;">${escapeHtml(t(lang, 'needWalletForQuickAdd'))}</div>
          <div class="text-muted" style="font-size:0.875rem;margin-top:4px;">${escapeHtml(t(lang, 'noWalletsDesc'))}</div>
        </div>

        <form data-form="quick-create-wallet" style="display:flex;flex-direction:column;gap:10px;">
          <input type="hidden" name="presetId" value="" />
          <div>
            <div class="field-label">${escapeHtml(t(lang, 'walletQuickPresets'))}</div>
            <div class="wallet-preset-chips">
              ${DEFAULT_WALLETS.map(
                (p) => `<button type="button" class="wallet-preset-chip" data-action="fill-wallet-preset" data-preset-id="${escapeHtml(p.id)}" data-preset-name="${escapeHtml(p.name)}" data-preset-type="${escapeHtml(p.type)}">+ ${escapeHtml(p.name)}</button>`
              ).join('')}
            </div>
          </div>
          <div>
            <label class="field-label" for="qa-create-wallet-name">${escapeHtml(t(lang, 'walletLabel'))}</label>
            <input id="qa-create-wallet-name" class="input" name="name" data-initial-focus placeholder="${escapeHtml(t(lang, 'walletNamePlaceholder'))}" required />
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <select class="select" name="type" aria-label="Wallet type">
              <option value="bank">${escapeHtml(t(lang, 'walletTypeBank'))}</option>
              <option value="ewallet">${escapeHtml(t(lang, 'walletTypeEwallet'))}</option>
              <option value="cash">${escapeHtml(t(lang, 'walletTypeCash'))}</option>
              <option value="savings">${escapeHtml(t(lang, 'walletTypeSavings'))}</option>
            </select>
            <input class="input" name="openingBalance" type="number" step="1000" placeholder="${escapeHtml(t(lang, 'openingBalance'))} (VND)" value="0" />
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

  const computedAmount =
    quickAdd.tab === 'smart'
      ? parseSmartText(quickAdd.smartText, wallets, activeWalletId)?.amount || 0
      : evaluateCalcExpression(quickAdd.calcExpr) || 0;

  let predictedCat = null;
  if (quickAdd.type !== 'transfer' && quickAdd.tab !== 'smart') {
    const catId =
      quickAdd.overrideCategoryId ||
      classifyTransactionInstant(quickAdd.note, quickAdd.type, snapshot.rules, snapshot.categories).categoryId;
    predictedCat = snapshot.categories.find((c) => c.id === catId) || null;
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
        <h2 id="quick-add-title" class="card-title">${escapeHtml(t(lang, 'quickAddTitle'))}</h2>
        <button type="button" class="icon-btn" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
      </div>

      <div class="segmented" role="tablist" aria-label="${escapeHtml(t(lang, 'quickAddTitle'))}">
        <button type="button" role="tab" aria-selected="${quickAdd.tab === 'calc' ? 'true' : 'false'}" class="${quickAdd.tab === 'calc' ? 'active' : ''}" data-action="qa-tab" data-tab="calc">
          ${quickAdd.tab === 'calc' ? icon('check', 14) : ''}
          <span>${escapeHtml(t(lang, 'tabCalculator'))}</span>
        </button>
        <button type="button" role="tab" aria-selected="${quickAdd.tab === 'smart' ? 'true' : 'false'}" class="${quickAdd.tab === 'smart' ? 'active' : ''}" data-action="qa-tab" data-tab="smart">
          ${quickAdd.tab === 'smart' ? icon('check', 14) : ''}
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
          <div class="card" data-role="smart-preview" style="background:var(--bg-elevated);">
            ${smartPreviewState.html}
          </div>
          <button type="submit" class="btn btn-primary" data-role="smart-submit" ${!smartPreviewState.hasAmount ? 'disabled' : ''}>
            ${icon('check', 18)}
            <span>${escapeHtml(t(lang, 'saveTransaction'))}</span>
          </button>
        </form>
      `
          : `
        <div class="segmented" role="group" aria-label="${escapeHtml(t(lang, 'entryTypeLabel'))}">
          <button type="button" aria-pressed="${quickAdd.type === 'expense' ? 'true' : 'false'}" class="${quickAdd.type === 'expense' ? 'active' : ''}" data-action="qa-type" data-type="expense">${quickAdd.type === 'expense' ? icon('check', 14) : ''}<span>${escapeHtml(t(lang, 'typeExpense'))}</span></button>
          <button type="button" aria-pressed="${quickAdd.type === 'income' ? 'true' : 'false'}" class="${quickAdd.type === 'income' ? 'active' : ''}" data-action="qa-type" data-type="income">${quickAdd.type === 'income' ? icon('check', 14) : ''}<span>${escapeHtml(t(lang, 'typeIncome'))}</span></button>
          <button type="button" aria-pressed="${quickAdd.type === 'transfer' ? 'true' : 'false'}" class="${quickAdd.type === 'transfer' ? 'active' : ''}" data-action="qa-type" data-type="transfer">${quickAdd.type === 'transfer' ? icon('check', 14) : ''}<span>${escapeHtml(t(lang, 'typeTransfer'))}</span></button>
        </div>

        <div class="calc-display">
          <div class="calc-expr tabular">${escapeHtml(quickAdd.calcExpr || '0')}</div>
          <div class="calc-value tabular ${quickAdd.type === 'income' ? 'text-income' : quickAdd.type === 'transfer' ? 'text-transfer' : 'text-expense'}">
            ${escapeHtml(formatVnd(computedAmount, lang))}
          </div>
        </div>

        <div class="wallet-pills" role="group" aria-label="${escapeHtml(t(lang, 'walletLabel'))}">
          ${wallets
            .map(
              (w) => `
            <button type="button" aria-pressed="${activeWalletId === w.id ? 'true' : 'false'}" class="wallet-pill ${activeWalletId === w.id ? 'active' : ''}" data-action="qa-wallet" data-wallet-id="${escapeHtml(w.id)}">
              ${activeWalletId === w.id ? icon('check', 14) : ''}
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
                  <label for="qa-to-wallet" class="text-muted" style="font-size:12px;font-weight:700;white-space:nowrap;">${escapeHtml(t(lang, 'toWallet'))}:</label>
                  <select id="qa-to-wallet" class="select" data-action="qa-to-wallet" style="min-height:38px;">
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
            value="${escapeHtml(quickAdd.note)}"
            placeholder="${escapeHtml(notePlaceholderShort)}"
          />
        </div>

        ${
          quickAdd.type !== 'transfer' && predictedCat
            ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <label for="qa-cat-override" class="text-muted" style="font-size:12px;">${escapeHtml(t(lang, 'autoClassifiedHint'))}:</label>
                <select id="qa-cat-override" class="select" data-action="qa-cat-override" style="min-height:34px;width:auto;font-size:13px;padding:4px 10px;">
                  ${snapshot.categories
                    .filter((c) => c.type === quickAdd.type)
                    .map(
                      (c) => `<option value="${escapeHtml(c.id)}" ${c.id === predictedCat.id ? 'selected' : ''}>${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</option>`
                    )
                    .join('')}
                </select>
              </div>`
            : ''
        }

        <div class="keypad-grid">
          <button type="button" class="key-btn" data-action="qa-key" data-key="7" data-initial-focus>7</button>
          <button type="button" class="key-btn" data-action="qa-key" data-key="8">8</button>
          <button type="button" class="key-btn" data-action="qa-key" data-key="9">9</button>
          <button type="button" class="key-btn op" data-action="qa-key" data-key="÷">÷</button>

          <button type="button" class="key-btn" data-action="qa-key" data-key="4">4</button>
          <button type="button" class="key-btn" data-action="qa-key" data-key="5">5</button>
          <button type="button" class="key-btn" data-action="qa-key" data-key="6">6</button>
          <button type="button" class="key-btn op" data-action="qa-key" data-key="×">×</button>

          <button type="button" class="key-btn" data-action="qa-key" data-key="1">1</button>
          <button type="button" class="key-btn" data-action="qa-key" data-key="2">2</button>
          <button type="button" class="key-btn" data-action="qa-key" data-key="3">3</button>
          <button type="button" class="key-btn op" data-action="qa-key" data-key="-">-</button>

          <button type="button" class="key-btn zero-multi" data-action="qa-key" data-key="000">000</button>
          <button type="button" class="key-btn" data-action="qa-key" data-key="0">0</button>
          <button type="button" class="key-btn" data-action="qa-key" data-key="DEL" aria-label="Backspace">${icon('backspace', 18)}</button>
          <button type="button" class="key-btn op" data-action="qa-key" data-key="+">+</button>
        </div>

        <div class="qa-actions-row">
          <button type="button" class="key-btn zero-multi" data-action="qa-key" data-key="0000">0000</button>
          <button type="button" class="btn btn-primary" data-action="qa-save" ${saveDisabled ? 'disabled' : ''}>
            ${icon('check', 18)}
            <span>${escapeHtml(t(lang, 'saveTransaction'))}</span>
          </button>
        </div>
      `
      }
    </div>
  `;
}
