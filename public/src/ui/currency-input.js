import { escapeHtml } from './dom.js';
import { icon } from './icons.js';

const MAX_DIGITS = 12;
const MAX_AMOUNT = 999_999_999_999;

function formatIntVi(absNum) {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 }).format(absNum);
}

/**
 * Parse a formatted or pasted currency string into an exact integer VND number.
 * Examples:
 *  "17.218.723" -> 17218723
 *  "17,218,723 VND" -> 17218723
 *  "-250.000 đ" (with allowNegative: true) -> -250000
 */
export function parseCurrencyValue(raw, { allowNegative = false } = {}) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 0;
    const rounded = Math.round(raw);
    if (!allowNegative && rounded < 0) return 0;
    return rounded === 0 ? 0 : rounded;
  }

  const s = String(raw ?? '').trim();
  if (!s) return 0;

  const isNeg = allowNegative && /^-/.test(s);
  const digits = s.replace(/\D/g, '').slice(0, MAX_DIGITS).replace(/^0+(?=\d)/, '');
  if (!digits) return 0;

  const num = parseInt(digits, 10);
  if (!Number.isFinite(num) || num === 0) return 0;
  return isNeg ? -num : num;
}

/**
 * Format raw input into vi-VN dot-grouped currency text without losing exact integers.
 */
export function formatCurrencyInput(raw, { allowNegative = false, emptyAsZero = false } = {}) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return emptyAsZero ? '0' : '';
    const rounded = Math.round(raw);
    if (rounded === 0) return emptyAsZero ? '0' : '';
    const absVal = Math.abs(rounded);
    const formatted = formatIntVi(absVal);
    return allowNegative && rounded < 0 ? `-${formatted}` : formatted;
  }

  const s = String(raw ?? '').trim();
  if (!s) return emptyAsZero ? '0' : '';

  const isNeg = allowNegative && /^-/.test(s);
  const digits = s.replace(/\D/g, '').slice(0, MAX_DIGITS).replace(/^0+(?=\d)/, '');
  if (!digits) {
    if (isNeg) return '-';
    return emptyAsZero ? '0' : '';
  }

  const num = parseInt(digits, 10) || 0;
  if (num === 0) {
    return emptyAsZero || digits === '0' ? '0' : '';
  }
  const formattedAbs = formatIntVi(num);
  return isNeg ? `-${formattedAbs}` : formattedAbs;
}

/**
 * Return compact banking quick-amount suggestions when 1..4 positive digits are entered.
 * E.g. "172" -> 172.000, 1.720.000, 17.200.000
 */
export function computeQuickAmountSuggestions(rawDigits) {
  const cleanDigits = String(rawDigits ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  if (!cleanDigits || cleanDigits === '0' || cleanDigits.length > 4) return [];
  const base = parseInt(cleanDigits, 10);
  if (!Number.isFinite(base) || base <= 0) return [];

  return [1_000, 10_000, 100_000]
    .map((mult) => base * mult)
    .filter((val) => val <= MAX_AMOUNT)
    .map((val) => ({
      value: val,
      label: formatIntVi(val),
    }));
}

/**
 * Compute caret position in `formatted` matching digits before `selStart` in `rawVal`.
 */
export function computeCaretPosition(rawVal, selStart, formatted, allowNegative = false) {
  const before = String(rawVal ?? '').slice(0, Math.max(0, selStart));
  const digitsBefore = before.replace(/\D/g, '').length;
  const hasMinusBefore = allowNegative && before.includes('-');

  if (digitsBefore <= 0) {
    return hasMinusBefore && formatted.startsWith('-') ? 1 : 0;
  }

  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i])) {
      seen++;
      if (seen === digitsBefore) {
        return i + 1;
      }
    }
  }
  return formatted.length;
}

function renderSuggestionButtonsHtml(suggestions) {
  return suggestions
    .map(
      (item) =>
        `<button type="button" class="currency-suggest-pill tabular" data-action="currency-suggest" data-suggest-value="${item.value}">${escapeHtml(item.label)}</button>`
    )
    .join('');
}

/**
 * Reusable banking-style Vietnamese VND currency input HTML builder.
 */
export function renderCurrencyInput({
  id = '',
  name = 'amount',
  value = '',
  placeholder = '0',
  required = false,
  allowNegative = false,
  variant = 'default',
  inputClass = '',
  extraAttrs = '',
  ariaLabel = '',
  lang = 'vi',
  emptyAsZero = false,
} = {}) {
  const formatted = formatCurrencyInput(value, { allowNegative, emptyAsZero });
  const numericValue = parseCurrencyValue(formatted, { allowNegative });
  const cleanDigits = formatted.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const suggestions = numericValue === 0 && emptyAsZero ? [] : computeQuickAmountSuggestions(cleanDigits);
  const hasText = formatted.length > 0;
  const clearLabel = lang === 'vi' ? 'Xóa số tiền' : 'Clear amount';

  const fieldVariantClass =
    variant === 'hero'
      ? 'currency-field--hero'
      : variant === 'compact'
        ? 'currency-field--compact'
        : '';

  return `
    <div class="currency-field ${fieldVariantClass}" data-currency-field>
      <div class="currency-input-box">
        <input
          ${id ? `id="${escapeHtml(id)}"` : ''}
          class="currency-input tabular ${escapeHtml(inputClass)}"
          name="${escapeHtml(name)}"
          type="text"
          inputmode="numeric"
          autocomplete="off"
          spellcheck="false"
          enterkeyhint="done"
          data-currency-input="true"
          data-allow-negative="${allowNegative ? 'true' : 'false'}"
          data-raw-value="${numericValue}"
          value="${escapeHtml(formatted)}"
          placeholder="${escapeHtml(placeholder)}"
          ${ariaLabel ? `aria-label="${escapeHtml(ariaLabel)}"` : ''}
          ${required ? 'required' : ''}
          ${extraAttrs}
        />
        <button
          type="button"
          class="currency-clear-btn${hasText ? '' : ' is-hidden'}"
          data-action="currency-clear"
          tabindex="-1"
          aria-label="${escapeHtml(clearLabel)}"
        >
          ${icon('x', 14)}
        </button>
        <span class="currency-suffix" aria-hidden="true">₫</span>
      </div>
      <div class="currency-suggestions${suggestions.length > 0 ? '' : ' is-hidden'}" data-role="currency-suggestions" role="group">
        ${renderSuggestionButtonsHtml(suggestions)}
      </div>
    </div>
  `;
}

/**
 * Synchronize DOM formatting, caret, clear button, and suggestion pills on a live currency input.
 */
export function syncCurrencyInputElement(inputEl, { preserveCaret = true } = {}) {
  if (!inputEl) return { numericValue: 0, formatted: '', digits: '' };
  const allowNegative = inputEl.getAttribute('data-allow-negative') === 'true';
  const rawVal = String(inputEl.value ?? '');
  const selStart = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : rawVal.length;

  const formatted = formatCurrencyInput(rawVal, { allowNegative, emptyAsZero: false });
  const numericValue = parseCurrencyValue(formatted, { allowNegative });
  const digits = formatted.replace(/\D/g, '').replace(/^0+(?=\d)/, '');

  if (inputEl.value !== formatted) {
    inputEl.value = formatted;
    if (typeof inputEl.setSelectionRange === 'function') {
      const targetPos = preserveCaret
        ? computeCaretPosition(rawVal, selStart, formatted, allowNegative)
        : formatted.length;
      try {
        inputEl.setSelectionRange(targetPos, targetPos);
      } catch (_) {
        // ignore selection errors
      }
    }
  }

  inputEl.dataset.rawValue = String(numericValue);

  const field = inputEl.closest('[data-currency-field]');
  if (field) {
    const clearBtn = field.querySelector('[data-action="currency-clear"]');
    if (clearBtn) {
      clearBtn.classList.toggle('is-hidden', formatted.length === 0);
    }

    const suggestionsEl = field.querySelector('[data-role="currency-suggestions"]');
    if (suggestionsEl) {
      const suggestions = computeQuickAmountSuggestions(digits);
      suggestionsEl.innerHTML = renderSuggestionButtonsHtml(suggestions);
      suggestionsEl.classList.toggle('is-hidden', suggestions.length === 0);
    }
  }

  return { numericValue, formatted, digits };
}

/**
 * Clear all currency inputs and suggestions inside a reset form.
 */
export function resetCurrencyInputsInForm(form) {
  if (!form) return;
  form.querySelectorAll('[data-currency-input="true"]').forEach((inputEl) => {
    inputEl.value = '';
    syncCurrencyInputElement(inputEl, { preserveCaret: false });
  });
}
