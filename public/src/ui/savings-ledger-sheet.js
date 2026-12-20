import { formatVndPrivacyHtml } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { computeSavingsAccumulationSummary, toDateKey } from '../lib/ledger/balances.js';
import { escapeHtml, formatMonthLabel, formatTimeShort } from './dom.js';
import { renderCategoryIcon, renderWalletIcon } from './entity-icons.js';
import { icon } from './icons.js';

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

export function renderSavingsLedgerSheet(state) {
  const { snapshot, currentMonthKey } = state || {};
  if (!snapshot) return '';

  const lang = snapshot.settings?.language || 'vi';
  const hideBalances = Boolean(snapshot.settings?.hideBalances);
  const savings = computeSavingsAccumulationSummary(
    snapshot.wallets,
    snapshot.transactions,
    snapshot.categories,
    snapshot.notificationRecords,
    currentMonthKey
  );

  const walletMap = new Map(snapshot.wallets.map((w) => [w.id, w]));
  const groupedEntries = new Map();
  for (const entry of savings.entries) {
    const dk = toDateKey(entry.tx.occurredAt);
    if (!groupedEntries.has(dk)) groupedEntries.set(dk, []);
    groupedEntries.get(dk).push(entry);
  }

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
          ${renderCategoryIcon({ icon: 'piggyBank', color: '#10B981' }, 28)}
          <h2 id="savings-ledger-title" class="wd-header-title truncate">${escapeHtml(t(lang, 'savingsLedgerTitle'))}</h2>
        </div>
      </div>
    </div>

    <div class="wd-scroll-body">
      <section class="wd-hero" aria-label="${escapeHtml(t(lang, 'savingsAllTimeHeroLabel'))}">
        <p class="wd-hero-label">${escapeHtml(t(lang, 'savingsAllTimeHeroLabel'))}</p>
        <div class="wd-hero-amount tabular text-income" data-role="sl-alltime-total">${formatVndPrivacyHtml(savings.allTimeTotal, lang, hideBalances)}</div>
        <div class="sl-hero-meta tabular">
          <span>${escapeHtml(t(lang, 'thisMonthLabel'))}: ${formatVndPrivacyHtml(savings.monthTotal, lang, hideBalances)}</span>
          ${
            savings.walletSavingsTotal > 0
              ? `<span>•</span><span>${escapeHtml(t(lang, 'savingsWalletSubtotal'))}: ${formatVndPrivacyHtml(savings.walletSavingsTotal, lang, hideBalances)}</span>`
              : ''
          }
        </div>
      </section>

      ${
        savings.savingsWallets.length > 0
          ? `<section class="card" data-role="sl-wallets-section" aria-label="${escapeHtml(t(lang, 'savingsWalletsSection'))}">
              <div class="card-header">
                <h3 class="card-title">${escapeHtml(t(lang, 'savingsWalletsSection'))}</h3>
                <span class="wd-section-meta tabular">${savings.savingsWallets.length}</span>
              </div>
              <div class="dash-wallet-list">
                ${savings.savingsWallets
                  .map(
                    (w) => `
                  <article
                    class="dash-wallet-row"
                    data-action="open-wallet-detail"
                    data-wallet-id="${escapeHtml(w.id)}"
                    role="button"
                    tabindex="0"
                    aria-label="${escapeHtml(t(lang, 'walletDetailOpenAria', { name: w.name }))}"
                  >
                    ${renderWalletIcon(w, 32)}
                    <div class="dash-wallet-info">
                      <div class="dash-wallet-name">${escapeHtml(w.name)}</div>
                    </div>
                    <div class="dash-wallet-bal tabular">${formatVndPrivacyHtml(w.approvedBalance, lang, hideBalances)}</div>
                  </article>
                `
                  )
                  .join('')}
              </div>
            </section>`
          : ''
      }

      ${
        savings.monthlyBreakdown.length > 0
          ? `<section class="card" data-role="sl-monthly-section" aria-label="${escapeHtml(t(lang, 'savingsMonthlySection'))}">
              <div class="card-header">
                <h3 class="card-title">${escapeHtml(t(lang, 'savingsMonthlySection'))}</h3>
              </div>
              <div class="sl-month-list">
                ${savings.monthlyBreakdown
                  .map(
                    (m) => `
                  <div class="sl-month-row">
                    <span class="sl-month-label">${escapeHtml(formatMonthLabel(m.monthKey, lang))}</span>
                    <span class="sl-month-vals tabular">
                      <span class="sl-month-contrib">${formatVndPrivacyHtml(m.contributed, lang, hideBalances)}</span>
                      ${
                        m.payouts > 0
                          ? `<span class="sl-month-payout text-income">+${formatVndPrivacyHtml(m.payouts, lang, hideBalances)}</span>`
                          : ''
                      }
                    </span>
                  </div>
                `
                  )
                  .join('')}
              </div>
            </section>`
          : ''
      }

      <section class="card" aria-label="${escapeHtml(t(lang, 'walletDetailHistoryTitle'))}">
        <div class="card-header">
          <h3 class="card-title">${escapeHtml(t(lang, 'walletDetailHistoryTitle'))}</h3>
          <span class="wd-section-meta tabular">${savings.entries.length}</span>
        </div>

        ${
          savings.entries.length === 0
            ? `<div class="wd-empty-state" data-role="sl-empty-state">${escapeHtml(t(lang, 'savingsEmptyHint'))}</div>`
            : `<div class="dash-tx-list">
                ${Array.from(groupedEntries.entries())
                  .map(
                    ([dk, group]) => `
                  <div class="dash-tx-group-label">${escapeHtml(formatDateGroupLabel(dk, lang))}</div>
                  ${group
                    .map((entry) => {
                      const tx = entry.tx;
                      const wallet = walletMap.get(tx.walletId);
                      const isPayout = entry.kind === 'payout';
                      const iconHtml = isPayout
                        ? renderCategoryIcon({ icon: 'trendUp', color: '#10B981' }, 34)
                        : renderCategoryIcon({ icon: 'piggyBank', color: '#10B981' }, 34);
                      const titleText = tx.note || (isPayout ? t(lang, 'savingsPayoutTag') : t(lang, 'savingsCardTitle'));
                      const timePart = formatTimeShort(tx.occurredAt);
                      const metaParts = isPayout
                        ? [t(lang, 'savingsPayoutTag'), wallet?.name || '', timePart]
                        : [wallet?.name || '', timePart];
                      const metaLine = metaParts.filter(Boolean).join(' • ');
                      const amtText = hideBalances
                        ? formatVndPrivacyHtml(tx.amount, lang, true)
                        : isPayout
                          ? `+${formatVndPrivacyHtml(tx.amount, lang, false)}`
                          : formatVndPrivacyHtml(tx.amount, lang, false);
                      return `
                        <button type="button" class="day-tx-row" data-action="open-tx-detail" data-tx-id="${escapeHtml(tx.id)}">
                          ${iconHtml}
                          <span class="tx-main">
                            <span class="tx-title" style="display:block;">${escapeHtml(titleText)}</span>
                            <span class="tx-meta">${escapeHtml(metaLine)}</span>
                          </span>
                          <span class="day-tx-amount tabular is-income">${amtText}</span>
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
