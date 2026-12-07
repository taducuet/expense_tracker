import { formatVnd } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { computeCashflowSummary, computeMonthOverMonth } from '../lib/ledger/balances.js';
import { renderCategoryDonutChart, renderDailyCashflowChart, renderMomPaceChart } from './charts.js';
import { escapeHtml, formatMonthLabel } from './dom.js';
import { icon } from './icons.js';

export function renderAnalyticsView(state) {
  const { snapshot, currentMonthKey } = state;
  const lang = snapshot.settings.language || 'vi';
  const cashflow = computeCashflowSummary(snapshot.transactions, currentMonthKey);
  const mom = computeMonthOverMonth(snapshot.transactions, snapshot.categories, currentMonthKey);

  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));
  const categoryRows = Array.from(cashflow.byCategory.entries())
    .map(([catId, amount]) => ({
      category: catMap.get(catId) || { id: catId, nameVi: 'Chi khác', nameEn: 'Other', color: '#64748B' },
      amount,
    }))
    .sort((a, b) => b.amount - a.amount);

  return `
    <div class="month-bar">
      <div class="month-switcher">
        <button type="button" data-action="prev-month" aria-label="Previous month">${icon('chevronLeft', 18)}</button>
        <span class="month-label">${escapeHtml(formatMonthLabel(currentMonthKey, lang))}</span>
        <button type="button" data-action="next-month" aria-label="Next month">${icon('chevronRight', 18)}</button>
      </div>
      <span class="badge badge-muted">${escapeHtml(t(lang, 'analyticsTitle'))}</span>
    </div>

    <div class="kpi-strip">
      <div class="card">
        <div class="kpi-label">${escapeHtml(t(lang, 'monthlyIncome'))}</div>
        <div class="tabular text-income" style="font-size:1.25rem;font-weight:800;margin-top:4px;">+${escapeHtml(formatVnd(cashflow.income, lang))}</div>
      </div>
      <div class="card">
        <div class="kpi-label">${escapeHtml(t(lang, 'monthlyExpense'))}</div>
        <div class="tabular text-expense" style="font-size:1.25rem;font-weight:800;margin-top:4px;">-${escapeHtml(formatVnd(cashflow.expense, lang))}</div>
      </div>
      <div class="card">
        <div class="kpi-label">${escapeHtml(t(lang, 'netCashflow'))} (${cashflow.savingsRate}%)</div>
        <div class="tabular ${cashflow.net >= 0 ? 'text-income' : 'text-expense'}" style="font-size:1.25rem;font-weight:800;margin-top:4px;">${escapeHtml(formatVnd(cashflow.net, lang, { signed: true }))}</div>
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
        ${renderCategoryDonutChart(categoryRows, cashflow.expense, lang)}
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
          ${mom.totalPctDelta > 0 ? '+' : ''}${mom.totalPctDelta}% (${escapeHtml(formatVnd(mom.totalDiff, lang, { signed: true }))})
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
                    <div>
                      <div style="font-weight:700;font-size:0.9375rem;">${escapeHtml(name)}</div>
                      <div class="text-muted tabular" style="font-size:0.8125rem;">
                        ${escapeHtml(formatVnd(d.currentAmount, lang))} vs ${escapeHtml(formatVnd(d.previousAmount, lang))}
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
