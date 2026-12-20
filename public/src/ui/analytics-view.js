import { formatVndPrivacy, formatVndPrivacyHtml } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import {
  buildMonthlyCalendarGrid,
  computeCashflowSummary,
  computeMonthOverMonth,
  computeSavingsAccumulationSummary,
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
        ${amtPrefix}${formatVndPrivacyHtml(tx.amount, lang, hideBalances)}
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
    selectedDonutCategoryId = null,
    activeDailyChartDay = null,
    activeMomChartDay = null,
  } = state;
  const lang = snapshot.settings.language || 'vi';
  const hideBalances = Boolean(snapshot.settings.hideBalances);

  const cashflow = computeCashflowSummary(snapshot.transactions, currentMonthKey, snapshot.categories);
  const cal = buildMonthlyCalendarGrid(currentMonthKey, snapshot.transactions, snapshot.categories);
  const mom = computeMonthOverMonth(snapshot.transactions, snapshot.categories, currentMonthKey);
  const savings = computeSavingsAccumulationSummary(
    snapshot.wallets,
    snapshot.transactions,
    snapshot.categories,
    snapshot.notificationRecords,
    currentMonthKey
  );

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

  const formatPrivacyCompactHtml = (val, signed = false) => formatVndPrivacyHtml(val, lang, hideBalances, { signed });

  const momHeaderBadge =
    mom.previousTotal === 0 && mom.currentTotal > 0
      ? `<span class="badge badge-new tabular" data-role="mom-total-badge">${escapeHtml(t(lang, 'momNewBadge'))} • ${formatPrivacyCompactHtml(mom.totalDiff, true)}</span>`
      : mom.previousTotal === 0 && mom.currentTotal === 0
        ? `<span class="badge badge-muted tabular" data-role="mom-total-badge">${formatPrivacyCompactHtml(0)}</span>`
        : `<span class="badge ${mom.totalDiff <= 0 ? 'badge-income' : 'badge-expense'} tabular" data-role="mom-total-badge">
            ${mom.totalPctDelta > 0 ? '+' : ''}${mom.totalPctDelta}% (${formatPrivacyCompactHtml(mom.totalDiff, true)})
          </span>`;

  return `
    <section class="card cal-card">
      <div class="card-header" style="margin-bottom:4px;">
        <div class="card-header-main">
          <h2 class="card-title">${escapeHtml(t(lang, 'calendarTitle'))}</h2>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
          <span class="badge badge-muted tabular">${cal.monthTransactions.length} ${lang === 'vi' ? 'GD' : 'tx'}</span>
          <button type="button" class="privacy-eye-btn" data-action="toggle-hide-balances" aria-pressed="${hideBalances ? 'true' : 'false'}" aria-label="${escapeHtml(t(lang, 'toggleHideBalance'))}">
            ${icon(hideBalances ? 'eyeOff' : 'eye', 18)}
          </button>
        </div>
      </div>

      <div class="cal-summary-strip">
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarIncome'))}</div>
          <div class="cal-summary-val tabular text-income">${formatVndPrivacyHtml(cal.totalIncome, lang, hideBalances)}</div>
        </div>
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarExpense'))}</div>
          <div class="cal-summary-val tabular text-expense">${formatVndPrivacyHtml(cal.totalExpense, lang, hideBalances)}</div>
        </div>
        <div class="cal-summary-col">
          <div class="cal-summary-label">${escapeHtml(t(lang, 'calendarDiff'))}</div>
          <div class="cal-summary-val tabular ${cal.net >= 0 ? 'text-income' : 'text-expense'}">${formatVndPrivacyHtml(cal.net, lang, hideBalances, { signed: true })}</div>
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
                <div style="min-width:0;">
                  <strong style="font-size:0.9375rem;">${escapeHtml(formatDateHeading(selectedCell.dateKey, lang))}</strong>
                  <div class="text-muted tabular" style="font-size:0.75rem;margin-top:2px;">
                    <span class="text-income">+${formatVndPrivacyHtml(selectedCell.income, lang, hideBalances)}</span>
                    <span> • </span>
                    <span class="text-expense">-${formatVndPrivacyHtml(selectedCell.expense, lang, hideBalances)}</span>
                  </div>
                </div>
                <button type="button" class="icon-btn" style="padding:0;" data-action="clear-cal-day" aria-label="${escapeHtml(t(lang, 'close'))}">
                  ${icon('x', 18)}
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

    <section class="card analytics-summary-card" aria-label="${escapeHtml(t(lang, 'netCashflow'))}">
      <div class="analytics-net-row">
        <span class="analytics-net-label">${escapeHtml(t(lang, 'netCashflow'))}</span>
        <div class="analytics-net-val-wrap">
          <span class="analytics-net-val tabular ${cashflow.net >= 0 ? 'text-income' : 'text-expense'}">
            ${formatVndPrivacyHtml(cashflow.net, lang, hideBalances, { signed: true })}
          </span>
          ${
            cashflow.income > 0
              ? `<span class="analytics-savings-pill tabular">${cashflow.savingsRate}%</span>`
              : ''
          }
        </div>
      </div>
      <div class="analytics-divider" aria-hidden="true"></div>
      <div class="analytics-io-grid">
        <div class="analytics-io-col">
          <span class="analytics-io-label">${escapeHtml(t(lang, 'shortIncomeLabel'))}</span>
          <span class="analytics-io-val tabular text-income">${hideBalances ? '••••••<span class="vnd-sym">₫</span>' : `+${formatVndPrivacyHtml(cashflow.income, lang, false)}`}</span>
        </div>
        <div class="analytics-io-col analytics-io-col--divider">
          <span class="analytics-io-label">${escapeHtml(t(lang, 'shortExpenseLabel'))}</span>
          <span class="analytics-io-val tabular text-expense">${hideBalances ? '••••••<span class="vnd-sym">₫</span>' : `-${formatVndPrivacyHtml(cashflow.expense, lang, false)}`}</span>
        </div>
      </div>
    </section>

    <section class="card savings-summary-card" data-role="savings-summary-card" aria-label="${escapeHtml(t(lang, 'savingsCardTitle'))}">
      <div class="card-header" style="margin-bottom:0;">
        <div class="savings-card-lead">
          ${renderCategoryIcon({ icon: 'piggyBank', color: '#10B981' }, 26)}
          <h2 class="card-title">${escapeHtml(t(lang, 'savingsCardTitle'))}</h2>
        </div>
        <button type="button" class="dash-link-btn" data-action="open-savings-ledger">
          <span>${escapeHtml(t(lang, 'viewAllAction'))}</span>
          ${icon('chevronRight', 14)}
        </button>
      </div>

      <div class="analytics-io-grid">
        <div class="analytics-io-col">
          <span class="analytics-io-label">${escapeHtml(t(lang, 'thisMonthLabel'))}</span>
          <span class="analytics-io-val tabular text-income" data-role="savings-month-val">${formatVndPrivacyHtml(savings.monthTotal, lang, hideBalances)}</span>
        </div>
        <div class="analytics-io-col analytics-io-col--divider">
          <span class="analytics-io-label">${escapeHtml(t(lang, 'savingsAllTimeLabel'))}</span>
          <span class="analytics-io-val tabular" data-role="savings-alltime-val">${formatVndPrivacyHtml(savings.allTimeTotal, lang, hideBalances)}</span>
        </div>
      </div>

      ${
        savings.recentPreview.length > 0
          ? `<div class="savings-preview-list">
              ${savings.recentPreview
                .map((entry) => {
                  const tx = entry.tx;
                  const dk = toDateKey(tx.occurredAt);
                  const dateShort = dk ? `${dk.slice(8, 10)}/${dk.slice(5, 7)}` : '';
                  const isPayout = entry.kind === 'payout';
                  const titleText = tx.note || (isPayout ? t(lang, 'savingsPayoutTag') : t(lang, 'savingsCardTitle'));
                  const amtHtml = hideBalances
                    ? formatVndPrivacyHtml(tx.amount, lang, true)
                    : isPayout
                      ? `+${formatVndPrivacyHtml(tx.amount, lang, false)}`
                      : formatVndPrivacyHtml(tx.amount, lang, false);
                  return `
                    <button type="button" class="savings-preview-row" data-action="open-tx-detail" data-tx-id="${escapeHtml(tx.id)}">
                      <span class="savings-preview-left">
                        <span class="savings-preview-title">${escapeHtml(titleText)}</span>
                        ${dateShort ? `<span class="savings-preview-sub tabular">• ${escapeHtml(dateShort)}</span>` : ''}
                      </span>
                      <span class="savings-preview-amt tabular text-income">${amtHtml}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>`
          : savings.savingsWallets.length > 0
            ? `<div class="savings-preview-list">
                ${savings.savingsWallets
                  .slice(0, 3)
                  .map(
                    (w) => `
                  <button type="button" class="savings-preview-row" data-action="open-wallet-detail" data-wallet-id="${escapeHtml(w.id)}">
                    <span class="savings-preview-left">
                      ${renderWalletIcon(w, 22)}
                      <span class="savings-preview-title">${escapeHtml(w.name)}</span>
                    </span>
                    <span class="savings-preview-amt tabular text-income">${formatVndPrivacyHtml(w.approvedBalance, lang, hideBalances)}</span>
                  </button>
                `
                  )
                  .join('')}
              </div>`
            : `<div class="savings-empty-inline">${escapeHtml(t(lang, 'savingsEmptyHint'))}</div>`
      }
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'dailyTrendTitle'))}</h2>
          </div>
          <div style="display:flex;gap:8px;font-size:0.75rem;font-weight:600;flex-shrink:0;">
            <span class="text-income">● ${escapeHtml(t(lang, 'typeIncome'))}</span>
            <span class="text-expense">● ${escapeHtml(t(lang, 'typeExpense'))}</span>
          </div>
        </div>
        ${renderDailyCashflowChart(cashflow.byDay, lang, {
          hideBalances,
          activeDay: activeDailyChartDay,
          daysInMonth: cal.daysInMonth,
        })}
      </section>

      <section class="card">
        <div class="card-header">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'categoryBreakdownTitle'))}</h2>
          </div>
        </div>
        ${renderCategoryDonutChart(categoryRows, cashflow.expense, lang, hideBalances, selectedDonutCategoryId)}
      </section>
    </div>

    <section class="card">
      <div class="card-header" style="margin-bottom:4px;">
        <div class="card-header-main">
          <h2 class="card-title">${escapeHtml(t(lang, 'momComparisonTitle'))}</h2>
        </div>
        ${momHeaderBadge}
      </div>
      <div class="text-muted" style="font-size:0.75rem;margin-bottom:8px;">
        ${escapeHtml(formatMonthLabel(mom.currentMonthKey, lang))} vs ${escapeHtml(formatMonthLabel(mom.prevMonthKey, lang))}
      </div>

      <div style="display:flex;gap:12px;font-size:0.75rem;font-weight:600;margin-bottom:6px;">
        <span class="text-expense">━━ ${escapeHtml(t(lang, 'thisMonthLabel'))}</span>
        <span class="text-muted">┄┄ ${escapeHtml(t(lang, 'lastMonthLabel'))}</span>
      </div>
      ${renderMomPaceChart(mom.paceSeries, lang, {
        currentMonthKey: mom.currentMonthKey,
        hideBalances,
        activeDay: activeMomChartDay,
      })}

      ${
        mom.categoryDeltas.length > 0
          ? `<div class="mom-delta-grid" style="margin-top:10px;">
              ${mom.categoryDeltas
                .map((d) => {
                  const name = lang === 'vi' ? d.category.nameVi : d.category.nameEn;
                  const deltaBadge =
                    d.previousAmount === 0 && d.currentAmount > 0
                      ? `<span class="badge badge-new tabular" data-role="mom-cat-badge">${escapeHtml(t(lang, 'momNewBadge'))}</span>`
                      : `<span class="badge ${d.diff <= 0 ? 'badge-income' : 'badge-expense'} tabular" data-role="mom-cat-badge">${d.pctDelta > 0 ? '+' : ''}${d.pctDelta}%</span>`;
                  return `
                  <div class="mom-cat-row">
                    <div class="mom-cat-lead">
                      ${renderCategoryIcon(d.category, 28)}
                      <div class="mom-cat-info">
                        <div class="mom-cat-name">${escapeHtml(name)}</div>
                        <div class="mom-cat-sub tabular">
                          ${formatVndPrivacyHtml(d.currentAmount, lang, hideBalances)} vs ${formatVndPrivacyHtml(d.previousAmount, lang, hideBalances)}
                        </div>
                      </div>
                    </div>
                    ${deltaBadge}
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
