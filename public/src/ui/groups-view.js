import { formatVndPrivacyHtml } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { computeGroupLedger } from '../lib/ledger/group-fund.js';
import { escapeHtml } from './dom.js';
import { icon } from './icons.js';

export function renderGroupsView(state) {
  const { snapshot } = state;
  const lang = snapshot.settings?.language || 'vi';
  const hideBalances = Boolean(snapshot.settings?.hideBalances);
  const groups = Array.isArray(snapshot.groups) ? snapshot.groups : [];
  const allEntries = Array.isArray(snapshot.groupEntries) ? snapshot.groupEntries : [];

  if (groups.length === 0) {
    return `
      <section class="calm-empty-state group-empty-state">
        <div class="group-empty-icon">${icon('users', 26)}</div>
        <h2 class="calm-empty-title">${escapeHtml(t(lang, 'groupEmptyTitle'))}</h2>
        <p class="calm-empty-sub">${escapeHtml(t(lang, 'groupEmptySub'))}</p>
        <button type="button" class="btn btn-primary group-empty-cta" data-action="open-group-form">
          ${icon('plus', 16)}
          <span>${escapeHtml(t(lang, 'createFirstGroupBtn'))}</span>
        </button>
      </section>
    `;
  }

  return `
    <div class="group-list">
      ${groups
        .map((group) => {
          const ledger = computeGroupLedger(group, allEntries);
          const balCls = ledger.fundBalance > 0 ? 'text-income' : ledger.fundBalance < 0 ? 'text-expense' : '';
          const balPrefix = hideBalances ? '' : ledger.fundBalance < 0 ? '-' : '';
          return `
            <article
              class="group-list-card"
              role="button"
              tabindex="0"
              data-action="open-group-detail"
              data-group-id="${escapeHtml(group.id)}"
              aria-label="${escapeHtml(group.name)}"
            >
              <div class="group-card-head">
                <div class="group-card-lead">
                  <span class="group-card-badge">${icon('users', 18)}</span>
                  <div class="group-card-meta">
                    <div class="group-card-title truncate">${escapeHtml(group.name)}</div>
                    <div class="group-card-sub">
                      <span>${escapeHtml(t(lang, 'groupMembersCount', { count: ledger.activeMemberCount }))}</span>
                      ${
                        ledger.negativeMemberCount > 0
                          ? `<span class="group-warn-pill">${escapeHtml(t(lang, 'groupNegativeAlert', { count: ledger.negativeMemberCount }))}</span>`
                          : ''
                      }
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  class="dash-wallet-more"
                  data-action="open-group-form"
                  data-group-id="${escapeHtml(group.id)}"
                  aria-label="${escapeHtml(t(lang, 'editGroupTitle'))}"
                >
                  ${icon('moreVertical', 18)}
                </button>
              </div>

              <div class="group-card-foot">
                <span class="group-card-foot-label">${escapeHtml(t(lang, 'groupFundBalanceLabel'))}</span>
                <span class="group-card-balance tabular ${balCls}">
                  ${balPrefix}${formatVndPrivacyHtml(Math.abs(ledger.fundBalance), lang, hideBalances)}
                </span>
              </div>
            </article>
          `;
        })
        .join('')}
    </div>
  `;
}
