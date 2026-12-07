import { formatVndPrivacy } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import {
  buildMonthlyCalendarGrid,
  computeCashflowSummary,
  computeMonthOverMonth,
  toDateKey,
} from '../lib/ledger/balances.js';
import { renderCategoryDonutChart, renderDailyCashflowChart, renderMomPaceChart } from './charts.js';
import { escapeHtml, formatDateHeading, formatMonthLabel, formatTimeShort } from './dom.js';
import { renderCategoryIcon, renderTransferIcon, renderWalletIcon } from './entity-icons.js';
import { icon } from './icons.js';

function renderTxCompactRow(tx, { catMap, walletMap, lang, hideBalances }) {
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
  const iconBadge = isTransfer
    ? renderTransferIcon(36)
    : renderCategoryIcon(cat || { color: isIncome ? '#10B981' : '#64748B' }, 36);

  return `
    <button type="button" class="day-tx-row" data-action="open-tx-detail" data-tx-id="${escapeHtml(tx.id)}">
      ${iconBadge}
      <span class="tx-main">
        <span class="tx-title" style="display:block;font-size:0.9375rem;">${escapeHtml(tx.note || catLabel)}</span>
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
      <span class="day-tx-amount tabular ${amtCls}" style="font-size:0.9375rem;">
        ${amtPrefix}${escapeHtml(formatVndPrivacy(tx.amount, lang, hideBalances))}
      </span>
    </button>
  `;
}

export function renderAnalyticsView(state) {
  const {
    snapshot,
    currentMonthKey,
    selectedCalendarDate = null,
    showCalendarHistory = false,
  } = state;
  const lang = snapshot.settings.language || 'vi';
  const hideBalances = Boolean(snapshot.settings.hideBalances);

  const cashflow = computeCashflowSummary(snapshot.transactions, currentMonthKey);
  const cal = buildMonthlyCalendarGrid(currentMonthKey, snapshot.transactions);
  const mom = computeMonthOverMonth(snapshot.transactions, snapshot.categories, currentMonthKey);

  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));
  const walletMap = new Map(snapshot.wallets.map((w) => [w.id, w]));
  const categoryRows = Array.from(cashflow.byCategory.entries())
    .map(([catId, amount]) => ({
      category: catMap.get(catId) || { id: catId, nameVi: 'Chi khác', nameEn: 'Other', icon: 'tag', color: '#64748B' },
      amount,
    }))
    .sort((a, b) => b.amount - a.amount);

  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const weekdays = lang === 'vi' ? ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const selectedCell =
    selectedCalendarDate && selectedCalendarDate.startsWith(`${currentMonthKey}-`)
      ? cal.days.find((d) => d.dateKey === selectedCalendarDate) || null
      : null;

  const groupedHistory = new Map();
  if (showCalendarHistory) {
    for (const tx of cal.monthTransactions) {
      const dk = toDateKey(tx.occurredAt);
      if (!groupedHistory.has(dk)) groupedHistory.set(dk, []);
      groupedHistory.get(dk).push(tx);
    }
  }

  return `
    <div class="month-bar">
      <div class="month-switcher">
        <button type="button" data-action="prev-month" aria-label="Previous month">${icon('chevronLeft', 18)}</button>
        <span class="month-label">${escapeHtml(formatMonthLabel(currentMonthKey, lang))}</span>
        <button type="button" data-action="next-month" aria-label="Next month">${icon('chevronRight', 18)}</button>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <button type="button" class="privacy-eye-btn" data-action="toggle-hide-balances" aria-pressed="${hideBalances ? 'true' : 'false'}" aria-label="${escapeHtml(t(lang, 'toggleHideBalance'))}">
          ${icon(hideBalances ? 'eyeOff' : 'eye', 18)}
        </button>
        <span class="badge badge-muted">${escapeHtml(t(lang, 'analyticsTitle'))}</span>
      </div>
    </div>

    <section class="card cal-card">
      <div class="card-header" style="margin-bottom:10px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="cat-badge-icon" style="width:32px;height:32px;background:var(--accent-primary-soft);color:var(--accent-primary);">${icon('calendar', 17)}</span>
          <h2 class="card-title">${escapeHtml(t(lang, 'calendarTitle'))}</h2>
        </div>
        <span class="badge badge-muted tabular">${cal.monthTransactions.length} ${lang === 'vi' ? 'GD' : 'tx'}</span>
      </div>

      <div class="cal-summary-strip">
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarIncome'))}</div>
          <div class="cal-summary-val tabular text-income">${escapeHtml(formatVndPrivacy(cal.totalIncome, lang, hideBalances))}</div>
        </div>
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarExpense'))}</div>
          <div class="cal-summary-val tabular text-expense">${escapeHtml(formatVndPrivacy(cal.totalExpense, lang, hideBalances))}</div>
        </div>
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarDiff'))}</div>
          <div class="cal-summary-val tabular ${cal.net >= 0 ? 'text-income' : 'text-expense'}">${escapeHtml(formatVndPrivacy(cal.net, lang, hideBalances, { signed: true }))}</div>
        </div>
      </div>

      <div class="cal-weekdays" aria-hidden="true">
        ${weekdays.map((wd) => `<div>${escapeHtml(wd)}</div>`).join('')}
      </div>

      <div class="cal-grid" role="grid" aria-label="${escapeHtml(t(lang, 'calendarTitle'))}">
        ${Array.from({ length: cal.leadingBlanks }, () => `<div class="cal-cell is-empty" aria-hidden="true"></div>`).join('')}
        ${cal.days
          .map((cell) => {
            const isToday = cell.dateKey === todayKey;
            const isSelected = selectedCell?.dateKey === cell.dateKey;
            const incText = cell.income > 0 ? formatVndPrivacy(cell.income, lang, hideBalances, { compact: true, showSymbol: false }) : '';
            const expText = cell.expense > 0 ? formatVndPrivacy(cell.expense, lang, hideBalances, { compact: true, showSymbol: false }) : '';
            const hasTransferOnly = cell.txCount > 0 && cell.income === 0 && cell.expense === 0;
            return `
              <button
                type="button"
                class="cal-cell ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''} ${cell.txCount > 0 ? 'has-tx' : ''}"
                data-action="select-cal-day"
                data-date-key="${escapeHtml(cell.dateKey)}"
                aria-pressed="${isSelected ? 'true' : 'false'}"
              >
                <span class="cal-cell-day tabular">${cell.day}</span>
                ${incText ? `<span class="cal-cell-inc tabular">+${escapeHtml(incText)}</span>` : ''}
                ${expText ? `<span class="cal-cell-exp tabular">-${escapeHtml(expText)}</span>` : ''}
                ${hasTransferOnly ? `<span class="cal-cell-dot" aria-hidden="true"></span>` : ''}
              </button>
            `;
          })
          .join('')}
      </div>

      ${
        selectedCell
          ? `<div class="cal-day-panel">
              <div class="cal-day-panel-head">
                <div>
                  <strong style="font-size:0.9375rem;">${escapeHtml(formatDateHeading(selectedCell.dateKey, lang))}</strong>
                  <div class="text-muted tabular" style="font-size:0.75rem;margin-top:2px;">
                    <span class="text-income">+${escapeHtml(formatVndPrivacy(selectedCell.income, lang, hideBalances))}</span>
                    <span> • </span>
                    <span class="text-expense">-${escapeHtml(formatVndPrivacy(selectedCell.expense, lang, hideBalances))}</span>
                  </div>
                </div>
                <button type="button" class="icon-btn" style="min-width:32px;min-height:32px;padding:0;" data-action="clear-cal-day" aria-label="${escapeHtml(t(lang, 'close'))}">
                  ${icon('x', 16)}
                </button>
              </div>
              ${
                selectedCell.transactions.length === 0
                  ? `<div class="text-muted" style="font-size:0.8125rem;padding:8px 0;">${escapeHtml(t(lang, 'calendarNoTxDay'))}</div>`
                  : `<div style="display:flex;flex-direction:column;gap:4px;">
                      ${selectedCell.transactions
                        .map((tx) => renderTxCompactRow(tx, { catMap, walletMap, lang, hideBalances }))
                        .join('')}
                    </div>`
              }
            </div>`
          : ''
      }

      <button type="button" class="cal-history-btn" data-action="toggle-cal-history" aria-expanded="${showCalendarHistory ? 'true' : 'false'}">
        <span>${escapeHtml(t(lang, showCalendarHistory ? 'hideHistory' : 'recordingHistory'))}</span>
        ${icon(showCalendarHistory ? 'chevronUp' : 'chevronDown', 16)}
      </button>

      ${
        showCalendarHistory
          ? `<div class="cal-history-list">
              ${
                cal.monthTransactions.length === 0
                  ? `<div class="text-muted" style="text-align:center;padding:12px 0;font-size:0.875rem;">${escapeHtml(t(lang, 'noTransactionsMonth'))}</div>`
                  : Array.from(groupedHistory.entries())
                      .map(
                        ([dk, txs]) => `
                        <div>
                          <div class="date-group-heading" style="margin-top:6px;">${escapeHtml(formatDateHeading(dk, lang))}</div>
                          <div style="display:flex;flex-direction:column;gap:4px;">
                            ${txs.map((tx) => renderTxCompactRow(tx, { catMap, walletMap, lang, hideBalances })).join('')}
                          </div>
                        </div>`
                      )
                      .join('')
              }
            </div>`
          : ''
      }
    </section>

    <div class="kpi-strip">
      <div class="card">
        <div class="kpi-label">${escapeHtml(t(lang, 'monthlyIncome'))}</div>
        <div class="tabular text-income" style="font-size:1.25rem;font-weight:800;margin-top:4px;">${hideBalances ? '•••••• ₫' : `+${escapeHtml(formatVndPrivacy(cashflow.income, lang, false))}`}</div>
      </div>
      <div class="card">
        <div class="kpi-label">${escapeHtml(t(lang, 'monthlyExpense'))}</div>
        <div class="tabular text-expense" style="font-size:1.25rem;font-weight:800;margin-top:4px;">${hideBalances ? '•••••• ₫' : `-${escapeHtml(formatVndPrivacy(cashflow.expense, lang, false))}`}</div>
      </div>
      <div class="card">
        <div class="kpi-label">${escapeHtml(t(lang, 'netCashflow'))} (${cashflow.savingsRate}%)</div>
        <div class="tabular ${cashflow.net >= 0 ? 'text-income' : 'text-expense'}" style="font-size:1.25rem;font-weight:800;margin-top:4px;">${escapeHtml(formatVndPrivacy(cashflow.net, lang, hideBalances, { signed: true }))}</div>
      </div>
    </div>

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">${escapeHtml(t(lang, 'dailyTrendTitle'))}</h2>
          <div style="display:flex;gap:12px;font-size:0.875rem;font-weight:600;">
            <span class="text-income">● ${escapeHtml(t(lang, 'typeIncome'))}</span>
            <span class="text-expense">● ${escapeHtml(t(lang, 'typeExpense'))}</span>
          </div>
        </div>
        ${renderDailyCashflowChart(cashflow.byDay, lang)}
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">${escapeHtml(t(lang, 'categoryBreakdownTitle'))}</h2>
        </div>
        ${renderCategoryDonutChart(categoryRows, cashflow.expense, lang, hideBalances)}
      </section>
    </div>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(t(lang, 'momComparisonTitle'))}</h2>
          <div class="text-muted" style="font-size:0.875rem;">
            ${escapeHtml(formatMonthLabel(mom.currentMonthKey, lang))} vs ${escapeHtml(formatMonthLabel(mom.prevMonthKey, lang))}
          </div>
        </div>
        <span class="badge ${mom.totalDiff <= 0 ? 'badge-income' : 'badge-expense'} tabular">
          ${mom.totalPctDelta > 0 ? '+' : ''}${mom.totalPctDelta}% (${escapeHtml(formatVndPrivacy(mom.totalDiff, lang, hideBalances, { signed: true }))})
        </span>
      </div>

      <div style="display:flex;gap:14px;font-size:0.875rem;font-weight:600;margin-bottom:8px;">
        <span class="text-expense">━━ ${escapeHtml(t(lang, 'thisMonthLabel'))}</span>
        <span class="text-muted">┄┄ ${escapeHtml(t(lang, 'lastMonthLabel'))}</span>
      </div>
      ${renderMomPaceChart(mom.paceSeries, lang)}

      ${
        mom.categoryDeltas.length > 0
          ? `<div style="margin-top:14px;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px;">
              ${mom.categoryDeltas
                .map((d) => {
                  const name = lang === 'vi' ? d.category.nameVi : d.category.nameEn;
                  return `
                  <div class="tx-row" style="justify-content:space-between;">
                    <div style="display:flex;align-items:center;gap:10px;min-width:0;">
                      ${renderCategoryIcon(d.category, 32)}
                      <div style="min-width:0;">
                        <div style="font-weight:700;font-size:0.9375rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(name)}</div>
                        <div class="text-muted tabular" style="font-size:0.8125rem;">
                          ${escapeHtml(formatVndPrivacy(d.currentAmount, lang, hideBalances))} vs ${escapeHtml(formatVndPrivacy(d.previousAmount, lang, hideBalances))}
                        </div>
                      </div>
                    </div>
                    <span class="badge ${d.diff <= 0 ? 'badge-income' : 'badge-expense'} tabular">
                      ${d.pctDelta > 0 ? '+' : ''}${d.pctDelta}%
                    </span>
                  </div>
                `;
                })
                .join('')}
            </div>`
          : ''
      }
    </section>
  `;
}
