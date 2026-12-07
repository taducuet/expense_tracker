/**
 * Theme-aware responsive SVG charts (Daily Cashflow Bars, Category Donut, MoM Pace Curve).
 */

import { formatVnd, formatVndPrivacy } from '../lib/format/vnd.js';
import { escapeHtml } from './dom.js';
import { renderCategoryIcon } from './entity-icons.js';

export function renderDailyCashflowChart(byDayMap, lang = 'vi') {
  const days = [];
  for (let d = 1; d <= 31; d++) {
    const b = byDayMap.get(d) || { day: d, income: 0, expense: 0 };
    days.push(b);
  }
  const maxVal = Math.max(100_000, ...days.map((d) => Math.max(d.income, d.expense)));
  const w = 400;
  const h = 210;
  const padL = 52;
  const padR = 8;
  const padT = 16;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const slotW = plotW / 31;

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const y = padT + plotH * (1 - ratio);
    const val = Math.round(maxVal * ratio);
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border-subtle)" stroke-dasharray="3 3"/>
      <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="14" font-weight="600" fill="var(--text-muted)" style="font-variant-numeric: tabular-nums;">${escapeHtml(formatVnd(val, lang, { compact: true, showSymbol: false }))}</text>
    `;
  });

  const bars = days.map((d, idx) => {
    const x = padL + idx * slotW + 1;
    const bw = Math.max(3, (slotW - 3) / 2);
    const incH = (d.income / maxVal) * plotH;
    const expH = (d.expense / maxVal) * plotH;
    const incY = padT + plotH - incH;
    const expY = padT + plotH - expH;
    const label =
      d.day === 1 || d.day % 5 === 0
        ? `<text x="${x + bw}" y="${h - 6}" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text-muted)" style="font-variant-numeric: tabular-nums;">${d.day}</text>`
        : '';

    return `
      ${d.income > 0 ? `<rect x="${x}" y="${incY}" width="${bw}" height="${Math.max(2, incH)}" rx="2" fill="var(--accent-income)"><title>${d.day}: +${escapeHtml(formatVnd(d.income, lang))}</title></rect>` : ''}
      ${d.expense > 0 ? `<rect x="${x + bw + 1}" y="${expY}" width="${bw}" height="${Math.max(2, expH)}" rx="2" fill="var(--accent-expense)"><title>${d.day}: -${escapeHtml(formatVnd(d.expense, lang))}</title></rect>` : ''}
      ${label}
    `;
  });

  return `
    <svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Daily cashflow bar chart">
      ${gridLines.join('')}
      ${bars.join('')}
    </svg>
  `;
}

export function renderCategoryDonutChart(categoryRows, totalExpense, lang = 'vi', hideBalances = false) {
  if (totalExpense <= 0 || categoryRows.length === 0) {
    return `<div class="text-muted" style="padding:24px 0;text-align:center;font-size:0.9375rem;">${lang === 'vi' ? 'Chưa có dữ liệu chi tiêu tháng này' : 'No expense data this month'}</div>`;
  }

  const size = 196;
  const cx = size / 2;
  const cy = size / 2;
  const r = 70;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const segments = categoryRows.map((row) => {
    const frac = row.amount / totalExpense;
    const dash = frac * circ;
    const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${escapeHtml(row.category.color)}" stroke-width="24" stroke-dasharray="${dash} ${circ - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})"/>`;
    offset += dash;
    return seg;
  });

  return `
    <div style="display:flex;align-items:center;justify-content:center;gap:16px;flex-wrap:wrap;">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Category breakdown donut">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--bg-muted)" stroke-width="24"/>
        ${segments.join('')}
        <text x="${cx}" y="${cy - 6}" text-anchor="middle" font-size="13" font-weight="600" fill="var(--text-muted)">${lang === 'vi' ? 'Tổng chi' : 'Total'}</text>
        <text x="${cx}" y="${cy + 16}" text-anchor="middle" font-size="17" font-weight="800" fill="var(--text-primary)" style="font-variant-numeric: tabular-nums;">${escapeHtml(formatVndPrivacy(totalExpense, lang, hideBalances, { compact: true }))}</text>
      </svg>
      <div style="flex:1;min-width:0;width:100%;max-width:320px;display:flex;flex-direction:column;gap:8px;">
        ${categoryRows
          .slice(0, 6)
          .map((row) => {
            const pct = Math.round((row.amount / totalExpense) * 100);
            const name = lang === 'vi' ? row.category.nameVi : row.category.nameEn;
            return `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.875rem;min-width:0;">
                <span style="display:inline-flex;align-items:center;gap:8px;min-width:0;">
                  ${renderCategoryIcon(row.category, 26)}
                  <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(name)}</span>
                </span>
                <span class="tabular" style="font-weight:700;flex-shrink:0;">${escapeHtml(formatVndPrivacy(row.amount, lang, hideBalances))} <span class="text-muted tabular" style="font-weight:500;">(${pct}%)</span></span>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

export function renderMomPaceChart(paceSeries, lang = 'vi') {
  const maxVal = Math.max(100_000, ...paceSeries.map((p) => Math.max(p.currentCum, p.previousCum)));
  const w = 400;
  const h = 210;
  const padL = 54;
  const padR = 12;
  const padT = 16;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const toPoints = (key) =>
    paceSeries
      .map((p, idx) => {
        const x = padL + (idx / 30) * plotW;
        const y = padT + plotH - (p[key] / maxVal) * plotH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const y = padT + plotH * (1 - ratio);
    const val = Math.round(maxVal * ratio);
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border-subtle)" stroke-dasharray="3 3"/>
      <text x="${padL - 6}" y="${y + 4}" text-anchor="end" font-size="14" font-weight="600" fill="var(--text-muted)" style="font-variant-numeric: tabular-nums;">${escapeHtml(formatVnd(val, lang, { compact: true, showSymbol: false }))}</text>
    `;
  });

  const dayLabels = [1, 5, 10, 15, 20, 25, 31].map((d) => {
    const x = padL + ((d - 1) / 30) * plotW;
    return `<text x="${x}" y="${h - 6}" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text-muted)" style="font-variant-numeric: tabular-nums;">${d}</text>`;
  });

  return `
    <svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Month over month spending pace">
      ${gridLines.join('')}
      ${dayLabels.join('')}
      <polyline fill="none" stroke="var(--text-muted)" stroke-width="2.2" stroke-dasharray="5 4" points="${toPoints('previousCum')}"/>
      <polyline fill="none" stroke="var(--accent-expense)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${toPoints('currentCum')}"/>
    </svg>
  `;
}
