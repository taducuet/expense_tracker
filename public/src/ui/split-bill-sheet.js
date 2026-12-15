import { formatVnd, formatVndHtml } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { buildSplitTransactionsPayload } from '../lib/parsers/itemized-note.js';
import { hasGeminiApiKey } from '../services/geminiSmartEntry.js';
import { renderCurrencyInput } from './currency-input.js';
import { escapeHtml } from './dom.js';
import { renderCategoryIcon } from './entity-icons.js';
import { icon } from './icons.js';

export function renderSplitCatPillInner(cat, lang = 'vi') {
  const catLabel = cat ? (lang === 'vi' ? cat.nameVi : cat.nameEn) : t(lang, 'categoryLabel');
  return `
    ${renderCategoryIcon(cat, 20)}
    <span class="truncate">${escapeHtml(catLabel)}</span>
    ${icon('chevronDown', 12)}
  `;
}

export function computeSplitBillState(splitBill, categories = [], lang = 'vi') {
  const totalAmount = Math.max(0, Math.round(Number(splitBill?.totalAmount) || 0));
  const rawItems = Array.isArray(splitBill?.items) ? splitBill.items : [];
  const mergeSameCategory = Boolean(splitBill?.mergeSameCategory);
  const mode = splitBill?.mode === 'transaction' ? 'transaction' : 'pending';
  const txType = splitBill?.txType === 'income' ? 'income' : 'expense';
  const compatibleCats = (categories || []).filter((c) => c.type === txType);
  const defaultCatId = compatibleCats[0]?.id || null;

  const validRows = [];
  let sum = 0;
  for (const row of rawItems) {
    const cleanDigits = String(row?.amountDigits || '').replace(/\D/g, '').slice(0, 12);
    const amt = cleanDigits ? parseInt(cleanDigits, 10) : 0;
    if (amt > 0) {
      sum += amt;
      validRows.push({
        uid: row.uid,
        label: String(row.label || '').trim(),
        amount: amt,
        categoryId: row.categoryId || defaultCatId,
      });
    }
  }

  const remaining = totalAmount - sum;
  const status = remaining === 0 ? 'exact' : remaining > 0 ? 'under' : 'over';

  let effectiveItems = [];
  if (validRows.length > 0 && remaining === 0) {
    try {
      effectiveItems = buildSplitTransactionsPayload({
        items: validRows,
        prefix: splitBill?.prefix || '',
        mergeSameCategory,
        totalAmount,
        fallbackLabel: splitBill?.fallbackLabel || '',
      });
    } catch (_) {
      effectiveItems = [];
    }
  } else if (validRows.length > 0) {
    if (mergeSameCategory) {
      const seen = new Set();
      effectiveItems = validRows.filter((r) => {
        const k = r.categoryId || '__none__';
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    } else {
      effectiveItems = validRows;
    }
  }

  const canConfirm =
    !splitBill?.busy &&
    !splitBill?.aiLoading &&
    validRows.length >= 2 &&
    remaining === 0 &&
    effectiveItems.length >= 1;

  const outCount = Math.max(effectiveItems.length, validRows.length >= 2 ? 1 : rawItems.length);
  const ctaText =
    mode === 'pending'
      ? outCount >= 2
        ? t(lang, 'splitApproveCta', { count: outCount })
        : t(lang, 'splitApproveSingleCta', { count: outCount })
      : outCount >= 2
        ? t(lang, 'splitSaveCta', { count: outCount })
        : t(lang, 'splitSaveSingleCta', { count: outCount });

  let mergePreviewText = '';
  if (mergeSameCategory && validRows.length > 1) {
    const uniqueCats = new Set(validRows.map((r) => r.categoryId || '__none__')).size;
    if (uniqueCats < validRows.length) {
      mergePreviewText =
        lang === 'vi'
          ? `${validRows.length} mục → ${uniqueCats} giao dịch gộp theo danh mục`
          : `${validRows.length} items → ${uniqueCats} merged transactions`;
    }
  }

  return {
    totalAmount,
    sum,
    remaining,
    status,
    validRows,
    effectiveItems,
    canConfirm,
    ctaText,
    mergePreviewText,
  };
}

export function renderSplitBillSheet(state) {
  const { snapshot, splitBill } = state;
  if (!snapshot || !splitBill || !splitBill.open) return '';

  const lang = snapshot.settings?.language || 'vi';
  const txType = splitBill.txType === 'income' ? 'income' : 'expense';
  const compatCats = (snapshot.categories || []).filter((c) => c.type === txType);
  const catMap = new Map(compatCats.map((c) => [c.id, c]));
  const fallbackCat = compatCats[0] || null;
  const computed = computeSplitBillState(splitBill, snapshot.categories, lang);
  const showAiBtn = hasGeminiApiKey() && splitBill.items.length > 0;

  const statusPillHtml =
    computed.status === 'exact'
      ? `<span class="split-status-pill is-exact">${escapeHtml(t(lang, 'splitMatchedExact'))}</span>`
      : computed.status === 'under'
        ? `<span class="split-status-pill is-under tabular">${escapeHtml(
            t(lang, 'splitRemainingLabel', { amount: formatVnd(computed.remaining, lang) })
          )}</span>`
        : `<span class="split-status-pill is-over tabular">${escapeHtml(
            t(lang, 'splitOverLabel', { amount: formatVnd(Math.abs(computed.remaining), lang) })
          )}</span>`;

  return `
    <div class="sheet-body sheet-body--split-bill">
      <div class="sheet-drag-handle" aria-hidden="true"></div>
      <div class="card-header" style="margin-bottom:0;">
        <div class="card-header-main">
          <h2 id="split-bill-title" class="card-title">${escapeHtml(t(lang, 'splitBillSheetTitle'))}</h2>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          ${
            showAiBtn
              ? `<button
                  type="button"
                  class="split-ai-btn"
                  data-action="split-analyze-ai"
                  ${splitBill.aiLoading ? 'disabled' : ''}
                >
                  ${icon('sparkles', 13)}
                  <span>${escapeHtml(splitBill.aiLoading ? '...' : t(lang, 'splitAiCategorizeBtn'))}</span>
                </button>`
              : ''
          }
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>
      </div>

      <div class="split-summary-card" data-role="split-summary">
        <div class="split-summary-top">
          <div>
            <div class="split-summary-caption">${escapeHtml(t(lang, 'splitTotalLabel'))}</div>
            <div class="split-summary-total tabular ${txType === 'income' ? 'text-income' : 'text-expense'}">
              ${txType === 'income' ? '+' : '-'}${formatVndHtml(computed.totalAmount, lang)}
            </div>
          </div>
          <div data-role="split-status-pill">${statusPillHtml}</div>
        </div>

        <div class="split-remaining-bar${computed.remaining > 0 ? '' : ' is-hidden'}" data-role="split-remaining-bar">
          <button
            type="button"
            class="split-add-remaining-btn tabular"
            data-action="split-add-remaining"
          >
            <span>${escapeHtml(t(lang, 'splitAddRemainingBtn'))} (${formatVnd(Math.max(0, computed.remaining), lang)})</span>
          </button>
        </div>
      </div>

      ${
        splitBill.prefix
          ? `<div class="split-prefix-row">
              <span class="split-prefix-chip">
                <span>${escapeHtml(t(lang, 'splitContextLabel'))}: <strong>${escapeHtml(splitBill.prefix)}</strong></span>
                <button
                  type="button"
                  class="split-prefix-clear"
                  data-action="split-clear-prefix"
                  aria-label="${escapeHtml(t(lang, 'close'))}"
                >${icon('x', 12)}</button>
              </span>
            </div>`
          : ''
      }

      <div class="split-items-list" data-role="split-items-list">
        ${splitBill.items
          .map((item, idx) => {
            const cat = catMap.get(item.categoryId) || fallbackCat;
            const cleanDigits = String(item.amountDigits || '').replace(/\D/g, '').slice(0, 12);
            const focusAttr = idx === 0 && !item.label ? 'data-initial-focus' : '';
            return `
              <div class="split-item-row" data-uid="${escapeHtml(item.uid)}">
                <div class="split-item-head">
                  <input
                    type="text"
                    class="input split-item-label-input"
                    data-action="split-item-label"
                    data-uid="${escapeHtml(item.uid)}"
                    value="${escapeHtml(item.label || '')}"
                    placeholder="${escapeHtml(t(lang, 'splitItemNotePlaceholder'))}"
                    autocomplete="off"
                    ${focusAttr}
                  />
                  <button
                    type="button"
                    class="split-item-remove-btn"
                    data-action="split-remove-row"
                    data-uid="${escapeHtml(item.uid)}"
                    ${splitBill.items.length <= 1 ? 'disabled' : ''}
                    aria-label="${escapeHtml(t(lang, 'deleteShortBtn'))}"
                  >${icon('x', 14)}</button>
                </div>

                <div class="split-item-controls">
                  ${renderCurrencyInput({
                    name: `splitAmount_${item.uid}`,
                    value: cleanDigits,
                    placeholder: '0',
                    allowNegative: false,
                    variant: 'compact',
                    extraAttrs: `data-action="split-item-amount" data-uid="${escapeHtml(item.uid)}"`,
                    ariaLabel: t(lang, 'amountLabel'),
                    lang,
                  })}
                  <button
                    type="button"
                    class="split-cat-pill"
                    data-action="split-open-cat-picker"
                    data-uid="${escapeHtml(item.uid)}"
                    data-role="split-cat-pill"
                    aria-haspopup="dialog"
                  >
                    ${renderSplitCatPillInner(cat, lang)}
                  </button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>

      <button type="button" class="split-add-row-btn" data-action="split-add-row">
        ${icon('plus', 15)}
        <span>${escapeHtml(t(lang, 'splitAddItemBtn'))}</span>
      </button>

      <label class="toggle-row split-merge-toggle">
        <div class="split-merge-copy">
          <span class="split-merge-title">${escapeHtml(t(lang, 'splitMergeToggleLabel'))}</span>
          <span class="split-merge-preview${computed.mergePreviewText ? '' : ' is-hidden'}" data-role="split-merge-preview">${escapeHtml(computed.mergePreviewText)}</span>
        </div>
        <input
          type="checkbox"
          role="switch"
          class="toggle-switch toggle-switch--sm"
          data-action="split-toggle-merge"
          ${splitBill.mergeSameCategory ? 'checked' : ''}
        />
      </label>

      <div class="tx-detail-actions">
        <button type="button" class="btn btn-secondary" data-action="close-modals">${escapeHtml(t(lang, 'cancel'))}</button>
        <button
          type="button"
          class="btn btn-primary"
          data-action="confirm-split-bill"
          data-role="split-confirm-btn"
          ${computed.canConfirm ? '' : 'disabled'}
        >${escapeHtml(computed.ctaText)}</button>
      </div>
    </div>
  `;
}
