import { formatVndPrivacy, formatVndPrivacyHtml } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { computeWalletMonthlyDetail, computeWalletSummaries, toDateKey } from '../lib/ledger/balances.js';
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

/**
 * Format clean directional title for a transfer transaction relative to `walletId`,
 * never exposing raw bank codes like `TKThe :9704...`.
 */
export function formatWalletTransferTitle(tx, walletId, walletMap, lang = 'vi') {
  const getWallet = (id) => (walletMap instanceof Map ? walletMap.get(id) : walletMap?.[id]) || null;
  const fallbackWalletName = t(lang, 'walletLabel');
  if (tx?.walletId === walletId && tx?.toWalletId && tx.toWalletId !== walletId) {
    const destName = getWallet(tx.toWalletId)?.name || fallbackWalletName;
    return t(lang, 'walletDetailTransferTo', { name: destName });
  }
  if (tx?.toWalletId === walletId && tx?.walletId && tx.walletId !== walletId) {
    const srcName = getWallet(tx.walletId)?.name || fallbackWalletName;
    return t(lang, 'walletDetailReceivedFrom', { name: srcName });
  }
  return t(lang, 'typeTransfer');
}

export function renderWalletDetailSheet(state) {
  const { snapshot, currentMonthKey, monthMenuOpen = false, walletDetail = {} } = state || {};
  const walletId = walletDetail?.walletId;
  if (!snapshot || !walletId) return '';

  const lang = snapshot.settings?.language || 'vi';
  const hideBalances = Boolean(snapshot.settings?.hideBalances);

  const walletSummaries = computeWalletSummaries(
    snapshot.wallets,
    snapshot.transactions,
    snapshot.notificationRecords
  );
  const walletSummary = walletSummaries.find((w) => w.id === walletId);
  if (!walletSummary) return '';

  const detail = computeWalletMonthlyDetail(
    walletId,
    snapshot.transactions,
    snapshot.categories,
    currentMonthKey
  );

  const typeFilter = ['all', 'expense', 'income', 'transfer'].includes(walletDetail.typeFilter)
    ? walletDetail.typeFilter
    : 'all';
  const selectedCatId = walletDetail.categoryId || null;

  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));
  const walletMap = new Map(snapshot.wallets.map((w) => [w.id, w]));

  const selectedCatObj = selectedCatId
    ? detail.topCategories.find((r) => r.category.id === selectedCatId)?.category || catMap.get(selectedCatId) || null
    : null;
  const selectedCatName = selectedCatObj
    ? lang === 'vi'
      ? selectedCatObj.nameVi
      : selectedCatObj.nameEn
    : '';

  const filteredEntries = detail.entries.filter((entry) => {
    const tx = entry.tx;
    if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
    if (selectedCatId && (tx.type !== 'expense' || (tx.categoryId || 'cat_other_exp') !== selectedCatId)) {
      return false;
    }
    return true;
  });

  const groupedEntries = new Map();
  for (const entry of filteredEntries) {
    const dk = toDateKey(entry.tx.occurredAt);
    if (!groupedEntries.has(dk)) groupedEntries.set(dk, []);
    groupedEntries.get(dk).push(entry);
  }

  const netCls = detail.net > 0 ? 'text-income' : detail.net < 0 ? 'text-expense' : '';
  const filterTabs = [
    { id: 'all', label: t(lang, 'walletDetailFilterAll') },
    { id: 'expense', label: t(lang, 'typeExpense') },
    { id: 'income', label: t(lang, 'typeIncome') },
    { id: 'transfer', label: t(lang, 'typeTransfer') },
  ];

  return `
    <div class="wd-topbar">
      <div class="sheet-drag-handle" aria-hidden="true"></div>
      <div class="wd-topbar-row">
        <div class="wd-topbar-lead">
          <button
            type="button"
            class="wd-back-btn"
            data-action="close-modals"
            aria-label="${escapeHtml(t(lang, 'close'))}"
          >
            ${icon('arrowLeft', 18)}
          </button>
          ${renderWalletIcon(walletSummary, 28)}
          <h2 id="wallet-detail-title" class="wd-header-title truncate">${escapeHtml(walletSummary.name)}</h2>
        </div>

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
    </div>

    <div class="wd-scroll-body">
      <section class="wd-hero" aria-label="${escapeHtml(t(lang, 'walletDetailCurrentBalance'))}">
        <p class="wd-hero-label">${escapeHtml(t(lang, 'walletDetailCurrentBalance'))}</p>
        <div class="wd-hero-amount tabular" data-role="wd-hero-balance">${formatVndPrivacyHtml(walletSummary.approvedBalance, lang, hideBalances)}</div>
        ${
          walletSummary.bankDiscrepancy !== null && walletSummary.bankDiscrepancy !== 0
            ? `<div class="wd-hero-sub tabular">${escapeHtml(
                t(lang, 'walletMismatch', {
                  diff: formatVndPrivacy(walletSummary.bankDiscrepancy, lang, hideBalances, { signed: true }),
                })
              )}</div>`
            : ''
        }

        <div class="wd-action-row">
          <button
            type="button"
            class="wd-action-btn wd-action-btn--primary"
            data-action="wallet-detail-quick-add"
            data-wallet-id="${escapeHtml(walletId)}"
            data-mode="expense"
          >
            ${icon('plus', 15)}
            <span>${escapeHtml(t(lang, 'walletDetailAddTx'))}</span>
          </button>
          <button
            type="button"
            class="wd-action-btn wd-action-btn--secondary"
            data-action="wallet-detail-quick-add"
            data-wallet-id="${escapeHtml(walletId)}"
            data-mode="transfer"
          >
            ${icon('arrows', 15)}
            <span>${escapeHtml(t(lang, 'typeTransfer'))}</span>
          </button>
        </div>
      </section>

      <section class="card" aria-label="${escapeHtml(t(lang, 'walletDetailCashflowTitle'))}">
        <div class="card-header">
          <h3 class="card-title">${escapeHtml(t(lang, 'walletDetailCashflowTitle'))}</h3>
          <span class="wd-section-meta">${escapeHtml(formatMonthLabel(currentMonthKey, lang))}</span>
        </div>
        <div class="cal-summary-strip" data-role="wd-cashflow-strip">
          <div class="cal-summary-col">
            <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarIncome'))}</div>
            <div class="cal-summary-val tabular text-income" data-role="wd-cashflow-income">${formatVndPrivacyHtml(detail.income, lang, hideBalances)}</div>
          </div>
          <div class="cal-summary-col">
            <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarExpense'))}</div>
            <div class="cal-summary-val tabular text-expense" data-role="wd-cashflow-expense">${formatVndPrivacyHtml(detail.expense, lang, hideBalances)}</div>
          </div>
          <div class="cal-summary-col">
            <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarDiff'))}</div>
            <div class="cal-summary-val tabular ${netCls}" data-role="wd-cashflow-net">${formatVndPrivacyHtml(detail.net, lang, hideBalances, { signed: true })}</div>
          </div>
        </div>
      </section>

      ${
        detail.topCategories.length > 0
          ? `<section class="card" data-role="wd-cat-section" aria-label="${escapeHtml(t(lang, 'categoryBreakdownTitle'))}">
              <div class="card-header">
                <h3 class="card-title">${escapeHtml(t(lang, 'categoryBreakdownTitle'))}</h3>
              </div>
              <div class="wd-cat-list">
                ${detail.topCategories
                  .map((row) => {
                    const cat = row.category;
                    const catName = lang === 'vi' ? cat.nameVi : cat.nameEn;
                    const isSelected = selectedCatId === cat.id;
                    return `
                      <button
                        type="button"
                        class="wd-cat-row ${isSelected ? 'is-active' : ''}"
                        data-action="wd-toggle-cat"
                        data-cat-id="${escapeHtml(cat.id)}"
                        aria-pressed="${isSelected ? 'true' : 'false'}"
                      >
                        <div class="wd-cat-row-top">
                          <span class="wd-cat-lead">
                            ${renderCategoryIcon(cat, 24)}
                            <span class="wd-cat-name">${escapeHtml(catName)}</span>
                          </span>
                          <span class="wd-cat-vals tabular">
                            <span class="wd-cat-amt">${formatVndPrivacyHtml(row.amount, lang, hideBalances)}</span>
                            <span class="wd-cat-pct">${row.pct}%</span>
                          </span>
                        </div>
                        <div class="wd-cat-track">
                          <span class="wd-cat-fill" style="width:${Math.max(2, row.pct)}%;background:${escapeHtml(cat.color || '#64748B')};"></span>
                        </div>
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            </section>`
          : ''
      }

      <section class="card" aria-label="${escapeHtml(t(lang, 'walletDetailHistoryTitle'))}">
        <div class="card-header">
          <h3 class="card-title">${escapeHtml(t(lang, 'walletDetailHistoryTitle'))}</h3>
          <span class="wd-section-meta tabular">${filteredEntries.length}</span>
        </div>

        <div class="wd-filter-pills no-scrollbar" role="tablist" aria-label="${escapeHtml(t(lang, 'walletDetailHistoryTitle'))}">
          ${filterTabs
            .map(
              (tab) => `
            <button
              type="button"
              role="tab"
              aria-selected="${typeFilter === tab.id ? 'true' : 'false'}"
              class="wd-filter-pill ${typeFilter === tab.id ? 'active' : ''}"
              data-action="wd-set-filter"
              data-filter="${escapeHtml(tab.id)}"
            >
              ${escapeHtml(tab.label)}
            </button>
          `
            )
            .join('')}
        </div>

        ${
          selectedCatObj
            ? `<div class="wd-active-cat-bar">
                <button type="button" class="wd-clear-cat-pill" data-action="wd-clear-cat">
                  <span>${escapeHtml(selectedCatName)}</span>
                  ${icon('x', 13)}
                </button>
              </div>`
            : ''
        }

        ${
          filteredEntries.length === 0
            ? `<div class="wd-empty-state" data-role="wd-empty-state">${escapeHtml(t(lang, 'walletDetailEmptyMonth'))}</div>`
            : `<div class="dash-tx-list">
                ${Array.from(groupedEntries.entries())
                  .map(
                    ([dk, group]) => `
                  <div class="dash-tx-group-label">${escapeHtml(formatDateGroupLabel(dk, lang))}</div>
                  ${group
                    .map((entry) => {
                      const tx = entry.tx;
                      const cat = catMap.get(tx.categoryId);
                      const isTransfer = tx.type === 'transfer';
                      const catLabel = isTransfer
                        ? t(lang, 'typeTransfer')
                        : cat
                          ? lang === 'vi'
                            ? cat.nameVi
                            : cat.nameEn
                          : t(lang, 'autoClassifiedHint');
                      const titleText = isTransfer
                        ? formatWalletTransferTitle(tx, walletId, walletMap, lang)
                        : tx.note || catLabel;
                      const timePart = formatTimeShort(tx.occurredAt);
                      const metaLine = [catLabel, timePart].filter(Boolean).join(' • ');
                      const amtPrefix = hideBalances ? '' : entry.flowDirection === 'in' ? '+' : '-';
                      const amtCls = entry.flowDirection === 'in' ? 'is-income' : 'is-expense';
                      return `
                        <button type="button" class="day-tx-row" data-action="open-tx-detail" data-tx-id="${escapeHtml(tx.id)}">
                          ${resolveTxIcon(tx, cat)}
                          <span class="tx-main">
                            <span class="tx-title" style="display:block;">${escapeHtml(titleText)}</span>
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
    </div>
  `;
}
