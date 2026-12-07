import { formatVnd } from '../lib/format/vnd.js';
import { t } from '../lib/i18n/dictionaries.js';
import { toDateKey } from '../lib/ledger/balances.js';
import { escapeHtml, formatDateHeading, formatTimeShort } from './dom.js';
import { renderCategoryIcon, renderWalletIcon } from './entity-icons.js';
import { icon } from './icons.js';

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

  const pendingAll = snapshot.notificationRecords.filter((r) => r.status === 'pending');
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
      <p class="text-muted" style="margin:0 0 12px;font-size:0.8125rem;">${escapeHtml(t(lang, 'dailyReviewSubtitle'))}</p>

      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        ${
          pendingAll.length > 0
            ? `<button type="button" class="btn btn-income btn-sm" data-action="approve-all-pending">
                ${icon('check', 16)}
                <span class="tabular">${escapeHtml(t(lang, 'approveAll', { count: pendingAll.length }))}</span>
              </button>`
            : ''
        }
        <button type="button" class="btn ${pendingAll.length > 0 ? 'btn-ghost' : 'btn-tinted'} btn-sm" data-action="open-paste-modal">
          ${icon('clipboard', 16)}
          <span>${escapeHtml(t(lang, 'pasteBankMsg'))}</span>
        </button>
      </div>

      <div class="segmented" style="margin-top:12px;" role="tablist" aria-label="${escapeHtml(t(lang, 'dailyReviewTitle'))}">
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
      <div class="text-muted" style="font-size:0.8125rem;margin:0 0 10px;">${escapeHtml(t(lang, 'dailyCashPromptSub'))}</div>
      ${
        activeWallets.length === 0
          ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <span class="text-secondary" style="font-size:0.875rem;">${escapeHtml(t(lang, 'needWalletForQuickAdd'))}</span>
              <button type="button" class="btn btn-primary btn-sm" data-action="go-create-wallet">${icon('plus', 16)} ${escapeHtml(t(lang, 'createFirstWalletBtn'))}</button>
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
                <button type="submit" class="btn btn-primary btn-sm">${icon('plus', 16)} ${escapeHtml(t(lang, 'saveTransaction'))}</button>
                <button type="button" class="btn btn-ghost btn-sm" data-action="open-quick-add">${escapeHtml(t(lang, 'tabCalculator'))}</button>
              </div>
              ${inlineCashError ? `<p class="field-error" role="alert">${escapeHtml(inlineCashError)}</p>` : ''}
            </form>`
      }
    </section>

    ${
      activeList.length === 0
        ? `
      <div class="card" style="text-align:center;padding:28px 16px;">
        <div style="display:inline-grid;place-items:center;width:44px;height:44px;border-radius:14px;background:var(--accent-income-soft);color:var(--ink-income);margin-bottom:10px;">
          ${icon('check', 22)}
        </div>
        <div style="font-weight:700;font-size:0.9375rem;">${escapeHtml(t(lang, 'emptyPendingTitle'))}</div>
        <div class="text-muted" style="font-size:0.8125rem;max-width:460px;margin:6px auto 14px;">${escapeHtml(t(lang, 'emptyPendingSub'))}</div>
        <button type="button" class="btn btn-tinted btn-sm" data-action="open-paste-modal">
          ${icon('clipboard', 16)}
          <span>${escapeHtml(t(lang, 'pasteBankMsg'))}</span>
        </button>
      </div>`
        : Array.from(byDate.entries())
            .map(([dateKey, items]) => {
              const isRollover = reviewTab === 'pending' && dateKey < todayKey;
              return `
                <section class="card">
                  <div class="card-header">
                    <div class="card-header-main" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                      <h2 class="card-title">${escapeHtml(formatDateHeading(dateKey, lang))}</h2>
                      ${isRollover ? `<span class="badge badge-warning">${escapeHtml(t(lang, 'rolloverBadge'))}</span>` : ''}
                    </div>
                    <span class="badge badge-muted tabular">${items.length}</span>
                  </div>

                  <div style="display:flex;flex-direction:column;gap:12px;">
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

                        const draft = reviewDrafts[rec.id];
                        const activeMode = draft?.mode || (rec.isSuggestedTransfer ? 'transfer' : 'category');
                        const defaultTarget =
                          activeMode === 'transfer'
                            ? rec.suggestedTargetWalletId && rec.suggestedTargetWalletId !== rec.walletId
                              ? `wallet:${rec.suggestedTargetWalletId}`
                              : otherWallets[0]
                                ? `wallet:${otherWallets[0].id}`
                                : ''
                            : rec.suggestedCategoryId
                              ? `cat:${rec.suggestedCategoryId}`
                              : compatibleCats[0]
                                ? `cat:${compatibleCats[0].id}`
                                : '';
                        const selectedTarget = draft?.targetValue ?? defaultTarget;
                        const noteValue = draft?.note ?? rec.cleanNote ?? '';
                        const selectedTargetWallet = selectedTarget.startsWith('wallet:')
                          ? walletMap.get(selectedTarget.slice(7))
                          : null;
                        const selectedCat = selectedTarget.startsWith('cat:')
                          ? catMap.get(selectedTarget.slice(4))
                          : null;

                        return `
                          <article class="tx-row" style="flex-direction:column;align-items:stretch;gap:10px;" data-record-id="${escapeHtml(rec.id)}">
                            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;min-width:0;">
                              <div style="display:flex;align-items:flex-start;gap:10px;min-width:0;flex:1;">
                                ${renderWalletIcon(wallet || { slug: rec.provider, name: rec.provider, type: 'bank' }, 36)}
                                <div style="min-width:0;flex:1;">
                                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                    <strong style="font-size:0.875rem;">${escapeHtml(wallet?.name || rec.provider.toUpperCase())}</strong>
                                    ${rec.accountMask ? `<span class="text-muted tabular" style="font-family:var(--font-mono);font-size:0.6875rem;">${escapeHtml(rec.accountMask)}</span>` : ''}
                                    <span class="text-muted tabular" style="font-size:0.75rem;">${escapeHtml(formatTimeShort(rec.occurredAt))}</span>
                                  </div>
                                  <div style="font-size:0.8125rem;margin-top:2px;overflow-wrap:anywhere;">${escapeHtml(rec.cleanNote || rec.rawNote)}</div>
                                </div>
                              </div>
                              <div style="text-align:right;flex-shrink:0;">
                                <div class="tabular ${rec.direction === 'in' ? 'text-income' : 'text-expense'}" style="font-size:1rem;font-weight:800;">
                                  ${rec.direction === 'in' ? '+' : '-'}${escapeHtml(formatVnd(rec.amount, lang))}
                                </div>
                                ${
                                  rec.balanceAfter !== null && rec.balanceAfter !== undefined
                                    ? `<div class="text-muted tabular" style="font-size:0.6875rem;">${escapeHtml(t(lang, 'reportedBalanceAfter', { amount: formatVnd(rec.balanceAfter, lang) }))}</div>`
                                    : ''
                                }
                              </div>
                            </div>

                            ${
                              rec.isSuggestedTransfer && targetWallet
                                ? `<div class="badge badge-transfer" style="align-self:flex-start;">
                                    ${icon('arrows', 13)}
                                    <span>${escapeHtml(t(lang, 'transferSuggestion'))}: ${
                                      rec.direction === 'out'
                                        ? `${escapeHtml(wallet?.name || '')} → ${escapeHtml(targetWallet.name)}`
                                        : `${escapeHtml(targetWallet.name)} → ${escapeHtml(wallet?.name || '')}`
                                    }</span>
                                    ${pairedWallet ? `<span>• ${escapeHtml(t(lang, 'pairedWith', { wallet: pairedWallet.name }))}</span>` : ''}
                                  </div>`
                                : ''
                            }

                            ${
                              reviewTab === 'pending'
                                ? `<div class="review-fields-grid">
                                    <input id="rev-note-${escapeHtml(rec.id)}" class="input" data-field="note" value="${escapeHtml(noteValue)}" aria-label="${escapeHtml(t(lang, 'noteLabel'))}" />
                                    <select id="rev-mode-${escapeHtml(rec.id)}" class="select" data-field="mode" aria-label="${escapeHtml(t(lang, 'entryTypeLabel'))}">
                                      <option value="category" ${activeMode === 'category' ? 'selected' : ''}>${rec.direction === 'in' ? escapeHtml(t(lang, 'typeIncome')) : escapeHtml(t(lang, 'typeExpense'))}</option>
                                      <option value="transfer" ${activeMode === 'transfer' ? 'selected' : ''}>${escapeHtml(t(lang, 'typeTransfer'))}</option>
                                    </select>
                                    <div style="display:flex;align-items:center;gap:8px;min-width:0;">
                                      ${
                                        activeMode === 'transfer'
                                          ? renderWalletIcon(selectedTargetWallet || { type: 'bank' }, 32)
                                          : renderCategoryIcon(selectedCat, 32)
                                      }
                                      <select id="rev-target-${escapeHtml(rec.id)}" class="select" style="flex:1;min-width:0;" data-field="categoryOrTarget" aria-label="${escapeHtml(activeMode === 'transfer' ? t(lang, 'toWallet') : t(lang, 'categoryLabel'))}">
                                        ${
                                          activeMode === 'transfer'
                                            ? otherWallets
                                                .map(
                                                  (w) => `<option value="wallet:${escapeHtml(w.id)}" ${selectedTarget === `wallet:${w.id}` ? 'selected' : ''}>→ ${escapeHtml(w.name)}</option>`
                                                )
                                                .join('')
                                            : compatibleCats
                                                .map(
                                                  (c) => `<option value="cat:${escapeHtml(c.id)}" ${selectedTarget === `cat:${c.id}` ? 'selected' : ''}>${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</option>`
                                                )
                                                .join('')
                                        }
                                      </select>
                                    </div>
                                  </div>`
                                : ''
                            }

                            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                              <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-raw" data-record-id="${escapeHtml(rec.id)}">
                                ${escapeHtml(isRawOpen ? t(lang, 'hideRawMessage') : t(lang, 'viewRawMessage'))}
                              </button>
                              ${
                                reviewTab === 'pending'
                                  ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
                                      <button type="button" class="btn btn-danger-soft btn-sm" data-action="ignore-record" data-record-id="${escapeHtml(rec.id)}">
                                        ${icon('x', 15)}
                                        <span>${escapeHtml(t(lang, 'ignore'))}</span>
                                      </button>
                                      <button type="button" class="btn btn-income btn-sm" data-action="approve-record" data-record-id="${escapeHtml(rec.id)}">
                                        ${icon('check', 15)}
                                        <span>${escapeHtml(t(lang, 'approve'))}</span>
                                      </button>
                                    </div>`
                                  : `<span class="badge ${rec.status === 'approved' ? 'badge-income' : 'badge-muted'}">${escapeHtml(rec.status.toUpperCase())}</span>`
                              }
                            </div>

                            ${
                              isRawOpen
                                ? `<div class="code-block" style="margin-top:4px;">${escapeHtml(rec.rawBody)}</div>`
                                : ''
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
