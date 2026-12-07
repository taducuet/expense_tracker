import { DEFAULT_WALLETS } from '../lib/db/seed.js';
import { formatVnd } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { computeBudgetProgress, computeWalletSummaries } from '../lib/ledger/balances.js';
import { escapeHtml, formatMonthLabel } from './dom.js';
import { icon } from './icons.js';

export function renderWalletsPlanView(state) {
  const { snapshot, currentMonthKey } = state;
  const lang = snapshot.settings.language || 'vi';
  const activeWallets = snapshot.wallets.filter((w) => !w.isArchived);
  const activeWalletIds = new Set(activeWallets.map((w) => w.id));
  const availablePresets = DEFAULT_WALLETS.filter((p) => !activeWalletIds.has(p.id));

  const walletSummaries = computeWalletSummaries(
    activeWallets,
    snapshot.transactions,
    snapshot.notificationRecords
  );
  const budgets = computeBudgetProgress(
    snapshot.budgets,
    snapshot.transactions,
    snapshot.categories,
    currentMonthKey
  );
  const expenseCats = snapshot.categories.filter((c) => c.type === 'expense');
  const walletMap = new Map(snapshot.wallets.map((w) => [w.id, w]));
  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));
  const showForm = activeWallets.length === 0 || state.showAddWallet;

  return `
    <section class="card">
      <div class="card-header">
        <div>
          <h1 class="card-title" style="font-size:1.0625rem;">${escapeHtml(t(lang, 'walletsTitle'))}</h1>
          <div class="text-muted" style="font-size:0.8125rem;">${escapeHtml(t(lang, 'approvedBalance'))} vs. ${escapeHtml(t(lang, 'bankReportedBalance'))}</div>
        </div>
        ${
          activeWallets.length > 0
            ? `<button type="button" class="btn btn-secondary btn-sm" data-action="toggle-add-wallet">
                ${icon('plus', 15)}
                <span>${escapeHtml(t(lang, 'addWallet'))}</span>
              </button>`
            : ''
        }
      </div>

      ${
        activeWallets.length === 0
          ? `<div style="margin-bottom:12px;">
              <div style="font-weight:700;font-size:0.9375rem;">${escapeHtml(t(lang, 'noWalletsTitle'))}</div>
              <div class="text-muted" style="font-size:0.875rem;margin-top:4px;">${escapeHtml(t(lang, 'noWalletsDesc'))}</div>
            </div>`
          : ''
      }

      ${
        showForm
          ? `
        <form data-form="add-wallet" class="card" style="background:var(--bg-elevated);margin-bottom:14px;display:flex;flex-direction:column;gap:10px;">
          <input type="hidden" name="presetId" value="" />
          ${
            availablePresets.length > 0
              ? `<div>
                  <div class="field-label">${escapeHtml(t(lang, 'walletQuickPresets'))}</div>
                  <div class="wallet-preset-chips">
                    ${availablePresets
                      .map(
                        (p) => `<button type="button" class="wallet-preset-chip" data-action="fill-wallet-preset" data-preset-id="${escapeHtml(p.id)}" data-preset-name="${escapeHtml(p.name)}" data-preset-type="${escapeHtml(p.type)}">+ ${escapeHtml(p.name)}</button>`
                      )
                      .join('')}
                  </div>
                </div>`
              : ''
          }
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;">
            <input id="add-wallet-name" class="input" name="name" placeholder="${escapeHtml(t(lang, 'walletNamePlaceholder'))}" required />
            <select class="select" name="type">
              <option value="bank">${escapeHtml(t(lang, 'walletTypeBank'))}</option>
              <option value="ewallet">${escapeHtml(t(lang, 'walletTypeEwallet'))}</option>
              <option value="cash">${escapeHtml(t(lang, 'walletTypeCash'))}</option>
              <option value="savings">${escapeHtml(t(lang, 'walletTypeSavings'))}</option>
            </select>
            <input class="input" name="openingBalance" type="number" step="1000" placeholder="${escapeHtml(t(lang, 'openingBalance'))} (VND)" value="0" />
            <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t(lang, 'save'))}</button>
          </div>
        </form>
      `
          : ''
      }

      <div class="wallet-grid">
        ${walletSummaries
          .map((w) => {
            const hasGap = w.bankDiscrepancy !== null && w.bankDiscrepancy !== 0;
            return `
              <div class="wallet-card" style="background:var(--bg-elevated);">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span class="wallet-dot" style="width:12px;height:12px;background:${escapeHtml(w.color)}"></span>
                    <div>
                      <div style="font-weight:700;font-size:1rem;">${escapeHtml(w.name)}</div>
                      <div class="text-muted" style="font-size:0.75rem;">${escapeHtml(w.type.toUpperCase())}${w.accountMask ? ` • ${escapeHtml(w.accountMask)}` : ''}</div>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;">
                    ${w.pendingCount > 0 ? `<span class="badge badge-warning">${w.pendingCount} ${lang === 'vi' ? 'chờ duyệt' : 'pending'}</span>` : ''}
                    <button type="button" class="icon-btn" style="min-width:34px;min-height:34px;padding:0;" data-action="remove-wallet" data-wallet-id="${escapeHtml(w.id)}" aria-label="${escapeHtml(t(lang, 'removeWallet'))} ${escapeHtml(w.name)}">
                      ${icon('trash', 15)}
                    </button>
                  </div>
                </div>

                <div>
                  <div class="text-muted" style="font-size:0.75rem;">${escapeHtml(t(lang, 'approvedBalance'))}</div>
                  <div class="tabular" style="font-size:1.3125rem;font-weight:800;">${escapeHtml(formatVnd(w.approvedBalance, lang))}</div>
                </div>

                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;border-top:1px solid var(--border-subtle);font-size:0.8125rem;">
                  ${
                    w.latestBankBalance !== null
                      ? `<div>
                          <div class="text-muted">${escapeHtml(t(lang, 'bankReportedBalance'))}</div>
                          <div class="tabular" style="font-weight:700;">${escapeHtml(formatVnd(w.latestBankBalance, lang))}</div>
                        </div>
                        <span class="badge ${hasGap ? 'badge-warning' : 'badge-income'}">
                          ${hasGap ? escapeHtml(t(lang, 'walletMismatch', { diff: formatVnd(w.bankDiscrepancy, lang, { signed: true }) })) : escapeHtml(t(lang, 'walletMatched'))}
                        </span>`
                      : `<span class="text-muted">${escapeHtml(t(lang, 'walletNoBankSync'))}</span>`
                  }
                </div>

                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.8125rem;">
                  <span class="text-muted">${escapeHtml(t(lang, 'openingBalance'))}: <strong class="tabular">${escapeHtml(formatVnd(w.openingBalance, lang))}</strong></span>
                  <button type="button" class="btn btn-ghost btn-sm" data-action="edit-opening" data-wallet-id="${escapeHtml(w.id)}">
                    ${escapeHtml(t(lang, 'editOpeningBalance'))}
                  </button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">${escapeHtml(t(lang, 'budgetsTitle'))} • ${escapeHtml(formatMonthLabel(currentMonthKey, lang))}</h2>
        </div>

        <div style="display:flex;flex-direction:column;gap:14px;margin-bottom:16px;">
          ${budgets
            .map((b) => {
              const label = b.category
                ? lang === 'vi'
                  ? b.category.nameVi
                  : b.category.nameEn
                : t(lang, 'overallBudget');
              const fillColor =
                b.status === 'exceeded'
                  ? 'var(--accent-expense)'
                  : b.status === 'warning'
                    ? 'var(--accent-warning)'
                    : 'var(--accent-income)';
              return `
                <div>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px;">
                    <span style="font-weight:700;font-size:13px;">${escapeHtml(label)}</span>
                    ${
                      b.status === 'exceeded'
                        ? `<span class="badge badge-expense">${escapeHtml(t(lang, 'budgetAlert100', { pct: b.pct }))}</span>`
                        : b.status === 'warning'
                          ? `<span class="badge badge-warning">${escapeHtml(t(lang, 'budgetAlert80', { pct: b.pct }))}</span>`
                          : `<span class="badge badge-muted tabular">${b.pct}%</span>`
                    }
                  </div>
                  <div class="progress-track">
                    <div class="progress-fill" style="width:${Math.min(100, b.pct)}%;background:${fillColor};"></div>
                  </div>
                  <div class="text-muted tabular" style="font-size:12px;margin-top:4px;">
                    ${escapeHtml(formatVnd(b.spent, lang))} / ${escapeHtml(formatVnd(b.limitAmount, lang))}
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        <form data-form="save-budget" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;">
          <select class="select" name="categoryId" aria-label="Budget category">
            <option value="">${escapeHtml(t(lang, 'overallBudget'))}</option>
            ${expenseCats
              .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</option>`)
              .join('')}
          </select>
          <input class="input" name="limitAmount" type="number" step="50000" min="10000" placeholder="VND (e.g. 5000000)" required />
          <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t(lang, 'save'))}</button>
        </form>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">${escapeHtml(t(lang, 'recurringTitle'))}</h2>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:16px;">
          ${snapshot.recurringRules
            .map((r) => {
              const wallet = walletMap.get(r.walletId);
              const cat = catMap.get(r.categoryId);
              const isPosted = r.lastPostedMonth === currentMonthKey;
              return `
                <div class="tx-row">
                  <div class="tx-main">
                    <div class="tx-title">${escapeHtml(r.title)}</div>
                    <div class="tx-meta">
                      <span>${lang === 'vi' ? `Ngày ${r.dayOfMonth}` : `Day ${r.dayOfMonth}`}</span>
                      <span>•</span>
                      <span>${escapeHtml(wallet?.name || '')}</span>
                      <span>•</span>
                      <span>${escapeHtml(cat ? (lang === 'vi' ? cat.nameVi : cat.nameEn) : '')}</span>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;">
                    <span class="tabular ${r.type === 'income' ? 'text-income' : 'text-expense'}" style="font-weight:700;font-size:13px;">
                      ${r.type === 'income' ? '+' : '-'}${escapeHtml(formatVnd(r.amount, lang))}
                    </span>
                    ${
                      isPosted
                        ? `<span class="badge badge-income">${escapeHtml(t(lang, 'postedThisMonth'))}</span>`
                        : `<button type="button" class="btn btn-secondary btn-sm" data-action="post-recurring" data-rule-id="${escapeHtml(r.id)}">
                            ${escapeHtml(t(lang, 'postForMonth'))}
                          </button>`
                    }
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        ${
          activeWallets.length === 0
            ? `<div class="text-muted" style="font-size:0.875rem;">${escapeHtml(t(lang, 'needWalletForQuickAdd'))}</div>`
            : `<form data-form="add-recurring" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <input class="input" name="title" placeholder="${lang === 'vi' ? 'Tên khoản định kỳ (VD: Lương)' : 'Title (e.g. Salary)'}" required />
                <input class="input" name="amount" type="number" step="10000" min="1000" placeholder="VND" required />
                <select class="select" name="type">
                  <option value="expense">${escapeHtml(t(lang, 'typeExpense'))}</option>
                  <option value="income">${escapeHtml(t(lang, 'typeIncome'))}</option>
                </select>
                <select class="select" name="walletId">
                  ${activeWallets.map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name)}</option>`).join('')}
                </select>
                <input class="input" name="dayOfMonth" type="number" min="1" max="28" value="1" placeholder="Day (1-28)" />
                <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t(lang, 'addRecurring'))}</button>
              </form>`
        }
      </section>
    </div>
  `;
}
