import { formatVnd, formatVndPrivacyHtml } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { toDateKey } from '../lib/ledger/balances.js';
import {
  computeGroupLedger,
  formatGroupSettlementText,
  validateExpenseAllocations,
} from '../lib/ledger/group-fund.js';
import { renderCurrencyInput } from './currency-input.js';
import { escapeHtml } from './dom.js';
import { icon } from './icons.js';

function getMemberInitials(name) {
  const clean = String(name || '?').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getDateKeyOffset(daysOffset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateHeadingShort(dateKey, lang) {
  if (!dateKey) return '';
  const today = getDateKeyOffset(0);
  const yest = getDateKeyOffset(-1);
  if (dateKey === today) return t(lang, 'todayLabel');
  if (dateKey === yest) return t(lang, 'yesterdayLabel');
  const [y, m, d] = dateKey.split('-');
  const curYear = new Date().getFullYear();
  return Number(y) === curYear ? `${d}/${m}` : `${d}/${m}/${y}`;
}

function formatShortVndCompact(n, lang) {
  const val = Math.abs(Math.round(Number(n) || 0));
  if (val >= 1_000_000) {
    const num = (val / 1_000_000).toFixed(val % 1_000_000 === 0 ? 0 : 1).replace(/\.0$/, '');
    return lang === 'vi' ? `${num}tr` : `${num}M`;
  }
  if (val >= 1_000) {
    const num = Math.round(val / 1_000);
    return `${num}k`;
  }
  return `${val}`;
}

function renderDateChips(selectedDateKey, lang) {
  const today = getDateKeyOffset(0);
  const yest = getDateKeyOffset(-1);
  const twoDays = getDateKeyOffset(-2);
  const isCustom = selectedDateKey && ![today, yest, twoDays].includes(selectedDateKey);

  const presets = [
    { key: today, label: t(lang, 'todayLabel') },
    { key: yest, label: t(lang, 'yesterdayLabel') },
    { key: twoDays, label: formatDateHeadingShort(twoDays, lang) },
  ];

  return `
    <div class="group-date-row">
      <div class="group-date-chips no-scrollbar">
        ${presets
          .map(
            (p) => `<button
              type="button"
              class="group-date-chip${selectedDateKey === p.key ? ' active' : ''}"
              data-action="group-pick-date"
              data-date-key="${escapeHtml(p.key)}"
            >${escapeHtml(p.label)}</button>`
          )
          .join('')}
        ${
          isCustom
            ? `<button
                type="button"
                class="group-date-chip active"
                data-action="group-pick-date"
                data-date-key="${escapeHtml(selectedDateKey)}"
              >${escapeHtml(formatDateHeadingShort(selectedDateKey, lang))}</button>`
            : ''
        }
      </div>
      <label class="group-date-custom-btn" aria-label="${escapeHtml(t(lang, 'groupDateLabel'))}">
        ${icon('calendar', 15)}
        <input
          type="date"
          class="group-date-native-input"
          data-action="group-custom-date"
          value="${escapeHtml(selectedDateKey || today)}"
          aria-label="${escapeHtml(t(lang, 'groupDateLabel'))}"
        />
      </label>
    </div>
  `;
}

export function renderGroupDetailSheet(state) {
  const { snapshot, groupDetail = {} } = state || {};
  const groupId = groupDetail?.groupId;
  if (!snapshot || !groupId) return '';
  const group = (snapshot.groups || []).find((g) => g.id === groupId);
  if (!group) return '';

  const lang = snapshot.settings?.language || 'vi';
  const hideBalances = Boolean(snapshot.settings?.hideBalances);
  const tab = ['history', 'members', 'summary'].includes(groupDetail.tab) ? groupDetail.tab : 'history';
  const ledger = computeGroupLedger(group, snapshot.groupEntries || []);

  const balCls = ledger.fundBalance > 0 ? 'text-income' : ledger.fundBalance < 0 ? 'text-expense' : '';
  const balPrefix = hideBalances ? '' : ledger.fundBalance < 0 ? '-' : '';
  const settlementText = formatGroupSettlementText(group, ledger, lang);

  let tabContent = '';
  if (tab === 'history') {
    if (ledger.annotatedEntries.length === 0) {
      tabContent = `
        <div class="calm-empty-state" style="padding:24px 16px;">
          <p class="calm-empty-title">${escapeHtml(t(lang, 'groupHistoryEmpty'))}</p>
        </div>
      `;
    } else {
      const byDate = new Map();
      for (const item of ledger.annotatedEntries) {
        const dk = toDateKey(item.entry.occurredAt);
        if (!byDate.has(dk)) byDate.set(dk, []);
        byDate.get(dk).push(item);
      }
      tabContent = Array.from(byDate.entries())
        .map(
          ([dk, list]) => `
          <div class="wd-tx-group">
            <div class="wd-tx-date-head">${escapeHtml(formatDateHeadingShort(dk, lang))}</div>
            <div class="wd-tx-card">
              ${list
                .map(({ entry, isAllMembers, activeMemberCount, participantCount, participantNames }) => {
                  const isContrib = entry.kind === 'contribution';
                  const memberName = isContrib
                    ? ledger.memberById.get(entry.memberId)?.name || ''
                    : '';
                  const amtPrefix = hideBalances ? '' : isContrib ? '+' : '-';
                  const amtCls = isContrib ? 'is-income' : '';
                  const badgeHtml = isContrib
                    ? `<span class="group-participant-badge is-contrib">${escapeHtml(memberName)}</span>`
                    : isAllMembers
                      ? `<span class="group-participant-badge">${escapeHtml(
                          t(lang, 'groupAllMembersBadge', { count: participantCount, total: activeMemberCount })
                        )}</span>`
                      : `<span class="group-participant-badge is-subset">${escapeHtml(
                          t(lang, 'groupSubsetBadge', { count: participantCount, total: activeMemberCount || participantCount })
                        )}</span>
                        <span class="group-participant-names truncate">${escapeHtml(participantNames.join(', '))}</span>`;
                  return `
                    <button
                      type="button"
                      class="day-tx-row"
                      data-action="open-group-entry-detail"
                      data-entry-id="${escapeHtml(entry.id)}"
                    >
                      <span class="cat-badge-icon group-entry-icon ${isContrib ? 'is-income' : 'is-expense'}">
                        ${icon(isContrib ? 'arrowDownLeft' : 'receipt', 16)}
                      </span>
                      <span class="tx-main">
                        <span class="tx-title truncate">${escapeHtml(entry.title || (isContrib ? memberName : t(lang, 'groupAddExpenseBtn')))}</span>
                        <span class="group-entry-meta">${badgeHtml}</span>
                      </span>
                      <span class="day-tx-amount tabular ${amtCls}">
                        ${amtPrefix}${formatVndPrivacyHtml(entry.amount, lang, hideBalances)}
                      </span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        )
        .join('');
    }
  } else if (tab === 'members') {
    tabContent = `
      <div class="wd-tx-card">
        ${ledger.memberLedgers
          .map((rec) => {
            const balColor = rec.balance > 0 ? 'is-income' : rec.balance < 0 ? 'is-expense' : '';
            const balSign = hideBalances ? '' : rec.balance > 0 ? '+' : rec.balance < 0 ? '-' : '';
            const contribShort = hideBalances ? '•••' : formatShortVndCompact(rec.contributed, lang);
            const spentShort = hideBalances ? '•••' : formatShortVndCompact(rec.spent, lang);
            return `
              <button
                type="button"
                class="group-member-row"
                data-action="open-group-member-detail"
                data-member-id="${escapeHtml(rec.member.id)}"
              >
                <span class="group-avatar${rec.balance < 0 ? ' is-negative' : ''}">${escapeHtml(getMemberInitials(rec.member.name))}</span>
                <span class="group-member-main">
                  <span class="group-member-name">
                    <span class="truncate">${escapeHtml(rec.member.name)}</span>
                    ${rec.member.isArchived ? `<span class="group-archived-tag">${escapeHtml(t(lang, 'groupArchivedTag'))}</span>` : ''}
                  </span>
                  <span class="group-member-sub tabular">
                    ${escapeHtml(t(lang, 'groupMemberContributed'))}: ${escapeHtml(contribShort)} • ${escapeHtml(t(lang, 'groupMemberSpent'))}: ${escapeHtml(spentShort)}
                  </span>
                </span>
                <span class="group-member-bal tabular ${balColor}">
                  ${balSign}${formatVndPrivacyHtml(Math.abs(rec.balance), lang, hideBalances)}
                </span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  } else {
    tabContent = `
      <div class="group-summary-wrap">
        <pre class="group-export-pre tabular" data-role="group-settlement-text">${escapeHtml(settlementText)}</pre>
        <button type="button" class="btn btn-primary group-copy-btn" data-action="copy-group-settlement">
          ${icon('copy', 16)}
          <span>${escapeHtml(t(lang, 'groupCopyZaloBtn'))}</span>
        </button>
      </div>
    `;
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
          <span class="group-card-badge group-card-badge--sm">${icon('users', 16)}</span>
          <h2 id="group-detail-title" class="wd-header-title truncate">${escapeHtml(group.name)}</h2>
        </div>
        <button
          type="button"
          class="top-icon-btn"
          data-action="open-group-form"
          data-group-id="${escapeHtml(group.id)}"
          aria-label="${escapeHtml(t(lang, 'editGroupTitle'))}"
        >
          ${icon('edit', 16)}
        </button>
      </div>
    </div>

    <div class="wd-scroll-body">
      <section class="wd-hero">
        <div class="wd-hero-label">${escapeHtml(t(lang, 'groupFundBalanceLabel'))}</div>
        <div class="wd-hero-balance tabular ${balCls}" data-role="group-fund-balance">
          ${balPrefix}${formatVndPrivacyHtml(Math.abs(ledger.fundBalance), lang, hideBalances)}
        </div>

        <div class="wd-cashflow-grid group-hero-stats">
          <div class="wd-cf-col">
            <span class="wd-cf-label">${escapeHtml(t(lang, 'groupTotalCollected'))}</span>
            <span class="wd-cf-val tabular text-income" data-role="group-total-collected">
              ${hideBalances ? '' : '+'}${formatVndPrivacyHtml(ledger.totalCollected, lang, hideBalances)}
            </span>
          </div>
          <div class="wd-cf-col">
            <span class="wd-cf-label">${escapeHtml(t(lang, 'groupTotalSpent'))}</span>
            <span class="wd-cf-val tabular text-expense" data-role="group-total-spent">
              ${hideBalances ? '' : '-'}${formatVndPrivacyHtml(ledger.totalSpent, lang, hideBalances)}
            </span>
          </div>
        </div>

        <div class="group-hero-actions">
          <button type="button" class="btn btn-primary" data-action="open-group-expense-form">
            ${icon('plus', 15)}
            <span>${escapeHtml(t(lang, 'groupAddExpenseBtn'))}</span>
          </button>
          <button type="button" class="btn btn-tinted" data-action="open-group-collect-form">
            ${icon('plus', 15)}
            <span>${escapeHtml(t(lang, 'groupAddContribBtn'))}</span>
          </button>
        </div>
      </section>

      <div class="plan-segmented group-seg" role="tablist" aria-label="${escapeHtml(group.name)}">
        <button
          type="button"
          role="tab"
          aria-selected="${tab === 'history' ? 'true' : 'false'}"
          class="plan-seg-btn ${tab === 'history' ? 'active' : ''}"
          data-action="set-group-tab"
          data-tab="history"
        >${escapeHtml(t(lang, 'groupTabHistory'))}</button>
        <button
          type="button"
          role="tab"
          aria-selected="${tab === 'members' ? 'true' : 'false'}"
          class="plan-seg-btn ${tab === 'members' ? 'active' : ''}"
          data-action="set-group-tab"
          data-tab="members"
        >${escapeHtml(t(lang, 'groupTabMembers'))}</button>
        <button
          type="button"
          role="tab"
          aria-selected="${tab === 'summary' ? 'true' : 'false'}"
          class="plan-seg-btn ${tab === 'summary' ? 'active' : ''}"
          data-action="set-group-tab"
          data-tab="summary"
        >${escapeHtml(t(lang, 'groupTabSummary'))}</button>
      </div>

      ${tabContent}
    </div>
  `;
}

export function renderGroupActionSheet(state) {
  const { snapshot, groupAction = null } = state || {};
  if (!snapshot || !groupAction || !groupAction.mode) return '';
  const lang = snapshot.settings?.language || 'vi';
  const hideBalances = Boolean(snapshot.settings?.hideBalances);

  if (groupAction.mode === 'group-form') {
    const isEdit = Boolean(groupAction.editingGroupId);
    const members = Array.isArray(groupAction.members) ? groupAction.members : [];
    const confirmDelete = Boolean(groupAction.confirmDelete);
    return `
      <div class="sheet-body sheet-body--cat-picker">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="group-action-title" class="card-title">${escapeHtml(t(lang, isEdit ? 'editGroupTitle' : 'createGroupBtn'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <form data-form="save-group" style="display:flex;flex-direction:column;gap:12px;">
          <div>
            <label class="field-label" for="group-name-input">${escapeHtml(t(lang, 'groupNameLabel'))}</label>
            <input
              id="group-name-input"
              class="input"
              name="name"
              data-action="group-form-name"
              value="${escapeHtml(groupAction.name || '')}"
              placeholder="${escapeHtml(t(lang, 'groupNamePlaceholder'))}"
              required
              data-initial-focus
            />
          </div>

          <div>
            <label class="field-label" for="group-default-contrib-input">${escapeHtml(t(lang, 'groupDefaultContribLabel'))}</label>
            ${renderCurrencyInput({
              id: 'group-default-contrib-input',
              name: 'defaultContribution',
              value: groupAction.defaultContribDigits || '',
              placeholder: '500.000',
              extraAttrs: 'data-input-action="group-form-default-contrib"',
              lang,
            })}
          </div>

          <div>
            <div class="field-label">${escapeHtml(t(lang, 'groupMembersSectionLabel'))} (${members.length})</div>
            <div class="group-member-edit-list">
              ${members
                .map(
                  (m, idx) => `
                  <div class="group-member-edit-row">
                    <input
                      type="text"
                      class="input group-member-edit-input"
                      data-action="group-form-member-rename"
                      data-idx="${idx}"
                      value="${escapeHtml(m.name)}"
                      aria-label="${escapeHtml(t(lang, 'groupMembersSectionLabel'))} ${idx + 1}"
                    />
                    <button
                      type="button"
                      class="icon-btn group-member-rm-btn"
                      data-action="group-form-remove-member"
                      data-idx="${idx}"
                      aria-label="${escapeHtml(t(lang, 'removeWallet'))}"
                    >${icon('x', 15)}</button>
                  </div>
                `
                )
                .join('')}
            </div>

            <div class="group-member-add-row">
              <input
                id="group-new-member-input"
                type="text"
                class="input"
                data-action="group-form-new-member-draft"
                value="${escapeHtml(groupAction.memberDraft || '')}"
                placeholder="${escapeHtml(t(lang, 'groupAddMemberPlaceholder'))}"
                enterkeyhint="done"
              />
              <button type="button" class="btn btn-tinted" data-action="group-form-add-member">
                ${icon('plus', 15)}
                <span>${escapeHtml(t(lang, 'addShort'))}</span>
              </button>
            </div>
            ${groupAction.error ? `<div class="field-error" style="margin-top:6px;">${escapeHtml(groupAction.error)}</div>` : ''}
          </div>

          <div class="group-sheet-footer">
            ${
              isEdit
                ? `<button
                    type="button"
                    class="btn ${confirmDelete ? 'btn-danger' : 'btn-danger-soft'}"
                    data-action="delete-group"
                  >${escapeHtml(t(lang, confirmDelete ? 'deleteGroupConfirmBtn' : 'deleteGroupBtn'))}</button>`
                : ''
            }
            <button type="submit" class="btn btn-primary" style="flex:1;">
              ${escapeHtml(t(lang, 'save'))}
            </button>
          </div>
        </form>
      </div>
    `;
  }

  const group = (snapshot.groups || []).find((g) => g.id === groupAction.groupId);
  if (!group) return '';
  const ledger = computeGroupLedger(group, snapshot.groupEntries || []);

  if (groupAction.mode === 'collect-form') {
    const isEdit = Boolean(groupAction.editingEntryId);
    const collectMode = isEdit ? 'single' : groupAction.collectMode === 'single' ? 'single' : 'batch';
    const amountVal = Number(String(groupAction.amountDigits || '').replace(/\D/g, '')) || 0;
    const paidIds = new Set(groupAction.paidMemberIds || []);
    const paidCount = ledger.activeMembers.filter((m) => paidIds.has(m.id)).length;
    const canSubmit =
      amountVal > 0 && (collectMode === 'batch' ? paidCount > 0 : Boolean(groupAction.singleMemberId));

    return `
      <div class="sheet-body sheet-body--cat-picker">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="group-action-title" class="card-title">${escapeHtml(t(lang, isEdit ? 'groupEditCollectTitle' : 'groupCollectTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <form data-form="save-group-collect" style="display:flex;flex-direction:column;gap:12px;">
          ${
            !isEdit
              ? `<div class="cat-filter-seg" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected="${collectMode === 'batch' ? 'true' : 'false'}"
                    class="cat-filter-btn ${collectMode === 'batch' ? 'active' : ''}"
                    data-action="group-collect-mode"
                    data-mode="batch"
                  >${escapeHtml(t(lang, 'groupCollectModeBatch'))}</button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected="${collectMode === 'single' ? 'true' : 'false'}"
                    class="cat-filter-btn ${collectMode === 'single' ? 'active' : ''}"
                    data-action="group-collect-mode"
                    data-mode="single"
                  >${escapeHtml(t(lang, 'groupCollectModeSingle'))}</button>
                </div>`
              : ''
          }

          <div>
            <label class="field-label" for="group-collect-amount-input">${escapeHtml(
              t(lang, collectMode === 'batch' ? 'groupContribAmountPerPerson' : 'amountLabel')
            )}</label>
            ${renderCurrencyInput({
              id: 'group-collect-amount-input',
              name: 'amount',
              value: groupAction.amountDigits || '',
              placeholder: '500.000',
              extraAttrs: 'data-input-action="group-collect-amount"',
              lang,
            })}
          </div>

          <div>
            <label class="field-label" for="group-collect-note-input">${escapeHtml(t(lang, 'noteLabel'))}</label>
            <input
              id="group-collect-note-input"
              class="input"
              name="title"
              data-action="group-collect-title"
              value="${escapeHtml(groupAction.title || '')}"
              placeholder="${escapeHtml(
                t(lang, collectMode === 'batch' ? 'groupContribNotePlaceholder' : 'groupSingleNotePlaceholder')
              )}"
            />
          </div>

          <div>
            <div class="field-label">${escapeHtml(t(lang, 'groupDateLabel'))}</div>
            ${renderDateChips(groupAction.dateKey, lang)}
          </div>

          ${
            collectMode === 'batch'
              ? `<div>
                  <div class="field-label" style="display:flex;justify-content:space-between;">
                    <span>${escapeHtml(t(lang, 'groupPaidToggleLabel'))}</span>
                    <span class="tabular text-muted" data-role="group-collect-preview">${paidCount}/${ledger.activeMemberCount} • ${escapeHtml(formatVnd(paidCount * amountVal, lang))}</span>
                  </div>
                  <div class="group-toggle-list">
                    ${ledger.activeMembers
                      .map((m) => {
                        const isPaid = paidIds.has(m.id);
                        return `
                          <label class="toggle-row group-paid-row">
                            <span class="group-paid-name">${escapeHtml(m.name)}</span>
                            <input
                              type="checkbox"
                              role="switch"
                              class="toggle-switch"
                              data-action="group-collect-toggle-member"
                              data-member-id="${escapeHtml(m.id)}"
                              ${isPaid ? 'checked' : ''}
                            />
                          </label>
                        `;
                      })
                      .join('')}
                  </div>
                </div>`
              : `<div>
                  <div class="field-label">${escapeHtml(t(lang, 'groupMembersSectionLabel'))}</div>
                  <div class="group-member-chips">
                    ${ledger.activeMembers
                      .map(
                        (m) => `<button
                          type="button"
                          class="group-member-chip${groupAction.singleMemberId === m.id ? ' active' : ''}"
                          data-action="group-collect-pick-member"
                          data-member-id="${escapeHtml(m.id)}"
                        >${escapeHtml(m.name)}</button>`
                      )
                      .join('')}
                  </div>
                </div>`
          }

          <button
            type="submit"
            class="btn btn-primary"
            data-role="group-collect-submit"
            ${canSubmit ? '' : 'disabled'}
          >${escapeHtml(
            collectMode === 'batch'
              ? t(lang, 'groupRecordBatchCta', { count: paidCount })
              : t(lang, 'groupSaveContribCta')
          )}</button>
        </form>
      </div>
    `;
  }

  if (groupAction.mode === 'expense-form') {
    const isEdit = Boolean(groupAction.editingEntryId);
    const totalAmount = Number(String(groupAction.totalDigits || '').replace(/\D/g, '')) || 0;
    const splitMode = groupAction.splitMode === 'custom' ? 'custom' : 'equal';
    const selectableMembers = [...ledger.activeMembers];
    for (const mid of groupAction.selectedMemberIds || []) {
      if (!selectableMembers.some((m) => m.id === mid)) {
        const archived = ledger.memberById.get(mid);
        if (archived) selectableMembers.push(archived);
      }
    }
    const selectedSet = new Set(groupAction.selectedMemberIds || []);
    const orderedSelectedIds = selectableMembers.filter((m) => selectedSet.has(m.id)).map((m) => m.id);
    const allSelected =
      ledger.activeMembers.length > 0 && ledger.activeMembers.every((m) => selectedSet.has(m.id));

    const customNums = {};
    for (const [mid, d] of Object.entries(groupAction.customDigits || {})) {
      customNums[mid] = Number(String(d || '').replace(/\D/g, '')) || 0;
    }
    const validation = validateExpenseAllocations({
      totalAmount,
      splitMode,
      selectedMemberIds: orderedSelectedIds,
      customAmounts: customNums,
      personalNotes: groupAction.personalNotes || {},
    });

    const equalShareByMember = new Map(
      splitMode === 'equal' ? validation.allocations.map((a) => [a.memberId, a.amount]) : []
    );

    const statusText =
      validation.status === 'exact'
        ? t(lang, 'splitMatchedExact')
        : validation.status === 'under'
          ? t(lang, 'splitRemainingLabel', { amount: formatVnd(validation.diff, lang) })
          : validation.status === 'over'
            ? t(lang, 'splitOverLabel', { amount: formatVnd(Math.abs(validation.diff), lang) })
            : '';

    return `
      <div class="sheet-body sheet-body--cat-picker">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="group-action-title" class="card-title">${escapeHtml(t(lang, isEdit ? 'groupEditExpenseTitle' : 'groupExpenseTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <form data-form="save-group-expense" style="display:flex;flex-direction:column;gap:12px;">
          <div>
            <label class="field-label" for="group-expense-total-input">${escapeHtml(t(lang, 'amountLabel'))}</label>
            ${renderCurrencyInput({
              id: 'group-expense-total-input',
              name: 'totalAmount',
              value: groupAction.totalDigits || '',
              placeholder: '200.000',
              variant: 'hero',
              extraAttrs: 'data-input-action="group-expense-total"',
              lang,
            })}
          </div>

          <div>
            <label class="field-label" for="group-expense-note-input">${escapeHtml(t(lang, 'noteLabel'))}</label>
            <input
              id="group-expense-note-input"
              class="input"
              name="title"
              data-action="group-expense-title"
              value="${escapeHtml(groupAction.title || '')}"
              placeholder="${escapeHtml(t(lang, 'groupExpenseNotePlaceholder'))}"
            />
          </div>

          <div>
            <div class="field-label">${escapeHtml(t(lang, 'groupDateLabel'))}</div>
            ${renderDateChips(groupAction.dateKey, lang)}
          </div>

          <div>
            <div class="group-participants-head">
              <span class="field-label" style="margin:0;" data-role="group-participants-label">${escapeHtml(t(lang, 'groupParticipantsLabel'))} (${orderedSelectedIds.length}/${ledger.activeMemberCount})</span>
              <button
                type="button"
                class="group-link-btn"
                data-action="group-expense-toggle-all"
              >${escapeHtml(t(lang, allSelected ? 'groupDeselectAll' : 'groupSelectAll'))}</button>
            </div>
            <div class="group-member-chips">
              ${selectableMembers
                .map(
                  (m) => `<button
                    type="button"
                    class="group-member-chip${selectedSet.has(m.id) ? ' active' : ''}"
                    data-action="group-expense-toggle-member"
                    data-member-id="${escapeHtml(m.id)}"
                  >${escapeHtml(m.name)}</button>`
                )
                .join('')}
            </div>
          </div>

          <div class="cat-filter-seg" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected="${splitMode === 'equal' ? 'true' : 'false'}"
              class="cat-filter-btn ${splitMode === 'equal' ? 'active' : ''}"
              data-action="group-expense-split-mode"
              data-mode="equal"
            >${escapeHtml(t(lang, 'groupSplitEqual'))}</button>
            <button
              type="button"
              role="tab"
              aria-selected="${splitMode === 'custom' ? 'true' : 'false'}"
              class="cat-filter-btn ${splitMode === 'custom' ? 'active' : ''}"
              data-action="group-expense-split-mode"
              data-mode="custom"
            >${escapeHtml(t(lang, 'groupSplitCustom'))}</button>
          </div>

          ${
            splitMode === 'equal'
              ? `<div class="group-equal-box">
                  <div class="group-equal-preview tabular" data-role="group-equal-preview">
                    ${
                      orderedSelectedIds.length > 0 && totalAmount > 0
                        ? orderedSelectedIds
                            .map((mid) => {
                              const mName = ledger.memberById.get(mid)?.name || '';
                              return `<span class="group-equal-pill">${escapeHtml(mName)}: ${escapeHtml(formatVnd(equalShareByMember.get(mid) || 0, lang))}</span>`;
                            })
                            .join('')
                        : `<span class="text-muted">${escapeHtml(t(lang, 'groupParticipantsLabel'))}</span>`
                    }
                  </div>
                  ${
                    orderedSelectedIds.length > 0
                      ? `<button
                          type="button"
                          class="group-notes-toggle"
                          data-action="group-expense-toggle-notes"
                        >
                          <span>${escapeHtml(t(lang, 'groupExpandPersonalNotes'))}</span>
                          ${icon(groupAction.showEqualNotes ? 'chevronUp' : 'chevronDown', 14)}
                        </button>
                        ${
                          groupAction.showEqualNotes
                            ? `<div class="group-equal-notes-list">
                                ${orderedSelectedIds
                                  .map((mid) => {
                                    const mName = ledger.memberById.get(mid)?.name || '';
                                    return `
                                      <div class="group-equal-note-row">
                                        <span class="group-equal-note-name truncate">${escapeHtml(mName)}</span>
                                        <input
                                          type="text"
                                          class="input group-inline-note-input"
                                          data-action="group-expense-personal-note"
                                          data-member-id="${escapeHtml(mid)}"
                                          value="${escapeHtml(groupAction.personalNotes?.[mid] || '')}"
                                          placeholder="${escapeHtml(t(lang, 'groupPersonalNotePlaceholder'))}"
                                        />
                                      </div>
                                    `;
                                  })
                                  .join('')}
                              </div>`
                            : ''
                        }`
                      : ''
                  }
                </div>`
              : `<div class="group-custom-list">
                  ${orderedSelectedIds
                    .map((mid) => {
                      const mName = ledger.memberById.get(mid)?.name || '';
                      return `
                        <div class="group-custom-row" data-member-row="${escapeHtml(mid)}">
                          <div class="group-custom-row-top">
                            <span class="group-custom-name truncate">${escapeHtml(mName)}</span>
                            ${renderCurrencyInput({
                              name: `custom_${mid}`,
                              value: groupAction.customDigits?.[mid] || '',
                              placeholder: '0',
                              variant: 'compact',
                              extraAttrs: `data-input-action="group-expense-custom-amt" data-member-id="${escapeHtml(mid)}"`,
                              ariaLabel: mName,
                              lang,
                            })}
                          </div>
                          <input
                            type="text"
                            class="input group-inline-note-input"
                            data-action="group-expense-personal-note"
                            data-member-id="${escapeHtml(mid)}"
                            value="${escapeHtml(groupAction.personalNotes?.[mid] || '')}"
                            placeholder="${escapeHtml(t(lang, 'groupPersonalNotePlaceholder'))}"
                          />
                        </div>
                      `;
                    })
                    .join('')}

                  <div class="group-validation-bar is-${validation.status}" data-role="group-expense-validation">
                    <span class="tabular" data-role="group-validation-text">${escapeHtml(statusText)}</span>
                    ${
                      validation.allocSum > 0 && validation.status !== 'exact'
                        ? `<button
                            type="button"
                            class="group-sync-total-btn tabular"
                            data-action="group-expense-sync-total"
                            data-sum="${validation.allocSum}"
                          >${escapeHtml(t(lang, 'groupSyncTotalBtn', { amount: formatVnd(validation.allocSum, lang) }))}</button>`
                        : ''
                    }
                  </div>
                </div>`
          }

          <button
            type="submit"
            class="btn btn-primary"
            data-role="group-expense-submit"
            ${validation.valid ? '' : 'disabled'}
          >${escapeHtml(t(lang, 'groupSaveExpenseCta'))}</button>
        </form>
      </div>
    `;
  }

  if (groupAction.mode === 'entry-detail') {
    const entry = (snapshot.groupEntries || []).find((e) => e.id === groupAction.entryId);
    if (!entry) return '';
    const isContrib = entry.kind === 'contribution';
    const memberName = isContrib ? ledger.memberById.get(entry.memberId)?.name || '' : '';
    const dk = toDateKey(entry.occurredAt);
    const amtCls = isContrib ? 'text-income' : 'text-expense';
    const amtSign = hideBalances ? '' : isContrib ? '+' : '-';

    return `
      <div class="sheet-body sheet-body--cat-picker">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="group-action-title" class="card-title">${escapeHtml(t(lang, 'groupEntryDetailTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <div class="group-entry-detail-hero">
          <div class="group-entry-detail-amt tabular ${amtCls}">
            ${amtSign}${formatVndPrivacyHtml(entry.amount, lang, hideBalances)}
          </div>
          <div class="group-entry-detail-title">${escapeHtml(entry.title)}</div>
          <div class="group-entry-detail-meta">
            <span>${escapeHtml(formatDateHeadingShort(dk, lang))}</span>
            ${
              !isContrib
                ? `<span>•</span><span>${escapeHtml(
                    t(lang, entry.splitMode === 'custom' ? 'groupSplitCustomTag' : 'groupSplitEqualTag')
                  )}</span>`
                : `<span>•</span><span>${escapeHtml(memberName)}</span>`
            }
          </div>
        </div>

        ${
          !isContrib
            ? `<div class="wd-tx-card">
                ${(entry.allocations || [])
                  .map((alloc) => {
                    const mName = ledger.memberById.get(alloc.memberId)?.name || '';
                    return `
                      <div class="group-alloc-detail-row">
                        <div class="group-alloc-detail-main">
                          <span class="group-alloc-name">${escapeHtml(mName)}</span>
                          ${alloc.personalNote ? `<span class="group-alloc-note">${escapeHtml(alloc.personalNote)}</span>` : ''}
                        </div>
                        <span class="tabular text-expense" style="font-weight:600;font-size:0.875rem;">
                          ${hideBalances ? '' : '-'}${formatVndPrivacyHtml(alloc.amount, lang, hideBalances)}
                        </span>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
            : ''
        }

        <div class="group-sheet-footer">
          <button
            type="button"
            class="btn btn-danger-soft"
            data-action="delete-group-entry"
            data-entry-id="${escapeHtml(entry.id)}"
          >${escapeHtml(t(lang, 'deleteShortBtn'))}</button>
          <button
            type="button"
            class="btn btn-primary"
            style="flex:1;"
            data-action="edit-group-entry"
            data-entry-id="${escapeHtml(entry.id)}"
          >${escapeHtml(t(lang, 'editBtn'))}</button>
        </div>
      </div>
    `;
  }

  if (groupAction.mode === 'member-detail') {
    const rec = ledger.memberLedgers.find((m) => m.member.id === groupAction.memberId);
    if (!rec) return '';
    const balCls = rec.balance > 0 ? 'text-income' : rec.balance < 0 ? 'text-expense' : '';
    const balSign = hideBalances ? '' : rec.balance > 0 ? '+' : rec.balance < 0 ? '-' : '';

    return `
      <div class="sheet-body sheet-body--cat-picker">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main" style="display:flex;align-items:center;gap:10px;">
            <span class="group-avatar${rec.balance < 0 ? ' is-negative' : ''}">${escapeHtml(getMemberInitials(rec.member.name))}</span>
            <h2 id="group-action-title" class="card-title truncate">${escapeHtml(rec.member.name)}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <div class="wd-cashflow-grid">
          <div class="wd-cf-col">
            <span class="wd-cf-label">${escapeHtml(t(lang, 'groupMemberContributed'))}</span>
            <span class="wd-cf-val tabular text-income">${hideBalances ? '' : '+'}${formatVndPrivacyHtml(rec.contributed, lang, hideBalances)}</span>
          </div>
          <div class="wd-cf-col">
            <span class="wd-cf-label">${escapeHtml(t(lang, 'groupMemberSpent'))}</span>
            <span class="wd-cf-val tabular text-expense">${hideBalances ? '' : '-'}${formatVndPrivacyHtml(rec.spent, lang, hideBalances)}</span>
          </div>
          <div class="wd-cf-col">
            <span class="wd-cf-label">${escapeHtml(t(lang, 'groupMemberBalance'))}</span>
            <span class="wd-cf-val tabular ${balCls}">${balSign}${formatVndPrivacyHtml(Math.abs(rec.balance), lang, hideBalances)}</span>
          </div>
        </div>

        ${
          rec.history.length === 0
            ? `<div class="calm-empty-state" style="padding:24px 16px;">
                <p class="calm-empty-title">${escapeHtml(t(lang, 'groupMemberEmpty'))}</p>
              </div>`
            : `<div class="wd-tx-card">
                ${rec.history
                  .map((item) => {
                    const isContrib = item.kind === 'contribution';
                    const displayTitle = item.personalNote
                      ? `${item.title} — ${item.personalNote}`
                      : item.title || (isContrib ? t(lang, 'groupAddContribBtn') : t(lang, 'groupAddExpenseBtn'));
                    const dk = toDateKey(item.occurredAt);
                    return `
                      <button
                        type="button"
                        class="day-tx-row"
                        data-action="open-group-entry-detail"
                        data-entry-id="${escapeHtml(item.entryId)}"
                      >
                        <span class="cat-badge-icon group-entry-icon ${isContrib ? 'is-income' : 'is-expense'}">
                          ${icon(isContrib ? 'arrowDownLeft' : 'receipt', 15)}
                        </span>
                        <span class="tx-main">
                          <span class="tx-title">${escapeHtml(displayTitle)}</span>
                          <span class="tx-meta">${escapeHtml(formatDateHeadingShort(dk, lang))}</span>
                        </span>
                        <span class="day-tx-amount tabular ${isContrib ? 'is-income' : ''}">
                          ${hideBalances ? '' : isContrib ? '+' : '-'}${formatVndPrivacyHtml(item.amount, lang, hideBalances)}
                        </span>
                      </button>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </div>
    `;
  }

  return '';
}
