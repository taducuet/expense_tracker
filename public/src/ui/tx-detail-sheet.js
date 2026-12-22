import { formatVnd, formatVndHtml } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { buildMonthlyCalendarGrid, toDateKey } from '../lib/ledger/balances.js';
import { renderCurrencyInput } from './currency-input.js';
import { escapeHtml, formatDateHeading, formatMonthLabel, formatTimeShort } from './dom.js';
import { renderCategoryIcon, renderTransferIcon, renderWalletIcon } from './entity-icons.js';
import { icon } from './icons.js';

function getDisplayTypeForTx(tx, toWallet) {
  if (tx.type === 'transfer' && toWallet) return 'transfer';
  if (tx.type === 'income') return 'income';
  return 'expense';
}

export function renderTxDetailSheet(state) {
  const { snapshot, selectedTxId, txEditDraft } = state;
  if (!snapshot || !selectedTxId) return '';

  const tx = snapshot.transactions.find((item) => item.id === selectedTxId);
  if (!tx) return '';

  const lang = snapshot.settings?.language || 'vi';
  const walletMap = new Map(snapshot.wallets.map((w) => [w.id, w]));
  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));

  if (txEditDraft && txEditDraft.txId === tx.id) {
    const activeWallets = snapshot.wallets.filter((w) => !w.isArchived);
    const allWalletsForEdit = activeWallets.some((w) => w.id === txEditDraft.walletId)
      ? activeWallets
      : snapshot.wallets;
    const fromWallet = walletMap.get(txEditDraft.walletId) || allWalletsForEdit[0] || null;
    const otherWallets = allWalletsForEdit.filter((w) => w.id !== fromWallet?.id);
    const toWallet =
      txEditDraft.type === 'transfer'
        ? otherWallets.find((w) => w.id === txEditDraft.toWalletId) || otherWallets[0] || null
        : null;

    const compatibleCats =
      txEditDraft.type !== 'transfer'
        ? snapshot.categories.filter((c) => c.type === txEditDraft.type)
        : [];
    const activeCat =
      compatibleCats.find((c) => c.id === txEditDraft.categoryId) || compatibleCats[0] || null;
    const catName = activeCat
      ? lang === 'vi'
        ? activeCat.nameVi
        : activeCat.nameEn
      : t(lang, 'categoryLabel');

    const amountColorClass =
      txEditDraft.type === 'income'
        ? 'text-income'
        : txEditDraft.type === 'transfer'
          ? 'text-transfer'
          : 'text-expense';

    const cleanDigits = String(txEditDraft.amountDigits || '').replace(/\D/g, '').slice(0, 12);
    const numericAmt = cleanDigits ? parseInt(cleanDigits, 10) : 0;
    const saveDisabled =
      numericAmt <= 0 || !fromWallet || (txEditDraft.type === 'transfer' && !toWallet);
    const rawSms = tx.rawBody || tx.rawNote || '';

    return `
      <div class="sheet-body sheet-body--tx-edit">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="tx-detail-title" class="card-title">${escapeHtml(t(lang, 'editTxTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <form data-form="edit-transaction" class="tx-edit-form">
          <div class="segmented" role="group" aria-label="${escapeHtml(t(lang, 'entryTypeLabel'))}">
            <button type="button" aria-pressed="${txEditDraft.type === 'expense' ? 'true' : 'false'}" class="${txEditDraft.type === 'expense' ? 'active' : ''}" data-action="tx-edit-type" data-type="expense">${escapeHtml(t(lang, 'typeExpense'))}</button>
            <button type="button" aria-pressed="${txEditDraft.type === 'income' ? 'true' : 'false'}" class="${txEditDraft.type === 'income' ? 'active' : ''}" data-action="tx-edit-type" data-type="income">${escapeHtml(t(lang, 'typeIncome'))}</button>
            <button type="button" aria-pressed="${txEditDraft.type === 'transfer' ? 'true' : 'false'}" class="${txEditDraft.type === 'transfer' ? 'active' : ''}" data-action="tx-edit-type" data-type="transfer">${escapeHtml(t(lang, 'typeTransfer'))}</button>
          </div>

          <div class="qa-amount-field">
            <label class="field-label" for="tx-edit-amount-input">${escapeHtml(t(lang, 'amountLabel'))}</label>
            ${renderCurrencyInput({
              id: 'tx-edit-amount-input',
              name: 'amount',
              value: cleanDigits,
              placeholder: '0',
              allowNegative: false,
              variant: 'hero',
              inputClass: amountColorClass,
              extraAttrs: 'data-action="tx-edit-amount" data-initial-focus',
              lang,
            })}
          </div>

          <div>
            <label class="field-label" for="tx-edit-note-input">${escapeHtml(t(lang, 'noteLabel'))}</label>
            <input
              id="tx-edit-note-input"
              class="input"
              name="note"
              data-action="tx-edit-note"
              enterkeyhint="done"
              value="${escapeHtml(txEditDraft.note || '')}"
              placeholder="${escapeHtml(lang === 'vi' ? 'Nhập ghi chú...' : 'Enter note...')}"
            />
          </div>

          <div class="tx-edit-picker-list">
            <button type="button" class="tx-edit-picker-row" data-action="tx-edit-open-picker" data-picker="wallet">
              <span class="tx-edit-picker-label">${escapeHtml(txEditDraft.type === 'transfer' ? t(lang, 'fromWalletLabel') : t(lang, 'walletLabel'))}</span>
              <span class="tx-edit-picker-val">
                ${fromWallet ? renderWalletIcon(fromWallet, 20) : ''}
                <span class="truncate">${escapeHtml(fromWallet?.name || t(lang, 'walletLabel'))}</span>
                ${icon('chevronDown', 14)}
              </span>
            </button>

            ${
              txEditDraft.type === 'transfer'
                ? otherWallets.length === 0
                  ? `<div class="text-warning" style="font-size:0.8125rem;font-weight:600;padding:4px 2px;">${escapeHtml(t(lang, 'needTwoWalletsTransfer'))}</div>`
                  : `<button type="button" class="tx-edit-picker-row" data-action="tx-edit-open-picker" data-picker="toWallet">
                      <span class="tx-edit-picker-label">${escapeHtml(t(lang, 'toWallet'))}</span>
                      <span class="tx-edit-picker-val">
                        ${toWallet ? renderWalletIcon(toWallet, 20) : ''}
                        <span class="truncate">${escapeHtml(toWallet?.name || t(lang, 'toWallet'))}</span>
                        ${icon('chevronDown', 14)}
                      </span>
                    </button>`
                : `<button type="button" class="tx-edit-picker-row" data-action="tx-edit-open-picker" data-picker="category">
                    <span class="tx-edit-picker-label">${escapeHtml(t(lang, 'categoryLabel'))}</span>
                    <span class="tx-edit-picker-val">
                      ${activeCat ? renderCategoryIcon(activeCat, 22) : ''}
                      <span class="truncate">${escapeHtml(catName)}</span>
                      ${icon('chevronDown', 14)}
                    </span>
                  </button>`
            }
          </div>

          <div class="tx-edit-datetime-row">
            <button type="button" class="tx-edit-dt-pill" data-action="tx-edit-open-date-picker" aria-haspopup="dialog">
              ${icon('calendar', 15)}
              <span class="truncate">${escapeHtml(formatDateHeading(txEditDraft.dateKey, lang))}</span>
              ${icon('chevronDown', 14)}
            </button>
            <button type="button" class="tx-edit-dt-pill tabular" data-action="tx-edit-open-time-picker" aria-haspopup="dialog">
              ${icon('clock', 15)}
              <span>${escapeHtml(txEditDraft.timeHHmm || '09:00')}</span>
              ${icon('chevronDown', 14)}
            </button>
          </div>

          ${
            rawSms
              ? `<div class="tx-raw-note-box" style="margin-top:0;">
                  <div style="font-weight:600;margin-bottom:2px;">${escapeHtml(t(lang, 'rawSmsPreservedNote'))}</div>
                  <div class="line-clamp-2">${escapeHtml(rawSms)}</div>
                </div>`
              : ''
          }

          <div class="tx-detail-actions">
            <button type="button" class="btn btn-secondary" data-action="cancel-edit-tx">${escapeHtml(t(lang, 'cancel'))}</button>
            <button type="submit" class="btn btn-primary" data-role="tx-edit-submit" ${saveDisabled ? 'disabled' : ''}>${escapeHtml(t(lang, 'saveChangesBtn'))}</button>
          </div>
        </form>
      </div>
    `;
  }

  // View Mode
  const wallet = walletMap.get(tx.walletId);
  const toWallet = tx.toWalletId ? walletMap.get(tx.toWalletId) : null;
  const displayType = getDisplayTypeForTx(tx, toWallet);
  const isTransfer = displayType === 'transfer';
  const isIncome = displayType === 'income';
  const fallbackExpenseCat = snapshot.categories.find((c) => c.type === 'expense') || { icon: 'tag', color: '#F87171' };
  const fallbackIncomeCat = snapshot.categories.find((c) => c.type === 'income') || { icon: 'coins', color: '#34D399' };
  const cat = !isTransfer
    ? catMap.get(tx.categoryId) || (isIncome ? fallbackIncomeCat : fallbackExpenseCat)
    : null;

  const amtPrefix = isTransfer ? '' : isIncome ? '+' : '-';
  const amtClass = isIncome ? 'text-income' : isTransfer ? 'text-transfer' : 'text-expense';
  const catLabel = isTransfer
    ? `${wallet?.name || ''} → ${toWallet?.name || ''}`
    : cat && (cat.nameVi || cat.nameEn)
      ? lang === 'vi'
        ? cat.nameVi
        : cat.nameEn
      : t(lang, 'autoClassifiedHint');

  const detailIcon = isTransfer
    ? renderTransferIcon(42)
    : renderCategoryIcon(cat, 42);
  const rawSms = tx.rawBankSms || tx.rawBody || tx.rawNote || '';
  const showRawSms = rawSms && String(rawSms).trim() !== String(tx.note || '').trim();
  const canSplitTx = !isTransfer && Math.round(Number(tx.amount) || 0) >= 2;
  const parentAmt = Math.round(Number(tx.parentAmount || tx.amount) || 0);

  return `
    <div class="sheet-body">
      <div class="sheet-drag-handle" aria-hidden="true"></div>
      <div class="card-header" style="margin-bottom:0;">
        <div class="card-header-main">
          <h2 id="tx-detail-title" class="card-title">${escapeHtml(t(lang, 'txDetailTitle'))}</h2>
        </div>
        <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
      </div>

      <div class="calc-display" style="align-items:flex-start;gap:10px;">
        <div style="display:flex;align-items:center;gap:12px;width:100%;">
          ${detailIcon}
          <div style="min-width:0;flex:1;">
            <div class="calc-value tabular ${amtClass}" style="text-align:left;" data-role="tx-detail-amount">${amtPrefix}${formatVndHtml(tx.amount, lang)}</div>
            <div style="font-weight:600;font-size:0.9375rem;margin-top:2px;" data-role="tx-detail-note">${escapeHtml(tx.note || catLabel)}</div>
          </div>
        </div>
        <div class="text-muted tabular" style="font-size:0.75rem;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          ${!isTransfer ? `<span>${escapeHtml(catLabel)}</span><span>•</span>` : ''}
          <span>${escapeHtml(formatDateHeading(toDateKey(tx.occurredAt), lang))} • ${escapeHtml(formatTimeShort(tx.occurredAt))}</span>
          ${wallet ? `<span class="tx-wallet-mini">${renderWalletIcon(wallet, 15)}<span>${escapeHtml(wallet.name)}</span></span>` : ''}
          ${isTransfer && toWallet ? `<span>→</span><span class="tx-wallet-mini">${renderWalletIcon(toWallet, 15)}<span>${escapeHtml(toWallet.name)}</span></span>` : ''}
        </div>
        ${
          tx.splitGroupId
            ? `<div class="tx-split-origin-pill tabular">
                ${icon('scissors', 12)}
                <span>${escapeHtml(t(lang, 'splitOriginBadge', { amount: formatVnd(parentAmt, lang) }))}</span>
              </div>`
            : ''
        }
        ${
          showRawSms
            ? `<div class="tx-raw-note-box">
                <div style="font-weight:600;margin-bottom:2px;">${escapeHtml(t(lang, 'reviewBankRawLabel'))}</div>
                <div>${escapeHtml(rawSms)}</div>
              </div>`
            : ''
        }
      </div>

      <div class="tx-detail-actions${canSplitTx ? ' tx-detail-actions--three' : ''}">
        <button type="button" class="btn btn-danger-soft" data-action="delete-tx" data-tx-id="${escapeHtml(tx.id)}">
          ${icon('trash', 16)}
          <span>${escapeHtml(t(lang, 'deleteShortBtn'))}</span>
        </button>
        ${
          canSplitTx
            ? `<button type="button" class="btn btn-secondary" data-action="open-split-tx" data-tx-id="${escapeHtml(tx.id)}" aria-haspopup="dialog">
                ${icon('scissors', 15)}
                <span>${escapeHtml(t(lang, 'splitBillBtn'))}</span>
              </button>`
            : ''
        }
        <button type="button" class="btn btn-primary" data-action="start-edit-tx" data-tx-id="${escapeHtml(tx.id)}">
          ${icon('edit', 16)}
          <span>${escapeHtml(t(lang, 'editBtn'))}</span>
        </button>
      </div>
    </div>
  `;
}

export function renderSubPickerSheet(state) {
  const { snapshot, subPicker, txEditDraft, quickAdd, splitBill } = state;
  if (!snapshot || !subPicker) return '';

  const lang = snapshot.settings?.language || 'vi';
  const activeWallets = snapshot.wallets.filter((w) => !w.isArchived);

  if (subPicker.kind === 'tx-edit-cat') {
    const type = txEditDraft?.type === 'income' ? 'income' : 'expense';
    const cats = snapshot.categories.filter((c) => c.type === type);
    return `
      <div class="sheet-body sheet-body--cat-picker">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'reviewPickCategoryTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>
        <div class="cat-tile-grid">
          ${cats
            .map((c) => {
              const isActive = c.id === txEditDraft?.categoryId;
              return `
                <button
                  type="button"
                  class="cat-tile ${isActive ? 'active' : ''}"
                  data-action="pick-sub-tx-cat"
                  data-cat-id="${escapeHtml(c.id)}"
                >
                  ${renderCategoryIcon(c, 28)}
                  <span class="cat-tile-label">${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  if (subPicker.kind === 'tx-edit-wallet' || subPicker.kind === 'tx-edit-toWallet') {
    const isTo = subPicker.kind === 'tx-edit-toWallet';
    const list = isTo ? activeWallets.filter((w) => w.id !== txEditDraft?.walletId) : activeWallets;
    const currentId = isTo ? txEditDraft?.toWalletId : txEditDraft?.walletId;
    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(isTo ? t(lang, 'toWallet') : t(lang, 'reviewPickWalletTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${list
            .map((w) => {
              const isActive = w.id === currentId;
              return `
                <button
                  type="button"
                  class="review-picker-option ${isActive ? 'active' : ''}"
                  data-action="pick-sub-tx-wallet"
                  data-role-field="${isTo ? 'toWalletId' : 'walletId'}"
                  data-wallet-id="${escapeHtml(w.id)}"
                >
                  <span style="display:flex;align-items:center;gap:10px;min-width:0;">
                    ${renderWalletIcon(w, 24)}
                    <span class="truncate">${escapeHtml(w.name)}</span>
                  </span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  if (subPicker.kind === 'tx-edit-date') {
    const selectedDateKey = txEditDraft?.dateKey || new Date().toISOString().slice(0, 10);
    const viewMonthKey = subPicker.monthKey || selectedDateKey.slice(0, 7);
    const cal = buildMonthlyCalendarGrid(viewMonthKey, []);
    const weekdays = lang === 'vi' ? ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const yest = new Date(now.getTime() - 86400000);
    const yestKey = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;

    const cellsHtml = [];
    for (let i = 0; i < cal.leadingBlanks; i++) {
      cellsHtml.push('<div class="cal-cell is-empty" aria-hidden="true"></div>');
    }
    for (const dayObj of cal.days) {
      const isSelected = dayObj.dateKey === selectedDateKey;
      const isToday = dayObj.dateKey === todayKey;
      cellsHtml.push(`
        <button
          type="button"
          class="cal-cell date-pick-cell${isSelected ? ' is-selected' : ''}${isToday ? ' is-today' : ''}"
          data-action="pick-sub-tx-date"
          data-date-key="${escapeHtml(dayObj.dateKey)}"
        >
          <span class="cal-cell-day">${dayObj.day}</span>
        </button>
      `);
    }

    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'pickDateTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <div class="month-popover-nav" style="margin:2px 0;">
          <button type="button" class="icon-btn" data-action="sub-date-prev-month" aria-label="Previous month">${icon('chevronLeft', 18)}</button>
          <span class="tabular" style="font-weight:700;font-size:0.9375rem;">${escapeHtml(formatMonthLabel(viewMonthKey, lang))}</span>
          <button type="button" class="icon-btn" data-action="sub-date-next-month" aria-label="Next month">${icon('chevronRight', 18)}</button>
        </div>

        <div class="cal-weekdays">
          ${weekdays.map((w) => `<div class="cal-weekday">${escapeHtml(w)}</div>`).join('')}
        </div>
        <div class="cal-grid date-picker-grid">
          ${cellsHtml.join('')}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
          <button type="button" class="btn btn-secondary btn-sm" data-action="pick-sub-tx-date" data-date-key="${todayKey}">${escapeHtml(lang === 'vi' ? 'Hôm nay' : 'Today')}</button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="pick-sub-tx-date" data-date-key="${yestKey}">${escapeHtml(lang === 'vi' ? 'Hôm qua' : 'Yesterday')}</button>
        </div>
      </div>
    `;
  }

  if (subPicker.kind === 'smart-item-cat') {
    const item = quickAdd?.smartItems?.[subPicker.idx];
    if (!item) return '';
    const cats = snapshot.categories.filter((c) => c.type === (item.type === 'income' ? 'income' : 'expense'));
    return `
      <div class="sheet-body sheet-body--cat-picker">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'reviewPickCategoryTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>
        <div class="cat-tile-grid">
          ${cats
            .map((c) => {
              const isActive = c.id === item.categoryId;
              return `
                <button
                  type="button"
                  class="cat-tile ${isActive ? 'active' : ''}"
                  data-action="pick-sub-smart-cat"
                  data-idx="${subPicker.idx}"
                  data-cat-id="${escapeHtml(c.id)}"
                >
                  ${renderCategoryIcon(c, 28)}
                  <span class="cat-tile-label">${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  if (subPicker.kind === 'smart-item-wallet') {
    const item = quickAdd?.smartItems?.[subPicker.idx];
    if (!item) return '';
    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'reviewPickWalletTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${activeWallets
            .map((w) => {
              const isActive = w.id === item.walletId;
              return `
                <button
                  type="button"
                  class="review-picker-option ${isActive ? 'active' : ''}"
                  data-action="pick-sub-smart-wallet"
                  data-idx="${subPicker.idx}"
                  data-wallet-id="${escapeHtml(w.id)}"
                >
                  <span style="display:flex;align-items:center;gap:10px;min-width:0;">
                    ${renderWalletIcon(w, 24)}
                    <span class="truncate">${escapeHtml(w.name)}</span>
                  </span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  if (subPicker.kind === 'split-item-cat') {
    const item = splitBill?.items?.find((it) => it.uid === subPicker.uid);
    if (!item) return '';
    const txType = splitBill?.txType === 'income' ? 'income' : 'expense';
    const cats = snapshot.categories.filter((c) => c.type === txType);
    return `
      <div class="sheet-body sheet-body--cat-picker">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'reviewPickCategoryTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>
        <div class="cat-tile-grid">
          ${cats
            .map((c) => {
              const isActive = c.id === item.categoryId;
              return `
                <button
                  type="button"
                  class="cat-tile ${isActive ? 'active' : ''}"
                  data-action="pick-sub-split-cat"
                  data-uid="${escapeHtml(item.uid)}"
                  data-cat-id="${escapeHtml(c.id)}"
                >
                  ${renderCategoryIcon(c, 28)}
                  <span class="cat-tile-label">${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  return '';
}
