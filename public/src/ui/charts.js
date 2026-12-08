/**
 * Theme-aware responsive interactive SVG charts
 * (Daily Cashflow Bars, Vertical Category Donut, MoM Pace Curve with MTD cutoff).
 */

import { formatVnd, formatVndPrivacyHtml } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { escapeHtml } from './dom.js';
import { renderCategoryIcon } from './entity-icons.js';

const NICE_CHART_STEPS = [1, 1.2, 1.5, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10];

/**
 * Compute a clean Y-axis maximum ~1.25x above the highest value.
 * Only floors at 50,000 when the chart has zero activity.
 * @param {number} peakValue
 * @returns {number}
 */
export function computeNiceChartMax(peakValue) {
  const peak = Number(peakValue) || 0;
  if (peak <= 0) return 50_000;
  const target = peak * 1.25;
  const mag = Math.pow(10, Math.floor(Math.log10(target)));
  const norm = target / mag;
  const nice = NICE_CHART_STEPS.find((s) => s >= norm - 1e-9) || 10;
  return Math.max(2_000, Math.round(nice * mag));
}

/**
 * Determine which day of the month to stop drawing the solid current-month MTD line.
 * Past months draw all days; future months draw 0; current month stops at today (or last active day if later).
 * @param {string} currentMonthKey - 'YYYY-MM'
 * @param {Array<{ day: number, currentCum: number }>} [paceSeries=[]]
 * @param {Date} [referenceDate=new Date()]
 * @returns {number}
 */
export function resolveMtdCutoffDay(currentMonthKey, paceSeries = [], referenceDate = new Date()) {
  const [y, m] = String(currentMonthKey || '').split('-').map(Number);
  const daysInMonth = y && m ? new Date(y, m, 0).getDate() || 31 : 31;
  const refY = referenceDate.getFullYear();
  const refM = String(referenceDate.getMonth() + 1).padStart(2, '0');
  const todayMonthKey = `${refY}-${refM}`;

  if (!currentMonthKey || currentMonthKey < todayMonthKey) {
    return daysInMonth;
  }
  if (currentMonthKey > todayMonthKey) {
    return 0;
  }

  let lastSpendDay = 0;
  let prevCum = 0;
  for (const pt of paceSeries) {
    if (pt.day > daysInMonth) break;
    if ((pt.currentCum || 0) > prevCum) {
      lastSpendDay = pt.day;
      prevCum = pt.currentCum;
    }
  }
  return Math.min(daysInMonth, Math.max(referenceDate.getDate(), lastSpendDay));
}

/**
 * Render floating tooltip HTML consistently for initial render and in-place DOM updates.
 */
export function formatChartTooltipHtml({
  chart,
  day,
  income = 0,
  expense = 0,
  curr = 0,
  prev = 0,
  hasCurr = true,
  lang = 'vi',
  hideBalances = false,
}) {
  const prefix = escapeHtml(t(lang, 'dayTooltipPrefix', { day }));
  if (chart === 'daily') {
    const incHtml = formatVndPrivacyHtml(income, lang, hideBalances);
    const expHtml = formatVndPrivacyHtml(expense, lang, hideBalances);
    return `
      <strong>${prefix}:</strong>
      <span class="chart-tooltip-sep">${escapeHtml(t(lang, 'shortIncomeLabel'))} <strong class="text-income tabular">${incHtml}</strong> / ${escapeHtml(t(lang, 'shortExpenseLabel'))} <strong class="text-expense tabular">${expHtml}</strong></span>
    `;
  }

  const prevHtml = formatVndPrivacyHtml(prev, lang, hideBalances);
  if (hasCurr) {
    const currHtml = formatVndPrivacyHtml(curr, lang, hideBalances);
    return `
      <strong>${prefix}:</strong>
      <span class="chart-tooltip-sep">${escapeHtml(t(lang, 'thisMonthLabel'))} <strong class="text-expense tabular">${currHtml}</strong> / ${escapeHtml(t(lang, 'lastMonthLabel'))} <strong class="tabular">${prevHtml}</strong></span>
    `;
  }
  return `
    <strong>${prefix}:</strong>
    <span class="chart-tooltip-sep">${escapeHtml(t(lang, 'lastMonthLabel'))} <strong class="tabular">${prevHtml}</strong></span>
  `;
}

export function renderDailyCashflowChart(byDayMap, lang = 'vi', options = {}) {
  const { hideBalances = false, activeDay = null, daysInMonth = 31 } = options;
  const totalDays = Math.min(Math.max(Number(daysInMonth) || 31, 28), 31);
  const days = [];
  for (let d = 1; d <= totalDays; d++) {
    const b = byDayMap.get(d) || { day: d, income: 0, expense: 0 };
    days.push(b);
  }

  const peak = Math.max(0, ...days.map((d) => Math.max(d.income, d.expense)));
  const maxVal = computeNiceChartMax(peak);

  const w = 400;
  const h = 186;
  const padL = 46;
  const padR = 8;
  const padT = 14;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const slotW = plotW / totalDays;

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const y = padT + plotH * (1 - ratio);
    const val = Math.round(maxVal * ratio);
    const labelText = hideBalances && val > 0 ? '•••' : formatVnd(val, lang, { compact: true, showSymbol: false });
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border-subtle)" stroke-dasharray="3 3"/>
      <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="13" font-weight="600" fill="var(--text-muted)" style="font-variant-numeric: tabular-nums;">${escapeHtml(labelText)}</text>
    `;
  });

  const activeDatum = activeDay ? days.find((d) => d.day === Number(activeDay)) || null : null;
  const activeIdx = activeDatum ? activeDatum.day - 1 : -1;
  const activeCenterX = activeIdx >= 0 ? (padL + (activeIdx + 0.5) * slotW).toFixed(1) : '0';

  const barsAndHits = days.map((d, idx) => {
    const slotX = padL + idx * slotW;
    const centerX = slotX + slotW / 2;
    const xPct = ((centerX / w) * 100).toFixed(2);
    const x = slotX + 1;
    const bw = Math.max(3, (slotW - 3) / 2);
    const incH = (d.income / maxVal) * plotH;
    const expH = (d.expense / maxVal) * plotH;
    const incY = padT + plotH - incH;
    const expY = padT + plotH - expH;
    const isTick = d.day === 1 || (d.day % 5 === 0 && d.day < totalDays - 1) || d.day === totalDays;
    const label = isTick
      ? `<text x="${centerX.toFixed(1)}" y="${h - 6}" text-anchor="middle" font-size="13" font-weight="600" fill="var(--text-muted)" style="font-variant-numeric: tabular-nums;">${d.day}</text>`
      : '';

    return `
      ${d.income > 0 ? `<rect x="${x.toFixed(1)}" y="${incY.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(2, incH).toFixed(1)}" rx="2" fill="var(--accent-income)"></rect>` : ''}
      ${d.expense > 0 ? `<rect x="${(x + bw + 1).toFixed(1)}" y="${expY.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(2, expH).toFixed(1)}" rx="2" fill="var(--accent-expense)"></rect>` : ''}
      ${label}
      <rect
        class="chart-hit-col"
        x="${slotX.toFixed(1)}"
        y="${padT}"
        width="${slotW.toFixed(1)}"
        height="${plotH}"
        fill="transparent"
        data-action="chart-select-day"
        data-chart="daily"
        data-day="${d.day}"
        data-income="${d.income}"
        data-expense="${d.expense}"
        data-x="${centerX.toFixed(1)}"
        data-x-pct="${xPct}"
      ></rect>
    `;
  });

  const tooltipHtml = activeDatum
    ? formatChartTooltipHtml({
        chart: 'daily',
        day: activeDatum.day,
        income: activeDatum.income,
        expense: activeDatum.expense,
        lang,
        hideBalances,
      })
    : '';

  return `
    <div class="chart-wrap" data-chart-wrap="daily">
      <div
        class="chart-tooltip"
        data-role="chart-tooltip"
        role="status"
        ${activeDatum ? `style="left:${((Number(activeCenterX) / w) * 100).toFixed(2)}%;"` : 'hidden'}
      >${tooltipHtml}</div>
      <svg class="chart-svg chart-svg--daily" viewBox="0 0 ${w} ${h}" role="img" aria-label="Daily cashflow bar chart" data-max-val="${maxVal}">
        ${gridLines.join('')}
        <line
          class="chart-guide-line"
          data-role="chart-guide-line"
          x1="${activeCenterX}"
          y1="${padT}"
          x2="${activeCenterX}"
          y2="${padT + plotH}"
          ${activeDatum ? '' : 'style="display:none;"'}
        />
        ${barsAndHits.join('')}
      </svg>
    </div>
  `;
}

function formatDonutCenterValueHtml(amount, lang, hideBalances) {
  if (hideBalances) return '••••••<span class="vnd-sym">₫</span>';
  if (amount >= 1_000_000) {
    return formatVndPrivacyHtml(amount, lang, false, { compact: true });
  }
  return formatVndPrivacyHtml(amount, lang, false, { compact: false });
}

export function renderCategoryDonutChart(
  categoryRows,
  totalExpense,
  lang = 'vi',
  hideBalances = false,
  selectedCategoryId = null
) {
  if (totalExpense <= 0 || categoryRows.length === 0) {
    return `<div class="text-muted" style="padding:20px 0;text-align:center;font-size:0.875rem;">${lang === 'vi' ? 'Chưa có dữ liệu chi tiêu tháng này' : 'No expense data this month'}</div>`;
  }

  const size = 148;
  const cx = size / 2;
  const cy = size / 2;
  const r = 60;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const selectedRow = selectedCategoryId
    ? categoryRows.find((row) => row.category.id === selectedCategoryId) || null
    : null;
  const hasSelection = Boolean(selectedRow);

  const segments = categoryRows.map((row) => {
    const frac = row.amount / totalExpense;
    const dash = Math.max(0.5, frac * circ);
    const isSelected = hasSelection && row.category.id === selectedRow.category.id;
    const strokeW = isSelected ? 18 : 16;
    const opacity = !hasSelection || isSelected ? '1' : '0.28';
    const catName = lang === 'vi' ? row.category.nameVi : row.category.nameEn;
    const seg = `
      <circle
        class="donut-slice ${isSelected ? 'is-active' : ''}"
        cx="${cx}"
        cy="${cy}"
        r="${r}"
        fill="none"
        stroke="${escapeHtml(row.category.color)}"
        stroke-width="${strokeW}"
        stroke-dasharray="${dash.toFixed(2)} ${Math.max(0, circ - dash).toFixed(2)}"
        stroke-dashoffset="${(-offset).toFixed(2)}"
        opacity="${opacity}"
        transform="rotate(-90 ${cx} ${cy})"
        data-action="select-donut-cat"
        data-cat-id="${escapeHtml(row.category.id)}"
        role="button"
        tabindex="0"
        aria-label="${escapeHtml(catName)}"
      />
    `;
    offset += frac * circ;
    return seg;
  });

  const centerMarkup = selectedRow
    ? (() => {
        const selName = lang === 'vi' ? selectedRow.category.nameVi : selectedRow.category.nameEn;
        const selPct = Math.round((selectedRow.amount / totalExpense) * 100);
        return `
          <button type="button" class="donut-center-overlay donut-center-btn" data-action="clear-donut-cat">
            <span class="donut-center-label" data-role="donut-center-label">${escapeHtml(selName)}</span>
            <span class="donut-center-val tabular" data-role="donut-center-val">${formatDonutCenterValueHtml(selectedRow.amount, lang, hideBalances)}</span>
            <span class="donut-center-pct tabular">${selPct}%</span>
          </button>
        `;
      })()
    : `
      <div class="donut-center-overlay">
        <span class="donut-center-label" data-role="donut-center-label">${lang === 'vi' ? 'Tổng chi' : 'Total'}</span>
        <span class="donut-center-val tabular" data-role="donut-center-val">${formatDonutCenterValueHtml(totalExpense, lang, hideBalances)}</span>
      </div>
    `;

  return `
    <div class="donut-card-body">
      <div class="donut-svg-wrap">
        <svg class="donut-svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Category breakdown donut">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--surface-elevated)" stroke-width="16"/>
          ${segments.join('')}
        </svg>
        ${centerMarkup}
      </div>

      <div class="donut-legend-list">
        ${categoryRows
          .map((row) => {
            const pct = Math.round((row.amount / totalExpense) * 100);
            const name = lang === 'vi' ? row.category.nameVi : row.category.nameEn;
            const isSelected = hasSelection && row.category.id === selectedRow.category.id;
            return `
              <button
                type="button"
                class="donut-cat-row ${isSelected ? 'is-active' : ''}"
                data-action="select-donut-cat"
                data-cat-id="${escapeHtml(row.category.id)}"
                aria-pressed="${isSelected ? 'true' : 'false'}"
              >
                <div class="donut-cat-row-top">
                  <span class="donut-cat-lead">
                    ${renderCategoryIcon(row.category, 28)}
                    <span class="donut-cat-name">${escapeHtml(name)}</span>
                  </span>
                  <span class="donut-cat-vals tabular">
                    <span class="donut-cat-amt">${formatVndPrivacyHtml(row.amount, lang, hideBalances)}</span>
                    <span class="donut-cat-pct">${pct}%</span>
                  </span>
                </div>
                <div class="donut-cat-track">
                  <span class="donut-cat-fill" style="width:${Math.max(2, pct)}%;background:${escapeHtml(row.category.color)};"></span>
                </div>
              </button>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

export function renderMomPaceChart(paceSeries, lang = 'vi', options = {}) {
  const { currentMonthKey = '', hideBalances = false, activeDay = null } = options;
  const totalPoints = Math.max(1, paceSeries.length);
  const cutoffDay = resolveMtdCutoffDay(currentMonthKey, paceSeries);
  const currentActivePoints = cutoffDay > 0 ? paceSeries.slice(0, cutoffDay) : [];

  const maxPrev = Math.max(0, ...paceSeries.map((p) => p.previousCum || 0));
  const maxCurr = Math.max(0, ...currentActivePoints.map((p) => p.currentCum || 0));
  const maxVal = computeNiceChartMax(Math.max(maxPrev, maxCurr));

  const w = 400;
  const h = 186;
  const padL = 46;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const slotW = plotW / totalPoints;

  const getCoord = (dayIndex, val) => {
    const x = padL + (dayIndex / Math.max(1, totalPoints - 1)) * plotW;
    const y = padT + plotH - (val / maxVal) * plotH;
    return { x, y };
  };

  const prevPointsStr = paceSeries
    .map((p, idx) => {
      const pt = getCoord(idx, p.previousCum || 0);
      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    })
    .join(' ');

  const currPointsStr = currentActivePoints
    .map((p, idx) => {
      const pt = getCoord(idx, p.currentCum || 0);
      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    })
    .join(' ');

  const terminalCoord =
    cutoffDay > 0 && currentActivePoints.length > 0
      ? getCoord(currentActivePoints.length - 1, currentActivePoints[currentActivePoints.length - 1].currentCum || 0)
      : null;

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const y = padT + plotH * (1 - ratio);
    const val = Math.round(maxVal * ratio);
    const labelText = hideBalances && val > 0 ? '•••' : formatVnd(val, lang, { compact: true, showSymbol: false });
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border-subtle)" stroke-dasharray="3 3"/>
      <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="13" font-weight="600" fill="var(--text-muted)" style="font-variant-numeric: tabular-nums;">${escapeHtml(labelText)}</text>
    `;
  });

  const dayLabels = [1, 5, 10, 15, 20, 25, totalPoints].map((d) => {
    const x = padL + ((d - 1) / Math.max(1, totalPoints - 1)) * plotW;
    return `<text x="${x.toFixed(1)}" y="${h - 6}" text-anchor="middle" font-size="13" font-weight="600" fill="var(--text-muted)" style="font-variant-numeric: tabular-nums;">${d}</text>`;
  });

  const activeDatum = activeDay ? paceSeries.find((p) => p.day === Number(activeDay)) || null : null;
  const activeCoord = activeDatum
    ? getCoord(activeDatum.day - 1, 0)
    : { x: 0, y: 0 };

  const hitCols = paceSeries.map((p, idx) => {
    const center = getCoord(idx, 0).x;
    const colX = Math.max(padL, center - slotW / 2);
    const colW = slotW;
    const xPct = ((center / w) * 100).toFixed(2);
    const hasCurr = p.day <= cutoffDay ? '1' : '0';
    return `
      <rect
        class="chart-hit-col"
        x="${colX.toFixed(1)}"
        y="${padT}"
        width="${colW.toFixed(1)}"
        height="${plotH}"
        fill="transparent"
        data-action="chart-select-day"
        data-chart="mom"
        data-day="${p.day}"
        data-curr="${p.currentCum || 0}"
        data-prev="${p.previousCum || 0}"
        data-has-curr="${hasCurr}"
        data-x="${center.toFixed(1)}"
        data-x-pct="${xPct}"
      ></rect>
    `;
  });

  const tooltipHtml = activeDatum
    ? formatChartTooltipHtml({
        chart: 'mom',
        day: activeDatum.day,
        curr: activeDatum.currentCum || 0,
        prev: activeDatum.previousCum || 0,
        hasCurr: activeDatum.day <= cutoffDay,
        lang,
        hideBalances,
      })
    : '';

  return `
    <div class="chart-wrap" data-chart-wrap="mom">
      <div
        class="chart-tooltip"
        data-role="chart-tooltip"
        role="status"
        ${activeDatum ? `style="left:${((activeCoord.x / w) * 100).toFixed(2)}%;"` : 'hidden'}
      >${tooltipHtml}</div>
      <svg class="chart-svg chart-svg--mom" viewBox="0 0 ${w} ${h}" role="img" aria-label="Month over month spending pace" data-max-val="${maxVal}" data-cutoff-day="${cutoffDay}">
        ${gridLines.join('')}
        ${dayLabels.join('')}
        <line
          class="chart-guide-line"
          data-role="chart-guide-line"
          x1="${activeCoord.x.toFixed(1)}"
          y1="${padT}"
          x2="${activeCoord.x.toFixed(1)}"
          y2="${padT + plotH}"
          ${activeDatum ? '' : 'style="display:none;"'}
        />
        <polyline fill="none" stroke="var(--text-muted)" stroke-width="2" stroke-dasharray="5 4" points="${prevPointsStr}"/>
        ${
          currentActivePoints.length > 0
            ? `<polyline fill="none" stroke="var(--accent-expense)" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" points="${currPointsStr}"/>`
            : ''
        }
        ${
          terminalCoord
            ? `<circle class="mom-terminal-halo" cx="${terminalCoord.x.toFixed(1)}" cy="${terminalCoord.y.toFixed(1)}" r="7" fill="var(--accent-expense)" opacity="0.22"/>
               <circle class="mom-terminal-dot" cx="${terminalCoord.x.toFixed(1)}" cy="${terminalCoord.y.toFixed(1)}" r="3.8" fill="var(--accent-expense)" stroke="var(--surface-card)" stroke-width="1.5" data-role="mom-terminal-dot"/>`
            : ''
        }
        ${hitCols.join('')}
      </svg>
    </div>
  `;
}
