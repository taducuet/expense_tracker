import { formatVnd } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { toDateKey } from '../lib/ledger/balances.js';
import { deduplicatePendingRecords } from '../lib/parsers/bank-notifications.js';
import {
  cleanBankMemo,
  getQuickNoteTags,
  normalizeVietnamese,
  smartCategorize,
} from '../utils/smartCategorizer.js';
import { escapeHtml, formatDateHeading, formatTimeShort } from './dom.js';
import { renderCategoryIcon, renderWalletIcon } from './entity-icons.js';
import { icon } from './icons.js';

export function renderReviewCatChipInner({
  lang,
  activeMode,
  selectedCat,
  selectedTargetWallet,
  isAutoMatched,
}) {
  if (activeMode === 'transfer') {
    const label = selectedTargetWallet ? selectedTargetWallet.name : t(lang, 'toWallet');
    return `
      ${renderWalletIcon(selectedTargetWallet || { type: 'bank' }, 18)}
      <span class="review-chip-label">${escapeHtml(label)}</span>
      ${icon('chevronDown', 12)}
    `;
  }

  const label = selectedCat
    ? lang === 'vi'
      ? selectedCat.nameVi
      : selectedCat.nameEn
    : t(lang, 'categoryLabel');

  return `
    ${renderCategoryIcon(selectedCat, 18)}
    <span class="review-chip-label">${escapeHtml(label)}</span>
    ${
      isAutoMatched
        ? `<span class="review-auto-badge">${icon('sparkles', 10)}<span>${escapeHtml(t(lang, 'reviewAutoBadge'))}</span></span>`
        : ''
    }
    ${icon('chevronDown', 12)}
  `;
}

export function renderReviewView(state) {
  const {
    snapshot,
    reviewTab = 'pending',
    expandedRawIds = new Set(),
    reviewDrafts = {},
    inlineCashText = '',
    inlineCashError = '',
    androidStatus,
  } = state;
  const lang = snapshot.settings.language || 'vi';
  const activeWallets = snapshot.wallets.filter((w) => !w.isArchived);
  const walletMap = new Map(snapshot.wallets.map((w) => [w.id, w]));
  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));

  const pendingAll = deduplicatePendingRecords(snapshot.notificationRecords);
  const approvedAll = snapshot.notificationRecords.filter((r) => r.status === 'approved');
  const ignoredAll = snapshot.notificationRecords.filter((r) => r.status === 'ignored');

  const activeList =
    reviewTab === 'approved' ? approvedAll : reviewTab === 'ignored' ? ignoredAll : pendingAll;

  const todayKey = toDateKey(new Date().toISOString());
  const byDate = new Map();
  for (const rec of activeList) {
    const dk = toDateKey(rec.occurredAt);
    if (!byDate.has(dk)) byDate.set(dk, []);
    byDate.get(dk).push(rec);
  }

  return `
    ${
      androidStatus?.isAndroid && !androidStatus.notificationAccessGranted
        ? `
      <div class="alert-banner" data-role="android-permission-banner" role="status">
        <div style="display:flex;align-items:center;gap:12px;min-width:0;flex:1;">
          <div class="tx-icon" style="background:var(--badge-warning-solid-bg);color:var(--badge-warning-solid-fg);">${icon('bell', 20)}</div>
          <div style="min-width:0;">
            <div style="font-weight:700;font-size:0.9375rem;">${escapeHtml(t(lang, 'androidNotifAccessBannerTitle'))}</div>
            <div class="text-secondary" style="font-size:0.8125rem;">${escapeHtml(t(lang, 'androidNotifAccessBannerSub'))}</div>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm" data-action="android-open-notif-access">${escapeHtml(t(lang, 'androidOpenNotifAccessBtn'))}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="android-open-app-details">${escapeHtml(t(lang, 'androidRestrictedSettingsBtn'))}</button>
        </div>
      </div>`
        : ''
    }

    <section class="card">
      <div class="card-header" style="margin-bottom:6px;">
        <div class="card-header-main">
          <h1 class="card-title">${escapeHtml(t(lang, 'dailyReviewTitle'))}</h1>
        </div>
        <span class="badge badge-muted tabular">${icon('bell', 13)} ${escapeHtml(t(lang, 'reminderScheduledAt', { time: snapshot.settings.dailyReminderTime || '21:00' }))}</span>
      </div>
      <p class="text-muted" style="margin:0 0 10px;font-size:0.75rem;">${escapeHtml(t(lang, 'dailyReviewSubtitle'))}</p>

      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        ${
          pendingAll.length > 0
            ? `<button type="button" class="btn btn-income btn-sm" data-action="approve-all-pending">
                ${icon('check', 15)}
                <span class="tabular">${escapeHtml(t(lang, 'approveAll', { count: pendingAll.length }))}</span>
              </button>`
            : ''
        }
        <button type="button" class="btn ${pendingAll.length > 0 ? 'btn-ghost' : 'btn-tinted'} btn-sm" data-action="open-paste-modal">
          ${icon('clipboard', 15)}
          <span>${escapeHtml(t(lang, 'pasteBankMsg'))}</span>
        </button>
      </div>

      <div class="segmented" style="margin-top:10px;" role="tablist" aria-label="${escapeHtml(t(lang, 'dailyReviewTitle'))}">
        <button type="button" role="tab" aria-selected="${reviewTab === 'pending' ? 'true' : 'false'}" class="${reviewTab === 'pending' ? 'active' : ''}" data-action="set-review-tab" data-tab="pending">
          <span class="tabular">${escapeHtml(t(lang, 'tabPending', { count: pendingAll.length }))}</span>
        </button>
        <button type="button" role="tab" aria-selected="${reviewTab === 'approved' ? 'true' : 'false'}" class="${reviewTab === 'approved' ? 'active' : ''}" data-action="set-review-tab" data-tab="approved">
          <span class="tabular">${escapeHtml(t(lang, 'tabApproved', { count: approvedAll.length }))}</span>
        </button>
        <button type="button" role="tab" aria-selected="${reviewTab === 'ignored' ? 'true' : 'false'}" class="${reviewTab === 'ignored' ? 'active' : ''}" data-action="set-review-tab" data-tab="ignored">
          <span class="tabular">${escapeHtml(t(lang, 'tabIgnored', { count: ignoredAll.length }))}</span>
        </button>
      </div>
    </section>

    <section class="card">
      <div class="card-header" style="margin-bottom:4px;">
        <div class="card-header-main">
          <h2 class="card-title">${escapeHtml(t(lang, 'dailyCashPromptTitle'))}</h2>
        </div>
      </div>
      <div class="text-muted" style="font-size:0.75rem;margin:0 0 8px;">${escapeHtml(t(lang, 'dailyCashPromptSub'))}</div>
      ${
        activeWallets.length === 0
          ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <span class="text-secondary" style="font-size:0.8125rem;">${escapeHtml(t(lang, 'needWalletForQuickAdd'))}</span>
              <button type="button" class="btn btn-primary btn-sm" data-action="go-create-wallet">${icon('plus', 15)} ${escapeHtml(t(lang, 'createFirstWalletBtn'))}</button>
            </div>`
          : `<form data-form="inline-cash-add" style="display:flex;flex-direction:column;gap:8px;">
              <label class="sr-only" for="inline-cash-input">${escapeHtml(t(lang, 'smartInputLabel'))}</label>
              <input
                id="inline-cash-input"
                class="input"
                name="smartText"
                data-action="inline-cash-input"
                value="${escapeHtml(inlineCashText)}"
                placeholder="${escapeHtml(t(lang, 'smartTextPlaceholder'))}"
              />
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button type="submit" class="btn btn-primary btn-sm">${icon('plus', 15)} ${escapeHtml(t(lang, 'saveTransaction'))}</button>
                <button type="button" class="btn btn-ghost btn-sm" data-action="open-quick-add">${escapeHtml(t(lang, 'tabCalculator'))}</button>
              </div>
              ${inlineCashError ? `<p class="field-error" role="alert">${escapeHtml(inlineCashError)}</p>` : ''}
            </form>`
      }
    </section>

    ${
      activeList.length === 0
        ? `
      <div class="card" style="text-align:center;padding:24px 16px;">
        <div style="display:inline-grid;place-items:center;width:44px;height:44px;border-radius:14px;background:var(--accent-income-soft);color:var(--ink-income);margin-bottom:8px;">
          ${icon('check', 22)}
        </div>
        <div style="font-weight:700;font-size:0.9375rem;">${escapeHtml(t(lang, 'emptyPendingTitle'))}</div>
        <div class="text-muted" style="font-size:0.75rem;max-width:460px;margin:4px auto 12px;">${escapeHtml(t(lang, 'emptyPendingSub'))}</div>
        <button type="button" class="btn btn-tinted btn-sm" data-action="open-paste-modal">
          ${icon('clipboard', 15)}
          <span>${escapeHtml(t(lang, 'pasteBankMsg'))}</span>
        </button>
      </div>`
        : Array.from(byDate.entries())
            .map(([dateKey, items]) => {
              const isRollover = reviewTab === 'pending' && dateKey < todayKey;
              return `
                <section class="review-date-section">
                  <div class="review-date-header">
                    <div style="display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;">
                      <h2 class="card-title">${escapeHtml(formatDateHeading(dateKey, lang))}</h2>
                      ${isRollover ? `<span class="badge badge-warning">${escapeHtml(t(lang, 'rolloverBadge'))}</span>` : ''}
                    </div>
                    <span class="badge badge-muted tabular">${items.length}</span>
                  </div>

                  <div class="review-card-list">
                    ${items
                      .map((rec) => {
                        const wallet = walletMap.get(rec.walletId);
                        const targetWallet = rec.suggestedTargetWalletId ? walletMap.get(rec.suggestedTargetWalletId) : null;
                        const pairedRec = rec.pairedRecordId
                          ? snapshot.notificationRecords.find((r) => r.id === rec.pairedRecordId)
                          : null;
                        const pairedWallet = pairedRec ? walletMap.get(pairedRec.walletId) : null;

                        const txType = rec.direction === 'in' ? 'income' : 'expense';
                        const compatibleCats = snapshot.categories.filter((c) => c.type === txType);
                        const otherWallets = snapshot.wallets.filter((w) => w.id !== rec.walletId && !w.isArchived);
                        const isRawOpen = expandedRawIds.has(rec.id);

                        const draft = reviewDrafts[rec.id] || {};
                        const activeMode = draft.mode || (rec.isSuggestedTransfer ? 'transfer' : 'category');
                        const noteValue = draft.note ?? '';
                        const rawSourceText = rec.cleanNote || rec.rawNote || rec.rawBody || '';
                        const cleanedMemo = cleanBankMemo(rawSourceText) || rec.cleanNote || '';

                        let selectedTarget = draft.targetValue ?? '';
                        let isAutoMatched = false;

                        if (!selectedTarget) {
                          if (activeMode === 'transfer') {
                            selectedTarget =
                              rec.suggestedTargetWalletId && rec.suggestedTargetWalletId !== rec.walletId
                                ? `wallet:${rec.suggestedTargetWalletId}`
                                : otherWallets[0]
                                  ? `wallet:${otherWallets[0].id}`
                                  : '';
                          } else {
                            const smartRes = smartCategorize({
                              note: noteValue,
                              rawText: rawSourceText,
                              type: txType,
                              categories: snapshot.categories,
                              idbRules: snapshot.categoryRules || [],
                            });
                            const defaultCatId =
                              smartRes.matched && smartRes.categoryId
                                ? smartRes.categoryId
                                : rec.suggestedCategoryId &&
                                    compatibleCats.some((c) => c.id === rec.suggestedCategoryId)
                                  ? rec.suggestedCategoryId
                                  : smartRes.categoryId || compatibleCats[0]?.id || '';
                            selectedTarget = defaultCatId ? `cat:${defaultCatId}` : '';
                            isAutoMatched = Boolean(smartRes.matched);
                          }
                        } else if (activeMode === 'category') {
                          isAutoMatched = Boolean(draft.autoMatched && !draft.manualCategoryOverride);
                        }

                        const selectedTargetWallet = selectedTarget.startsWith('wallet:')
                          ? walletMap.get(selectedTarget.slice(7))
                          : null;
                        const selectedCat = selectedTarget.startsWith('cat:')
                          ? catMap.get(selectedTarget.slice(4))
                          : compatibleCats[0] || null;

                        const quickTags =
                          reviewTab === 'pending'
                            ? getQuickNoteTags({
                                type: txType,
                                occurredAt: rec.occurredAt,
                                transactions: snapshot.transactions,
                                lang,
                              })
                            : [];
                        const normNote = normalizeVietnamese(noteValue);

                        const modeLabel =
                          activeMode === 'transfer'
                            ? t(lang, 'typeTransfer')
                            : rec.direction === 'in'
                              ? t(lang, 'typeIncome')
                              : t(lang, 'typeExpense');

                        return `
                          <article class="review-card" data-record-id="${escapeHtml(rec.id)}">
                            <div class="review-card-header">
                              <div class="review-card-lead">
                                ${renderWalletIcon(wallet || { slug: rec.provider, name: rec.provider, type: 'bank' }, 32)}
                                <div class="review-card-title-row">
                                  <strong class="review-bank-name">${escapeHtml(wallet?.name || rec.provider.toUpperCase())}</strong>
                                  <span class="review-time-dot">•</span>
                                  <span class="review-time-text tabular">${escapeHtml(formatTimeShort(rec.occurredAt))}</span>
                                </div>
                              </div>
                              <div class="review-card-amount-col">
                                <div class="review-amount-val tabular ${rec.direction === 'in' ? 'text-income' : 'text-expense'}">
                                  ${rec.direction === 'in' ? '+' : '-'}${escapeHtml(formatVnd(rec.amount, lang))}
                                </div>
                                ${
                                  rec.balanceAfter !== null && rec.balanceAfter !== undefined
                                    ? `<div class="review-balance-sub tabular">${escapeHtml(t(lang, 'reviewBalanceShort', { amount: formatVnd(rec.balanceAfter, lang) }))}</div>`
                                    : ''
                                }
                              </div>
                            </div>

                            <div class="review-memo-row">
                              <div class="review-memo-text">${escapeHtml(cleanedMemo || t(lang, 'reviewBankRawLabel'))}</div>
                              <button
                                type="button"
                                class="review-detail-toggle"
                                data-action="toggle-raw"
                                data-record-id="${escapeHtml(rec.id)}"
                                aria-expanded="${isRawOpen ? 'true' : 'false'}"
                              >
                                <span>${escapeHtml(isRawOpen ? t(lang, 'reviewDetailHide') : t(lang, 'reviewDetailToggle'))}</span>
                                ${icon(isRawOpen ? 'chevronUp' : 'chevronDown', 12)}
                              </button>
                            </div>

                            ${
                              isRawOpen
                                ? `<div class="review-raw-box">${rec.accountMask ? `<span class="tabular" style="opacity:0.75;">TK ${escapeHtml(rec.accountMask)} • </span>` : ''}${escapeHtml(rec.rawBody)}</div>`
                                : ''
                            }

                            ${
                              rec.isSuggestedTransfer && targetWallet
                                ? `<div class="badge badge-transfer" style="align-self:flex-start;">
                                    ${icon('arrows', 12)}
                                    <span>${
                                      rec.direction === 'out'
                                        ? `${escapeHtml(wallet?.name || '')} → ${escapeHtml(targetWallet.name)}`
                                        : `${escapeHtml(targetWallet.name)} → ${escapeHtml(wallet?.name || '')}`
                                    }${pairedWallet ? ` • ${escapeHtml(pairedWallet.name)}` : ''}</span>
                                  </div>`
                                : ''
                            }

                            ${
                              reviewTab === 'pending'
                                ? `
                                  <input
                                    id="rev-note-${escapeHtml(rec.id)}"
                                    type="text"
                                    class="input review-note-input"
                                    data-field="note"
                                    data-record-id="${escapeHtml(rec.id)}"
                                    enterkeyhint="done"
                                    autocomplete="off"
                                    value="${escapeHtml(noteValue)}"
                                    placeholder="${escapeHtml(t(lang, 'reviewNotePlaceholder'))}"
                                    aria-label="${escapeHtml(t(lang, 'noteLabel'))}"
                                  />

                                  ${
                                    quickTags.length > 0
                                      ? `<div class="review-quick-tags no-scrollbar" role="group" aria-label="${escapeHtml(t(lang, 'noteLabel'))}">
                                          ${quickTags
                                            .map((tag) => {
                                              const isActiveTag = Boolean(normNote && normNote === normalizeVietnamese(tag));
                                              return `<button
                                                type="button"
                                                class="review-quick-tag ${isActiveTag ? 'active' : ''}"
                                                data-action="apply-review-tag"
                                                data-record-id="${escapeHtml(rec.id)}"
                                                data-tag="${escapeHtml(tag)}"
                                              >${escapeHtml(tag)}</button>`;
                                            })
                                            .join('')}
                                        </div>`
                                      : ''
                                  }

                                  <div class="review-controls-bar">
                                    <div class="review-picker-group">
                                      <button
                                        type="button"
                                        class="review-chip-btn"
                                        data-action="open-review-mode-picker"
                                        data-record-id="${escapeHtml(rec.id)}"
                                        aria-haspopup="dialog"
                                      >
                                        <span>${escapeHtml(modeLabel)}</span>
                                        ${icon('chevronDown', 12)}
                                      </button>
                                      <button
                                        type="button"
                                        class="review-chip-btn review-chip-btn--cat"
                                        data-action="open-review-target-picker"
                                        data-record-id="${escapeHtml(rec.id)}"
                                        data-role="review-cat-chip"
                                        data-auto="${isAutoMatched ? 'true' : 'false'}"
                                        aria-haspopup="dialog"
                                      >
                                        ${renderReviewCatChipInner({
                                          lang,
                                          activeMode,
                                          selectedCat,
                                          selectedTargetWallet,
                                          isAutoMatched,
                                        })}
                                      </button>
                                    </div>

                                    <div class="review-action-group">
                                      <button
                                        type="button"
                                        class="review-btn-ignore"
                                        data-action="ignore-record"
                                        data-record-id="${escapeHtml(rec.id)}"
                                      >
                                        ${icon('x', 13)}
                                        <span>${escapeHtml(t(lang, 'reviewIgnoreShort'))}</span>
                                      </button>
                                      <button
                                        type="button"
                                        class="review-btn-approve"
                                        data-action="approve-record"
                                        data-record-id="${escapeHtml(rec.id)}"
                                      >
                                        ${icon('check', 13)}
                                        <span>${escapeHtml(t(lang, 'reviewApproveShort'))}</span>
                                      </button>
                                    </div>
                                  </div>
                                `
                                : `<div style="display:flex;justify-content:flex-end;">
                                    <span class="badge ${rec.status === 'approved' ? 'badge-income' : 'badge-muted'}">${escapeHtml(rec.status.toUpperCase())}</span>
                                  </div>`
                            }
                          </article>
                        `;
                      })
                      .join('')}
                  </div>
                </section>
              `;
            })
            .join('')
    }
  `;
}

export function renderReviewPickerSheet(state) {
  const { snapshot, reviewPicker, reviewDrafts = {} } = state;
  if (!snapshot || !reviewPicker || !reviewPicker.recordId) return '';

  const lang = snapshot.settings.language || 'vi';
  const rec = snapshot.notificationRecords.find((r) => r.id === reviewPicker.recordId);
  if (!rec) return '';

  const txType = rec.direction === 'in' ? 'income' : 'expense';
  const draft = reviewDrafts[rec.id] || {};
  const activeMode = draft.mode || (rec.isSuggestedTransfer ? 'transfer' : 'category');
  const otherWallets = snapshot.wallets.filter((w) => w.id !== rec.walletId && !w.isArchived);
  const compatibleCats = snapshot.categories.filter((c) => c.type === txType);
  const currentTarget =
    draft.targetValue ||
    (activeMode === 'transfer'
      ? `wallet:${rec.suggestedTargetWalletId || otherWallets[0]?.id || ''}`
      : `cat:${rec.suggestedCategoryId || compatibleCats[0]?.id || ''}`);

  if (reviewPicker.kind === 'mode') {
    const categoryModeLabel = rec.direction === 'in' ? t(lang, 'typeIncome') : t(lang, 'typeExpense');
    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'reviewPickModeTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          <button
            type="button"
            class="review-picker-option ${activeMode === 'category' ? 'active' : ''}"
            data-action="pick-review-mode"
            data-record-id="${escapeHtml(rec.id)}"
            data-mode="category"
          >
            <span>${escapeHtml(categoryModeLabel)}</span>
            ${activeMode === 'category' ? icon('check', 16) : ''}
          </button>
          ${
            otherWallets.length > 0
              ? `<button
                  type="button"
                  class="review-picker-option ${activeMode === 'transfer' ? 'active' : ''}"
                  data-action="pick-review-mode"
                  data-record-id="${escapeHtml(rec.id)}"
                  data-mode="transfer"
                >
                  <span>${escapeHtml(t(lang, 'typeTransfer'))}</span>
                  ${activeMode === 'transfer' ? icon('check', 16) : ''}
                </button>`
              : ''
          }
        </div>
      </div>
    `;
  }

  if (activeMode === 'transfer') {
    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main">
            <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'reviewPickWalletTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${otherWallets
            .map((w) => {
              const val = `wallet:${w.id}`;
              const isActive = currentTarget === val;
              return `
                <button
                  type="button"
                  class="review-picker-option ${isActive ? 'active' : ''}"
                  data-action="pick-review-target"
                  data-record-id="${escapeHtml(rec.id)}"
                  data-target="${escapeHtml(val)}"
                >
                  <span style="display:flex;align-items:center;gap:10px;min-width:0;">
                    ${renderWalletIcon(w, 24)}
                    <span class="truncate">${escapeHtml(w.name)}</span>
                  </span>
                  ${isActive ? icon('check', 16) : ''}
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  return `
    <div class="sheet-body">
      <div class="sheet-drag-handle" aria-hidden="true"></div>
      <div class="card-header" style="margin-bottom:0;">
        <div class="card-header-main">
          <h2 id="wallet-sheet-title" class="card-title">${escapeHtml(t(lang, 'reviewPickCategoryTitle'))}</h2>
        </div>
        <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
      </div>
      <div class="cat-tile-grid">
        ${compatibleCats
          .map((c) => {
            const val = `cat:${c.id}`;
            const isActive = currentTarget === val;
            return `
              <button
                type="button"
                class="cat-tile ${isActive ? 'active' : ''}"
                data-action="pick-review-target"
                data-record-id="${escapeHtml(rec.id)}"
                data-target="${escapeHtml(val)}"
              >
                ${renderCategoryIcon(c, 28)}
                <span class="cat-tile-label">${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</span>
              </button>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

export function renderPasteModal(stateOrLang = 'vi') {
  const isState = typeof stateOrLang === 'object' && stateOrLang !== null;
  const lang = isState ? stateOrLang.snapshot?.settings?.language || 'vi' : stateOrLang;
  const pasteDraft = isState ? stateOrLang.pasteDraft || '' : '';
  const pasteError = isState ? stateOrLang.pasteError || '' : '';

  return `
    <div class="sheet-body">
      <div class="sheet-drag-handle" aria-hidden="true"></div>
      <div class="card-header" style="margin-bottom:0;">
        <div class="card-header-main">
          <h2 id="paste-modal-title" class="card-title">${escapeHtml(t(lang, 'pasteModalTitle'))}</h2>
        </div>
        <button type="button" class="icon-btn" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
      </div>
      <p class="text-muted" style="margin:0;font-size:0.8125rem;">${escapeHtml(t(lang, 'pasteModalHint'))}</p>
      <form data-form="paste-messages" style="display:flex;flex-direction:column;gap:12px;">
        <div>
          <label class="field-label" for="paste-messages-input">${escapeHtml(t(lang, 'pasteInputLabel'))}</label>
          <textarea
            id="paste-messages-input"
            class="textarea"
            name="messages"
            data-action="paste-messages-input"
            data-initial-focus
            placeholder="${escapeHtml(t(lang, 'pastePlaceholder'))}"
            required
          >${escapeHtml(pasteDraft)}</textarea>
        </div>
        ${pasteError ? `<p class="field-error" role="alert">${escapeHtml(pasteError)}</p>` : ''}
        <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost" data-action="close-modals">${escapeHtml(t(lang, 'cancel'))}</button>
          <button type="submit" class="btn btn-primary">${escapeHtml(t(lang, 'parseToPending'))}</button>
        </div>
      </form>
    </div>
  `;
}
