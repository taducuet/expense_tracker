import { classifyTransactionInstant } from './lib/classifier/auto-classify.js';
import { ledgerStore } from './lib/db/idb-store.js';
import { getSyncStatus, runSyncCycle, startSyncLifecycle } from './lib/db/sync-engine.js';
import { formatVnd } from './lib/format/vnd.js';
import { t } from './lib/i18n/dictionaries.js';
import {
  consumeAndroidNotifications,
  exportFileNative,
  getAndroidStatus,
  isAndroidApp,
  openAppDetailsSettings,
  openBatteryOptimizationSettings,
  openNotificationAccessSettings,
  requestPostNotificationsPermission,
  scheduleNativeDailyReminder,
  syncNativeDailySummary,
  syncSystemBarTheme,
} from './lib/native/android-bridge.js';
import { buildDailyReminderSnapshot, toDateKey } from './lib/ledger/balances.js';
import {
  deduplicateNotificationBatch,
  deduplicatePendingRecords,
  parseBankNotification,
} from './lib/parsers/bank-notifications.js';
import { buildSplitTransactionsPayload, parseItemizedNote } from './lib/parsers/itemized-note.js';
import { canDefaultRecordToTransfer } from './lib/parsers/transfer-matcher.js';
import { parseSmartText, parseSmartTextMulti } from './lib/parsers/smart-text.js';
import {
  clearStoredGeminiApiKey,
  compressImageForGemini,
  hasGeminiApiKey,
  parseSmartEntryWithGemini,
  setStoredGeminiApiKey,
  testGeminiConnection,
} from './services/geminiSmartEntry.js';
import { renderAnalyticsView } from './ui/analytics-view.js';
import { formatChartTooltipHtml } from './ui/charts.js';
import { parseCurrencyValue, resetCurrencyInputsInForm, syncCurrencyInputElement } from './ui/currency-input.js';
import { escapeHtml, formatDateHeading, formatMonthLabel, formatTimeShort, parseLocalDateTimeParts, toLocalOffsetIso } from './ui/dom.js';
import { renderCategoryIcon, renderTransferIcon, renderWalletIcon } from './ui/entity-icons.js';
import { brandMark, icon } from './ui/icons.js';
import { renderOverviewView } from './ui/overview-view.js';
import { renderQuickAddSheet, renderSmartQuickAddPreview } from './ui/quick-add-sheet.js';
import {
  renderPasteModal,
  renderReviewCatChipInner,
  renderReviewPickerSheet,
  renderReviewSplitBannerInner,
  renderReviewView,
} from './ui/review-view.js';
import { renderDataActionSheet, renderSettingsView, renderTimePickerSheet } from './ui/settings-view.js';
import { computeSplitBillState, renderSplitBillSheet, renderSplitCatPillInner } from './ui/split-bill-sheet.js';
import { renderSubPickerSheet, renderTxDetailSheet } from './ui/tx-detail-sheet.js';
import { renderWalletActionSheet, renderWalletsPlanView } from './ui/wallets-plan-view.js';
import { renderWalletDetailSheet } from './ui/wallet-detail-sheet.js';
import { renderSavingsLedgerSheet } from './ui/savings-ledger-sheet.js';
import { renderGroupsView } from './ui/groups-view.js';
import { renderGroupActionSheet, renderGroupDetailSheet } from './ui/group-detail-sheet.js';
import { computeGroupLedger, formatGroupSettlementText, validateExpenseAllocations } from './lib/ledger/group-fund.js';
import {
  detectNoteTransferIntent,
  learnCategorization,
  normalizeVietnamese,
  smartCategorize,
} from './utils/smartCategorizer.js';

const ROUTE_PATHS = {
  overview: '/',
  review: '/review',
  analytics: '/analytics',
  wallets: '/budgets',
  groups: '/groups',
  settings: '/settings',
};

function currentIsoMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonth(monthKey, delta) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getRecentMonths(count = 6) {
  const base = currentIsoMonth();
  const list = [];
  for (let i = 0; i < count; i++) {
    list.push(shiftMonth(base, -i));
  }
  return list;
}

function getRouteFromLocation() {
  const p = window.location.pathname;
  if (p === '/review') return 'review';
  if (p === '/analytics' || p === '/wallets' || p === '/budgets') return 'analytics';
  if (p === '/groups') return 'groups';
  if (p === '/settings') return 'settings';
  return 'overview';
}

function getInitialPlanTabFromLocation() {
  const p = window.location.pathname;
  if (p === '/wallets' || p === '/budgets') return 'budgets';
  const tab = new URLSearchParams(window.location.search).get('tab');
  if (tab === 'budgets' || tab === 'recurring' || tab === 'categories' || tab === 'reports') return tab;
  return 'reports';
}

function getMonthFromLocation() {
  const m = new URLSearchParams(window.location.search).get('month');
  return m && /^\d{4}-\d{2}$/.test(m) ? m : currentIsoMonth();
}

function getReviewTabFromLocation() {
  const tab = new URLSearchParams(window.location.search).get('tab');
  return tab === 'approved' || tab === 'ignored' || tab === 'pending' ? tab : 'pending';
}

const state = {
  route: getRouteFromLocation(),
  currentMonthKey: getMonthFromLocation(),
  monthMenuOpen: false,
  reviewTab: getReviewTabFromLocation(),
  expandedRawIds: new Set(),
  reviewDrafts: {},
  reviewPicker: null,
  inlineCashText: '',
  inlineCashError: '',
  pasteDraft: '',
  pasteError: '',
  pendingDelete: null,
  selectedTxId: null,
  txEditDraft: null,
  subPicker: null,
  splitBill: {
    open: false,
    mode: 'pending',
    sourceId: null,
    txType: 'expense',
    walletId: null,
    totalAmount: 0,
    prefix: '',
    fallbackLabel: '',
    mergeSameCategory: false,
    items: [],
    busy: false,
    aiLoading: false,
  },
  planTab: getInitialPlanTabFromLocation(),
  categoryFilterType: 'expense',
  showAddWallet: false,
  editingOpeningWalletId: null,
  walletMenuId: null,
  walletFilterType: 'all',
  walletSearchOpen: false,
  walletSearchQuery: '',
  walletsCollapsed: false,
  selectedWalletIcon: '',
  showAddCategory: false,
  selectedCatIcon: 'tag',
  selectedCatColor: '#0EA5E9',
  editingCategoryId: null,
  showBudgetSheet: false,
  editingBudgetId: null,
  budgetSheetCategoryId: '',
  showRecurringSheet: false,
  editingRecurringId: null,
  recurringSheetType: 'expense',
  selectedCalendarDate: null,
  showCalendarHistory: false,
  selectedDonutCategoryId: null,
  activeDailyChartDay: null,
  activeMomChartDay: null,
  showPasteModal: false,
  dataSheetMode: null,
  clearHistoryResetBalances: true,
  resetConfirmText: '',
  dataActionBusy: false,
  dataActionError: '',
  timePicker: {
    open: false,
    mode: 'reminder',
    hour: 21,
    minute: 0,
  },
  walletDetail: {
    walletId: null,
    typeFilter: 'all',
    categoryId: null,
  },
  groupDetail: {
    groupId: null,
    tab: 'history',
  },
  groupAction: null,
  showSavingsLedger: false,
  toast: null,
  toastTimer: null,
  snapshot: null,
  quickAdd: {
    open: new URLSearchParams(window.location.search).get('quickAdd') === '1',
    tab: 'calc',
    type: 'expense',
    calcExpr: '',
    walletId: null,
    toWalletId: null,
    note: '',
    overrideCategoryId: null,
    smartText: '',
    smartItems: [],
    smartLoading: false,
    smartUsedAi: false,
    smartError: '',
    smartImageBase64: '',
    smartImageMimeType: 'image/jpeg',
    smartImagePreview: '',
    smartEditingIdx: null,
  },
};

function hasOpenWalletSheet() {
  return Boolean(
    state.showAddWallet ||
      state.editingOpeningWalletId ||
      state.walletMenuId ||
      state.showAddCategory ||
      state.editingCategoryId ||
      state.showBudgetSheet ||
      state.showRecurringSheet ||
      state.reviewPicker ||
      state.subPicker
  );
}

function resetWalletSheetFlags() {
  state.showAddWallet = false;
  state.editingOpeningWalletId = null;
  state.walletMenuId = null;
  state.showAddCategory = false;
  state.editingCategoryId = null;
  state.showBudgetSheet = false;
  state.editingBudgetId = null;
  state.budgetSheetCategoryId = '';
  state.showRecurringSheet = false;
  state.editingRecurringId = null;
  state.recurringSheetType = 'expense';
  state.reviewPicker = null;
  state.subPicker = null;
}

function resetAnalyticsUiState() {
  state.selectedDonutCategoryId = null;
  state.activeDailyChartDay = null;
  state.activeMomChartDay = null;
}

function dismissChartTooltipsInDom() {
  state.activeDailyChartDay = null;
  state.activeMomChartDay = null;
  document.querySelectorAll('.chart-wrap').forEach((wrap) => {
    const tip = wrap.querySelector('[data-role="chart-tooltip"]');
    const guide = wrap.querySelector('[data-role="chart-guide-line"]');
    if (tip) tip.hidden = true;
    if (guide) guide.style.display = 'none';
  });
}

function patchChartTooltipInDom(wrap, hitEl) {
  if (!wrap || !hitEl) return;
  const chart = hitEl.getAttribute('data-chart') || 'daily';
  const day = Number(hitEl.getAttribute('data-day') || 0);
  if (!day) return;

  const stateKey = chart === 'mom' ? 'activeMomChartDay' : 'activeDailyChartDay';
  const tip = wrap.querySelector('[data-role="chart-tooltip"]');
  const guide = wrap.querySelector('[data-role="chart-guide-line"]');

  if (state[stateKey] === day) {
    state[stateKey] = null;
    if (tip) tip.hidden = true;
    if (guide) guide.style.display = 'none';
    return;
  }

  state[stateKey] = day;
  const lang = state.snapshot?.settings?.language || 'vi';
  const hideBalances = Boolean(state.snapshot?.settings?.hideBalances);
  const svgX = hitEl.getAttribute('data-x') || '0';
  const xPct = Number(hitEl.getAttribute('data-x-pct') || 50);

  if (guide) {
    guide.setAttribute('x1', svgX);
    guide.setAttribute('x2', svgX);
    guide.style.display = '';
  }

  if (tip) {
    tip.innerHTML = formatChartTooltipHtml({
      chart,
      day,
      income: Number(hitEl.getAttribute('data-income') || 0),
      expense: Number(hitEl.getAttribute('data-expense') || 0),
      curr: Number(hitEl.getAttribute('data-curr') || 0),
      prev: Number(hitEl.getAttribute('data-prev') || 0),
      hasCurr: hitEl.getAttribute('data-has-curr') !== '0',
      lang,
      hideBalances,
    });
    tip.hidden = false;
    tip.style.transform = 'none';
    const wrapW = wrap.clientWidth || 300;
    const tipW = tip.offsetWidth || 140;
    const centerPx = (xPct / 100) * wrapW;
    const maxLeft = Math.max(4, wrapW - tipW - 4);
    const clampedLeft = Math.max(4, Math.min(maxLeft, centerPx - tipW / 2));
    tip.style.left = `${Math.round(clampedLeft)}px`;
  }
}

const NON_KEYBOARD_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'button',
  'submit',
  'reset',
  'file',
  'range',
  'color',
  'hidden',
  'image',
]);

let baseViewportHeight = window.visualViewport?.height || window.innerHeight;
let baseViewportWidth = window.innerWidth;
let prevInputViewportShrunk = false;
let keyboardDismissedWhileFocused = false;
let keyboardBlurTimer = null;

function isEditableTextElement(el) {
  if (!el || typeof el.tagName !== 'string') return false;
  if (el.disabled || el.readOnly) return false;
  const tag = el.tagName.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (el.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = String(el.type || 'text').toLowerCase();
    return !NON_KEYBOARD_INPUT_TYPES.has(type);
  }
  return false;
}

function updateKeyboardOpenState() {
  const vv = window.visualViewport;
  const vvHeight = vv ? vv.height : window.innerHeight;
  const keyboardInset = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;

  if (Math.abs(window.innerWidth - baseViewportWidth) > 40) {
    baseViewportWidth = window.innerWidth;
    baseViewportHeight = vvHeight;
  }

  const activeIsInput = isEditableTextElement(document.activeElement);
  if (!activeIsInput && keyboardInset < 100) {
    baseViewportHeight = vvHeight;
    prevInputViewportShrunk = false;
    keyboardDismissedWhileFocused = false;
  } else if (vvHeight > baseViewportHeight) {
    baseViewportHeight = vvHeight;
  }

  const inputViewportShrunk = activeIsInput && baseViewportHeight - vvHeight > 120;
  if (prevInputViewportShrunk && !inputViewportShrunk && keyboardInset < 100) {
    keyboardDismissedWhileFocused = true;
  }
  prevInputViewportShrunk = inputViewportShrunk;

  const isKeyboardOpen =
    keyboardInset > 120 || inputViewportShrunk || (activeIsInput && !keyboardDismissedWhileFocused);
  document.documentElement.classList.toggle('is-keyboard-open', isKeyboardOpen);
}

function syncVisualViewport() {
  const vv = window.visualViewport;
  if (vv) {
    const keyboardInset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--keyboard-inset', `${keyboardInset}px`);
    document.documentElement.style.setProperty('--vv-height', `${Math.round(vv.height)}px`);
  }
  updateKeyboardOpenState();
}

function syncQuickAddWallets() {
  const activeWallets = (state.snapshot?.wallets || []).filter((w) => !w.isArchived);
  if (activeWallets.length === 0) {
    state.quickAdd.walletId = null;
    state.quickAdd.toWalletId = null;
    return;
  }
  if (!state.quickAdd.walletId || !activeWallets.some((w) => w.id === state.quickAdd.walletId)) {
    state.quickAdd.walletId = activeWallets[0].id;
  }
  const others = activeWallets.filter((w) => w.id !== state.quickAdd.walletId);
  if (!state.quickAdd.toWalletId || !others.some((w) => w.id === state.quickAdd.toWalletId)) {
    state.quickAdd.toWalletId = others[0]?.id || null;
  }
}

let shellRoot = null;
let savingsLedgerDialog = null;
let walletDetailDialog = null;
let groupDetailDialog = null;
let groupActionDialog = null;
let quickAddDialog = null;
let pasteDialog = null;
let txDetailDialog = null;
let splitBillDialog = null;
let monthDialog = null;
let walletSheetDialog = null;
let dataSheetDialog = null;
let timePickerDialog = null;
let toastRoot = null;
let lastDialogOpener = null;
let savingsLedgerOpener = null;
let walletDetailOpener = null;
let groupDetailOpener = null;
let groupActionOpener = null;
let lastSyncedReminderScheduleKey = null;

function buildHref(route, overrides = {}) {
  const path = ROUTE_PATHS[route] || '/';
  const params = new URLSearchParams();
  const month = overrides.month ?? state.currentMonthKey;
  const tab = overrides.tab ?? (route === 'analytics' ? state.planTab : state.reviewTab);
  if ((route === 'overview' || route === 'analytics' || route === 'wallets') && month !== currentIsoMonth()) {
    params.set('month', month);
  }
  if (route === 'review' && tab && tab !== 'pending') {
    params.set('tab', tab);
  }
  if (route === 'analytics' && tab && tab !== 'reports') {
    params.set('tab', tab);
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

function syncUrl(push = false) {
  const nextUrl = buildHref(state.route);
  const currentUrl = `${window.location.pathname}${window.location.search}`;
  if (currentUrl !== nextUrl) {
    if (push) window.history.pushState({}, '', nextUrl);
    else window.history.replaceState({}, '', nextUrl);
  }
}

function effectiveState() {
  const snapshot = state.pendingDelete && state.snapshot
    ? {
        ...state.snapshot,
        transactions: state.snapshot.transactions.filter((tx) => tx.id !== state.pendingDelete.txId),
      }
    : state.snapshot;
  return {
    ...state,
    snapshot,
    syncStatus: getSyncStatus(),
    androidStatus: getAndroidStatus(),
  };
}

function ensureMount() {
  if (shellRoot) return;
  const app = document.getElementById('app');
  app.innerHTML = '';

  shellRoot = document.createElement('div');
  shellRoot.id = 'shell-root';

  savingsLedgerDialog = document.createElement('dialog');
  savingsLedgerDialog.id = 'savings-ledger-dialog';
  savingsLedgerDialog.className = 'sheet-dialog sheet-dialog--wallet-detail';
  savingsLedgerDialog.setAttribute('aria-labelledby', 'savings-ledger-title');

  walletDetailDialog = document.createElement('dialog');
  walletDetailDialog.id = 'wallet-detail-dialog';
  walletDetailDialog.className = 'sheet-dialog sheet-dialog--wallet-detail';
  walletDetailDialog.setAttribute('aria-labelledby', 'wallet-detail-title');

  groupDetailDialog = document.createElement('dialog');
  groupDetailDialog.id = 'group-detail-dialog';
  groupDetailDialog.className = 'sheet-dialog sheet-dialog--wallet-detail';
  groupDetailDialog.setAttribute('aria-labelledby', 'group-detail-title');

  groupActionDialog = document.createElement('dialog');
  groupActionDialog.id = 'group-action-dialog';
  groupActionDialog.className = 'sheet-dialog';
  groupActionDialog.setAttribute('aria-labelledby', 'group-action-title');

  quickAddDialog = document.createElement('dialog');
  quickAddDialog.id = 'quick-add-dialog';
  quickAddDialog.className = 'sheet-dialog';
  quickAddDialog.setAttribute('aria-labelledby', 'quick-add-title');

  pasteDialog = document.createElement('dialog');
  pasteDialog.id = 'paste-dialog';
  pasteDialog.className = 'sheet-dialog';
  pasteDialog.setAttribute('aria-labelledby', 'paste-modal-title');

  txDetailDialog = document.createElement('dialog');
  txDetailDialog.id = 'tx-detail-dialog';
  txDetailDialog.className = 'sheet-dialog';
  txDetailDialog.setAttribute('aria-labelledby', 'tx-detail-title');

  splitBillDialog = document.createElement('dialog');
  splitBillDialog.id = 'split-bill-dialog';
  splitBillDialog.className = 'sheet-dialog';
  splitBillDialog.setAttribute('aria-labelledby', 'split-bill-title');

  monthDialog = document.createElement('dialog');
  monthDialog.id = 'month-sheet-dialog';
  monthDialog.className = 'sheet-dialog';
  monthDialog.setAttribute('aria-labelledby', 'month-sheet-title');

  walletSheetDialog = document.createElement('dialog');
  walletSheetDialog.id = 'wallet-sheet-dialog';
  walletSheetDialog.className = 'sheet-dialog';
  walletSheetDialog.setAttribute('aria-labelledby', 'wallet-sheet-title');

  dataSheetDialog = document.createElement('dialog');
  dataSheetDialog.id = 'data-sheet-dialog';
  dataSheetDialog.className = 'sheet-dialog';
  dataSheetDialog.setAttribute('aria-labelledby', 'data-sheet-title');

  timePickerDialog = document.createElement('dialog');
  timePickerDialog.id = 'time-picker-dialog';
  timePickerDialog.className = 'sheet-dialog';
  timePickerDialog.setAttribute('aria-labelledby', 'time-picker-title');

  toastRoot = document.createElement('div');
  toastRoot.id = 'toast-root';
  {
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipeDx = 0;
    let swipeDy = 0;
    let swiping = false;

    toastRoot.addEventListener(
      'touchstart',
      (e) => {
        const banner = toastRoot.querySelector('.toast-banner');
        const touch = e.touches?.[0];
        if (!banner || !touch) return;
        swiping = true;
        swipeStartX = touch.clientX;
        swipeStartY = touch.clientY;
        swipeDx = 0;
        swipeDy = 0;
        banner.style.transition = 'none';
      },
      { passive: true }
    );

    toastRoot.addEventListener(
      'touchmove',
      (e) => {
        if (!swiping) return;
        const banner = toastRoot.querySelector('.toast-banner');
        const touch = e.touches?.[0];
        if (!banner || !touch) return;
        swipeDx = touch.clientX - swipeStartX;
        swipeDy = touch.clientY - swipeStartY;
        const clampedY = Math.min(12, swipeDy);
        const progress = Math.min(1, Math.max(Math.abs(swipeDx) / 96, Math.max(0, -clampedY) / 48));
        banner.style.transform = `translate3d(${Math.round(swipeDx)}px, ${Math.round(clampedY)}px, 0)`;
        banner.style.opacity = String(Math.max(0.25, 1 - progress * 0.75));
      },
      { passive: true }
    );

    const endSwipe = () => {
      if (!swiping) return;
      swiping = false;
      const banner = toastRoot.querySelector('.toast-banner');
      if (swipeDy < -24 || Math.abs(swipeDx) > 56) {
        dismissToast({ immediate: true });
        return;
      }
      if (banner) {
        banner.style.transition = 'transform 160ms ease, opacity 160ms ease';
        banner.style.transform = '';
        banner.style.opacity = '';
      }
    };

    toastRoot.addEventListener('touchend', endSwipe, { passive: true });
    toastRoot.addEventListener('touchcancel', endSwipe, { passive: true });
  }

  app.append(
    shellRoot,
    savingsLedgerDialog,
    walletDetailDialog,
    groupDetailDialog,
    groupActionDialog,
    quickAddDialog,
    pasteDialog,
    txDetailDialog,
    splitBillDialog,
    monthDialog,
    walletSheetDialog,
    dataSheetDialog,
    timePickerDialog,
    toastRoot
  );

  quickAddDialog.addEventListener('close', () => {
    if (state.quickAdd.open) {
      state.quickAdd.open = false;
      quickAddDialog.innerHTML = '';
      restoreOpenerFocus();
    }
  });
  quickAddDialog.addEventListener('click', (e) => {
    if (e.target === quickAddDialog) closeQuickAdd();
  });

  pasteDialog.addEventListener('close', () => {
    if (state.showPasteModal) {
      state.showPasteModal = false;
      state.pasteError = '';
      pasteDialog.innerHTML = '';
      restoreOpenerFocus();
    }
  });
  pasteDialog.addEventListener('click', (e) => {
    if (e.target === pasteDialog) closePasteModal();
  });

  txDetailDialog.addEventListener('close', () => {
    if (state.selectedTxId) {
      state.selectedTxId = null;
      state.txEditDraft = null;
      txDetailDialog.innerHTML = '';
      restoreOpenerFocus();
    }
  });
  txDetailDialog.addEventListener('click', (e) => {
    if (e.target === txDetailDialog) closeTxDetail();
  });

  splitBillDialog.addEventListener('close', () => {
    if (state.splitBill.open) {
      const wasTxMode = state.splitBill.mode === 'transaction' && Boolean(state.selectedTxId);
      state.splitBill.open = false;
      state.splitBill.busy = false;
      state.splitBill.aiLoading = false;
      splitBillDialog.innerHTML = '';
      if (!wasTxMode) restoreOpenerFocus();
    }
  });
  splitBillDialog.addEventListener('click', (e) => {
    if (e.target === splitBillDialog) closeSplitBillModal();
  });

  monthDialog.addEventListener('close', () => {
    if (state.monthMenuOpen) {
      state.monthMenuOpen = false;
      monthDialog.innerHTML = '';
      renderShell();
      restoreOpenerFocus();
    }
  });
  monthDialog.addEventListener('click', (e) => {
    if (e.target === monthDialog) closeMonthMenu();
  });

  walletSheetDialog.addEventListener('close', () => {
    if (hasOpenWalletSheet()) {
      resetWalletSheetFlags();
      walletSheetDialog.innerHTML = '';
      renderShell();
      restoreOpenerFocus();
    }
  });
  walletSheetDialog.addEventListener('click', (e) => {
    if (e.target === walletSheetDialog) closeWalletSheet();
  });

  dataSheetDialog.addEventListener('cancel', (e) => {
    if (state.dataActionBusy) e.preventDefault();
  });
  dataSheetDialog.addEventListener('close', () => {
    if (state.dataSheetMode) {
      state.dataSheetMode = null;
      state.resetConfirmText = '';
      state.dataActionError = '';
      dataSheetDialog.innerHTML = '';
      restoreOpenerFocus();
    }
  });
  dataSheetDialog.addEventListener('click', (e) => {
    if (e.target === dataSheetDialog && !state.dataActionBusy) closeDataSheet();
  });

  timePickerDialog.addEventListener('close', () => {
    if (state.timePicker.open) {
      state.timePicker.open = false;
      timePickerDialog.innerHTML = '';
      restoreOpenerFocus();
    }
  });
  timePickerDialog.addEventListener('click', (e) => {
    if (e.target === timePickerDialog) closeTimePicker();
  });

  walletDetailDialog.addEventListener('close', () => {
    if (state.walletDetail.walletId) {
      const opener = walletDetailOpener;
      walletDetailOpener = null;
      state.walletDetail = { walletId: null, typeFilter: 'all', categoryId: null };
      walletDetailDialog.innerHTML = '';
      if (opener && document.contains(opener) && typeof opener.focus === 'function') {
        opener.focus({ preventScroll: true });
      }
    }
  });
  walletDetailDialog.addEventListener('click', (e) => {
    if (e.target === walletDetailDialog) closeWalletDetail();
  });

  savingsLedgerDialog.addEventListener('close', () => {
    if (state.showSavingsLedger) {
      const opener = savingsLedgerOpener;
      savingsLedgerOpener = null;
      state.showSavingsLedger = false;
      savingsLedgerDialog.innerHTML = '';
      if (opener && document.contains(opener) && typeof opener.focus === 'function') {
        opener.focus({ preventScroll: true });
      }
    }
  });
  savingsLedgerDialog.addEventListener('click', (e) => {
    if (e.target === savingsLedgerDialog) closeSavingsLedger();
  });

  groupDetailDialog.addEventListener('close', () => {
    if (state.groupDetail.groupId) {
      const opener = groupDetailOpener;
      groupDetailOpener = null;
      state.groupDetail = { groupId: null, tab: 'history' };
      groupDetailDialog.innerHTML = '';
      if (opener && document.contains(opener) && typeof opener.focus === 'function') {
        opener.focus({ preventScroll: true });
      }
    }
  });
  groupDetailDialog.addEventListener('click', (e) => {
    if (e.target === groupDetailDialog) closeGroupDetail();
  });

  groupActionDialog.addEventListener('close', () => {
    if (state.groupAction) {
      const opener = groupActionOpener;
      groupActionOpener = null;
      state.groupAction = null;
      groupActionDialog.innerHTML = '';
      if (opener && document.contains(opener) && typeof opener.focus === 'function') {
        opener.focus({ preventScroll: true });
      }
    }
  });
  groupActionDialog.addEventListener('click', (e) => {
    if (e.target === groupActionDialog) closeGroupAction();
  });
}

function restoreOpenerFocus() {
  if (lastDialogOpener && document.contains(lastDialogOpener) && typeof lastDialogOpener.focus === 'function') {
    lastDialogOpener.focus();
  }
  lastDialogOpener = null;
}

function captureFocusState(container) {
  const el = document.activeElement;
  if (!el || !container || !container.contains(el)) return null;

  let selector = null;
  if (el.id) {
    selector = `#${CSS.escape(el.id)}`;
  } else if (el.hasAttribute('data-action')) {
    const attrs = [
      'data-action',
      'data-key',
      'data-tab',
      'data-type',
      'data-filter',
      'data-wallet-id',
      'data-record-id',
      'data-tx-id',
      'data-rule-id',
      'data-lang',
      'data-theme',
      'data-month',
      'data-cat-id',
      'data-filter-type',
      'data-date-key',
      'data-icon',
      'data-color',
    ];
    selector = attrs
      .filter((a) => el.hasAttribute(a))
      .map((a) => `[${a}="${CSS.escape(el.getAttribute(a))}"]`)
      .join('');
  } else if (el.hasAttribute('data-nav')) {
    const parentCls = el.classList.contains('sidebar-item')
      ? '.desktop-sidebar'
      : el.classList.contains('nav-tab')
        ? '.bottom-nav'
        : '.main-column';
    selector = `${parentCls} [data-nav="${CSS.escape(el.getAttribute('data-nav'))}"]`;
  } else if (el.hasAttribute('data-field')) {
    const card = el.closest('[data-record-id]');
    if (card) {
      selector = `[data-record-id="${CSS.escape(card.getAttribute('data-record-id'))}"] [data-field="${CSS.escape(el.getAttribute('data-field'))}"]`;
    }
  } else if (el.getAttribute('name')) {
    const form = el.closest('[data-form]');
    const formPrefix = form ? `[data-form="${CSS.escape(form.getAttribute('data-form'))}"] ` : '';
    selector = `${formPrefix}[name="${CSS.escape(el.getAttribute('name'))}"]`;
  }

  return {
    selector,
    selStart: typeof el.selectionStart === 'number' ? el.selectionStart : null,
    selEnd: typeof el.selectionEnd === 'number' ? el.selectionEnd : null,
  };
}

function restoreFocusState(container, saved) {
  if (!saved?.selector || !container) return;
  const nextEl = container.querySelector(saved.selector);
  if (nextEl && typeof nextEl.focus === 'function') {
    nextEl.focus({ preventScroll: true });
    if (typeof saved.selStart === 'number' && typeof nextEl.setSelectionRange === 'function') {
      try {
        nextEl.setSelectionRange(saved.selStart, saved.selEnd ?? saved.selStart);
      } catch (_) {
        // ignore non-text inputs
      }
    }
  }
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

const dialogCloseTimers = new WeakMap();

function cancelDialogClose(dialogEl) {
  if (!dialogEl) return;
  const timer = dialogCloseTimers.get(dialogEl);
  if (timer) {
    clearTimeout(timer);
    dialogCloseTimers.delete(dialogEl);
  }
  dialogEl.classList.remove('is-closing');
}

function closeDialogWithMotion(dialogEl, onClosed) {
  if (!dialogEl) return;
  if (!dialogEl.open) {
    cancelDialogClose(dialogEl);
    dialogEl.innerHTML = '';
    if (onClosed) onClosed();
    return;
  }
  if (prefersReducedMotion()) {
    cancelDialogClose(dialogEl);
    dialogEl.close();
    dialogEl.innerHTML = '';
    if (onClosed) onClosed();
    return;
  }
  cancelDialogClose(dialogEl);
  dialogEl.classList.add('is-closing');
  const timer = setTimeout(() => {
    dialogCloseTimers.delete(dialogEl);
    dialogEl.classList.remove('is-closing');
    if (dialogEl.open) dialogEl.close();
    dialogEl.innerHTML = '';
    if (onClosed) onClosed();
  }, 150);
  dialogCloseTimers.set(dialogEl, timer);
}

let toastLeaveTimer = null;
let lastRenderedRoute = null;

function dismissToast({ immediate = false } = {}) {
  if (state.toastTimer) {
    clearTimeout(state.toastTimer);
    state.toastTimer = null;
  }
  state.toast = null;
  if (immediate) {
    if (toastLeaveTimer) {
      clearTimeout(toastLeaveTimer);
      toastLeaveTimer = null;
    }
    if (toastRoot) toastRoot.innerHTML = '';
    return;
  }
  renderToast();
}

function renderToast() {
  ensureMount();
  if (toastLeaveTimer) {
    clearTimeout(toastLeaveTimer);
    toastLeaveTimer = null;
  }
  if (!state.toast) {
    const existing = toastRoot.querySelector('.toast-banner');
    if (existing && !prefersReducedMotion()) {
      existing.classList.add('is-leaving');
      toastLeaveTimer = setTimeout(() => {
        toastLeaveTimer = null;
        if (!state.toast) toastRoot.innerHTML = '';
      }, 150);
      return;
    }
    toastRoot.innerHTML = '';
    return;
  }
  const lang = state.snapshot?.settings?.language || 'vi';
  const { message, actionLabel, actionName } = state.toast;
  toastRoot.innerHTML = `
    <div class="toast-banner" role="status" aria-live="polite" data-action="dismiss-toast">
      <span class="toast-message">${escapeHtml(message)}</span>
      <div class="toast-actions">
        ${
          actionLabel && actionName
            ? `<button type="button" class="toast-undo-btn" data-action="${escapeHtml(actionName)}">${escapeHtml(actionLabel)}</button>`
            : ''
        }
        <button type="button" class="toast-close-btn" data-action="dismiss-toast" aria-label="${lang === 'en' ? 'Dismiss' : 'Đóng'}">&times;</button>
      </div>
    </div>
  `;
}

function showToast(message, options = {}) {
  const durationMs = Math.min(Math.max(Number(options.durationMs) || 2800, 1500), 3000);
  state.toast = {
    message,
    actionLabel: options.actionLabel || null,
    actionName: options.actionName || null,
  };
  if (state.toastTimer) clearTimeout(state.toastTimer);
  renderToast();
  state.toastTimer = setTimeout(() => {
    dismissToast();
  }, durationMs);
}

function applyThemeAndLang(settings) {
  const theme = settings?.theme || 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.lang = settings?.language || 'vi';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    const surfaceColor = getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-surface').trim();
    if (surfaceColor) metaTheme.setAttribute('content', surfaceColor);
  }
  if (isAndroidApp()) {
    syncSystemBarTheme(theme);
  }
}

function navigate(route, push = true) {
  let targetRoute = route;
  if (route === 'wallets' || route === 'budgets') {
    targetRoute = 'analytics';
    state.planTab = 'budgets';
  } else if (route === 'analytics') {
    state.planTab = 'reports';
  }
  if (targetRoute === 'review' && state.toast) {
    dismissToast({ immediate: true });
  }
  state.route = targetRoute;
  state.monthMenuOpen = false;
  state.walletMenuId = null;
  state.walletDetail = { walletId: null, typeFilter: 'all', categoryId: null };
  state.groupDetail = { groupId: null, tab: 'history' };
  state.groupAction = null;
  state.showSavingsLedger = false;
  state.reviewPicker = null;
  state.subPicker = null;
  state.txEditDraft = null;
  state.dataSheetMode = null;
  state.dataActionError = '';
  state.timePicker.open = false;
  if (targetRoute !== 'analytics') {
    resetAnalyticsUiState();
  }
  if (targetRoute !== 'analytics' && targetRoute !== 'overview') {
    resetWalletSheetFlags();
  } else {
    state.showBudgetSheet = false;
    state.editingBudgetId = null;
    state.budgetSheetCategoryId = '';
    state.showRecurringSheet = false;
    state.editingRecurringId = null;
    if (targetRoute === 'analytics') {
      state.showAddWallet = false;
      state.editingOpeningWalletId = null;
    }
  }
  syncUrl(push);
  renderAll();
}

function renderAnalyticsWithPlanTabs(viewState, lang) {
  const activeTab = ['reports', 'budgets', 'recurring', 'categories'].includes(viewState.planTab)
    ? viewState.planTab
    : 'reports';
  const bodyHtml =
    activeTab === 'reports'
      ? renderAnalyticsView(viewState)
      : renderWalletsPlanView({ ...viewState, planTab: activeTab }, { hideSegmented: true });

  return `
    <div class="plan-segmented plan-segmented--4" role="tablist" aria-label="${escapeHtml(t(lang, 'navAnalytics'))}">
      <button
        type="button"
        role="tab"
        aria-selected="${activeTab === 'reports' ? 'true' : 'false'}"
        class="plan-seg-btn ${activeTab === 'reports' ? 'active' : ''}"
        data-action="set-plan-tab"
        data-tab="reports"
      >${escapeHtml(t(lang, 'analyticsTabReports'))}</button>
      <button
        type="button"
        role="tab"
        aria-selected="${activeTab === 'budgets' ? 'true' : 'false'}"
        class="plan-seg-btn ${activeTab === 'budgets' ? 'active' : ''}"
        data-action="set-plan-tab"
        data-tab="budgets"
      >${escapeHtml(t(lang, 'planTabBudgets'))}</button>
      <button
        type="button"
        role="tab"
        aria-selected="${activeTab === 'recurring' ? 'true' : 'false'}"
        class="plan-seg-btn ${activeTab === 'recurring' ? 'active' : ''}"
        data-action="set-plan-tab"
        data-tab="recurring"
      >${escapeHtml(t(lang, 'planTabRecurring'))}</button>
      <button
        type="button"
        role="tab"
        aria-selected="${activeTab === 'categories' ? 'true' : 'false'}"
        class="plan-seg-btn ${activeTab === 'categories' ? 'active' : ''}"
        data-action="set-plan-tab"
        data-tab="categories"
      >${escapeHtml(t(lang, 'planTabCategories'))}</button>
    </div>
    ${bodyHtml}
  `;
}

function renderShell() {
  if (!state.snapshot) return;
  ensureMount();

  const viewState = effectiveState();
  const lang = viewState.snapshot.settings.language || 'vi';
  const pendingCount = deduplicatePendingRecords(viewState.snapshot.notificationRecords).length;
  const groupCount = (viewState.snapshot.groups || []).length;

  applyThemeAndLang(viewState.snapshot.settings);

  let mainHtml = '';
  if (state.route === 'overview') mainHtml = renderOverviewView(viewState);
  else if (state.route === 'review') mainHtml = renderReviewView(viewState);
  else if (state.route === 'analytics') mainHtml = renderAnalyticsWithPlanTabs(viewState, lang);
  else if (state.route === 'groups') mainHtml = renderGroupsView(viewState);
  else if (state.route === 'settings') mainHtml = renderSettingsView(viewState);

  const mobileNavItems = [
    { id: 'overview', label: t(lang, 'navOverview'), iconName: 'home' },
    { id: 'review', label: t(lang, 'navReview'), iconName: 'list', badge: pendingCount },
    { id: 'analytics', label: t(lang, 'navAnalytics'), iconName: 'chartBar' },
    { id: 'groups', label: t(lang, 'navGroups'), iconName: 'users' },
  ];
  const desktopNavItems = [
    { id: 'overview', label: t(lang, 'navOverview'), iconName: 'home' },
    { id: 'review', label: t(lang, 'navReview'), iconName: 'list', badge: pendingCount },
    { id: 'analytics', label: t(lang, 'navAnalytics'), iconName: 'chartBar' },
    { id: 'wallets', label: t(lang, 'navWallets'), iconName: 'wallet' },
    { id: 'groups', label: t(lang, 'navGroups'), iconName: 'users' },
    { id: 'settings', label: t(lang, 'navSettings'), iconName: 'gear' },
  ];
  const topBarTitleMap = {
    overview: t(lang, 'myAccountsTitle'),
    review: t(lang, 'navReview'),
    analytics: t(lang, 'navAnalytics'),
    groups: t(lang, 'groupsTitle'),
    settings: t(lang, 'navSettings'),
  };
  const topBarTitle = topBarTitleMap[state.route] || t(lang, 'appName');
  const showMonthPill = state.route === 'analytics';
  const routeChanged = lastRenderedRoute !== null && lastRenderedRoute !== state.route;
  lastRenderedRoute = state.route;

  const renderMobileNavTab = (item) => `
    <a href="${escapeHtml(buildHref(item.id))}" class="nav-tab ${state.route === item.id ? 'active' : ''}" data-nav="${item.id}" ${state.route === item.id ? 'aria-current="page"' : ''}>
      <span class="nav-indicator">
        ${icon(item.iconName, 19)}
        ${item.badge > 0 ? `<span class="nav-badge tabular">${item.badge}</span>` : ''}
      </span>
      <span class="nav-tab-label">${escapeHtml(item.label)}</span>
    </a>
  `;
  const focusSaved = captureFocusState(shellRoot);

  shellRoot.innerHTML = `
    <div class="app-shell">
      <aside class="desktop-sidebar" aria-label="Sidebar Navigation">
        <div class="brand-lockup" style="padding:0 12px;">
          <div class="brand-mark">${brandMark(32)}</div>
          <div>
            <div class="brand-title">${escapeHtml(t(lang, 'appName'))}</div>
            <div class="text-muted" style="font-size:0.6875rem;">${escapeHtml(t(lang, 'appSubtitle'))}</div>
          </div>
        </div>

        <button type="button" class="drawer-fab" data-action="open-quick-add">
          ${icon('plus', 20)}
          <span>${escapeHtml(t(lang, 'navAdd'))}</span>
        </button>

        <nav class="sidebar-nav" aria-label="Primary">
          ${desktopNavItems
            .map((item) => {
              const isSidebarActive =
                item.id === 'wallets'
                  ? state.route === 'analytics' && state.planTab === 'budgets'
                  : item.id === 'analytics'
                    ? state.route === 'analytics' && state.planTab !== 'budgets'
                    : state.route === item.id;
              return `
            <a href="${escapeHtml(buildHref(item.id))}" class="sidebar-item ${isSidebarActive ? 'active' : ''}" data-nav="${item.id}" ${isSidebarActive ? 'aria-current="page"' : ''}>
              ${icon(item.iconName, 20)}
              <span>${escapeHtml(item.label)}</span>
              ${item.badge > 0 ? `<span class="sidebar-badge tabular">${item.badge}</span>` : ''}
            </a>
          `;
            })
            .join('')}
        </nav>
      </aside>

      <div class="main-column">
        <header class="top-bar">
          <div class="top-bar-inner">
            <h1 class="top-bar-title">${escapeHtml(topBarTitle)}</h1>
            <div class="top-actions">
              ${
                state.route === 'overview'
                  ? `<button
                      type="button"
                      class="top-icon-btn${state.walletSearchOpen ? ' is-active' : ''}"
                      data-action="toggle-wallet-search"
                      aria-pressed="${state.walletSearchOpen ? 'true' : 'false'}"
                      aria-label="${escapeHtml(t(lang, 'searchWalletsPlaceholder'))}"
                    >${icon('search', 17)}</button>`
                  : ''
              }
              ${
                state.route === 'review'
                  ? `<button type="button" class="top-action-pill" data-action="open-paste-modal">
                      ${icon('clipboard', 14)}
                      <span>${escapeHtml(lang === 'vi' ? 'Dán tin' : 'Paste')}</span>
                    </button>`
                  : ''
              }
              ${
                state.route === 'groups' && groupCount > 0
                  ? `<button type="button" class="top-create-pill" data-action="open-group-form">
                      ${icon('plus', 14)}
                      <span>${escapeHtml(t(lang, 'createGroupBtn'))}</span>
                    </button>`
                  : ''
              }
              ${
                showMonthPill
                  ? `<div class="month-pill-wrap">
                      <button type="button" class="month-pill-btn" data-action="toggle-month-menu" aria-expanded="${state.monthMenuOpen ? 'true' : 'false'}" aria-haspopup="dialog">
                        <span>${escapeHtml(formatMonthLabel(state.currentMonthKey, lang))}</span>
                        ${icon('chevronDown', 16)}
                      </button>
                    </div>`
                  : ''
              }
              <button type="button" class="icon-btn desktop-only-action" data-action="toggle-lang" aria-label="Toggle language">
                ${icon('globe', 18)}
                <span>${lang.toUpperCase()}</span>
              </button>
              <button type="button" class="icon-btn desktop-only-action" data-action="toggle-theme" aria-label="Toggle theme">
                ${icon(viewState.snapshot.settings.theme === 'dark' ? 'sun' : 'moon', 18)}
              </button>
              <a href="${escapeHtml(buildHref('settings'))}" class="top-gear-btn ${state.route === 'settings' ? 'active' : ''}" data-nav="settings" aria-label="${escapeHtml(t(lang, 'navSettings'))}" ${state.route === 'settings' ? 'aria-current="page"' : ''}>
                ${icon('gear', 18)}
              </a>
            </div>
          </div>
        </header>

        <main class="content-container${routeChanged ? ' is-route-entering' : ''}">
          ${mainHtml}
        </main>
      </div>

      <nav class="bottom-nav" aria-label="Mobile Navigation">
        <div class="bottom-nav-inner">
          ${mobileNavItems.slice(0, 2).map(renderMobileNavTab).join('')}
          <button type="button" class="nav-tab nav-tab--center" data-action="open-quick-add" aria-label="${escapeHtml(t(lang, 'navAdd'))}">
            <span class="nav-center-plus">${icon('plus', 20)}</span>
          </button>
          ${mobileNavItems.slice(2).map(renderMobileNavTab).join('')}
        </div>
      </nav>
    </div>
  `;

  restoreFocusState(shellRoot, focusSaved);
  updateKeyboardOpenState();
}

function renderTxDetailModal() {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.selectedTxId) {
    if (txDetailDialog.open) txDetailDialog.close();
    txDetailDialog.innerHTML = '';
    return;
  }

  const html = renderTxDetailSheet(effectiveState());
  if (!html) {
    closeTxDetail();
    return;
  }

  const wasOpen = txDetailDialog.open;
  const focusSaved = wasOpen ? captureFocusState(txDetailDialog) : null;
  const prevBody = wasOpen ? txDetailDialog.querySelector('.sheet-body') : null;
  const prevScrollTop = prevBody ? prevBody.scrollTop : 0;

  txDetailDialog.innerHTML = html;

  const nextBody = txDetailDialog.querySelector('.sheet-body');
  if (nextBody && prevScrollTop > 0) {
    nextBody.scrollTop = prevScrollTop;
  }

  if (!wasOpen) {
    cancelDialogClose(txDetailDialog);
    txDetailDialog.showModal();
    const initial = txDetailDialog.querySelector('[data-initial-focus], [data-action="start-edit-tx"], [data-action="delete-tx"]');
    initial?.focus({ preventScroll: true });
  } else {
    cancelDialogClose(txDetailDialog);
    if (focusSaved && txDetailDialog.querySelector(focusSaved.selector)) {
      restoreFocusState(txDetailDialog, focusSaved);
    } else {
      const editFocus = txDetailDialog.querySelector('[data-initial-focus]');
      editFocus?.focus({ preventScroll: true });
    }
  }
}

function renderQuickAddModal(moveInitialFocus = false) {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.quickAdd.open) {
    if (quickAddDialog.open) quickAddDialog.close();
    quickAddDialog.innerHTML = '';
    return;
  }

  const wasOpen = quickAddDialog.open;
  const focusSaved = wasOpen && !moveInitialFocus ? captureFocusState(quickAddDialog) : null;
  const prevBody = wasOpen && !moveInitialFocus ? quickAddDialog.querySelector('.sheet-body') : null;
  const prevScrollTop = prevBody ? prevBody.scrollTop : 0;
  const prevPills = wasOpen && !moveInitialFocus ? quickAddDialog.querySelector('.wallet-pills') : null;
  const prevWalletScrollLeft = prevPills ? prevPills.scrollLeft : null;
  const prevCatPills = wasOpen && !moveInitialFocus ? quickAddDialog.querySelector('.cat-pills') : null;
  const prevCatScrollLeft = prevCatPills ? prevCatPills.scrollLeft : null;

  quickAddDialog.innerHTML = renderQuickAddSheet(effectiveState());

  if (!wasOpen) {
    quickAddDialog.showModal();
  }

  const nextBody = quickAddDialog.querySelector('.sheet-body');
  if (nextBody && prevScrollTop > 0) {
    nextBody.scrollTop = prevScrollTop;
  }

  const nextPills = quickAddDialog.querySelector('.wallet-pills');
  if (nextPills) {
    if (prevWalletScrollLeft !== null) {
      nextPills.scrollLeft = prevWalletScrollLeft;
    } else {
      const activePill = nextPills.querySelector('.wallet-pill.active');
      if (activePill) {
        const containerRect = nextPills.getBoundingClientRect();
        const pillRect = activePill.getBoundingClientRect();
        nextPills.scrollLeft += pillRect.left + pillRect.width / 2 - (containerRect.left + containerRect.width / 2);
      }
    }
  }

  const nextCatPills = quickAddDialog.querySelector('.cat-pills');
  if (nextCatPills) {
    if (prevCatScrollLeft !== null) {
      nextCatPills.scrollLeft = prevCatScrollLeft;
    } else {
      const activeCatPill = nextCatPills.querySelector('.cat-pill.active');
      if (activeCatPill) {
        const containerRect = nextCatPills.getBoundingClientRect();
        const pillRect = activeCatPill.getBoundingClientRect();
        nextCatPills.scrollLeft += pillRect.left + pillRect.width / 2 - (containerRect.left + containerRect.width / 2);
      }
    }
  }

  if (!wasOpen || moveInitialFocus || (focusSaved && !quickAddDialog.querySelector(focusSaved.selector))) {
    const initialEl = quickAddDialog.querySelector('[data-initial-focus]') || quickAddDialog.querySelector('button, input, select');
    initialEl?.focus({ preventScroll: true });
  } else {
    restoreFocusState(quickAddDialog, focusSaved);
  }
}

function renderPasteModalDialog() {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.showPasteModal) {
    if (pasteDialog.open) pasteDialog.close();
    pasteDialog.innerHTML = '';
    return;
  }

  const wasOpen = pasteDialog.open;
  const focusSaved = wasOpen ? captureFocusState(pasteDialog) : null;
  pasteDialog.innerHTML = renderPasteModal(effectiveState());

  if (!wasOpen) {
    pasteDialog.showModal();
    const initialEl = pasteDialog.querySelector('[data-initial-focus]') || pasteDialog.querySelector('textarea, button');
    initialEl?.focus({ preventScroll: true });
  } else {
    restoreFocusState(pasteDialog, focusSaved);
  }
}

function renderMonthSheet() {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.monthMenuOpen) {
    if (monthDialog.open) monthDialog.close();
    monthDialog.innerHTML = '';
    return;
  }

  const lang = state.snapshot.settings?.language || 'vi';
  const recentMonths = getRecentMonths(6);
  const wasOpen = monthDialog.open;
  const focusSaved = wasOpen ? captureFocusState(monthDialog) : null;

  monthDialog.innerHTML = `
    <div class="sheet-body">
      <div class="sheet-drag-handle" aria-hidden="true"></div>
      <div class="card-header" style="margin-bottom:0;">
        <div class="card-header-main">
          <h2 id="month-sheet-title" class="card-title">${escapeHtml(t(lang, 'pickMonthTitle'))}</h2>
        </div>
        <button type="button" class="icon-btn" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
      </div>

      <div class="month-popover-nav">
        <button type="button" class="icon-btn" data-action="prev-month" aria-label="Previous month">${icon('chevronLeft', 18)}</button>
        <button type="button" class="btn btn-tinted btn-sm" data-action="current-month" style="flex:1;">${escapeHtml(t(lang, 'jumpCurrentMonth'))} (${escapeHtml(formatMonthLabel(state.currentMonthKey, lang))})</button>
        <button type="button" class="icon-btn" data-action="next-month" aria-label="Next month">${icon('chevronRight', 18)}</button>
      </div>

      <div class="month-popover-grid">
        ${recentMonths
          .map(
            (m) => `
          <button type="button" class="month-choice-btn tabular ${m === state.currentMonthKey ? 'active' : ''}" data-action="pick-month" data-month="${escapeHtml(m)}">
            ${escapeHtml(formatMonthLabel(m, lang))}
          </button>
        `
          )
          .join('')}
      </div>
    </div>
  `;

  if (!wasOpen) {
    cancelDialogClose(monthDialog);
    monthDialog.showModal();
    const initialEl = monthDialog.querySelector('.month-choice-btn.active') || monthDialog.querySelector('button');
    initialEl?.focus({ preventScroll: true });
  } else {
    cancelDialogClose(monthDialog);
    restoreFocusState(monthDialog, focusSaved);
  }
}

function closeMonthMenu() {
  state.monthMenuOpen = false;
  renderShell();
  renderSavingsLedgerModal();
  renderWalletDetailModal();
  closeDialogWithMotion(monthDialog, restoreOpenerFocus);
}

function renderWalletDetailModal(moveInitialFocus = false) {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.walletDetail?.walletId) {
    if (walletDetailDialog.open) walletDetailDialog.close();
    walletDetailDialog.innerHTML = '';
    return;
  }

  const html = renderWalletDetailSheet(effectiveState());
  if (!html) {
    closeWalletDetail();
    return;
  }

  const wasOpen = walletDetailDialog.open;
  const focusSaved = wasOpen ? captureFocusState(walletDetailDialog) : null;
  const prevScroll = wasOpen ? walletDetailDialog.querySelector('.wd-scroll-body') : null;
  const prevScrollTop = prevScroll ? prevScroll.scrollTop : 0;

  walletDetailDialog.innerHTML = html;

  const nextScroll = walletDetailDialog.querySelector('.wd-scroll-body');
  if (nextScroll && prevScrollTop > 0) {
    nextScroll.scrollTop = prevScrollTop;
  }

  if (!wasOpen) {
    cancelDialogClose(walletDetailDialog);
    walletDetailDialog.showModal();
    const initialEl =
      walletDetailDialog.querySelector('[data-action="close-modals"]') ||
      walletDetailDialog.querySelector('button');
    initialEl?.focus({ preventScroll: true });
  } else {
    cancelDialogClose(walletDetailDialog);
    if (!moveInitialFocus) {
      restoreFocusState(walletDetailDialog, focusSaved);
    }
  }
}

function openWalletDetail(walletId, openerEl = null) {
  if (!walletId) return;
  state.monthMenuOpen = false;
  if (monthDialog?.open) monthDialog.close();
  cancelDialogClose(walletDetailDialog);
  walletDetailOpener = openerEl || (document.activeElement !== document.body ? document.activeElement : null);
  syncVisualViewport();
  state.walletDetail = {
    walletId,
    typeFilter: 'all',
    categoryId: null,
  };
  renderWalletDetailModal(true);
}

function closeWalletDetail() {
  const opener = walletDetailOpener;
  walletDetailOpener = null;
  state.walletDetail = {
    walletId: null,
    typeFilter: 'all',
    categoryId: null,
  };
  closeDialogWithMotion(walletDetailDialog, () => {
    if (opener && document.contains(opener) && typeof opener.focus === 'function') {
      opener.focus({ preventScroll: true });
    }
  });
}

function renderSavingsLedgerModal(moveInitialFocus = false) {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.showSavingsLedger) {
    if (savingsLedgerDialog.open) savingsLedgerDialog.close();
    savingsLedgerDialog.innerHTML = '';
    return;
  }

  const html = renderSavingsLedgerSheet(effectiveState());
  if (!html) {
    closeSavingsLedger();
    return;
  }

  const wasOpen = savingsLedgerDialog.open;
  const focusSaved = wasOpen ? captureFocusState(savingsLedgerDialog) : null;
  const prevScroll = wasOpen ? savingsLedgerDialog.querySelector('.wd-scroll-body') : null;
  const prevScrollTop = prevScroll ? prevScroll.scrollTop : 0;

  savingsLedgerDialog.innerHTML = html;

  const nextScroll = savingsLedgerDialog.querySelector('.wd-scroll-body');
  if (nextScroll && prevScrollTop > 0) {
    nextScroll.scrollTop = prevScrollTop;
  }

  if (!wasOpen) {
    cancelDialogClose(savingsLedgerDialog);
    savingsLedgerDialog.showModal();
    const initialEl =
      savingsLedgerDialog.querySelector('[data-action="close-modals"]') ||
      savingsLedgerDialog.querySelector('button');
    initialEl?.focus({ preventScroll: true });
  } else {
    cancelDialogClose(savingsLedgerDialog);
    if (!moveInitialFocus) {
      restoreFocusState(savingsLedgerDialog, focusSaved);
    }
  }
}

function openSavingsLedger(openerEl = null) {
  state.monthMenuOpen = false;
  if (monthDialog?.open) monthDialog.close();
  cancelDialogClose(savingsLedgerDialog);
  savingsLedgerOpener = openerEl || (document.activeElement !== document.body ? document.activeElement : null);
  syncVisualViewport();
  state.showSavingsLedger = true;
  renderSavingsLedgerModal(true);
}

function closeSavingsLedger() {
  const opener = savingsLedgerOpener;
  savingsLedgerOpener = null;
  state.showSavingsLedger = false;
  closeDialogWithMotion(savingsLedgerDialog, () => {
    if (opener && document.contains(opener) && typeof opener.focus === 'function') {
      opener.focus({ preventScroll: true });
    }
  });
}

function getTodayDateKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function buildGroupOccurredAt(dateKey) {
  const now = new Date();
  const [y, m, d] = String(dateKey || getTodayDateKey()).split('-').map(Number);
  if (y && m && d) {
    return toLocalOffsetIso(y, m, d, now.getHours(), now.getMinutes());
  }
  return toLocalOffsetIso(now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes());
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      // fall through to textarea fallback
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (_) {
    return false;
  }
}

function renderGroupDetailModal(moveInitialFocus = false) {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.groupDetail.groupId) {
    if (groupDetailDialog.open) groupDetailDialog.close();
    groupDetailDialog.innerHTML = '';
    return;
  }
  const html = renderGroupDetailSheet(effectiveState());
  if (!html) {
    closeGroupDetail();
    return;
  }
  const wasOpen = groupDetailDialog.open;
  const focusSaved = wasOpen && !moveInitialFocus ? captureFocusState(groupDetailDialog) : null;
  const prevScroll = wasOpen ? groupDetailDialog.querySelector('.wd-scroll-body') : null;
  const prevScrollTop = prevScroll ? prevScroll.scrollTop : 0;

  groupDetailDialog.innerHTML = html;

  const nextScroll = groupDetailDialog.querySelector('.wd-scroll-body');
  if (nextScroll && prevScrollTop > 0) {
    nextScroll.scrollTop = prevScrollTop;
  }

  if (!wasOpen) {
    cancelDialogClose(groupDetailDialog);
    groupDetailDialog.showModal();
    const initialEl =
      groupDetailDialog.querySelector('[data-action="close-modals"]') ||
      groupDetailDialog.querySelector('button');
    initialEl?.focus({ preventScroll: true });
  } else {
    cancelDialogClose(groupDetailDialog);
    if (!moveInitialFocus) {
      restoreFocusState(groupDetailDialog, focusSaved);
    }
  }
}

function openGroupDetail(groupId, openerEl = null) {
  cancelDialogClose(groupDetailDialog);
  groupDetailOpener = openerEl || (document.activeElement !== document.body ? document.activeElement : null);
  syncVisualViewport();
  state.groupDetail = { groupId, tab: 'history' };
  renderGroupDetailModal(true);
}

function closeGroupDetail() {
  const opener = groupDetailOpener;
  groupDetailOpener = null;
  state.groupDetail = { groupId: null, tab: 'history' };
  closeDialogWithMotion(groupDetailDialog, () => {
    if (opener && document.contains(opener) && typeof opener.focus === 'function') {
      opener.focus({ preventScroll: true });
    }
  });
}

function renderGroupActionModal(moveInitialFocus = false) {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.groupAction || !state.groupAction.mode) {
    if (groupActionDialog.open) groupActionDialog.close();
    groupActionDialog.innerHTML = '';
    return;
  }
  const html = renderGroupActionSheet(effectiveState());
  if (!html) {
    closeGroupAction();
    return;
  }
  const wasOpen = groupActionDialog.open;
  const focusSaved = wasOpen && !moveInitialFocus ? captureFocusState(groupActionDialog) : null;
  const prevBody = wasOpen ? groupActionDialog.querySelector('.sheet-body') : null;
  const prevScrollTop = prevBody ? prevBody.scrollTop : 0;

  groupActionDialog.innerHTML = html;

  const nextBody = groupActionDialog.querySelector('.sheet-body');
  if (nextBody && prevScrollTop > 0) {
    nextBody.scrollTop = prevScrollTop;
  }

  if (!wasOpen) {
    cancelDialogClose(groupActionDialog);
    groupActionDialog.showModal();
    const initialEl =
      groupActionDialog.querySelector('[data-initial-focus]') ||
      groupActionDialog.querySelector('input, button');
    initialEl?.focus({ preventScroll: true });
  } else {
    cancelDialogClose(groupActionDialog);
    if (!moveInitialFocus) {
      restoreFocusState(groupActionDialog, focusSaved);
    }
  }
}

function openGroupAction(actionState, openerEl = null) {
  cancelDialogClose(groupActionDialog);
  groupActionOpener = openerEl || (document.activeElement !== document.body ? document.activeElement : null);
  syncVisualViewport();
  state.groupAction = actionState;
  renderGroupActionModal(true);
}

function closeGroupAction() {
  const opener = groupActionOpener;
  groupActionOpener = null;
  state.groupAction = null;
  closeDialogWithMotion(groupActionDialog, () => {
    if (opener && document.contains(opener) && typeof opener.focus === 'function') {
      opener.focus({ preventScroll: true });
    }
  });
}

function patchGroupCollectSummaryDom() {
  const ga = state.groupAction;
  if (!ga || ga.mode !== 'collect-form' || !groupActionDialog?.open || !state.snapshot) return;
  const group = (state.snapshot.groups || []).find((g) => g.id === ga.groupId);
  if (!group) return;
  const lang = state.snapshot.settings?.language || 'vi';
  const ledger = computeGroupLedger(group, state.snapshot.groupEntries || []);
  const amountVal = Number(String(ga.amountDigits || '').replace(/\D/g, '')) || 0;
  const isEdit = Boolean(ga.editingEntryId);
  const collectMode = isEdit ? 'single' : ga.collectMode === 'single' ? 'single' : 'batch';
  const paidIds = new Set(ga.paidMemberIds || []);
  const paidCount = ledger.activeMembers.filter((m) => paidIds.has(m.id)).length;
  const canSubmit = amountVal > 0 && (collectMode === 'batch' ? paidCount > 0 : Boolean(ga.singleMemberId));

  const previewEl = groupActionDialog.querySelector('[data-role="group-collect-preview"]');
  if (previewEl) {
    previewEl.textContent = `${paidCount}/${ledger.activeMemberCount} • ${formatVnd(paidCount * amountVal, lang)}`;
  }
  const submitBtn = groupActionDialog.querySelector('[data-role="group-collect-submit"]');
  if (submitBtn) {
    submitBtn.disabled = !canSubmit;
    submitBtn.textContent =
      collectMode === 'batch'
        ? t(lang, 'groupRecordBatchCta', { count: paidCount })
        : t(lang, 'groupSaveContribCta');
  }
}

function patchGroupExpenseSummaryDom() {
  const ga = state.groupAction;
  if (!ga || ga.mode !== 'expense-form' || !groupActionDialog?.open || !state.snapshot) return;
  const group = (state.snapshot.groups || []).find((g) => g.id === ga.groupId);
  if (!group) return;
  const lang = state.snapshot.settings?.language || 'vi';
  const ledger = computeGroupLedger(group, state.snapshot.groupEntries || []);
  const totalAmount = Number(String(ga.totalDigits || '').replace(/\D/g, '')) || 0;
  const splitMode = ga.splitMode === 'custom' ? 'custom' : 'equal';
  const selectedIds = (ga.selectedMemberIds || []).filter((id) => ledger.memberById.has(id));
  const customNums = {};
  for (const [mid, d] of Object.entries(ga.customDigits || {})) {
    customNums[mid] = Number(String(d || '').replace(/\D/g, '')) || 0;
  }
  const validation = validateExpenseAllocations({
    totalAmount,
    splitMode,
    selectedMemberIds: selectedIds,
    customAmounts: customNums,
    personalNotes: ga.personalNotes || {},
  });

  if (splitMode === 'equal') {
    const previewEl = groupActionDialog.querySelector('[data-role="group-equal-preview"]');
    if (previewEl) {
      previewEl.innerHTML =
        selectedIds.length > 0 && totalAmount > 0
          ? validation.allocations
              .map((a) => {
                const mName = ledger.memberById.get(a.memberId)?.name || '';
                return `<span class="group-equal-pill">${escapeHtml(mName)}: ${escapeHtml(formatVnd(a.amount, lang))}</span>`;
              })
              .join('')
          : `<span class="text-muted">${escapeHtml(t(lang, 'groupParticipantsLabel'))}</span>`;
    }
  } else {
    const bar = groupActionDialog.querySelector('[data-role="group-expense-validation"]');
    if (bar) {
      bar.className = `group-validation-bar is-${validation.status}`;
      const statusText =
        validation.status === 'exact'
          ? t(lang, 'splitMatchedExact')
          : validation.status === 'under'
            ? t(lang, 'splitRemainingLabel', { amount: formatVnd(validation.diff, lang) })
            : validation.status === 'over'
              ? t(lang, 'splitOverLabel', { amount: formatVnd(Math.abs(validation.diff), lang) })
              : '';
      bar.innerHTML = `
        <span class="tabular" data-role="group-validation-text">${escapeHtml(statusText)}</span>
        ${
          validation.allocSum > 0 && validation.status !== 'exact'
            ? `<button type="button" class="group-sync-total-btn tabular" data-action="group-expense-sync-total" data-sum="${validation.allocSum}">${escapeHtml(t(lang, 'groupSyncTotalBtn', { amount: formatVnd(validation.allocSum, lang) }))}</button>`
            : ''
        }
      `;
    }
  }

  const submitBtn = groupActionDialog.querySelector('[data-role="group-expense-submit"]');
  if (submitBtn) submitBtn.disabled = !validation.valid;
}

function renderWalletSheet() {
  if (!state.snapshot) return;
  ensureMount();
  if (!hasOpenWalletSheet()) {
    if (walletSheetDialog.open) walletSheetDialog.close();
    walletSheetDialog.innerHTML = '';
    return;
  }

  const html = state.subPicker
    ? renderSubPickerSheet(effectiveState())
    : state.reviewPicker
      ? renderReviewPickerSheet(effectiveState())
      : renderWalletActionSheet(effectiveState());
  if (!html) {
    resetWalletSheetFlags();
    if (walletSheetDialog.open) walletSheetDialog.close();
    walletSheetDialog.innerHTML = '';
    return;
  }

  const wasOpen = walletSheetDialog.open;
  const focusSaved = wasOpen ? captureFocusState(walletSheetDialog) : null;
  const prevBody = wasOpen ? walletSheetDialog.querySelector('.sheet-body') : null;
  const prevScrollTop = prevBody ? prevBody.scrollTop : 0;

  walletSheetDialog.innerHTML = html;

  const nextBody = walletSheetDialog.querySelector('.sheet-body');
  if (nextBody && prevScrollTop > 0) {
    nextBody.scrollTop = prevScrollTop;
  }

  if (!wasOpen) {
    cancelDialogClose(walletSheetDialog);
    walletSheetDialog.showModal();
    const initialEl = walletSheetDialog.querySelector('[data-initial-focus]') || walletSheetDialog.querySelector('input, button');
    initialEl?.focus({ preventScroll: true });
  } else {
    cancelDialogClose(walletSheetDialog);
    restoreFocusState(walletSheetDialog, focusSaved);
  }
}

function closeWalletSheet() {
  const wasSubPicker = Boolean(state.subPicker);
  resetWalletSheetFlags();
  if (!wasSubPicker) {
    renderShell();
    closeDialogWithMotion(walletSheetDialog, restoreOpenerFocus);
  } else {
    closeDialogWithMotion(walletSheetDialog);
  }
}

function resolveReviewContext(rec, overrideDraft = null) {
  const categories = state.snapshot?.categories || [];
  const wallets = state.snapshot?.wallets || [];
  const idbRules = state.snapshot?.rules || state.snapshot?.categoryRules || [];
  const txType = rec.direction === 'in' ? 'income' : 'expense';
  const compatibleCats = categories.filter((c) => c.type === txType);
  const otherWallets = wallets.filter((w) => w.id !== rec.walletId && !w.isArchived);
  const draft = overrideDraft || state.reviewDrafts[rec.id] || {};
  const defaultIsTransfer = canDefaultRecordToTransfer(rec, wallets);
  const activeMode = draft.mode || (defaultIsTransfer ? 'transfer' : 'category');
  const noteValue = draft.note ?? '';
  const rawSourceText = rec.cleanNote || rec.rawNote || rec.rawBody || '';

  let targetValue = draft.targetValue ?? '';
  let autoMatched = false;

  if (!targetValue) {
    if (activeMode === 'transfer') {
      targetValue =
        rec.suggestedTargetWalletId && otherWallets.some((w) => w.id === rec.suggestedTargetWalletId)
          ? `wallet:${rec.suggestedTargetWalletId}`
          : otherWallets[0]
            ? `wallet:${otherWallets[0].id}`
            : '';
    } else {
      const smartRes = smartCategorize({
        note: noteValue,
        rawText: rawSourceText,
        type: txType,
        categories,
        idbRules,
      });
      const defaultCatId =
        smartRes.matched && smartRes.categoryId
          ? smartRes.categoryId
          : rec.suggestedCategoryId && compatibleCats.some((c) => c.id === rec.suggestedCategoryId)
            ? rec.suggestedCategoryId
            : smartRes.categoryId || compatibleCats[0]?.id || '';
      targetValue = defaultCatId ? `cat:${defaultCatId}` : '';
      autoMatched = Boolean(smartRes.matched);
    }
  } else if (activeMode === 'category') {
    autoMatched = Boolean(draft.autoMatched && !draft.manualCategoryOverride);
  }

  return {
    txType,
    activeMode,
    noteValue,
    targetValue,
    autoMatched,
    manualCategoryOverride: Boolean(draft.manualCategoryOverride),
    hasUserManuallySelectedType: Boolean(draft.hasUserManuallySelectedType),
  };
}

function patchReviewCardFromInput(card, rec, nextNote) {
  if (!rec || !state.snapshot) return;
  const lang = state.snapshot.settings?.language || 'vi';
  const categories = state.snapshot.categories || [];
  const wallets = state.snapshot.wallets || [];
  const idbRules = state.snapshot.rules || state.snapshot.categoryRules || [];
  const prev = state.reviewDrafts[rec.id] || {};
  const ctx = resolveReviewContext(rec, { ...prev, note: nextNote });
  const rawSourceText = rec.cleanNote || rec.rawNote || rec.rawBody || '';
  const defaultIsTransfer = canDefaultRecordToTransfer(rec, wallets);
  const defaultMode = defaultIsTransfer ? 'transfer' : 'category';
  const prevMode = prev.mode || ctx.activeMode || defaultMode;
  const hasManualType = Boolean(prev.hasUserManuallySelectedType);

  let nextMode = prevMode;
  let nextTarget = prev.targetValue || ctx.targetValue;
  let manualCategoryOverride = Boolean(prev.manualCategoryOverride);
  let autoMatched = Boolean(prev.autoMatched);

  if (!hasManualType) {
    const transferIntent = detectNoteTransferIntent(nextNote, wallets, rec.walletId);
    if (transferIntent.isTransferIntent) {
      nextMode = 'transfer';
      nextTarget = transferIntent.targetWalletId ? `wallet:${transferIntent.targetWalletId}` : '';
      manualCategoryOverride = false;
      autoMatched = false;
    } else {
      const noteOnlySmart = smartCategorize({
        note: nextNote,
        rawText: '',
        type: ctx.txType,
        categories,
        idbRules,
      });

      if (noteOnlySmart.matched && noteOnlySmart.categoryId) {
        nextMode = 'category';
        if (!manualCategoryOverride || prevMode === 'transfer') {
          nextTarget = `cat:${noteOnlySmart.categoryId}`;
          manualCategoryOverride = false;
          autoMatched = true;
        }
      } else if (!String(nextNote || '').trim() && defaultMode === 'transfer') {
        const otherWallets = wallets.filter((w) => w.id !== rec.walletId && !w.isArchived);
        const validSuggestedId =
          rec.suggestedTargetWalletId && otherWallets.some((w) => w.id === rec.suggestedTargetWalletId)
            ? rec.suggestedTargetWalletId
            : otherWallets[0]?.id || '';
        nextMode = 'transfer';
        nextTarget = validSuggestedId ? `wallet:${validSuggestedId}` : '';
        manualCategoryOverride = false;
        autoMatched = false;
      } else if (defaultMode === 'category' && prevMode === 'transfer') {
        nextMode = 'category';
        manualCategoryOverride = false;
        const smartRes = smartCategorize({
          note: nextNote,
          rawText: rawSourceText,
          type: ctx.txType,
          categories,
          idbRules,
        });
        const compatibleCats = categories.filter((c) => c.type === ctx.txType);
        const fallbackCatId = ctx.txType === 'income' ? 'cat_other_inc' : 'cat_other_exp';
        const validFallbackCat =
          compatibleCats.find((c) => c.id === fallbackCatId)?.id || compatibleCats[0]?.id || '';
        const catId = smartRes.matched && smartRes.categoryId
          ? smartRes.categoryId
          : rec.suggestedCategoryId && rec.suggestedCategoryId !== fallbackCatId
            ? rec.suggestedCategoryId
            : smartRes.categoryId || validFallbackCat;
        nextTarget = catId ? `cat:${catId}` : '';
        autoMatched = Boolean(smartRes.matched);
      } else if (nextMode === 'category' && !manualCategoryOverride) {
        const smartRes = smartCategorize({
          note: nextNote,
          rawText: rawSourceText,
          type: ctx.txType,
          categories,
          idbRules,
        });
        if (smartRes.categoryId) {
          nextTarget = `cat:${smartRes.categoryId}`;
        }
        autoMatched = Boolean(smartRes.matched);
      }
    }
  } else if (nextMode === 'category' && !manualCategoryOverride) {
    const smartRes = smartCategorize({
      note: nextNote,
      rawText: rawSourceText,
      type: ctx.txType,
      categories,
      idbRules,
    });
    if (smartRes.categoryId) {
      nextTarget = `cat:${smartRes.categoryId}`;
    }
    autoMatched = Boolean(smartRes.matched);
  }

  const draft = {
    ...prev,
    mode: nextMode,
    note: nextNote,
    targetValue: nextTarget,
    manualCategoryOverride,
    autoMatched,
    hasUserManuallySelectedType: hasManualType,
  };

  state.reviewDrafts[rec.id] = draft;

  if (!card) return;
  const normNote = normalizeVietnamese(nextNote);
  card.querySelectorAll('.review-quick-tag').forEach((btn) => {
    const tag = btn.getAttribute('data-tag') || '';
    btn.classList.toggle('active', Boolean(normNote && normNote === normalizeVietnamese(tag)));
  });

  const modeChip = card.querySelector('[data-role="review-mode-chip"]');
  if (modeChip) {
    const modeLabel =
      nextMode === 'transfer'
        ? t(lang, 'typeTransfer')
        : rec.direction === 'in'
          ? t(lang, 'typeIncome')
          : t(lang, 'typeExpense');
    const modeSpan = modeChip.querySelector('span');
    if (modeSpan) modeSpan.textContent = modeLabel;
  }

  const transferBadge = card.querySelector('[data-role="review-transfer-badge"]');
  if (transferBadge) {
    transferBadge.classList.toggle('is-hidden', nextMode !== 'transfer');
  }

  const chip = card.querySelector('[data-role="review-cat-chip"]');
  if (chip) {
    if (nextMode === 'transfer') {
      const targetWalletId = draft.targetValue?.startsWith('wallet:') ? draft.targetValue.slice(7) : '';
      const selectedTargetWallet = wallets.find((w) => w.id === targetWalletId) || null;
      chip.setAttribute('data-auto', 'false');
      chip.innerHTML = renderReviewCatChipInner({
        lang,
        activeMode: 'transfer',
        selectedCat: null,
        selectedTargetWallet,
        isAutoMatched: false,
      });
    } else {
      const catId = draft.targetValue?.startsWith('cat:') ? draft.targetValue.slice(4) : '';
      const compatibleCats = categories.filter((c) => c.type === ctx.txType);
      const selectedCat = categories.find((c) => c.id === catId) || compatibleCats[0] || null;
      const isAuto = Boolean(draft.autoMatched && !draft.manualCategoryOverride);
      chip.setAttribute('data-auto', isAuto ? 'true' : 'false');
      chip.innerHTML = renderReviewCatChipInner({
        lang,
        activeMode: 'category',
        selectedCat,
        selectedTargetWallet: null,
        isAutoMatched: isAuto,
      });
    }
  }

  const splitBanner = card.querySelector('[data-role="review-split-banner"]');
  if (splitBanner) {
    const parsedSplit =
      nextMode !== 'transfer'
        ? parseItemizedNote(nextNote, rec.amount, {
            type: ctx.txType,
            categories,
            idbRules,
            rawText: rawSourceText,
          })
        : { detected: false };
    splitBanner.innerHTML = renderReviewSplitBannerInner(parsedSplit, rec.id, lang);
    splitBanner.classList.toggle('is-hidden', !parsedSplit.detected);
    const manualSplitChip = card.querySelector('.review-chip-btn--split');
    if (manualSplitChip) {
      manualSplitChip.classList.toggle('is-hidden', nextMode === 'transfer' || Boolean(parsedSplit.detected));
    }
  }
}

async function approveReviewRecord(id, card = null) {
  const rec = state.snapshot?.notificationRecords.find((r) => r.id === id);
  if (!rec) return null;
  const lang = state.snapshot?.settings?.language || 'vi';
  const noteInput = card?.querySelector('[data-field="note"]');
  const draft = state.reviewDrafts[id] || {};
  const userNote = noteInput ? noteInput.value : draft.note ?? '';
  const ctx = resolveReviewContext(rec, { ...draft, note: userNote });

  const overrides = { note: userNote };
  if (ctx.activeMode === 'transfer') {
    overrides.asTransfer = true;
    if (ctx.targetValue.startsWith('wallet:')) overrides.toWalletId = ctx.targetValue.slice(7);
  } else {
    overrides.asTransfer = false;
    if (ctx.targetValue.startsWith('cat:')) {
      overrides.categoryId = ctx.targetValue.slice(4);
    }
  }

  delete state.reviewDrafts[id];
  if (state.reviewPicker?.recordId === id) {
    closeWalletSheet();
  }

  const tx = await ledgerStore.approveNotificationRecord(id, overrides);
  if (tx) {
    if (ctx.activeMode !== 'transfer' && overrides.categoryId) {
      learnCategorization({
        note: userNote,
        rawText: rec.cleanNote || rec.rawNote || rec.rawBody || '',
        categoryId: overrides.categoryId,
        type: ctx.txType,
      });
    }
    const cat = state.snapshot?.categories.find((c) => c.id === tx.categoryId);
    const label =
      tx.type === 'transfer'
        ? t(lang, 'typeTransfer')
        : cat
          ? lang === 'vi'
            ? cat.nameVi
            : cat.nameEn
          : t(lang, 'typeExpense');
    showToast(t(lang, 'reviewApprovedToast', { category: label }));
  }
  return tx;
}

function renderDataSheet() {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.dataSheetMode) {
    if (dataSheetDialog.open) dataSheetDialog.close();
    dataSheetDialog.innerHTML = '';
    return;
  }

  const html = renderDataActionSheet(effectiveState());
  if (!html) {
    state.dataSheetMode = null;
    if (dataSheetDialog.open) dataSheetDialog.close();
    dataSheetDialog.innerHTML = '';
    return;
  }

  const wasOpen = dataSheetDialog.open;
  const focusSaved = wasOpen ? captureFocusState(dataSheetDialog) : null;
  dataSheetDialog.innerHTML = html;

  if (!wasOpen) {
    cancelDialogClose(dataSheetDialog);
    dataSheetDialog.showModal();
    const initialEl = dataSheetDialog.querySelector('[data-initial-focus]') || dataSheetDialog.querySelector('input, button');
    initialEl?.focus({ preventScroll: true });
  } else {
    cancelDialogClose(dataSheetDialog);
    restoreFocusState(dataSheetDialog, focusSaved);
  }
}

function closeDataSheet() {
  state.dataSheetMode = null;
  state.resetConfirmText = '';
  state.dataActionError = '';
  closeDialogWithMotion(dataSheetDialog, restoreOpenerFocus);
}

const TP_ITEM_H = 44;
let tpIgnoreScrollUntil = 0;

function syncTimePickerSelectionInDom() {
  if (!timePickerDialog) return;
  const hour = Math.max(0, Math.min(23, Number(state.timePicker.hour) || 0));
  const minute = Math.max(0, Math.min(59, Number(state.timePicker.minute) || 0));
  const currentHHmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

  timePickerDialog.querySelectorAll('.tp-wheel-item[data-wheel="hour"]').forEach((el) => {
    const selected = Number(el.getAttribute('data-val')) === hour;
    el.classList.toggle('is-selected', selected);
    el.setAttribute('aria-selected', selected ? 'true' : 'false');
  });

  timePickerDialog.querySelectorAll('.tp-wheel-item[data-wheel="minute"]').forEach((el) => {
    const selected = Number(el.getAttribute('data-val')) === minute;
    el.classList.toggle('is-selected', selected);
    el.setAttribute('aria-selected', selected ? 'true' : 'false');
  });

  timePickerDialog.querySelectorAll('.tp-preset-chip').forEach((chip) => {
    chip.classList.toggle('active', chip.getAttribute('data-time') === currentHHmm);
  });
}

function attachTimePickerWheelListeners() {
  if (!timePickerDialog) return;
  ['hour', 'minute'].forEach((wheel) => {
    const col = timePickerDialog.querySelector(`.tp-wheel-col[data-wheel="${wheel}"]`);
    if (!col) return;
    const maxVal = wheel === 'hour' ? 23 : 59;
    col.addEventListener(
      'scroll',
      () => {
        if (Date.now() < tpIgnoreScrollUntil) return;
        const idx = Math.max(0, Math.min(maxVal, Math.round(col.scrollTop / TP_ITEM_H)));
        if (state.timePicker[wheel] !== idx) {
          state.timePicker[wheel] = idx;
          syncTimePickerSelectionInDom();
        }
      },
      { passive: true }
    );
  });
}

function renderTimePickerDialog() {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.timePicker.open) {
    if (timePickerDialog.open) timePickerDialog.close();
    timePickerDialog.innerHTML = '';
    return;
  }

  const html = renderTimePickerSheet(effectiveState());
  if (!html) {
    state.timePicker.open = false;
    if (timePickerDialog.open) timePickerDialog.close();
    timePickerDialog.innerHTML = '';
    return;
  }

  const wasOpen = timePickerDialog.open;
  timePickerDialog.innerHTML = html;
  attachTimePickerWheelListeners();

  if (!wasOpen) {
    cancelDialogClose(timePickerDialog);
    timePickerDialog.showModal();
    const hourCol = timePickerDialog.querySelector('.tp-wheel-col[data-wheel="hour"]');
    const minCol = timePickerDialog.querySelector('.tp-wheel-col[data-wheel="minute"]');
    tpIgnoreScrollUntil = Date.now() + 80;
    if (hourCol) hourCol.scrollTop = state.timePicker.hour * TP_ITEM_H;
    if (minCol) minCol.scrollTop = state.timePicker.minute * TP_ITEM_H;
    syncTimePickerSelectionInDom();
    const saveBtn = timePickerDialog.querySelector('[data-action="save-time-picker"]');
    saveBtn?.focus({ preventScroll: true });
  } else {
    cancelDialogClose(timePickerDialog);
    syncTimePickerSelectionInDom();
  }
}

function openTimePicker(openerEl = null, opts = {}) {
  state.monthMenuOpen = false;
  if (monthDialog?.open) monthDialog.close();
  cancelDialogClose(timePickerDialog);
  const mode = opts.mode === 'tx-edit' ? 'tx-edit' : 'reminder';
  if (mode === 'reminder' && openerEl) lastDialogOpener = openerEl;
  const raw = String(
    opts.initialTime ||
      (mode === 'tx-edit' ? state.txEditDraft?.timeHHmm : state.snapshot?.settings?.dailyReminderTime) ||
      '21:00'
  );
  const m = raw.match(/^(\d{1,2}):(\d{2})$/);
  const h = m ? Math.max(0, Math.min(23, Number(m[1]))) : 21;
  const min = m ? Math.max(0, Math.min(59, Number(m[2]))) : 0;
  state.timePicker.mode = mode;
  state.timePicker.hour = h;
  state.timePicker.minute = min;
  state.timePicker.open = true;
  renderTimePickerDialog();
}

function closeTimePicker() {
  const isTxEdit = state.timePicker.mode === 'tx-edit';
  state.timePicker.open = false;
  closeDialogWithMotion(timePickerDialog, isTxEdit ? null : restoreOpenerFocus);
}

let smartDebounceTimer = null;
let smartAiReqSeq = 0;

function resetQuickAddSmartState() {
  if (smartDebounceTimer) clearTimeout(smartDebounceTimer);
  smartDebounceTimer = null;
  smartAiReqSeq += 1;
  state.quickAdd.smartText = '';
  state.quickAdd.smartItems = [];
  state.quickAdd.smartLoading = false;
  state.quickAdd.smartUsedAi = false;
  state.quickAdd.smartError = '';
  state.quickAdd.smartImageBase64 = '';
  state.quickAdd.smartImageMimeType = 'image/jpeg';
  state.quickAdd.smartImagePreview = '';
  state.quickAdd.smartEditingIdx = null;
}

function patchQuickAddSmartDom() {
  if (!state.snapshot || !quickAddDialog) return;
  const previewState = renderSmartQuickAddPreview(effectiveState());
  const previewEl = quickAddDialog.querySelector('[data-role="smart-preview"]');
  const submitBtn = quickAddDialog.querySelector('[data-role="smart-submit"]');
  const aiBtn = quickAddDialog.querySelector('[data-action="qa-smart-analyze-ai"]');
  const lang = state.snapshot.settings?.language || 'vi';
  if (previewEl) {
    previewEl.innerHTML = previewState.html;
    previewEl.classList.toggle(
      'is-hidden',
      !(previewState.hasAmount || state.quickAdd.smartLoading || state.quickAdd.smartError)
    );
  }
  if (submitBtn) {
    submitBtn.disabled = !previewState.hasAmount || Boolean(state.quickAdd.smartLoading);
    const spanEl = submitBtn.querySelector('span');
    if (spanEl) {
      spanEl.textContent =
        previewState.itemCount > 1
          ? t(lang, 'smartSaveAllBtn', { count: previewState.itemCount })
          : t(lang, 'saveTransaction');
    }
  }
  if (aiBtn) {
    const canAi = Boolean(String(state.quickAdd.smartText || '').trim() || state.quickAdd.smartImageBase64);
    aiBtn.disabled = !canAi || Boolean(state.quickAdd.smartLoading);
  }
}

async function triggerSmartAiParse({ explicit = false } = {}) {
  if (!state.snapshot || !state.quickAdd.open) return;
  const hasText = Boolean(String(state.quickAdd.smartText || '').trim());
  const hasImg = Boolean(state.quickAdd.smartImageBase64);
  if (!hasText && !hasImg) return;

  const reqId = ++smartAiReqSeq;
  state.quickAdd.smartLoading = true;
  state.quickAdd.smartError = '';
  patchQuickAddSmartDom();

  const res = await parseSmartEntryWithGemini({
    text: state.quickAdd.smartText,
    imageBase64: hasImg ? state.quickAdd.smartImageBase64 : null,
    imageMimeType: state.quickAdd.smartImageMimeType || 'image/jpeg',
    wallets: state.snapshot.wallets,
    categories: state.snapshot.categories,
    rules: state.snapshot.rules,
    defaultWalletId: state.quickAdd.walletId,
    webhookSecret: state.snapshot.settings?.webhookSecret || '',
  });

  if (reqId !== smartAiReqSeq || !state.quickAdd.open) return;
  state.quickAdd.smartLoading = false;
  state.quickAdd.smartUsedAi = Boolean(res.usedAi);

  if (res.items && res.items.length > 0) {
    state.quickAdd.smartItems = res.items;
    state.quickAdd.smartEditingIdx = null;
    state.quickAdd.smartError = '';
  } else if (explicit) {
    const lang = state.snapshot?.settings?.language || 'vi';
    state.quickAdd.smartError =
      lang === 'vi'
        ? 'Chưa nhận diện được giao dịch. Vui lòng nhập rõ số tiền (VD: phở 45k) hoặc kiểm tra Gemini API key.'
        : 'Could not detect transactions. Enter an amount (e.g. lunch 45k) or check Gemini API key.';
  }

  renderQuickAddModal();
}

function openQuickAdd(openerEl = null, preset = null) {
  state.monthMenuOpen = false;
  if (monthDialog?.open) monthDialog.close();
  cancelDialogClose(quickAddDialog);
  if (openerEl) lastDialogOpener = openerEl;
  else if (document.activeElement && document.activeElement !== document.body) {
    lastDialogOpener = document.activeElement;
  }
  if (preset && typeof preset === 'object') {
    state.quickAdd.tab = preset.tab || 'calc';
    state.quickAdd.type = preset.type || 'expense';
    state.quickAdd.calcExpr = '';
    state.quickAdd.note = '';
    state.quickAdd.overrideCategoryId = null;
    if (preset.walletId) {
      state.quickAdd.walletId = preset.walletId;
      if (state.quickAdd.toWalletId === preset.walletId) {
        state.quickAdd.toWalletId = null;
      }
    }
  }
  syncQuickAddWallets();
  syncVisualViewport();
  state.quickAdd.open = true;
  renderQuickAddModal(true);
}

function closeQuickAdd() {
  state.quickAdd.open = false;
  if (smartDebounceTimer) clearTimeout(smartDebounceTimer);
  smartDebounceTimer = null;
  smartAiReqSeq += 1;
  closeDialogWithMotion(quickAddDialog, restoreOpenerFocus);
}

function openPasteModal(openerEl = null) {
  state.monthMenuOpen = false;
  if (monthDialog?.open) monthDialog.close();
  cancelDialogClose(pasteDialog);
  if (openerEl) lastDialogOpener = openerEl;
  syncVisualViewport();
  state.pasteError = '';
  state.showPasteModal = true;
  renderPasteModalDialog();
}

function closePasteModal() {
  state.showPasteModal = false;
  state.pasteError = '';
  closeDialogWithMotion(pasteDialog, restoreOpenerFocus);
}

function openTxDetail(txId, openerEl = null) {
  state.monthMenuOpen = false;
  if (monthDialog?.open) monthDialog.close();
  cancelDialogClose(txDetailDialog);
  if (openerEl) lastDialogOpener = openerEl;
  syncVisualViewport();
  state.txEditDraft = null;
  state.selectedTxId = txId;
  renderTxDetailModal();
}

function closeTxDetail() {
  state.selectedTxId = null;
  state.txEditDraft = null;
  closeDialogWithMotion(txDetailDialog, restoreOpenerFocus);
}

let splitRowUidSeq = 0;
function nextSplitRowUid() {
  splitRowUidSeq += 1;
  return `srow_${Date.now().toString(36)}_${splitRowUidSeq}`;
}

function renderSplitBillModal() {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.splitBill.open) {
    if (splitBillDialog.open) splitBillDialog.close();
    splitBillDialog.innerHTML = '';
    return;
  }

  const html = renderSplitBillSheet(effectiveState());
  if (!html) {
    closeSplitBillModal();
    return;
  }

  const wasOpen = splitBillDialog.open;
  const focusSaved = wasOpen ? captureFocusState(splitBillDialog) : null;
  const prevBody = wasOpen ? splitBillDialog.querySelector('.sheet-body') : null;
  const prevScrollTop = prevBody ? prevBody.scrollTop : 0;

  splitBillDialog.innerHTML = html;

  const nextBody = splitBillDialog.querySelector('.sheet-body');
  if (nextBody && prevScrollTop > 0) {
    nextBody.scrollTop = prevScrollTop;
  }

  if (!wasOpen) {
    cancelDialogClose(splitBillDialog);
    splitBillDialog.showModal();
    const initialEl =
      splitBillDialog.querySelector('[data-initial-focus]') ||
      splitBillDialog.querySelector('[data-currency-input="true"]') ||
      splitBillDialog.querySelector('input, button');
    initialEl?.focus({ preventScroll: true });
  } else {
    cancelDialogClose(splitBillDialog);
    restoreFocusState(splitBillDialog, focusSaved);
  }
}

function closeSplitBillModal() {
  const wasTxMode = state.splitBill.mode === 'transaction' && Boolean(state.selectedTxId);
  state.splitBill.open = false;
  state.splitBill.busy = false;
  state.splitBill.aiLoading = false;
  closeDialogWithMotion(splitBillDialog, wasTxMode ? null : restoreOpenerFocus);
}

function patchSplitBillSummaryDom() {
  if (!splitBillDialog || !state.splitBill.open || !state.snapshot) return;
  const lang = state.snapshot.settings?.language || 'vi';
  const computed = computeSplitBillState(state.splitBill, state.snapshot.categories, lang);

  const pillEl = splitBillDialog.querySelector('[data-role="split-status-pill"]');
  if (pillEl) {
    if (computed.status === 'exact') {
      pillEl.innerHTML = `<span class="split-status-pill is-exact">${escapeHtml(t(lang, 'splitMatchedExact'))}</span>`;
    } else if (computed.status === 'under') {
      pillEl.innerHTML = `<span class="split-status-pill is-under tabular">${escapeHtml(
        t(lang, 'splitRemainingLabel', { amount: formatVnd(computed.remaining, lang) })
      )}</span>`;
    } else {
      pillEl.innerHTML = `<span class="split-status-pill is-over tabular">${escapeHtml(
        t(lang, 'splitOverLabel', { amount: formatVnd(Math.abs(computed.remaining), lang) })
      )}</span>`;
    }
  }

  const remBar = splitBillDialog.querySelector('[data-role="split-remaining-bar"]');
  if (remBar) {
    remBar.classList.toggle('is-hidden', computed.remaining <= 0);
    const remBtnSpan = remBar.querySelector('button span');
    if (remBtnSpan) {
      remBtnSpan.textContent = `${t(lang, 'splitAddRemainingBtn')} (${formatVnd(Math.max(0, computed.remaining), lang)})`;
    }
  }

  const mergePreviewEl = splitBillDialog.querySelector('[data-role="split-merge-preview"]');
  if (mergePreviewEl) {
    mergePreviewEl.textContent = computed.mergePreviewText;
    mergePreviewEl.classList.toggle('is-hidden', !computed.mergePreviewText);
  }

  const confirmBtn = splitBillDialog.querySelector('[data-role="split-confirm-btn"]');
  if (confirmBtn) {
    confirmBtn.disabled = !computed.canConfirm;
    confirmBtn.textContent = computed.ctaText;
  }

  const removeBtns = splitBillDialog.querySelectorAll('[data-action="split-remove-row"]');
  removeBtns.forEach((btn) => {
    btn.disabled = state.splitBill.items.length <= 1;
  });
}

function openSplitFromReview(recordId, openerEl = null) {
  if (!state.snapshot) return;
  const rec = state.snapshot.notificationRecords.find((r) => r.id === recordId);
  if (!rec || rec.status === 'approved') return;

  if (openerEl) lastDialogOpener = openerEl;
  syncVisualViewport();

  const card = document.querySelector(`article[data-record-id="${CSS.escape(recordId)}"]`);
  const domNote = card?.querySelector('[data-field="note"]')?.value;
  const draft = state.reviewDrafts[recordId] || {};
  const noteVal = domNote !== undefined ? domNote : draft.note ?? '';
  const txType = rec.direction === 'in' ? 'income' : 'expense';
  const compatCats = (state.snapshot.categories || []).filter((c) => c.type === txType);
  const ctx = resolveReviewContext(rec, { ...draft, note: noteVal });
  const selectedCatId = ctx.targetValue?.startsWith('cat:')
    ? ctx.targetValue.slice(4)
    : compatCats[0]?.id || null;

  const idbRules = state.snapshot.rules || state.snapshot.categoryRules || [];
  const rawSource = rec.cleanNote || rec.rawNote || rec.rawBody || '';
  const parsed = parseItemizedNote(noteVal, rec.amount, {
    type: txType,
    categories: state.snapshot.categories,
    idbRules,
    rawText: rawSource,
  });

  const cleanDraftLabel = String(noteVal || '').trim();
  const items =
    parsed.items.length >= 1
      ? parsed.items.map((item) => ({
          uid: nextSplitRowUid(),
          label: item.label,
          amountDigits: String(item.amount),
          categoryId: item.categoryId || selectedCatId,
          manualCategoryOverride: false,
        }))
      : [
          {
            uid: nextSplitRowUid(),
            label: cleanDraftLabel,
            amountDigits: '',
            categoryId: selectedCatId,
            manualCategoryOverride: false,
          },
          {
            uid: nextSplitRowUid(),
            label: '',
            amountDigits: '',
            categoryId: compatCats.find((c) => c.id !== selectedCatId)?.id || selectedCatId,
            manualCategoryOverride: false,
          },
        ];

  state.splitBill = {
    open: true,
    mode: 'pending',
    sourceId: rec.id,
    txType,
    walletId: rec.walletId,
    totalAmount: Math.max(0, Math.round(Number(rec.amount) || 0)),
    prefix: parsed.prefix || '',
    fallbackLabel: cleanDraftLabel || rec.cleanNote || '',
    mergeSameCategory: false,
    items,
    busy: false,
    aiLoading: false,
  };
  renderSplitBillModal();
}

function openSplitFromTransaction(txId, openerEl = null) {
  if (!state.snapshot) return;
  const tx = state.snapshot.transactions.find((tItem) => tItem.id === txId);
  if (!tx || tx.type === 'transfer' || Math.round(Number(tx.amount) || 0) < 2) return;

  if (openerEl) lastDialogOpener = openerEl;
  syncVisualViewport();

  const txType = tx.type === 'income' ? 'income' : 'expense';
  const compatCats = (state.snapshot.categories || []).filter((c) => c.type === txType);
  const defaultCatId =
    compatCats.find((c) => c.id === tx.categoryId)?.id || compatCats[0]?.id || null;
  const idbRules = state.snapshot.rules || state.snapshot.categoryRules || [];
  const rawSource = tx.rawBankSms || tx.rawBody || tx.rawNote || '';
  const parsed = parseItemizedNote(tx.note || '', tx.amount, {
    type: txType,
    categories: state.snapshot.categories,
    idbRules,
    rawText: rawSource,
  });

  const cleanTxNote = String(tx.note || '').trim();
  const items =
    parsed.items.length >= 1
      ? parsed.items.map((item) => ({
          uid: nextSplitRowUid(),
          label: item.label,
          amountDigits: String(item.amount),
          categoryId: item.categoryId || defaultCatId,
          manualCategoryOverride: false,
        }))
      : [
          {
            uid: nextSplitRowUid(),
            label: cleanTxNote,
            amountDigits: '',
            categoryId: defaultCatId,
            manualCategoryOverride: false,
          },
          {
            uid: nextSplitRowUid(),
            label: '',
            amountDigits: '',
            categoryId: compatCats.find((c) => c.id !== defaultCatId)?.id || defaultCatId,
            manualCategoryOverride: false,
          },
        ];

  state.splitBill = {
    open: true,
    mode: 'transaction',
    sourceId: tx.id,
    txType,
    walletId: tx.walletId,
    totalAmount: Math.max(0, Math.round(Number(tx.amount) || 0)),
    prefix: parsed.prefix || '',
    fallbackLabel: cleanTxNote,
    mergeSameCategory: false,
    items,
    busy: false,
    aiLoading: false,
  };
  renderSplitBillModal();
}

async function runSplitBillAiCategorize() {
  if (!state.splitBill.open || !state.snapshot || state.splitBill.aiLoading) return;
  const lang = state.snapshot.settings?.language || 'vi';
  const promptParts = state.splitBill.items
    .map((row, idx) => {
      const label = String(row.label || '').trim() || `${lang === 'vi' ? 'Mục' : 'Item'} ${idx + 1}`;
      const digits = String(row.amountDigits || '').replace(/\D/g, '');
      const amt = digits ? parseInt(digits, 10) : 1000;
      return `${label} ${amt}đ`;
    })
    .filter(Boolean);
  if (promptParts.length === 0) return;

  const text = state.splitBill.prefix
    ? `${state.splitBill.prefix}: ${promptParts.join(', ')}`
    : promptParts.join(', ');

  state.splitBill.aiLoading = true;
  renderSplitBillModal();

  try {
    const res = await parseSmartEntryWithGemini({
      text,
      wallets: state.snapshot.wallets,
      categories: state.snapshot.categories,
      rules: state.snapshot.rules || [],
      defaultWalletId: state.splitBill.walletId,
      webhookSecret: state.snapshot.settings?.webhookSecret || '',
    });

    if (Array.isArray(res?.items) && res.items.length > 0) {
      const compatCats = (state.snapshot.categories || []).filter(
        (c) => c.type === state.splitBill.txType
      );
      state.splitBill.items.forEach((row, idx) => {
        const byName = res.items.find(
          (aiItem) =>
            normalizeVietnamese(aiItem.note) &&
            normalizeVietnamese(aiItem.note) === normalizeVietnamese(row.label)
        );
        const matched = byName || res.items[idx] || null;
        if (matched?.categoryId && compatCats.some((c) => c.id === matched.categoryId)) {
          row.categoryId = matched.categoryId;
          row.manualCategoryOverride = false;
        }
      });
      showToast(t(lang, 'splitAiDoneToast'));
    }
  } finally {
    state.splitBill.aiLoading = false;
    if (state.splitBill.open) renderSplitBillModal();
  }
}

async function confirmSplitBill() {
  if (!state.splitBill.open || !state.snapshot || state.splitBill.busy) return;
  const lang = state.snapshot.settings?.language || 'vi';
  const computed = computeSplitBillState(state.splitBill, state.snapshot.categories, lang);
  if (!computed.canConfirm) return;

  let payload;
  try {
    payload = buildSplitTransactionsPayload({
      items: computed.validRows,
      prefix: state.splitBill.prefix,
      mergeSameCategory: state.splitBill.mergeSameCategory,
      totalAmount: computed.totalAmount,
      fallbackLabel: state.splitBill.fallbackLabel,
    });
  } catch (err) {
    showToast(err?.message || 'Invalid split');
    return;
  }

  state.splitBill.busy = true;
  const confirmBtn = splitBillDialog?.querySelector('[data-role="split-confirm-btn"]');
  if (confirmBtn) confirmBtn.disabled = true;

  try {
    const sourceMode = state.splitBill.mode;
    const sourceId = state.splitBill.sourceId;
    const txType = state.splitBill.txType;

    if (sourceMode === 'pending') {
      await ledgerStore.approveNotificationRecordSplit(sourceId, payload);
      delete state.reviewDrafts[sourceId];
      for (const item of payload) {
        if (item.categoryId && item.rawLabel) {
          learnCategorization({
            note: item.rawLabel,
            rawText: '',
            categoryId: item.categoryId,
            type: txType,
          });
        }
      }
      state.splitBill.open = false;
      state.splitBill.busy = false;
      closeDialogWithMotion(splitBillDialog, restoreOpenerFocus);
    } else {
      await ledgerStore.splitExistingTransaction(sourceId, payload);
      state.splitBill.open = false;
      state.splitBill.busy = false;
      state.selectedTxId = null;
      state.txEditDraft = null;
      closeDialogWithMotion(splitBillDialog, null);
      closeDialogWithMotion(txDetailDialog, restoreOpenerFocus);
    }

    showToast(t(lang, 'splitSuccessToast', { count: payload.length }));
  } catch (err) {
    state.splitBill.busy = false;
    if (confirmBtn) confirmBtn.disabled = false;
    showToast(err?.message || 'Failed');
  }
}

function renderAll() {
  renderShell();
  renderSavingsLedgerModal();
  renderWalletDetailModal();
  renderGroupDetailModal();
  renderGroupActionModal();
  renderQuickAddModal();
  renderPasteModalDialog();
  renderTxDetailModal();
  renderSplitBillModal();
  renderMonthSheet();
  renderWalletSheet();
  renderDataSheet();
  renderTimePickerDialog();
  renderToast();
}

async function refreshSnapshot() {
  state.snapshot = await ledgerStore.getSnapshot();
  syncQuickAddWallets();
  syncAndroidReminderState(state.snapshot);
  renderAll();
}

async function commitPendingDelete() {
  if (!state.pendingDelete) return;
  const { txId, timer } = state.pendingDelete;
  clearTimeout(timer);
  state.pendingDelete = null;
  await ledgerStore.deleteTransaction(txId);
}

async function saveQuickAddCalc() {
  const digits = String(state.quickAdd.calcExpr || '').replace(/\D/g, '').slice(0, 12);
  const amount = digits ? parseInt(digits, 10) : 0;
  if (!amount || amount <= 0) return;
  syncQuickAddWallets();
  if (!state.quickAdd.walletId) return;
  if (
    state.quickAdd.type === 'transfer' &&
    (!state.quickAdd.toWalletId || state.quickAdd.toWalletId === state.quickAdd.walletId)
  ) {
    return;
  }
  const lang = state.snapshot?.settings?.language || 'vi';
  const tx = await ledgerStore.addManualTransaction({
    type: state.quickAdd.type,
    amount,
    walletId: state.quickAdd.walletId,
    toWalletId: state.quickAdd.type === 'transfer' ? state.quickAdd.toWalletId : null,
    categoryId: state.quickAdd.overrideCategoryId,
    note: state.quickAdd.note,
    source: 'manual',
  });
  const cat = state.snapshot.categories.find((c) => c.id === tx.categoryId);
  const catLabel = cat ? (lang === 'vi' ? cat.nameVi : cat.nameEn) : t(lang, 'typeTransfer');
  state.quickAdd.calcExpr = '';
  state.quickAdd.note = '';
  state.quickAdd.overrideCategoryId = null;
  closeQuickAdd();
  showToast(t(lang, 'savedToast', { category: catLabel }));
}

function downloadFile(filename, content, mimeType) {
  if (isAndroidApp() && exportFileNative(filename, content, mimeType)) {
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

let androidDrainInFlight = false;

async function drainAndroidNotifications() {
  if (!isAndroidApp() || androidDrainInFlight) return 0;
  androidDrainInFlight = true;
  try {
    const items = consumeAndroidNotifications();
    if (items.length === 0) return 0;
    const uniqueItems = deduplicateNotificationBatch(items);
    const createdRecords = [];
    for (const item of uniqueItems) {
      const res = await ledgerStore.ingestRawNotification({
        app: item.app || '',
        title: item.title || '',
        body: item.body || '',
        serverId: item.id || null,
        receivedAt: item.receivedAt || null,
      });
      if (res.status === 'created' && res.record) {
        createdRecords.push(res.record);
      }
    }
    if (createdRecords.length > 0) {
      await refreshSnapshot();
      await notifyBalanceFluctuations(createdRecords);
    }
    return createdRecords.length;
  } finally {
    androidDrainInFlight = false;
  }
}

const notifiedRecordIds = new Set();

async function notifyBalanceFluctuations(records) {
  if (!Array.isArray(records) || records.length === 0) return;
  const fresh = records.filter((r) => r && r.id && !notifiedRecordIds.has(r.id));
  if (fresh.length === 0) return;
  for (const r of fresh) notifiedRecordIds.add(r.id);

  const snap = state.snapshot || (await ledgerStore.getSnapshot());
  const lang = snap.settings?.language || 'vi';
  const walletMap = new Map((snap.wallets || []).map((w) => [w.id, w]));

  const latest = fresh[0];
  const walletName = walletMap.get(latest.walletId)?.name || latest.provider.toUpperCase();
  const signedAmt = `${latest.direction === 'in' ? '+' : '-'}${formatVnd(latest.amount, lang)}`;

  const toastMsg =
    fresh.length === 1
      ? t(lang, 'newFluctuationSingleToast', { wallet: walletName, amount: signedAmt })
      : t(lang, 'newFluctuationsToast', { count: fresh.length });

  const viewingPendingReview = state.route === 'review' && state.reviewTab === 'pending';
  if (!viewingPendingReview) {
    showToast(toastMsg, {
      actionLabel: t(lang, 'reviewNowAction'),
      actionName: 'open-review',
      durationMs: 2800,
    });
  }

  if (!isAndroidApp() && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    const title =
      fresh.length === 1
        ? `${walletName} ${signedAmt}`
        : t(lang, 'newFluctuationsToast', { count: fresh.length });
    const body =
      fresh.length === 1
        ? [
            latest.cleanNote || latest.rawNote,
            latest.balanceAfter != null
              ? t(lang, 'reportedBalanceAfter', { amount: formatVnd(latest.balanceAfter, lang) })
              : '',
          ]
            .filter(Boolean)
            .join(' • ')
        : fresh
            .slice(0, 3)
            .map((r) => {
              const w = walletMap.get(r.walletId)?.name || r.provider.toUpperCase();
              return `${w}: ${r.direction === 'in' ? '+' : '-'}${formatVnd(r.amount, lang)}`;
            })
            .join('\n');

    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg?.showNotification) {
        await reg.showNotification(title, {
          body,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          tag: fresh.length === 1 ? `iet-fluct-${latest.id}` : 'iet-fluct-batch',
          renotify: true,
          data: { url: '/review' },
        });
      } else {
        new Notification(title, { body });
      }
    } catch (_) {
      // ignore Notification API restrictions
    }
  }
}

function syncAndroidReminderState(snapshot, forceReschedule = false) {
  if (!isAndroidApp() || !snapshot) return;
  const pendingCount = deduplicatePendingRecords(snapshot.notificationRecords).length;
  const summary = buildDailyReminderSnapshot(snapshot, { pendingCount });
  syncNativeDailySummary(summary);

  const enabled = Boolean(snapshot.settings?.dailyReminderEnabled);
  const time = String(snapshot.settings?.dailyReminderTime || '21:00');
  const scheduleKey = `${enabled}|${time}`;
  if (forceReschedule || scheduleKey !== lastSyncedReminderScheduleKey) {
    lastSyncedReminderScheduleKey = scheduleKey;
    scheduleNativeDailyReminder(enabled, time);
  }
}

async function triggerReminderNotification(isTest = false) {
  const snap = await ledgerStore.getSnapshot();
  const lang = snap.settings.language || 'vi';
  const pendingCount = deduplicatePendingRecords(snap.notificationRecords).length;
  const summary = buildDailyReminderSnapshot(snap, { pendingCount });
  const mask = (v) => (summary.hideBalance ? '•••••• ₫' : formatVnd(v, lang));
  const now = new Date();
  const ddMM = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}`;

  const title = lang === 'vi' ? `Tổng kết hôm nay (${ddMM})` : `Daily Summary (${ddMM})`;
  const body =
    lang === 'vi'
      ? summary.txCount > 0
        ? `Chi: -${mask(summary.totalExpense)} • Thu: +${mask(summary.totalIncome)} | Tổng: ${mask(summary.totalBalance)}`
        : `Chưa có GD hôm nay | Tổng: ${mask(summary.totalBalance)}`
      : summary.txCount > 0
        ? `Spent: -${mask(summary.totalExpense)} • In: +${mask(summary.totalIncome)} | Total: ${mask(summary.totalBalance)}`
        : `No transactions today | Total: ${mask(summary.totalBalance)}`;

  if ('Notification' in window && Notification.permission === 'granted') {
    const reg = await navigator.serviceWorker?.getRegistration();
    const targetUrl = pendingCount > 0 ? '/review' : '/';
    if (reg?.showNotification) {
      await reg.showNotification(title, { body, icon: '/icons/icon-192.png', data: { url: targetUrl } });
    } else {
      new Notification(title, { body });
    }
    if (isTest) showToast(title);
  } else if (isTest) {
    showToast(`${title}: ${body}`);
  }
}

function startDailyReminderLoop() {
  if (isAndroidApp()) return;
  setInterval(async () => {
    if (!state.snapshot?.settings?.dailyReminderEnabled) return;
    const target = state.snapshot.settings.dailyReminderTime || '21:00';
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const todayStamp = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    const sentKey = `iet_reminder_sent_${todayStamp}_${target}`;
    if (hhmm === target && !localStorage.getItem(sentKey)) {
      localStorage.setItem(sentKey, '1');
      await triggerReminderNotification(false);
    }
  }, 30_000);
}

async function simulateBidvAndMomo() {
  const sampleBidv =
    'TK 215xxx3578 tai BIDV -600,000VND vao 18:17 29/11/2026. So du:22,630VND. ND: MB-TKThe PSP2607511900000418_TA MINH DUC, tai MoMo. ND TA MINH DUC Chuyen tien -CT';
  const sampleMomo =
    'Nạp tiền thành công +600.000đ vào Ví MoMo từ BIDV lúc 18:17 29/11/2026. Số dư ví: 1.250.000đ.';

  const secret = state.snapshot?.settings?.webhookSecret || 'iet-s23-local-secret';
  let pulled = 0;
  try {
    await fetch('/api/ingest/notification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ app: 'BIDV SmartBanking', title: 'BIDV', body: sampleBidv }),
    });
    await fetch('/api/ingest/notification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ app: 'MoMo', title: 'MoMo', body: sampleMomo }),
    });
    const cycle = await runSyncCycle();
    pulled = cycle?.pullResult?.pulled || 0;
  } catch (_) {
    // local fallback below
  }

  if (pulled === 0) {
    const localCreated = [];
    const res1 = await ledgerStore.ingestRawNotification({ app: 'BIDV SmartBanking', body: sampleBidv });
    if (res1.status === 'created' && res1.record) localCreated.push(res1.record);
    const res2 = await ledgerStore.ingestRawNotification({ app: 'MoMo', body: sampleMomo });
    if (res2.status === 'created' && res2.record) localCreated.push(res2.record);

    if (localCreated.length > 0) {
      await notifyBalanceFluctuations(localCreated);
      return;
    }

    const lang = state.snapshot?.settings?.language || 'vi';
    if (!(state.route === 'review' && state.reviewTab === 'pending')) {
      showToast(t(lang, 'simulateSuccess'), {
        actionLabel: t(lang, 'reviewNowAction'),
        actionName: 'open-review',
        durationMs: 2800,
      });
    }
  }
}

function splitPasteMessages(rawBlock) {
  const paragraphs = rawBlock
    .split(/\n\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks = [];
  for (const para of paragraphs) {
    const lines = para.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 1) {
      const parsedLines = lines.filter((l) => parseBankNotification({ body: l })?.amount);
      if (parsedLines.length >= 2) {
        chunks.push(...lines);
        continue;
      }
    }
    chunks.push(para);
  }
  return chunks;
}

// Event Delegation
document.addEventListener('click', async (e) => {
  if (state.monthMenuOpen && !e.target.closest('.month-pill-wrap') && !e.target.closest('#month-sheet-dialog')) {
    closeMonthMenu();
  }
  if ((state.activeDailyChartDay || state.activeMomChartDay) && !e.target.closest('.chart-wrap')) {
    dismissChartTooltipsInDom();
  }

  const navEl = e.target.closest('[data-nav]');
  if (navEl) {
    if (navEl.tagName === 'A' && (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) {
      return;
    }
    e.preventDefault();
    navigate(navEl.getAttribute('data-nav'));
    return;
  }

  const actionEl = e.target.closest('[data-action]');
  if (!actionEl) return;
  const action = actionEl.getAttribute('data-action');
  const lang = state.snapshot?.settings?.language || 'vi';

  if (action === 'close-modals') {
    const ownerDialog = actionEl.closest('dialog');
    if (ownerDialog === timePickerDialog) {
      closeTimePicker();
      return;
    }
    if (ownerDialog === walletSheetDialog) {
      closeWalletSheet();
      return;
    }
    if (ownerDialog === dataSheetDialog) {
      if (!state.dataActionBusy) closeDataSheet();
      return;
    }
    if (ownerDialog === pasteDialog) {
      closePasteModal();
      return;
    }
    if (ownerDialog === txDetailDialog) {
      closeTxDetail();
      return;
    }
    if (ownerDialog === splitBillDialog) {
      closeSplitBillModal();
      return;
    }
    if (ownerDialog === quickAddDialog) {
      closeQuickAdd();
      return;
    }
    if (ownerDialog === monthDialog) {
      closeMonthMenu();
      return;
    }
    if (ownerDialog === walletDetailDialog) {
      closeWalletDetail();
      return;
    }
    if (ownerDialog === savingsLedgerDialog) {
      closeSavingsLedger();
      return;
    }
    if (ownerDialog === groupActionDialog) {
      closeGroupAction();
      return;
    }
    if (ownerDialog === groupDetailDialog) {
      closeGroupDetail();
      return;
    }
    if (state.timePicker.open) closeTimePicker();
    if (hasOpenWalletSheet()) closeWalletSheet();
    if (state.groupAction) closeGroupAction();
    if (state.splitBill.open) closeSplitBillModal();
    if (state.quickAdd.open) closeQuickAdd();
    if (state.showPasteModal) closePasteModal();
    if (state.selectedTxId) closeTxDetail();
    if (state.monthMenuOpen) closeMonthMenu();
    if (state.dataSheetMode && !state.dataActionBusy) closeDataSheet();
    if (state.walletDetail.walletId) closeWalletDetail();
    if (state.showSavingsLedger) closeSavingsLedger();
    return;
  }

  if (action === 'toggle-month-menu') {
    state.monthMenuOpen = !state.monthMenuOpen;
    if (state.monthMenuOpen) {
      lastDialogOpener = actionEl;
      renderShell();
      renderMonthSheet();
    } else {
      closeMonthMenu();
    }
  } else if (action === 'pick-month') {
    state.currentMonthKey = actionEl.getAttribute('data-month') || currentIsoMonth();
    state.selectedCalendarDate = null;
    state.walletDetail.categoryId = null;
    resetAnalyticsUiState();
    syncUrl(false);
    closeMonthMenu();
  } else if (action === 'prev-month') {
    state.currentMonthKey = shiftMonth(state.currentMonthKey, -1);
    state.selectedCalendarDate = null;
    state.walletDetail.categoryId = null;
    resetAnalyticsUiState();
    syncUrl(false);
    renderShell();
    renderWalletDetailModal();
    renderMonthSheet();
  } else if (action === 'next-month') {
    state.currentMonthKey = shiftMonth(state.currentMonthKey, 1);
    state.selectedCalendarDate = null;
    state.walletDetail.categoryId = null;
    resetAnalyticsUiState();
    syncUrl(false);
    renderShell();
    renderWalletDetailModal();
    renderMonthSheet();
  } else if (action === 'current-month') {
    state.currentMonthKey = currentIsoMonth();
    state.selectedCalendarDate = null;
    state.walletDetail.categoryId = null;
    resetAnalyticsUiState();
    syncUrl(false);
    closeMonthMenu();
  } else if (action === 'toggle-lang') {
    await ledgerStore.updateSettings({ language: lang === 'vi' ? 'en' : 'vi' });
  } else if (action === 'toggle-theme') {
    const nextTheme = state.snapshot.settings.theme === 'dark' ? 'light' : 'dark';
    await ledgerStore.updateSettings({ theme: nextTheme });
  } else if (action === 'toggle-hide-balances') {
    await ledgerStore.updateSettings({ hideBalances: !state.snapshot?.settings?.hideBalances });
  } else if (action === 'set-lang') {
    const nextLang = actionEl.getAttribute('data-lang') || 'vi';
    await ledgerStore.updateSettings({ language: nextLang });
    showToast(t(nextLang, 'settingsSavedToast'));
  } else if (action === 'set-theme') {
    await ledgerStore.updateSettings({ theme: actionEl.getAttribute('data-theme') });
    showToast(t(lang, 'settingsSavedToast'));
  } else if (action === 'open-quick-add') {
    openQuickAdd(actionEl);
  } else if (action === 'open-tx-detail') {
    openTxDetail(actionEl.getAttribute('data-tx-id'), actionEl);
  } else if (action === 'start-edit-tx') {
    const txId = actionEl.getAttribute('data-tx-id') || state.selectedTxId;
    const tx = state.snapshot?.transactions?.find((item) => item.id === txId);
    if (tx) {
      const activeWallets = (state.snapshot?.wallets || []).filter((w) => !w.isArchived);
      const hasToWallet = Boolean(tx.toWalletId && state.snapshot.wallets.some((w) => w.id === tx.toWalletId));
      const initialType = tx.type === 'transfer' && !hasToWallet ? 'expense' : tx.type;
      const dtParts = parseLocalDateTimeParts(tx.occurredAt);
      const otherWallet = activeWallets.find((w) => w.id !== tx.walletId) || null;
      const compatCats = state.snapshot.categories.filter((c) => c.type === (initialType === 'income' ? 'income' : 'expense'));
      const validCat = compatCats.find((c) => c.id === tx.categoryId) || compatCats[0] || null;
      state.txEditDraft = {
        txId: tx.id,
        type: initialType,
        amountDigits: String(Math.round(Number(tx.amount) || 0)),
        note: String(tx.note || ''),
        categoryId: initialType === 'transfer' ? null : validCat?.id || null,
        walletId: tx.walletId || activeWallets[0]?.id || null,
        toWalletId: hasToWallet ? tx.toWalletId : otherWallet?.id || null,
        dateKey: dtParts.dateKey,
        timeHHmm: dtParts.timeHHmm,
      };
      renderTxDetailModal();
    }
  } else if (action === 'cancel-edit-tx') {
    state.txEditDraft = null;
    renderTxDetailModal();
  } else if (action === 'tx-edit-type' && state.txEditDraft) {
    const nextType = actionEl.getAttribute('data-type');
    if (nextType === 'expense' || nextType === 'income' || nextType === 'transfer') {
      state.txEditDraft.type = nextType;
      if (nextType === 'transfer') {
        const activeWallets = (state.snapshot?.wallets || []).filter((w) => !w.isArchived);
        if (!state.txEditDraft.toWalletId || state.txEditDraft.toWalletId === state.txEditDraft.walletId) {
          state.txEditDraft.toWalletId = activeWallets.find((w) => w.id !== state.txEditDraft.walletId)?.id || null;
        }
      } else {
        const compatCats = (state.snapshot?.categories || []).filter((c) => c.type === nextType);
        if (!compatCats.some((c) => c.id === state.txEditDraft.categoryId)) {
          const cls = classifyTransactionInstant(
            state.txEditDraft.note,
            nextType,
            state.snapshot?.rules || [],
            state.snapshot?.categories || []
          );
          state.txEditDraft.categoryId =
            compatCats.find((c) => c.id === cls?.categoryId)?.id || compatCats[0]?.id || null;
        }
      }
      renderTxDetailModal();
    }
  } else if (action === 'tx-edit-open-picker' && state.txEditDraft) {
    const picker = actionEl.getAttribute('data-picker');
    resetWalletSheetFlags();
    state.subPicker = {
      kind: picker === 'wallet' ? 'tx-edit-wallet' : picker === 'toWallet' ? 'tx-edit-toWallet' : 'tx-edit-cat',
    };
    renderWalletSheet();
  } else if (action === 'tx-edit-open-date-picker' && state.txEditDraft) {
    resetWalletSheetFlags();
    state.subPicker = {
      kind: 'tx-edit-date',
      monthKey: String(state.txEditDraft.dateKey || currentIsoMonth()).slice(0, 7),
    };
    renderWalletSheet();
  } else if (action === 'tx-edit-open-time-picker' && state.txEditDraft) {
    openTimePicker(actionEl, { mode: 'tx-edit', initialTime: state.txEditDraft.timeHHmm || '09:00' });
  } else if (action === 'pick-sub-tx-cat' && state.txEditDraft) {
    state.txEditDraft.categoryId = actionEl.getAttribute('data-cat-id') || null;
    closeWalletSheet();
    renderTxDetailModal();
  } else if (action === 'pick-sub-tx-wallet' && state.txEditDraft) {
    const fieldName = actionEl.getAttribute('data-role-field') === 'toWalletId' ? 'toWalletId' : 'walletId';
    const wId = actionEl.getAttribute('data-wallet-id');
    if (wId) {
      state.txEditDraft[fieldName] = wId;
      if (fieldName === 'walletId' && state.txEditDraft.toWalletId === wId) {
        const activeWallets = (state.snapshot?.wallets || []).filter((w) => !w.isArchived);
        state.txEditDraft.toWalletId = activeWallets.find((w) => w.id !== wId)?.id || null;
      }
    }
    closeWalletSheet();
    renderTxDetailModal();
  } else if (action === 'pick-sub-tx-date' && state.txEditDraft) {
    const dk = actionEl.getAttribute('data-date-key');
    if (dk) state.txEditDraft.dateKey = dk;
    closeWalletSheet();
    renderTxDetailModal();
  } else if (action === 'sub-date-prev-month' && state.subPicker?.kind === 'tx-edit-date') {
    state.subPicker.monthKey = shiftMonth(state.subPicker.monthKey || currentIsoMonth(), -1);
    renderWalletSheet();
  } else if (action === 'sub-date-next-month' && state.subPicker?.kind === 'tx-edit-date') {
    state.subPicker.monthKey = shiftMonth(state.subPicker.monthKey || currentIsoMonth(), 1);
    renderWalletSheet();
  } else if (action === 'open-split-review') {
    openSplitFromReview(actionEl.getAttribute('data-record-id'), actionEl);
  } else if (action === 'open-split-tx') {
    openSplitFromTransaction(actionEl.getAttribute('data-tx-id') || state.selectedTxId, actionEl);
  } else if (action === 'split-add-row' && state.splitBill.open) {
    const txType = state.splitBill.txType === 'income' ? 'income' : 'expense';
    const compatCats = (state.snapshot?.categories || []).filter((c) => c.type === txType);
    const idbRules = state.snapshot?.rules || state.snapshot?.categoryRules || [];
    let catId = compatCats[0]?.id || null;
    if (state.splitBill.prefix) {
      const cls = smartCategorize({
        note: state.splitBill.prefix,
        rawText: '',
        type: txType,
        categories: state.snapshot?.categories || [],
        idbRules,
      });
      if (cls.categoryId) catId = cls.categoryId;
    }
    const newUid = nextSplitRowUid();
    state.splitBill.items.push({
      uid: newUid,
      label: '',
      amountDigits: '',
      categoryId: catId,
      manualCategoryOverride: false,
    });
    renderSplitBillModal();
    splitBillDialog?.querySelector(`.split-item-label-input[data-uid="${CSS.escape(newUid)}"]`)?.focus({ preventScroll: true });
  } else if (action === 'split-add-remaining' && state.splitBill.open) {
    const computed = computeSplitBillState(state.splitBill, state.snapshot?.categories || [], lang);
    if (computed.remaining > 0) {
      const txType = state.splitBill.txType === 'income' ? 'income' : 'expense';
      const compatCats = (state.snapshot?.categories || []).filter((c) => c.type === txType);
      const idbRules = state.snapshot?.rules || state.snapshot?.categoryRules || [];
      let catId = compatCats[0]?.id || null;
      if (state.splitBill.prefix) {
        const cls = smartCategorize({
          note: state.splitBill.prefix,
          rawText: '',
          type: txType,
          categories: state.snapshot?.categories || [],
          idbRules,
        });
        if (cls.categoryId) catId = cls.categoryId;
      }
      const newUid = nextSplitRowUid();
      state.splitBill.items.push({
        uid: newUid,
        label: '',
        amountDigits: String(computed.remaining),
        categoryId: catId,
        manualCategoryOverride: false,
      });
      renderSplitBillModal();
      splitBillDialog?.querySelector(`.split-item-label-input[data-uid="${CSS.escape(newUid)}"]`)?.focus({ preventScroll: true });
    }
  } else if (action === 'split-remove-row' && state.splitBill.open) {
    const uid = actionEl.getAttribute('data-uid');
    if (uid && state.splitBill.items.length > 1) {
      state.splitBill.items = state.splitBill.items.filter((row) => row.uid !== uid);
      renderSplitBillModal();
    }
  } else if (action === 'split-open-cat-picker' && state.splitBill.open) {
    const uid = actionEl.getAttribute('data-uid');
    if (uid && state.splitBill.items.some((row) => row.uid === uid)) {
      resetWalletSheetFlags();
      state.subPicker = { kind: 'split-item-cat', uid };
      renderWalletSheet();
    }
  } else if (action === 'pick-sub-split-cat' && state.splitBill.open) {
    const uid = actionEl.getAttribute('data-uid');
    const catId = actionEl.getAttribute('data-cat-id');
    const row = uid ? state.splitBill.items.find((it) => it.uid === uid) : null;
    if (row && catId) {
      row.categoryId = catId;
      row.manualCategoryOverride = true;
    }
    closeWalletSheet();
    renderSplitBillModal();
  } else if (action === 'split-clear-prefix' && state.splitBill.open) {
    state.splitBill.prefix = '';
    renderSplitBillModal();
  } else if (action === 'split-analyze-ai' && state.splitBill.open) {
    await runSplitBillAiCategorize();
  } else if (action === 'confirm-split-bill' && state.splitBill.open) {
    await confirmSplitBill();
  } else if (action === 'qa-smart-pick-image') {
    document.getElementById('qa-smart-image-input')?.click();
  } else if (action === 'qa-smart-clear-image') {
    state.quickAdd.smartImageBase64 = '';
    state.quickAdd.smartImagePreview = '';
    const fileInput = document.getElementById('qa-smart-image-input');
    if (fileInput) fileInput.value = '';
    if (state.quickAdd.smartText.trim()) {
      state.quickAdd.smartItems = parseSmartTextMulti(state.quickAdd.smartText, {
        wallets: state.snapshot.wallets,
        categories: state.snapshot.categories,
        rules: state.snapshot.rules,
        defaultWalletId: state.quickAdd.walletId,
      });
    } else {
      state.quickAdd.smartItems = [];
    }
    state.quickAdd.smartUsedAi = false;
    renderQuickAddModal();
  } else if (action === 'qa-smart-analyze-ai') {
    await triggerSmartAiParse({ explicit: true });
  } else if (action === 'qa-smart-remove-item') {
    const idx = Number(actionEl.getAttribute('data-idx'));
    if (Array.isArray(state.quickAdd.smartItems) && idx >= 0 && idx < state.quickAdd.smartItems.length) {
      state.quickAdd.smartItems.splice(idx, 1);
      if (state.quickAdd.smartEditingIdx === idx) state.quickAdd.smartEditingIdx = null;
      else if (state.quickAdd.smartEditingIdx > idx) state.quickAdd.smartEditingIdx -= 1;
      renderQuickAddModal();
    }
  } else if (action === 'qa-smart-toggle-inline') {
    const idx = Number(actionEl.getAttribute('data-idx'));
    state.quickAdd.smartEditingIdx = state.quickAdd.smartEditingIdx === idx ? null : idx;
    renderQuickAddModal();
  } else if (action === 'qa-smart-toggle-type') {
    const idx = Number(actionEl.getAttribute('data-idx'));
    const item = state.quickAdd.smartItems?.[idx];
    if (item) {
      item.type = item.type === 'income' ? 'expense' : 'income';
      const compat = (state.snapshot?.categories || []).filter((c) => c.type === item.type);
      const cls = classifyTransactionInstant(item.note, item.type, state.snapshot?.rules || [], state.snapshot?.categories || []);
      item.categoryId = compat.find((c) => c.id === cls?.categoryId)?.id || compat[0]?.id || null;
      renderQuickAddModal();
    }
  } else if (action === 'qa-smart-open-cat') {
    const idx = Number(actionEl.getAttribute('data-idx'));
    if (state.quickAdd.smartItems?.[idx]) {
      resetWalletSheetFlags();
      state.subPicker = { kind: 'smart-item-cat', idx };
      renderWalletSheet();
    }
  } else if (action === 'qa-smart-open-wallet') {
    const idx = Number(actionEl.getAttribute('data-idx'));
    if (state.quickAdd.smartItems?.[idx]) {
      resetWalletSheetFlags();
      state.subPicker = { kind: 'smart-item-wallet', idx };
      renderWalletSheet();
    }
  } else if (action === 'pick-sub-smart-cat') {
    const idx = Number(actionEl.getAttribute('data-idx'));
    const catId = actionEl.getAttribute('data-cat-id');
    if (state.quickAdd.smartItems?.[idx] && catId) {
      state.quickAdd.smartItems[idx].categoryId = catId;
    }
    closeWalletSheet();
    renderQuickAddModal();
  } else if (action === 'pick-sub-smart-wallet') {
    const idx = Number(actionEl.getAttribute('data-idx'));
    const wId = actionEl.getAttribute('data-wallet-id');
    if (state.quickAdd.smartItems?.[idx] && wId) {
      state.quickAdd.smartItems[idx].walletId = wId;
    }
    closeWalletSheet();
    renderQuickAddModal();
  } else if (action === 'qa-tab') {
    state.quickAdd.tab = actionEl.getAttribute('data-tab');
    renderQuickAddModal(true);
  } else if (action === 'qa-type') {
    state.quickAdd.type = actionEl.getAttribute('data-type');
    state.quickAdd.overrideCategoryId = null;
    renderQuickAddModal();
  } else if (action === 'qa-wallet') {
    state.quickAdd.walletId = actionEl.getAttribute('data-wallet-id');
    if (state.quickAdd.toWalletId === state.quickAdd.walletId) {
      const other = state.snapshot.wallets.find((w) => w.id !== state.quickAdd.walletId && !w.isArchived);
      if (other) state.quickAdd.toWalletId = other.id;
    }
    renderQuickAddModal();
  } else if (action === 'qa-cat-pick') {
    state.quickAdd.overrideCategoryId = actionEl.getAttribute('data-cat-id') || null;
    renderQuickAddModal();
  } else if (action === 'dismiss-toast') {
    dismissToast();
  } else if (action === 'open-review') {
    dismissToast({ immediate: true });
    state.reviewTab = 'pending';
    navigate('review');
  } else if (action === 'delete-tx') {
    const txId = actionEl.getAttribute('data-tx-id');
    closeTxDetail();
    if (state.pendingDelete) {
      await commitPendingDelete();
    }
    state.pendingDelete = {
      txId,
      timer: setTimeout(() => {
        commitPendingDelete();
      }, 5000),
    };
    renderShell();
    renderSavingsLedgerModal();
    renderWalletDetailModal();
    showToast(t(lang, 'deletedUndoToast'), {
      actionLabel: t(lang, 'undoAction'),
      actionName: 'undo-delete',
      durationMs: 3000,
    });
  } else if (action === 'undo-delete') {
    if (state.pendingDelete) {
      clearTimeout(state.pendingDelete.timer);
      state.pendingDelete = null;
      renderShell();
      renderSavingsLedgerModal();
      renderWalletDetailModal();
      showToast(t(lang, 'restoredToast'));
    }
  } else if (action === 'set-review-tab') {
    if (state.toast) dismissToast({ immediate: true });
    state.reviewTab = actionEl.getAttribute('data-tab');
    syncUrl(false);
    renderShell();
  } else if (action === 'open-paste-modal') {
    openPasteModal(actionEl);
  } else if (action === 'toggle-raw') {
    const id = actionEl.getAttribute('data-record-id');
    if (state.expandedRawIds.has(id)) state.expandedRawIds.delete(id);
    else state.expandedRawIds.add(id);
    renderShell();
  } else if (action === 'ignore-record') {
    const id = actionEl.getAttribute('data-record-id');
    const card = actionEl.closest('article[data-record-id]');
    delete state.reviewDrafts[id];
    if (state.reviewPicker?.recordId === id) closeWalletSheet();
    if (card && !prefersReducedMotion()) {
      card.classList.add('is-dismissing');
      await new Promise((r) => setTimeout(r, 140));
    }
    await ledgerStore.ignoreNotificationRecord(id);
  } else if (action === 'approve-record') {
    const id = actionEl.getAttribute('data-record-id');
    const card = actionEl.closest('article[data-record-id]');
    if (card && !prefersReducedMotion()) {
      card.classList.add('is-dismissing');
      await new Promise((r) => setTimeout(r, 140));
    }
    await approveReviewRecord(id, card);
  } else if (action === 'approve-all-pending') {
    state.reviewDrafts = {};
    state.reviewPicker = null;
    await ledgerStore.approveAllPending();
  } else if (action === 'apply-review-tag') {
    const id = actionEl.getAttribute('data-record-id');
    const tag = actionEl.getAttribute('data-tag') || '';
    const card = actionEl.closest('article[data-record-id]');
    const rec = id && state.snapshot?.notificationRecords.find((r) => r.id === id);
    if (rec) {
      const inputEl = card?.querySelector('[data-field="note"]');
      if (inputEl) inputEl.value = tag;
      patchReviewCardFromInput(card, rec, tag);
      inputEl?.focus({ preventScroll: true });
    }
  } else if (action === 'open-review-mode-picker') {
    const id = actionEl.getAttribute('data-record-id');
    if (id) {
      resetWalletSheetFlags();
      state.reviewPicker = { recordId: id, kind: 'mode' };
      lastDialogOpener = actionEl;
      renderWalletSheet();
    }
  } else if (action === 'open-review-target-picker') {
    const id = actionEl.getAttribute('data-record-id');
    if (id) {
      resetWalletSheetFlags();
      state.reviewPicker = { recordId: id, kind: 'target' };
      lastDialogOpener = actionEl;
      renderWalletSheet();
    }
  } else if (action === 'pick-review-mode') {
    const id = actionEl.getAttribute('data-record-id');
    const nextMode = actionEl.getAttribute('data-mode') || 'category';
    const rec = id && state.snapshot?.notificationRecords.find((r) => r.id === id);
    if (rec) {
      const prev = state.reviewDrafts[id] || {};
      const ctx = resolveReviewContext(rec, prev);
      let nextTarget = '';
      let autoMatched = false;
      if (nextMode === 'transfer') {
        const otherWallets = state.snapshot.wallets.filter((w) => w.id !== rec.walletId && !w.isArchived);
        const targetId =
          rec.suggestedTargetWalletId && otherWallets.some((w) => w.id === rec.suggestedTargetWalletId)
            ? rec.suggestedTargetWalletId
            : otherWallets[0]?.id || '';
        nextTarget = targetId ? `wallet:${targetId}` : '';
      } else {
        const smartRes = smartCategorize({
          note: ctx.noteValue,
          rawText: rec.cleanNote || rec.rawNote || rec.rawBody || '',
          type: ctx.txType,
          categories: state.snapshot.categories,
          idbRules: state.snapshot.rules || state.snapshot.categoryRules || [],
        });
        const catId = smartRes.categoryId || rec.suggestedCategoryId || '';
        nextTarget = catId ? `cat:${catId}` : '';
        autoMatched = Boolean(smartRes.matched);
      }
      state.reviewDrafts[id] = {
        ...prev,
        mode: nextMode,
        targetValue: nextTarget,
        manualCategoryOverride: false,
        autoMatched,
        hasUserManuallySelectedType: true,
      };
      closeWalletSheet();
    }
  } else if (action === 'pick-review-target') {
    const id = actionEl.getAttribute('data-record-id');
    const nextTarget = actionEl.getAttribute('data-target') || '';
    const rec = id && state.snapshot?.notificationRecords.find((r) => r.id === id);
    if (rec && nextTarget) {
      const prev = state.reviewDrafts[id] || {};
      const nextMode = nextTarget.startsWith('wallet:') ? 'transfer' : 'category';
      state.reviewDrafts[id] = {
        ...prev,
        mode: nextMode,
        targetValue: nextTarget,
        manualCategoryOverride: nextMode === 'category',
        autoMatched: false,
        hasUserManuallySelectedType: Boolean(prev.hasUserManuallySelectedType),
      };
      closeWalletSheet();
    }
  } else if (action === 'toggle-add-wallet') {
    const nextOpen = !state.showAddWallet;
    if (!nextOpen) {
      state.selectedWalletIcon = '';
      closeWalletSheet();
    } else {
      resetWalletSheetFlags();
      state.showAddWallet = true;
      lastDialogOpener = actionEl;
      renderWalletSheet();
    }
  } else if (action === 'open-savings-ledger') {
    openSavingsLedger(actionEl);
  } else if (action === 'set-wallet-filter') {
    const nextFilter = actionEl.getAttribute('data-filter-type') || 'all';
    if (nextFilter === 'investment') {
      openSavingsLedger(actionEl);
      return;
    }
    state.walletFilterType = nextFilter;
    renderShell();
  } else if (action === 'toggle-wallet-search') {
    state.walletSearchOpen = !state.walletSearchOpen;
    if (!state.walletSearchOpen) state.walletSearchQuery = '';
    renderShell();
    if (state.walletSearchOpen) {
      requestAnimationFrame(() => document.getElementById('wallet-search-input')?.focus());
    }
  } else if (action === 'clear-wallet-search') {
    state.walletSearchQuery = '';
    renderShell();
    requestAnimationFrame(() => document.getElementById('wallet-search-input')?.focus());
  } else if (action === 'toggle-wallets-collapsed') {
    state.walletsCollapsed = !state.walletsCollapsed;
    renderShell();
  } else if (action === 'pick-wallet-icon') {
    const iconVal = actionEl.getAttribute('data-icon') || '';
    state.selectedWalletIcon = iconVal;
    const form = actionEl.closest('form');
    if (form) {
      const iconInput = form.querySelector('input[name="icon"]');
      if (iconInput) iconInput.value = iconVal;
      form.querySelectorAll('[data-action="pick-wallet-icon"]').forEach((btn) => {
        btn.classList.toggle('active', btn === actionEl);
      });
    } else {
      renderWalletSheet();
    }
  } else if (action === 'go-create-wallet') {
    resetWalletSheetFlags();
    state.showAddWallet = true;
    lastDialogOpener = actionEl;
    navigate('overview');
    requestAnimationFrame(() => document.getElementById('add-wallet-name')?.focus());
  } else if (action === 'fill-wallet-preset') {
    const form = actionEl.closest('form');
    if (form) {
      const nameInput = form.querySelector('input[name="name"]');
      const typeSelect = form.querySelector('select[name="type"]');
      const presetInput = form.querySelector('input[name="presetId"]');
      const iconInput = form.querySelector('input[name="icon"]');
      const balanceInput = form.querySelector('input[name="openingBalance"]');
      const presetIcon = actionEl.getAttribute('data-preset-icon') || '';
      if (nameInput) nameInput.value = actionEl.getAttribute('data-preset-name') || '';
      if (typeSelect) typeSelect.value = actionEl.getAttribute('data-preset-type') || 'bank';
      if (presetInput) presetInput.value = actionEl.getAttribute('data-preset-id') || '';
      if (iconInput) iconInput.value = presetIcon;
      state.selectedWalletIcon = presetIcon;
      form.querySelectorAll('[data-action="pick-wallet-icon"]').forEach((btn) => {
        btn.classList.toggle('active', (btn.getAttribute('data-icon') || '') === presetIcon);
      });
      (balanceInput || form.querySelector('button[type="submit"]'))?.focus();
    }
  } else if (action === 'open-wallet-menu') {
    e.stopPropagation();
    const walletId = actionEl.getAttribute('data-wallet-id');
    if (walletId) {
      resetWalletSheetFlags();
      state.walletMenuId = walletId;
      lastDialogOpener = actionEl;
      renderWalletSheet();
    }
  } else if (action === 'open-wallet-detail') {
    const walletId = actionEl.getAttribute('data-wallet-id');
    if (walletId) {
      openWalletDetail(walletId, actionEl);
    }
  } else if (action === 'wallet-detail-quick-add') {
    const walletId = actionEl.getAttribute('data-wallet-id');
    const mode = actionEl.getAttribute('data-mode') === 'transfer' ? 'transfer' : 'expense';
    const activeWallets = (state.snapshot?.wallets || []).filter((w) => !w.isArchived);
    if (mode === 'transfer' && activeWallets.length < 2) {
      showToast(t(lang, 'walletDetailNeedSecondWallet'));
    } else if (walletId) {
      openQuickAdd(actionEl, { walletId, type: mode, tab: 'calc' });
    }
  } else if (action === 'wd-set-filter') {
    const nextFilter = actionEl.getAttribute('data-filter') || 'all';
    state.walletDetail.typeFilter = nextFilter;
    if (nextFilter === 'income' || nextFilter === 'transfer') {
      state.walletDetail.categoryId = null;
    }
    renderWalletDetailModal();
  } else if (action === 'wd-toggle-cat') {
    const catId = actionEl.getAttribute('data-cat-id') || null;
    const nextCatId = state.walletDetail.categoryId === catId ? null : catId;
    state.walletDetail.categoryId = nextCatId;
    if (nextCatId && (state.walletDetail.typeFilter === 'income' || state.walletDetail.typeFilter === 'transfer')) {
      state.walletDetail.typeFilter = 'all';
    }
    renderWalletDetailModal();
  } else if (action === 'wd-clear-cat') {
    state.walletDetail.categoryId = null;
    renderWalletDetailModal();
  } else if (action === 'remove-wallet') {
    const walletId = actionEl.getAttribute('data-wallet-id');
    const wasInMenu = Boolean(state.walletMenuId);
    const res = await ledgerStore.deleteOrArchiveWallet(walletId);
    if (wasInMenu || state.walletMenuId) {
      closeWalletSheet();
    }
    if (res?.wallet) {
      showToast(t(lang, 'walletRemovedToast', { name: res.wallet.name }));
    }
  } else if (action === 'edit-opening') {
    const walletId = actionEl.getAttribute('data-wallet-id');
    resetWalletSheetFlags();
    state.editingOpeningWalletId = walletId;
    if (!walletSheetDialog?.open) {
      lastDialogOpener = actionEl;
    }
    renderWalletSheet();
  } else if (action === 'toggle-add-category') {
    const nextOpen = !state.showAddCategory;
    if (nextOpen) {
      resetWalletSheetFlags();
      state.showAddCategory = true;
      lastDialogOpener = actionEl;
      renderWalletSheet();
    } else {
      closeWalletSheet();
    }
  } else if (action === 'pick-cat-icon') {
    state.selectedCatIcon = actionEl.getAttribute('data-icon') || 'tag';
    const form = actionEl.closest('form');
    if (form) {
      form.querySelectorAll('[data-action="pick-cat-icon"]').forEach((btn) => {
        btn.classList.toggle('active', btn === actionEl);
      });
    } else {
      renderWalletSheet();
    }
  } else if (action === 'pick-cat-color') {
    state.selectedCatColor = actionEl.getAttribute('data-color') || '#0EA5E9';
    const form = actionEl.closest('form');
    if (form) {
      form.querySelectorAll('[data-action="pick-cat-color"]').forEach((btn) => {
        btn.classList.toggle('active', btn === actionEl);
      });
    } else {
      renderWalletSheet();
    }
  } else if (action === 'edit-category-icon') {
    const catId = actionEl.getAttribute('data-cat-id');
    const nextCat = state.editingCategoryId === catId ? null : catId;
    if (nextCat) {
      resetWalletSheetFlags();
      state.editingCategoryId = nextCat;
      lastDialogOpener = actionEl;
      renderShell();
      renderWalletSheet();
    } else {
      closeWalletSheet();
    }
  } else if (action === 'update-cat-icon') {
    const catId = actionEl.getAttribute('data-cat-id');
    const iconName = actionEl.getAttribute('data-icon');
    if (catId && iconName) await ledgerStore.updateCategory(catId, { icon: iconName });
  } else if (action === 'update-cat-color') {
    const catId = actionEl.getAttribute('data-cat-id');
    const color = actionEl.getAttribute('data-color');
    if (catId && color) await ledgerStore.updateCategory(catId, { color });
  } else if (action === 'select-cal-day') {
    const dk = actionEl.getAttribute('data-date-key') || null;
    state.selectedCalendarDate = state.selectedCalendarDate === dk ? null : dk;
    renderShell();
  } else if (action === 'clear-cal-day') {
    state.selectedCalendarDate = null;
    renderShell();
  } else if (action === 'toggle-cal-history') {
    state.showCalendarHistory = !state.showCalendarHistory;
    renderShell();
  } else if (action === 'select-donut-cat') {
    const catId = actionEl.getAttribute('data-cat-id') || null;
    state.selectedDonutCategoryId = state.selectedDonutCategoryId === catId ? null : catId;
    renderShell();
  } else if (action === 'clear-donut-cat') {
    state.selectedDonutCategoryId = null;
    renderShell();
  } else if (action === 'chart-select-day') {
    patchChartTooltipInDom(actionEl.closest('.chart-wrap'), actionEl);
  } else if (action === 'post-recurring') {
    await ledgerStore.postRecurringForMonth(actionEl.getAttribute('data-rule-id'), state.currentMonthKey);
  } else if (action === 'set-plan-tab') {
    state.planTab = actionEl.getAttribute('data-tab') || 'reports';
    syncUrl(false);
    renderShell();
  } else if (action === 'open-group-detail') {
    const groupId = actionEl.getAttribute('data-group-id');
    if (groupId) openGroupDetail(groupId, actionEl);
  } else if (action === 'set-group-tab') {
    const nextTab = actionEl.getAttribute('data-tab') || 'history';
    state.groupDetail.tab = ['history', 'members', 'summary'].includes(nextTab) ? nextTab : 'history';
    renderGroupDetailModal();
  } else if (action === 'open-group-form') {
    e.stopPropagation();
    const editingGroupId = actionEl.getAttribute('data-group-id') || null;
    const existingGroup = editingGroupId
      ? (state.snapshot?.groups || []).find((g) => g.id === editingGroupId)
      : null;
    openGroupAction(
      {
        mode: 'group-form',
        editingGroupId: existingGroup ? existingGroup.id : null,
        name: existingGroup ? existingGroup.name : '',
        defaultContribDigits:
          existingGroup && existingGroup.defaultContribution > 0
            ? String(existingGroup.defaultContribution)
            : '',
        members: existingGroup
          ? (existingGroup.members || [])
              .filter((m) => !m.isArchived)
              .map((m) => ({ id: m.id, name: m.name }))
          : [],
        memberDraft: '',
        confirmDelete: false,
        error: '',
      },
      actionEl
    );
  } else if (action === 'group-form-add-member' && state.groupAction?.mode === 'group-form') {
    const raw = String(state.groupAction.memberDraft || '').trim();
    if (!raw) {
      document.getElementById('group-new-member-input')?.focus();
      return;
    }
    const additions = raw
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const mName of additions) {
      state.groupAction.members.push({ id: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, name: mName });
    }
    state.groupAction.memberDraft = '';
    state.groupAction.error = '';
    renderGroupActionModal();
    document.getElementById('group-new-member-input')?.focus({ preventScroll: true });
  } else if (action === 'group-form-remove-member' && state.groupAction?.mode === 'group-form') {
    const idx = Number(actionEl.getAttribute('data-idx'));
    if (Number.isInteger(idx) && idx >= 0 && idx < state.groupAction.members.length) {
      state.groupAction.members.splice(idx, 1);
      renderGroupActionModal();
    }
  } else if (action === 'delete-group' && state.groupAction?.mode === 'group-form') {
    const groupId = state.groupAction.editingGroupId;
    if (!groupId) return;
    if (!state.groupAction.confirmDelete) {
      state.groupAction.confirmDelete = true;
      renderGroupActionModal();
      return;
    }
    await ledgerStore.deleteGroup(groupId);
    closeGroupAction();
    if (state.groupDetail.groupId === groupId) {
      closeGroupDetail();
    }
    showToast(t(lang, 'groupDeletedToast'));
  } else if (action === 'open-group-collect-form') {
    const groupId = state.groupDetail.groupId;
    const group = (state.snapshot?.groups || []).find((g) => g.id === groupId);
    if (!group) return;
    const activeMembers = (group.members || []).filter((m) => !m.isArchived);
    openGroupAction(
      {
        mode: 'collect-form',
        groupId: group.id,
        editingEntryId: null,
        collectMode: 'batch',
        amountDigits: group.defaultContribution > 0 ? String(group.defaultContribution) : '',
        title: '',
        dateKey: getTodayDateKey(),
        paidMemberIds: activeMembers.map((m) => m.id),
        singleMemberId: activeMembers[0]?.id || '',
      },
      actionEl
    );
  } else if (action === 'group-collect-mode' && state.groupAction?.mode === 'collect-form') {
    state.groupAction.collectMode = actionEl.getAttribute('data-mode') === 'single' ? 'single' : 'batch';
    renderGroupActionModal();
  } else if (action === 'group-collect-pick-member' && state.groupAction?.mode === 'collect-form') {
    state.groupAction.singleMemberId = actionEl.getAttribute('data-member-id') || '';
    renderGroupActionModal();
  } else if (action === 'open-group-expense-form') {
    const groupId = state.groupDetail.groupId;
    const group = (state.snapshot?.groups || []).find((g) => g.id === groupId);
    if (!group) return;
    const activeMembers = (group.members || []).filter((m) => !m.isArchived);
    openGroupAction(
      {
        mode: 'expense-form',
        groupId: group.id,
        editingEntryId: null,
        totalDigits: '',
        totalManuallyEdited: false,
        title: '',
        dateKey: getTodayDateKey(),
        selectedMemberIds: activeMembers.map((m) => m.id),
        splitMode: 'equal',
        showEqualNotes: false,
        customDigits: {},
        personalNotes: {},
      },
      actionEl
    );
  } else if (action === 'group-expense-toggle-all' && state.groupAction?.mode === 'expense-form') {
    const group = (state.snapshot?.groups || []).find((g) => g.id === state.groupAction.groupId);
    const activeIds = (group?.members || []).filter((m) => !m.isArchived).map((m) => m.id);
    const allSelected = activeIds.length > 0 && activeIds.every((id) => state.groupAction.selectedMemberIds.includes(id));
    state.groupAction.selectedMemberIds = allSelected ? [] : [...activeIds];
    renderGroupActionModal();
  } else if (action === 'group-expense-toggle-member' && state.groupAction?.mode === 'expense-form') {
    const mid = actionEl.getAttribute('data-member-id');
    if (!mid) return;
    const idx = state.groupAction.selectedMemberIds.indexOf(mid);
    if (idx >= 0) state.groupAction.selectedMemberIds.splice(idx, 1);
    else state.groupAction.selectedMemberIds.push(mid);
    renderGroupActionModal();
  } else if (action === 'group-expense-split-mode' && state.groupAction?.mode === 'expense-form') {
    const nextMode = actionEl.getAttribute('data-mode') === 'custom' ? 'custom' : 'equal';
    state.groupAction.splitMode = nextMode;
    renderGroupActionModal();
  } else if (action === 'group-expense-toggle-notes' && state.groupAction?.mode === 'expense-form') {
    state.groupAction.showEqualNotes = !state.groupAction.showEqualNotes;
    renderGroupActionModal();
  } else if (action === 'group-expense-sync-total' && state.groupAction?.mode === 'expense-form') {
    const sum = Number(actionEl.getAttribute('data-sum') || 0);
    if (sum > 0) {
      state.groupAction.totalDigits = String(Math.round(sum));
      state.groupAction.totalManuallyEdited = true;
      const totalInp = document.getElementById('group-expense-total-input');
      if (totalInp) {
        totalInp.value = state.groupAction.totalDigits;
        syncCurrencyInputElement(totalInp, { preserveCaret: false });
      }
      patchGroupExpenseSummaryDom();
    }
  } else if (action === 'group-pick-date' && (state.groupAction?.mode === 'collect-form' || state.groupAction?.mode === 'expense-form')) {
    state.groupAction.dateKey = actionEl.getAttribute('data-date-key') || getTodayDateKey();
    renderGroupActionModal();
  } else if (action === 'open-group-entry-detail') {
    const entryId = actionEl.getAttribute('data-entry-id');
    const entry = (state.snapshot?.groupEntries || []).find((it) => it.id === entryId);
    if (entry) {
      openGroupAction(
        {
          mode: 'entry-detail',
          groupId: entry.groupId,
          entryId: entry.id,
        },
        actionEl
      );
    }
  } else if (action === 'open-group-member-detail') {
    const memberId = actionEl.getAttribute('data-member-id');
    const groupId = state.groupDetail.groupId;
    if (groupId && memberId) {
      openGroupAction(
        {
          mode: 'member-detail',
          groupId,
          memberId,
        },
        actionEl
      );
    }
  } else if (action === 'edit-group-entry') {
    const entryId = actionEl.getAttribute('data-entry-id');
    const entry = (state.snapshot?.groupEntries || []).find((it) => it.id === entryId);
    if (!entry) return;
    if (entry.kind === 'contribution') {
      openGroupAction(
        {
          mode: 'collect-form',
          groupId: entry.groupId,
          editingEntryId: entry.id,
          collectMode: 'single',
          amountDigits: String(entry.amount || ''),
          title: entry.title || '',
          dateKey: toDateKey(entry.occurredAt) || getTodayDateKey(),
          paidMemberIds: [entry.memberId],
          singleMemberId: entry.memberId || '',
        },
        actionEl
      );
    } else {
      const customDigits = {};
      const personalNotes = {};
      const selectedMemberIds = [];
      for (const a of entry.allocations || []) {
        selectedMemberIds.push(a.memberId);
        customDigits[a.memberId] = a.amount > 0 ? String(a.amount) : '';
        if (a.personalNote) personalNotes[a.memberId] = a.personalNote;
      }
      openGroupAction(
        {
          mode: 'expense-form',
          groupId: entry.groupId,
          editingEntryId: entry.id,
          totalDigits: String(entry.amount || ''),
          totalManuallyEdited: true,
          title: entry.title || '',
          dateKey: toDateKey(entry.occurredAt) || getTodayDateKey(),
          selectedMemberIds,
          splitMode: entry.splitMode === 'custom' ? 'custom' : 'equal',
          showEqualNotes: Object.keys(personalNotes).length > 0,
          customDigits,
          personalNotes,
        },
        actionEl
      );
    }
  } else if (action === 'delete-group-entry') {
    const entryId = actionEl.getAttribute('data-entry-id');
    if (entryId) {
      await ledgerStore.deleteGroupEntry(entryId);
      closeGroupAction();
      showToast(t(lang, 'groupEntryDeletedToast'));
    }
  } else if (action === 'copy-group-settlement') {
    const groupId = state.groupDetail.groupId;
    const group = (state.snapshot?.groups || []).find((g) => g.id === groupId);
    if (!group) return;
    const ledger = computeGroupLedger(group, state.snapshot?.groupEntries || []);
    const text = formatGroupSettlementText(group, ledger, lang);
    await copyTextToClipboard(text);
    showToast(t(lang, 'groupCopiedToast'));
  } else if (action === 'set-cat-filter') {
    state.categoryFilterType = actionEl.getAttribute('data-type') || 'expense';
    renderShell();
  } else if (action === 'open-budget-sheet') {
    resetWalletSheetFlags();
    state.showBudgetSheet = true;
    state.editingBudgetId = null;
    state.budgetSheetCategoryId = '';
    lastDialogOpener = actionEl;
    renderWalletSheet();
  } else if (action === 'edit-budget') {
    const budgetId = actionEl.getAttribute('data-budget-id');
    const budget = state.snapshot?.budgets.find((b) => b.id === budgetId);
    if (budget) {
      resetWalletSheetFlags();
      state.showBudgetSheet = true;
      state.editingBudgetId = budget.id;
      state.budgetSheetCategoryId = budget.categoryId || '';
      lastDialogOpener = actionEl;
      renderWalletSheet();
    }
  } else if (action === 'pick-budget-category') {
    const catId = actionEl.getAttribute('data-cat-id') || '';
    state.budgetSheetCategoryId = catId;
    const form = actionEl.closest('form');
    if (form) {
      const hiddenCat = form.querySelector('input[name="categoryId"]');
      if (hiddenCat) hiddenCat.value = catId;
      form.querySelectorAll('[data-action="pick-budget-category"]').forEach((btn) => {
        btn.classList.toggle('active', btn === actionEl);
      });
    } else {
      renderWalletSheet();
    }
  } else if (action === 'delete-budget') {
    const budgetId = actionEl.getAttribute('data-budget-id');
    if (budgetId) {
      await ledgerStore.deleteBudget(budgetId);
      closeWalletSheet();
      showToast(t(lang, 'settingsSavedToast'));
    }
  } else if (action === 'open-recurring-sheet') {
    resetWalletSheetFlags();
    state.showRecurringSheet = true;
    state.editingRecurringId = null;
    state.recurringSheetType = 'expense';
    lastDialogOpener = actionEl;
    renderWalletSheet();
  } else if (action === 'edit-recurring') {
    const ruleId = actionEl.getAttribute('data-rule-id');
    const rule = state.snapshot?.recurringRules.find((r) => r.id === ruleId);
    if (rule) {
      resetWalletSheetFlags();
      state.showRecurringSheet = true;
      state.editingRecurringId = rule.id;
      state.recurringSheetType = rule.type || 'expense';
      lastDialogOpener = actionEl;
      renderWalletSheet();
    }
  } else if (action === 'pick-recurring-type') {
    const nextType = actionEl.getAttribute('data-type') || 'expense';
    state.recurringSheetType = nextType;
    const form = actionEl.closest('form');
    if (form) {
      const hiddenType = form.querySelector('input[name="type"]');
      if (hiddenType) hiddenType.value = nextType;
      form.querySelectorAll('[data-action="pick-recurring-type"]').forEach((btn) => {
        btn.classList.toggle('active', btn === actionEl);
      });
    } else {
      renderWalletSheet();
    }
  } else if (action === 'delete-recurring') {
    const ruleId = actionEl.getAttribute('data-rule-id');
    if (ruleId) {
      await ledgerStore.deleteRecurringRule(ruleId);
      closeWalletSheet();
      showToast(t(lang, 'settingsSavedToast'));
    }
  } else if (action === 'simulate-bidv') {
    await simulateBidvAndMomo();
  } else if (action === 'android-open-notif-access') {
    openNotificationAccessSettings();
  } else if (action === 'android-open-app-details') {
    openAppDetailsSettings();
  } else if (action === 'android-request-post-notif') {
    requestPostNotificationsPermission();
  } else if (action === 'open-battery-opt' || action === 'android-open-battery-opt') {
    openBatteryOptimizationSettings();
  } else if (action === 'open-time-picker') {
    openTimePicker(actionEl);
  } else if (action === 'tp-pick-wheel') {
    const wheel = actionEl.getAttribute('data-wheel');
    const val = Number(actionEl.getAttribute('data-val'));
    if ((wheel === 'hour' && val >= 0 && val <= 23) || (wheel === 'minute' && val >= 0 && val <= 59)) {
      state.timePicker[wheel] = val;
      tpIgnoreScrollUntil = Date.now() + 300;
      syncTimePickerSelectionInDom();
      const col = timePickerDialog?.querySelector(`.tp-wheel-col[data-wheel="${wheel}"]`);
      col?.scrollTo({ top: val * TP_ITEM_H, behavior: 'smooth' });
    }
  } else if (action === 'tp-preset') {
    const preset = String(actionEl.getAttribute('data-time') || '21:00');
    const m = preset.match(/^(\d{2}):(\d{2})$/);
    if (m) {
      const h = Math.max(0, Math.min(23, Number(m[1])));
      const min = Math.max(0, Math.min(59, Number(m[2])));
      state.timePicker.hour = h;
      state.timePicker.minute = min;
      tpIgnoreScrollUntil = Date.now() + 320;
      syncTimePickerSelectionInDom();
      const hourCol = timePickerDialog?.querySelector('.tp-wheel-col[data-wheel="hour"]');
      const minCol = timePickerDialog?.querySelector('.tp-wheel-col[data-wheel="minute"]');
      hourCol?.scrollTo({ top: h * TP_ITEM_H, behavior: 'smooth' });
      minCol?.scrollTo({ top: min * TP_ITEM_H, behavior: 'smooth' });
    }
  } else if (action === 'save-time-picker') {
    const h = Math.max(0, Math.min(23, Number(state.timePicker.hour) || 0));
    const min = Math.max(0, Math.min(59, Number(state.timePicker.minute) || 0));
    const hhmm = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    if (state.timePicker.mode === 'tx-edit' && state.txEditDraft) {
      state.txEditDraft.timeHHmm = hhmm;
      closeTimePicker();
      renderTxDetailModal();
    } else {
      const nextSettings = await ledgerStore.updateSettings({ dailyReminderTime: hhmm });
      if (state.snapshot) state.snapshot.settings = nextSettings;
      syncAndroidReminderState(state.snapshot, true);
      closeTimePicker();
      showToast(t(lang, 'reminderSetToast', { time: hhmm }));
    }
  } else if (action === 'test-gemini-key') {
    const inputVal = document.getElementById('gemini-api-key-input')?.value?.trim() || null;
    const res = await testGeminiConnection({
      apiKey: inputVal,
      webhookSecret: state.snapshot?.settings?.webhookSecret || '',
    });
    showToast(
      res.ok
        ? t(lang, 'geminiTestOkToast')
        : t(lang, 'geminiTestFailToast', { error: res.error || 'Error' })
    );
  } else if (action === 'clear-gemini-key') {
    clearStoredGeminiApiKey();
    renderShell();
    showToast(t(lang, 'geminiClearedToast'));
  } else if (action === 'enable-push') {
    if ('Notification' in window) {
      const perm = await Notification.requestPermission();
      renderShell();
      showToast(`Notification permission: ${perm}`);
    }
  } else if (action === 'test-push') {
    await triggerReminderNotification(true);
  } else if (action === 'sync-now') {
    await runSyncCycle();
    const syncErr = getSyncStatus().lastError;
    renderShell();
    showToast(syncErr ? `${t(lang, 'syncErrorBanner', { count: state.snapshot.pendingSyncCount })} (${syncErr})` : 'Synced');
  } else if (action === 'export-json') {
    downloadFile(
      `ledger-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(state.snapshot, null, 2),
      'application/json'
    );
  } else if (action === 'export-csv') {
    const rows = [
      ['id', 'occurred_at', 'type', 'amount', 'wallet_id', 'to_wallet_id', 'category_id', 'note', 'source'].join(','),
      ...state.snapshot.transactions.map((tx) =>
        [
          tx.id,
          tx.occurredAt,
          tx.type,
          tx.amount,
          tx.walletId,
          tx.toWalletId || '',
          tx.categoryId || '',
          `"${String(tx.note || '').replace(/"/g, '""')}"`,
          tx.source,
        ].join(',')
      ),
    ];
    downloadFile(`transactions-${new Date().toISOString().slice(0, 10)}.csv`, rows.join('\n'), 'text/csv;charset=utf-8');
  } else if (action === 'currency-clear') {
    const field = actionEl.closest('[data-currency-field]');
    const inputEl = field?.querySelector('[data-currency-input="true"]');
    if (inputEl) {
      inputEl.value = '';
      syncCurrencyInputElement(inputEl, { preserveCaret: false });
      if (inputEl.id === 'qa-amount-input') {
        state.quickAdd.calcExpr = '';
        const submitBtn = quickAddDialog?.querySelector('[data-role="manual-submit"]');
        if (submitBtn) submitBtn.disabled = true;
      } else if (inputEl.id === 'tx-edit-amount-input' && state.txEditDraft) {
        state.txEditDraft.amountDigits = '';
        const submitBtn = txDetailDialog?.querySelector('[data-role="tx-edit-submit"]');
        if (submitBtn) submitBtn.disabled = true;
      } else if (inputEl.getAttribute('data-action') === 'split-item-amount' && state.splitBill.open) {
        const uid = inputEl.getAttribute('data-uid');
        const row = uid ? state.splitBill.items.find((it) => it.uid === uid) : null;
        if (row) {
          row.amountDigits = '';
          patchSplitBillSummaryDom();
        }
      } else if (state.groupAction) {
        const gAct = inputEl.getAttribute('data-input-action');
        if (gAct === 'group-form-default-contrib' && state.groupAction.mode === 'group-form') {
          state.groupAction.defaultContribDigits = '';
        } else if (gAct === 'group-collect-amount' && state.groupAction.mode === 'collect-form') {
          state.groupAction.amountDigits = '';
          patchGroupCollectSummaryDom();
        } else if (gAct === 'group-expense-total' && state.groupAction.mode === 'expense-form') {
          state.groupAction.totalDigits = '';
          state.groupAction.totalManuallyEdited = false;
          patchGroupExpenseSummaryDom();
        } else if (gAct === 'group-expense-custom-amt' && state.groupAction.mode === 'expense-form') {
          const mid = inputEl.getAttribute('data-member-id');
          if (mid) {
            state.groupAction.customDigits[mid] = '';
            if (!state.groupAction.totalManuallyEdited) {
              const sum = (state.groupAction.selectedMemberIds || []).reduce(
                (acc, id) => acc + (Number(String(state.groupAction.customDigits[id] || '').replace(/\D/g, '')) || 0),
                0
              );
              state.groupAction.totalDigits = sum > 0 ? String(sum) : '';
              const totalInp = document.getElementById('group-expense-total-input');
              if (totalInp) {
                totalInp.value = state.groupAction.totalDigits;
                syncCurrencyInputElement(totalInp, { preserveCaret: false });
              }
            }
            patchGroupExpenseSummaryDom();
          }
        }
      }
      inputEl.focus({ preventScroll: true });
    }
  } else if (action === 'currency-suggest') {
    const field = actionEl.closest('[data-currency-field]');
    const inputEl = field?.querySelector('[data-currency-input="true"]');
    const rawSuggest = actionEl.getAttribute('data-suggest-value') || '';
    if (inputEl && rawSuggest) {
      const allowNegative = inputEl.getAttribute('data-allow-negative') === 'true';
      const isNeg = allowNegative && String(inputEl.value || '').trim().startsWith('-');
      inputEl.value = isNeg ? `-${rawSuggest}` : rawSuggest;
      const synced = syncCurrencyInputElement(inputEl, { preserveCaret: false });
      if (inputEl.id === 'qa-amount-input') {
        state.quickAdd.calcExpr = synced.digits;
        const activeWallets = (state.snapshot?.wallets || []).filter((w) => !w.isArchived);
        const otherWallets = activeWallets.filter((w) => w.id !== state.quickAdd.walletId);
        const submitBtn = quickAddDialog?.querySelector('[data-role="manual-submit"]');
        if (submitBtn) {
          submitBtn.disabled = synced.numericValue <= 0 || (state.quickAdd.type === 'transfer' && otherWallets.length === 0);
        }
      } else if (inputEl.id === 'tx-edit-amount-input' && state.txEditDraft) {
        state.txEditDraft.amountDigits = synced.digits;
        const submitBtn = txDetailDialog?.querySelector('[data-role="tx-edit-submit"]');
        if (submitBtn) {
          submitBtn.disabled =
            synced.numericValue <= 0 ||
            (state.txEditDraft.type === 'transfer' &&
              (!state.txEditDraft.toWalletId || state.txEditDraft.toWalletId === state.txEditDraft.walletId));
        }
      } else if (inputEl.getAttribute('data-action') === 'qa-smart-edit-amt') {
        const idx = Number(inputEl.getAttribute('data-idx'));
        const item = state.quickAdd.smartItems?.[idx];
        if (item && synced.numericValue > 0) {
          item.amount = synced.numericValue;
          const card = quickAddDialog?.querySelector(`.smart-item-card[data-smart-idx="${idx}"]`);
          const amtBtn = card?.querySelector('.smart-item-amt-btn');
          if (amtBtn) {
            const sign = item.type === 'income' ? '+' : '-';
            amtBtn.textContent = `${sign}${formatVnd(item.amount, lang)}`;
          }
        }
      } else if (inputEl.getAttribute('data-action') === 'split-item-amount' && state.splitBill.open) {
        const uid = inputEl.getAttribute('data-uid');
        const row = uid ? state.splitBill.items.find((it) => it.uid === uid) : null;
        if (row) {
          row.amountDigits = synced.digits;
          patchSplitBillSummaryDom();
        }
      } else if (state.groupAction) {
        const gAct = inputEl.getAttribute('data-input-action');
        if (gAct === 'group-form-default-contrib' && state.groupAction.mode === 'group-form') {
          state.groupAction.defaultContribDigits = synced.digits;
        } else if (gAct === 'group-collect-amount' && state.groupAction.mode === 'collect-form') {
          state.groupAction.amountDigits = synced.digits;
          patchGroupCollectSummaryDom();
        } else if (gAct === 'group-expense-total' && state.groupAction.mode === 'expense-form') {
          state.groupAction.totalDigits = synced.digits;
          state.groupAction.totalManuallyEdited = synced.numericValue > 0;
          patchGroupExpenseSummaryDom();
        } else if (gAct === 'group-expense-custom-amt' && state.groupAction.mode === 'expense-form') {
          const mid = inputEl.getAttribute('data-member-id');
          if (mid) {
            state.groupAction.customDigits[mid] = synced.digits;
            if (!state.groupAction.totalManuallyEdited) {
              const sum = (state.groupAction.selectedMemberIds || []).reduce(
                (acc, id) => acc + (Number(String(state.groupAction.customDigits[id] || '').replace(/\D/g, '')) || 0),
                0
              );
              state.groupAction.totalDigits = sum > 0 ? String(sum) : '';
              const totalInp = document.getElementById('group-expense-total-input');
              if (totalInp) {
                totalInp.value = state.groupAction.totalDigits;
                syncCurrencyInputElement(totalInp, { preserveCaret: false });
              }
            }
            patchGroupExpenseSummaryDom();
          }
        }
      }
      inputEl.focus({ preventScroll: true });
    }
  } else if (action === 'open-clear-history') {
    state.dataSheetMode = 'clear-history';
    state.clearHistoryResetBalances = true;
    state.dataActionBusy = false;
    state.dataActionError = '';
    lastDialogOpener = actionEl;
    renderDataSheet();
  } else if (action === 'open-reset-app') {
    state.dataSheetMode = 'reset-app';
    state.resetConfirmText = '';
    state.dataActionBusy = false;
    state.dataActionError = '';
    lastDialogOpener = actionEl;
    renderDataSheet();
  } else if (action === 'confirm-clear-history') {
    if (state.dataActionBusy) return;
    state.dataActionBusy = true;
    state.dataActionError = '';
    renderDataSheet();
    try {
      if (state.pendingDelete) {
        clearTimeout(state.pendingDelete.timer);
        state.pendingDelete = null;
      }
      await ledgerStore.clearHistory({ resetWalletBalances: state.clearHistoryResetBalances });
      state.selectedTxId = null;
      state.txEditDraft = null;
      state.subPicker = null;
      state.selectedCalendarDate = null;
      resetAnalyticsUiState();
      state.expandedRawIds.clear();
      state.reviewDrafts = {};
      state.dataActionBusy = false;
      await refreshSnapshot();
      closeDataSheet();
      showToast(t(lang, 'clearHistoryToast'));
    } catch (err) {
      state.dataActionBusy = false;
      state.dataActionError = err?.message || t(lang, 'dataActionErrorGeneric');
      renderDataSheet();
    }
  } else if (action === 'confirm-reset-app') {
    if (state.dataActionBusy) return;
    const norm = String(state.resetConfirmText || '').trim().toUpperCase();
    if (norm !== 'RESET' && norm !== 'XOA' && norm !== 'XÓA') return;
    state.dataActionBusy = true;
    state.dataActionError = '';
    renderDataSheet();
    try {
      if (state.pendingDelete) {
        clearTimeout(state.pendingDelete.timer);
        state.pendingDelete = null;
      }
      await ledgerStore.resetAllData();
      state.monthMenuOpen = false;
      state.reviewTab = 'pending';
      state.expandedRawIds.clear();
      state.reviewDrafts = {};
      state.inlineCashText = '';
      state.inlineCashError = '';
      state.pasteDraft = '';
      state.pasteError = '';
      state.selectedTxId = null;
      state.txEditDraft = null;
      state.planTab = 'budgets';
      state.categoryFilterType = 'expense';
      resetWalletSheetFlags();
      resetAnalyticsUiState();
      state.walletFilterType = 'all';
      state.walletSearchOpen = false;
      state.walletSearchQuery = '';
      state.walletsCollapsed = false;
      state.selectedWalletIcon = '';
      state.selectedCalendarDate = null;
      state.showCalendarHistory = false;
      state.showPasteModal = false;
      state.quickAdd = {
        open: false,
        tab: 'calc',
        type: 'expense',
        calcExpr: '',
        walletId: null,
        toWalletId: null,
        note: '',
        overrideCategoryId: null,
        smartText: '',
        smartItems: [],
        smartLoading: false,
        smartUsedAi: false,
        smartError: '',
        smartImageBase64: '',
        smartImageMimeType: 'image/jpeg',
        smartImagePreview: '',
        smartEditingIdx: null,
      };
      state.dataActionBusy = false;
      await refreshSnapshot();
      closeDataSheet();
      navigate('overview', true);
      showToast(t(lang, 'resetAppToast'));
    } catch (err) {
      state.dataActionBusy = false;
      state.dataActionError = err?.message || t(lang, 'dataActionErrorGeneric');
      renderDataSheet();
    }
  }
});

document.addEventListener('input', (e) => {
  const action = e.target.getAttribute('data-action');
  if (e.target.matches('[data-currency-input="true"]')) {
    const synced = syncCurrencyInputElement(e.target, { preserveCaret: true });
    if (e.target.id === 'qa-amount-input') {
      state.quickAdd.calcExpr = synced.digits;
      const activeWallets = (state.snapshot?.wallets || []).filter((w) => !w.isArchived);
      const otherWallets = activeWallets.filter((w) => w.id !== state.quickAdd.walletId);
      const submitBtn = quickAddDialog?.querySelector('[data-role="manual-submit"]');
      if (submitBtn) {
        submitBtn.disabled = synced.numericValue <= 0 || (state.quickAdd.type === 'transfer' && otherWallets.length === 0);
      }
    } else if (action === 'tx-edit-amount' && state.txEditDraft) {
      state.txEditDraft.amountDigits = synced.digits;
      const submitBtn = txDetailDialog?.querySelector('[data-role="tx-edit-submit"]');
      if (submitBtn) {
        submitBtn.disabled =
          synced.numericValue <= 0 ||
          (state.txEditDraft.type === 'transfer' &&
            (!state.txEditDraft.toWalletId || state.txEditDraft.toWalletId === state.txEditDraft.walletId));
      }
    } else if (action === 'qa-smart-edit-amt') {
      const idx = Number(e.target.getAttribute('data-idx'));
      const item = state.quickAdd.smartItems?.[idx];
      if (item && synced.numericValue > 0) {
        item.amount = synced.numericValue;
        const card = quickAddDialog?.querySelector(`.smart-item-card[data-smart-idx="${idx}"]`);
        const amtBtn = card?.querySelector('.smart-item-amt-btn');
        if (amtBtn) {
          const lang = state.snapshot?.settings?.language || 'vi';
          const sign = item.type === 'income' ? '+' : '-';
          amtBtn.textContent = `${sign}${formatVnd(item.amount, lang)}`;
        }
      }
    } else if (action === 'split-item-amount' && state.splitBill.open) {
      const uid = e.target.getAttribute('data-uid');
      const row = uid ? state.splitBill.items.find((it) => it.uid === uid) : null;
      if (row) {
        row.amountDigits = synced.digits;
        patchSplitBillSummaryDom();
      }
    } else if (state.groupAction) {
      const gAct = e.target.getAttribute('data-input-action');
      if (gAct === 'group-form-default-contrib' && state.groupAction.mode === 'group-form') {
        state.groupAction.defaultContribDigits = synced.digits;
      } else if (gAct === 'group-collect-amount' && state.groupAction.mode === 'collect-form') {
        state.groupAction.amountDigits = synced.digits;
        patchGroupCollectSummaryDom();
      } else if (gAct === 'group-expense-total' && state.groupAction.mode === 'expense-form') {
        state.groupAction.totalDigits = synced.digits;
        state.groupAction.totalManuallyEdited = synced.numericValue > 0;
        patchGroupExpenseSummaryDom();
      } else if (gAct === 'group-expense-custom-amt' && state.groupAction.mode === 'expense-form') {
        const mid = e.target.getAttribute('data-member-id');
        if (mid) {
          state.groupAction.customDigits[mid] = synced.digits;
          if (!state.groupAction.totalManuallyEdited) {
            const sum = (state.groupAction.selectedMemberIds || []).reduce(
              (acc, id) => acc + (Number(String(state.groupAction.customDigits[id] || '').replace(/\D/g, '')) || 0),
              0
            );
            state.groupAction.totalDigits = sum > 0 ? String(sum) : '';
            const totalInp = document.getElementById('group-expense-total-input');
            if (totalInp) {
              totalInp.value = state.groupAction.totalDigits;
              syncCurrencyInputElement(totalInp, { preserveCaret: false });
            }
          }
          patchGroupExpenseSummaryDom();
        }
      }
    }
  } else if (action === 'group-form-name' && state.groupAction?.mode === 'group-form') {
    state.groupAction.name = e.target.value;
    state.groupAction.error = '';
  } else if (action === 'group-form-new-member-draft' && state.groupAction?.mode === 'group-form') {
    state.groupAction.memberDraft = e.target.value;
    state.groupAction.error = '';
  } else if (action === 'group-form-member-rename' && state.groupAction?.mode === 'group-form') {
    const idx = Number(e.target.getAttribute('data-idx'));
    if (Number.isInteger(idx) && state.groupAction.members[idx]) {
      state.groupAction.members[idx].name = e.target.value;
    }
  } else if (action === 'group-collect-title' && state.groupAction?.mode === 'collect-form') {
    state.groupAction.title = e.target.value;
  } else if (action === 'group-expense-title' && state.groupAction?.mode === 'expense-form') {
    state.groupAction.title = e.target.value;
  } else if (action === 'group-expense-personal-note' && state.groupAction?.mode === 'expense-form') {
    const mid = e.target.getAttribute('data-member-id');
    if (mid) state.groupAction.personalNotes[mid] = e.target.value;
  } else if (action === 'split-item-label' && state.splitBill.open) {
    const uid = e.target.getAttribute('data-uid');
    const row = uid ? state.splitBill.items.find((it) => it.uid === uid) : null;
    if (row && state.snapshot) {
      row.label = e.target.value;
      if (!row.manualCategoryOverride) {
        const txType = state.splitBill.txType === 'income' ? 'income' : 'expense';
        const idbRules = state.snapshot.rules || state.snapshot.categoryRules || [];
        let cls = smartCategorize({
          note: row.label,
          rawText: '',
          type: txType,
          categories: state.snapshot.categories,
          idbRules,
        });
        if (!cls.matched && state.splitBill.prefix) {
          const pCls = smartCategorize({
            note: `${state.splitBill.prefix} ${row.label}`,
            rawText: '',
            type: txType,
            categories: state.snapshot.categories,
            idbRules,
          });
          if (pCls.matched) cls = pCls;
        }
        if (cls.categoryId) {
          row.categoryId = cls.categoryId;
          const rowEl = e.target.closest('.split-item-row');
          const catPill = rowEl?.querySelector('[data-role="split-cat-pill"]');
          const catObj = state.snapshot.categories.find((c) => c.id === cls.categoryId);
          if (catPill && catObj) {
            const lang = state.snapshot.settings?.language || 'vi';
            catPill.innerHTML = renderSplitCatPillInner(catObj, lang);
          }
        }
      }
      patchSplitBillSummaryDom();
    }
  } else if (action === 'tx-edit-note' && state.txEditDraft) {
    state.txEditDraft.note = e.target.value;
  } else if (action === 'qa-smart-edit-note') {
    const idx = Number(e.target.getAttribute('data-idx'));
    const item = state.quickAdd.smartItems?.[idx];
    if (item) {
      item.note = e.target.value;
      const card = quickAddDialog?.querySelector(`.smart-item-card[data-smart-idx="${idx}"]`);
      const noteBtn = card?.querySelector('.smart-item-note-btn');
      if (noteBtn) noteBtn.textContent = e.target.value || item.note;
    }
  } else if (action === 'reset-confirm-input') {
    state.resetConfirmText = e.target.value;
    const norm = state.resetConfirmText.trim().toUpperCase();
    const canReset = !state.dataActionBusy && (norm === 'RESET' || norm === 'XOA' || norm === 'XÓA');
    const confirmBtn = dataSheetDialog?.querySelector('[data-role="confirm-reset-btn"]');
    if (confirmBtn) confirmBtn.disabled = !canReset;
  } else if (action === 'qa-note') {
    state.quickAdd.note = e.target.value;
    if (state.quickAdd.type !== 'transfer' && !state.quickAdd.overrideCategoryId && state.snapshot) {
      const predicted = classifyTransactionInstant(
        state.quickAdd.note,
        state.quickAdd.type,
        state.snapshot.rules,
        state.snapshot.categories
      );
      const catPillsEl = quickAddDialog?.querySelector('[data-role="qa-cat-pills"]');
      if (catPillsEl && predicted?.categoryId) {
        catPillsEl.querySelectorAll('.cat-pill').forEach((btn) => {
          const isMatch = btn.getAttribute('data-cat-id') === predicted.categoryId;
          btn.classList.toggle('active', isMatch);
          btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
          if (isMatch) btn.scrollIntoView({ block: 'nearest', inline: 'center' });
        });
      }
    }
  } else if (action === 'wallet-search-input') {
    state.walletSearchQuery = e.target.value;
    renderShell();
  } else if (action === 'qa-smart-input') {
    state.quickAdd.smartText = e.target.value;
    state.quickAdd.smartError = '';
    state.quickAdd.smartEditingIdx = null;
    state.quickAdd.smartUsedAi = false;
    state.quickAdd.smartLoading = false;
    if (smartDebounceTimer) clearTimeout(smartDebounceTimer);
    smartAiReqSeq += 1;

    if (state.snapshot) {
      state.quickAdd.smartItems = parseSmartTextMulti(state.quickAdd.smartText, {
        wallets: state.snapshot.wallets,
        categories: state.snapshot.categories,
        rules: state.snapshot.rules,
        defaultWalletId: state.quickAdd.walletId,
      });
      patchQuickAddSmartDom();

      if (hasGeminiApiKey() && state.quickAdd.smartText.trim().length >= 4) {
        smartDebounceTimer = setTimeout(() => {
          if (state.quickAdd.open && state.quickAdd.tab === 'smart') {
            triggerSmartAiParse({ explicit: false });
          }
        }, 650);
      }
    }
  } else if (action === 'inline-cash-input') {
    state.inlineCashText = e.target.value;
    if (state.inlineCashError) {
      state.inlineCashError = '';
      renderShell();
    }
  } else if (action === 'paste-messages-input') {
    state.pasteDraft = e.target.value;
    if (state.pasteError) {
      state.pasteError = '';
      renderPasteModalDialog();
    }
  } else if (e.target.getAttribute('data-field') === 'note') {
    const card = e.target.closest('article[data-record-id]');
    const id = card?.getAttribute('data-record-id');
    const rec = id && state.snapshot?.notificationRecords.find((r) => r.id === id);
    if (rec) {
      patchReviewCardFromInput(card, rec, e.target.value);
    }
  } else if (
    e.target.matches('form[data-form="add-wallet"] input[name="name"], form[data-form="quick-create-wallet"] input[name="name"]')
  ) {
    const presetInput = e.target.closest('form')?.querySelector('input[name="presetId"]');
    if (presetInput) presetInput.value = '';
  }
});

document.addEventListener('change', async (e) => {
  const action = e.target.getAttribute('data-action');
  const field = e.target.getAttribute('data-field');
  const lang = state.snapshot?.settings?.language || 'vi';

  if (action === 'toggle-clear-reset-balances') {
    state.clearHistoryResetBalances = Boolean(e.target.checked);
  } else if (action === 'group-collect-toggle-member' && state.groupAction?.mode === 'collect-form') {
    const mid = e.target.getAttribute('data-member-id');
    if (mid) {
      const set = new Set(state.groupAction.paidMemberIds || []);
      if (e.target.checked) set.add(mid);
      else set.delete(mid);
      state.groupAction.paidMemberIds = Array.from(set);
      patchGroupCollectSummaryDom();
    }
  } else if (action === 'group-custom-date' && (state.groupAction?.mode === 'collect-form' || state.groupAction?.mode === 'expense-form')) {
    const val = String(e.target.value || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      state.groupAction.dateKey = val;
      renderGroupActionModal();
    }
  } else if (action === 'split-toggle-merge' && state.splitBill.open) {
    state.splitBill.mergeSameCategory = Boolean(e.target.checked);
    patchSplitBillSummaryDom();
  } else if (action === 'qa-smart-image-change') {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageForGemini(file, { maxWidth: 1024, quality: 0.7 });
      state.quickAdd.smartImageBase64 = compressed.base64;
      state.quickAdd.smartImageMimeType = compressed.mimeType;
      state.quickAdd.smartImagePreview = compressed.previewDataUrl;
      state.quickAdd.smartError = '';
      renderQuickAddModal();
      await triggerSmartAiParse({ explicit: true });
    } catch (err) {
      state.quickAdd.smartError = err?.message || 'Image error';
      renderQuickAddModal();
    }
    return;
  } else if (action === 'toggle-recurring-active') {
    const ruleId = e.target.getAttribute('data-rule-id');
    if (ruleId) {
      await ledgerStore.toggleRecurringRuleActive(ruleId, Boolean(e.target.checked));
    }
  } else if (action === 'toggle-cat-exclude-report') {
    const catId = e.target.getAttribute('data-cat-id');
    if (catId) {
      await ledgerStore.updateCategory(catId, { excludeFromExpenseReport: Boolean(e.target.checked) });
    }
  } else if (action === 'qa-to-wallet') {
    state.quickAdd.toWalletId = e.target.value;
    renderQuickAddModal();
  } else if (action === 'qa-cat-override') {
    state.quickAdd.overrideCategoryId = e.target.value;
    renderQuickAddModal();
  } else if (action === 'auto-save-reminder') {
    const form = e.target.closest('form[data-form="save-reminder"]');
    const enabledInput = form?.querySelector('input[name="dailyReminderEnabled"]');
    const currentTime = state.snapshot?.settings?.dailyReminderTime || '21:00';
    const nextSettings = await ledgerStore.updateSettings({
      dailyReminderEnabled: Boolean(enabledInput?.checked),
      dailyReminderTime: currentTime,
    });
    if (state.snapshot) state.snapshot.settings = nextSettings;
    syncAndroidReminderState(state.snapshot, true);
    showToast(t(lang, 'settingsSavedToast'));
  } else if (action === 'change-tx-cat') {
    const txId = e.target.getAttribute('data-tx-id');
    const res = await ledgerStore.updateTransactionCategory(txId, e.target.value);
    if (res?.learnedRule) {
      showToast(t(lang, 'learnedToast', { keyword: res.learnedRule.keywordNormalized }));
    }
  } else if (field === 'mode' || field === 'categoryOrTarget') {
    const card = e.target.closest('article[data-record-id]');
    const id = card?.getAttribute('data-record-id');
    const rec = id && state.snapshot?.notificationRecords.find((r) => r.id === id);
    if (!id || !rec) return;

    const noteVal = card.querySelector('[data-field="note"]')?.value ?? rec.cleanNote ?? '';
    const prevDraft = state.reviewDrafts[id] || {};

    if (field === 'mode') {
      const nextMode = e.target.value;
      let nextTarget = '';
      if (nextMode === 'transfer') {
        const otherWallets = state.snapshot.wallets.filter((w) => w.id !== rec.walletId && !w.isArchived);
        const targetId =
          rec.suggestedTargetWalletId && otherWallets.some((w) => w.id === rec.suggestedTargetWalletId)
            ? rec.suggestedTargetWalletId
            : otherWallets[0]?.id || '';
        nextTarget = targetId ? `wallet:${targetId}` : '';
      } else {
        const txType = rec.direction === 'in' ? 'income' : 'expense';
        const compatibleCats = state.snapshot.categories.filter((c) => c.type === txType);
        const catId = rec.suggestedCategoryId || compatibleCats[0]?.id || '';
        nextTarget = catId ? `cat:${catId}` : '';
      }
      state.reviewDrafts[id] = {
        ...prevDraft,
        note: noteVal,
        mode: nextMode,
        targetValue: nextTarget,
        hasUserManuallySelectedType: true,
      };
      renderShell();
    } else {
      const defaultIsTransfer = canDefaultRecordToTransfer(rec, state.snapshot?.wallets || []);
      const modeVal = card.querySelector('[data-field="mode"]')?.value || (defaultIsTransfer ? 'transfer' : 'category');
      state.reviewDrafts[id] = { ...prevDraft, note: noteVal, mode: modeVal, targetValue: e.target.value };
      renderShell();
    }
  }
});

document.addEventListener('submit', async (e) => {
  const form = e.target;
  const formType = form.getAttribute('data-form');
  if (!formType) return;
  e.preventDefault();
  const fd = new FormData(form);
  const lang = state.snapshot?.settings?.language || 'vi';

  if (formType === 'manual-quick-add') {
    await saveQuickAddCalc();
  } else if (formType === 'smart-quick-add') {
    if (state.quickAdd.smartLoading) return;
    const raw = String(fd.get('smartText') || '');
    const items =
      Array.isArray(state.quickAdd.smartItems) && state.quickAdd.smartItems.length > 0
        ? state.quickAdd.smartItems
        : parseSmartTextMulti(raw, {
            wallets: state.snapshot.wallets,
            categories: state.snapshot.categories,
            rules: state.snapshot.rules,
            defaultWalletId: state.quickAdd.walletId,
          });
    if (!items || items.length === 0) return;

    let lastCatId = null;
    let savedCount = 0;
    for (const item of items) {
      if (!item || !item.amount || item.amount <= 0) continue;
      const tx = await ledgerStore.addManualTransaction({
        type: item.type || 'expense',
        amount: item.amount,
        walletId: item.walletId || state.quickAdd.walletId,
        toWalletId: item.type === 'transfer' ? item.toWalletId : null,
        categoryId: item.categoryId || null,
        note: item.note || '',
        occurredAt: item.dateISO || null,
        source: item.source === 'gemini' ? 'smart_ai' : 'smart_text',
      });
      lastCatId = tx?.categoryId || item.categoryId || null;
      savedCount += 1;
    }
    if (savedCount === 0) return;

    const cat = state.snapshot.categories.find((c) => c.id === lastCatId);
    const catLabel = cat ? (lang === 'vi' ? cat.nameVi : cat.nameEn) : '';
    resetQuickAddSmartState();
    closeQuickAdd();
    showToast(
      savedCount > 1
        ? t(lang, 'smartSavedMultiToast', { count: savedCount })
        : t(lang, 'savedToast', { category: catLabel })
    );
  } else if (formType === 'inline-cash-add') {
    const raw = String(fd.get('smartText') || '');
    state.inlineCashText = raw;
    const parsed = parseSmartText(raw, state.snapshot.wallets, state.quickAdd.walletId);
    if (!parsed || !parsed.amount) {
      state.inlineCashError = t(lang, 'inlineCashError');
      renderShell();
      document.getElementById('inline-cash-input')?.focus();
      return;
    }
    if (!parsed.walletId) {
      resetWalletSheetFlags();
      state.showAddWallet = true;
      navigate('overview');
      showToast(t(lang, 'needWalletForQuickAdd'));
      return;
    }
    state.inlineCashText = '';
    state.inlineCashError = '';
    const tx = await ledgerStore.addManualTransaction({
      type: parsed.type,
      amount: parsed.amount,
      walletId: parsed.walletId,
      note: parsed.cleanNote,
      source: 'smart_text',
    });
    const cat = state.snapshot.categories.find((c) => c.id === tx.categoryId);
    const catLabel = cat ? (lang === 'vi' ? cat.nameVi : cat.nameEn) : '';
    showToast(t(lang, 'savedToast', { category: catLabel }));
  } else if (formType === 'paste-messages') {
    const rawBlock = String(fd.get('messages') || '');
    const chunks = splitPasteMessages(rawBlock);
    const createdRecords = [];
    const unparsedChunks = [];

    for (const chunk of chunks) {
      const res = await ledgerStore.ingestRawNotification({ body: chunk });
      if (res.status === 'created' && res.record) createdRecords.push(res.record);
      else if (res.status === 'unparsed') unparsedChunks.push(chunk);
    }

    if (createdRecords.length === 0) {
      state.pasteDraft = rawBlock;
      state.pasteError = t(lang, 'pasteParseError');
      renderPasteModalDialog();
      document.getElementById('paste-messages-input')?.focus();
      return;
    }

    if (unparsedChunks.length > 0) {
      state.pasteDraft = unparsedChunks.join('\n\n');
      state.pasteError = t(lang, 'pasteParseError');
      renderPasteModalDialog();
      document.getElementById('paste-messages-input')?.focus();
    } else {
      state.pasteDraft = '';
      state.pasteError = '';
      closePasteModal();
    }

    state.reviewTab = 'pending';
    syncUrl(false);
    renderShell();
    await notifyBalanceFluctuations(createdRecords);
  } else if (formType === 'add-wallet') {
    state.selectedWalletIcon = '';
    state.showAddWallet = false;
    const created = await ledgerStore.addWallet({
      name: String(fd.get('name') || ''),
      type: String(fd.get('type') || 'bank'),
      icon: String(fd.get('icon') || '') || null,
      openingBalance: parseCurrencyValue(fd.get('openingBalance'), { allowNegative: true }),
      presetId: String(fd.get('presetId') || '') || null,
    });
    if (!state.quickAdd.walletId) state.quickAdd.walletId = created.id;
    closeWalletSheet();
    showToast(t(lang, 'walletCreatedToast', { name: created.name }));
  } else if (formType === 'edit-opening-balance') {
    const walletId = String(fd.get('walletId') || state.editingOpeningWalletId || '');
    const parsedVal = parseCurrencyValue(fd.get('openingBalance'), { allowNegative: true });
    if (walletId) {
      state.editingOpeningWalletId = null;
      await ledgerStore.updateWalletOpeningBalance(walletId, parsedVal);
      closeWalletSheet();
      showToast(t(lang, 'settingsSavedToast'));
    }
  } else if (formType === 'quick-create-wallet') {
    const created = await ledgerStore.addWallet({
      name: String(fd.get('name') || ''),
      type: String(fd.get('type') || 'bank'),
      icon: String(fd.get('icon') || '') || null,
      openingBalance: parseCurrencyValue(fd.get('openingBalance'), { allowNegative: true }),
      presetId: String(fd.get('presetId') || '') || null,
    });
    state.selectedWalletIcon = '';
    state.quickAdd.walletId = created.id;
    await refreshSnapshot();
    renderQuickAddModal(true);
    showToast(t(lang, 'walletCreatedToast', { name: created.name }));
  } else if (formType === 'add-category') {
    const catName = String(fd.get('name') || '').trim();
    if (!catName) return;
    state.showAddCategory = false;
    const createdCat = await ledgerStore.addCategory({
      type: String(fd.get('type') || 'expense'),
      nameVi: catName,
      nameEn: catName,
      icon: state.selectedCatIcon || 'tag',
      color: state.selectedCatColor || '#0EA5E9',
      excludeFromExpenseReport: fd.get('excludeFromExpenseReport') === 'on',
    });
    closeWalletSheet();
    showToast(t(lang, 'categoryCreatedToast', { name: createdCat.nameVi }));
  } else if (formType === 'save-budget') {
    const limitAmount = parseCurrencyValue(fd.get('limitAmount'));
    if (limitAmount <= 0) {
      form.querySelector('[data-currency-input="true"]')?.focus();
      return;
    }
    const budgetId = String(fd.get('budgetId') || '') || null;
    await ledgerStore.saveBudget({
      id: budgetId,
      monthKey: 'default',
      categoryId: String(fd.get('categoryId') || '') || null,
      limitAmount,
    });
    closeWalletSheet();
    showToast(t(lang, 'settingsSavedToast'));
  } else if (formType === 'add-recurring') {
    const firstActiveWallet = state.snapshot.wallets.find((w) => !w.isArchived)?.id || '';
    const selectedWalletId = String(fd.get('walletId') || firstActiveWallet);
    if (!selectedWalletId) return;
    const amount = parseCurrencyValue(fd.get('amount'));
    if (amount <= 0) {
      form.querySelector('[data-currency-input="true"]')?.focus();
      return;
    }
    const ruleId = String(fd.get('ruleId') || '') || null;
    await ledgerStore.saveRecurringRule({
      id: ruleId,
      title: String(fd.get('title') || ''),
      amount,
      type: String(fd.get('type') || 'expense'),
      walletId: selectedWalletId,
      dayOfMonth: Number(fd.get('dayOfMonth') || 1),
    });
    closeWalletSheet();
    showToast(t(lang, 'settingsSavedToast'));
  } else if (formType === 'save-reminder') {
    const fallbackTime = state.snapshot?.settings?.dailyReminderTime || '21:00';
    const nextSettings = await ledgerStore.updateSettings({
      dailyReminderEnabled: fd.get('dailyReminderEnabled') === 'on',
      dailyReminderTime: String(fd.get('dailyReminderTime') || fallbackTime),
    });
    if (state.snapshot) state.snapshot.settings = nextSettings;
    syncAndroidReminderState(state.snapshot, true);
    showToast(t(lang, 'settingsSavedToast'));
  } else if (formType === 'save-cloud') {
    await ledgerStore.updateSettings({
      webhookSecret: String(fd.get('webhookSecret') || ''),
      supabaseUrl: String(fd.get('supabaseUrl') || ''),
      supabaseAnonKey: String(fd.get('supabaseAnonKey') || ''),
    });
    showToast(t(lang, 'settingsSavedToast'));
  } else if (formType === 'save-gemini-key') {
    const keyVal = String(fd.get('geminiApiKey') || '').trim();
    if (keyVal) {
      setStoredGeminiApiKey(keyVal);
      showToast(t(lang, 'geminiSavedToast'));
    } else {
      clearStoredGeminiApiKey();
      showToast(t(lang, 'geminiClearedToast'));
    }
    renderShell();
  } else if (formType === 'edit-transaction') {
    const draft = state.txEditDraft;
    if (!draft) return;
    const digits = String(draft.amountDigits || '').replace(/\D/g, '').slice(0, 12);
    const amount = digits ? parseInt(digits, 10) : parseCurrencyValue(fd.get('amount'));
    if (!amount || amount <= 0) {
      form.querySelector('#tx-edit-amount-input')?.focus();
      return;
    }
    if (draft.type === 'transfer' && (!draft.toWalletId || draft.toWalletId === draft.walletId)) {
      showToast(t(lang, 'needTwoWalletsTransfer'));
      return;
    }
    const [y, mo, da] = String(draft.dateKey || '').split('-').map(Number);
    const [hh, mi] = String(draft.timeHHmm || '09:00').split(':').map(Number);
    const occurredAt =
      y && mo && da
        ? toLocalOffsetIso(y, mo, da, Number.isFinite(hh) ? hh : 9, Number.isFinite(mi) ? mi : 0)
        : undefined;

    await ledgerStore.updateTransaction(draft.txId, {
      type: draft.type,
      amount,
      walletId: draft.walletId,
      toWalletId: draft.type === 'transfer' ? draft.toWalletId : null,
      categoryId: draft.type === 'transfer' ? null : draft.categoryId,
      note: draft.note,
      occurredAt,
    });
    state.txEditDraft = null;
    state.subPicker = null;
    if (walletSheetDialog?.open) walletSheetDialog.close();
    if (timePickerDialog?.open) timePickerDialog.close();
    await refreshSnapshot();
    renderTxDetailModal();
    showToast(t(lang, 'txUpdatedToast'));
  } else if (formType === 'save-group' && state.groupAction?.mode === 'group-form') {
    const cleanName = String(state.groupAction.name || fd.get('name') || '').trim();
    const defaultContribution = parseCurrencyValue(
      state.groupAction.defaultContribDigits || fd.get('defaultContribution') || ''
    );
    const membersDraft = [...(state.groupAction.members || [])];
    const pendingMember = String(state.groupAction.memberDraft || '').trim();
    if (pendingMember) {
      pendingMember
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((mName) => {
          membersDraft.push({ id: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, name: mName });
        });
    }
    const validMembers = membersDraft.filter((m) => String(m?.name || '').trim().length > 0);
    if (!cleanName || validMembers.length === 0) {
      state.groupAction.error = t(lang, 'groupNeedMemberError');
      renderGroupActionModal();
      return;
    }

    if (state.groupAction.editingGroupId) {
      await ledgerStore.updateGroup(state.groupAction.editingGroupId, {
        name: cleanName,
        defaultContribution,
        members: validMembers,
      });
      closeGroupAction();
      showToast(t(lang, 'groupUpdatedToast'));
    } else {
      const created = await ledgerStore.createGroup({
        name: cleanName,
        defaultContribution,
        memberNames: validMembers.map((m) => m.name),
      });
      closeGroupAction();
      showToast(t(lang, 'groupCreatedToast', { name: created.name }));
    }
  } else if (formType === 'save-group-collect' && state.groupAction?.mode === 'collect-form') {
    const ga = state.groupAction;
    const amount = parseCurrencyValue(ga.amountDigits || fd.get('amount') || '');
    if (amount <= 0) return;
    const title = String(ga.title || fd.get('title') || '').trim();
    const occurredAt = buildGroupOccurredAt(ga.dateKey);

    if (ga.editingEntryId) {
      await ledgerStore.updateGroupContribution(ga.editingEntryId, {
        memberId: ga.singleMemberId,
        amount,
        title,
        occurredAt,
      });
      closeGroupAction();
      showToast(t(lang, 'groupContribSavedToast'));
      return;
    }

    const group = (state.snapshot?.groups || []).find((g) => g.id === ga.groupId);
    const activeIds = (group?.members || []).filter((m) => !m.isArchived).map((m) => m.id);
    const items =
      ga.collectMode === 'single'
        ? ga.singleMemberId
          ? [{ memberId: ga.singleMemberId, amount, title, occurredAt }]
          : []
        : activeIds
            .filter((id) => (ga.paidMemberIds || []).includes(id))
            .map((memberId) => ({ memberId, amount, title, occurredAt }));
    if (items.length === 0) return;

    await ledgerStore.addGroupContributions(ga.groupId, items);
    closeGroupAction();
    showToast(t(lang, 'groupContribSavedToast'));
  } else if (formType === 'save-group-expense' && state.groupAction?.mode === 'expense-form') {
    const ga = state.groupAction;
    const group = (state.snapshot?.groups || []).find((g) => g.id === ga.groupId);
    if (!group) return;
    const totalAmount = parseCurrencyValue(ga.totalDigits || fd.get('totalAmount') || '');
    const customNums = {};
    for (const [mid, d] of Object.entries(ga.customDigits || {})) {
      customNums[mid] = Number(String(d || '').replace(/\D/g, '')) || 0;
    }
    const validation = validateExpenseAllocations({
      totalAmount,
      splitMode: ga.splitMode,
      selectedMemberIds: ga.selectedMemberIds || [],
      customAmounts: customNums,
      personalNotes: ga.personalNotes || {},
    });
    if (!validation.valid) {
      patchGroupExpenseSummaryDom();
      return;
    }
    const title = String(ga.title || fd.get('title') || '').trim();
    const occurredAt = buildGroupOccurredAt(ga.dateKey);

    if (ga.editingEntryId) {
      await ledgerStore.updateGroupExpense(ga.editingEntryId, {
        title,
        amount: totalAmount,
        splitMode: ga.splitMode,
        allocations: validation.allocations,
        occurredAt,
      });
    } else {
      await ledgerStore.addGroupExpense(ga.groupId, {
        title,
        amount: totalAmount,
        splitMode: ga.splitMode,
        allocations: validation.allocations,
        occurredAt,
      });
    }
    closeGroupAction();
    showToast(t(lang, 'groupExpenseSavedToast'));
  }
});

// Keyboard shortcuts: Enter on review note approves, 'N' opens Quick Add, Escape closes month menu
document.addEventListener('keydown', async (e) => {
  if (
    e.key === 'Enter' &&
    !e.isComposing &&
    e.keyCode !== 229 &&
    e.target?.id === 'group-new-member-input' &&
    state.groupAction?.mode === 'group-form'
  ) {
    e.preventDefault();
    const raw = String(e.target.value || '').trim();
    if (raw) {
      raw
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((mName) => {
          state.groupAction.members.push({ id: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, name: mName });
        });
      state.groupAction.memberDraft = '';
      state.groupAction.error = '';
      renderGroupActionModal();
      document.getElementById('group-new-member-input')?.focus({ preventScroll: true });
    }
    return;
  }

  if (
    e.key === 'Enter' &&
    !e.isComposing &&
    e.keyCode !== 229 &&
    e.target?.matches?.('input[data-field="note"]')
  ) {
    const card = e.target.closest('article[data-record-id]');
    const id = card?.getAttribute('data-record-id');
    if (id) {
      e.preventDefault();
      await approveReviewRecord(id, card);
    }
    return;
  }

  if (
    (e.key === 'Enter' || e.key === ' ') &&
    e.target?.matches?.('.dash-wallet-row[data-action="open-wallet-detail"]')
  ) {
    e.preventDefault();
    const walletId = e.target.getAttribute('data-wallet-id');
    if (walletId) openWalletDetail(walletId, e.target);
    return;
  }

  if (
    (e.key === 'Enter' || e.key === ' ') &&
    e.target?.matches?.('.group-list-card[data-action="open-group-detail"]')
  ) {
    e.preventDefault();
    const groupId = e.target.getAttribute('data-group-id');
    if (groupId) openGroupDetail(groupId, e.target);
    return;
  }

  const activeTag = document.activeElement?.tagName;
  const inTextField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeTag);

  if (e.key === 'Escape' && state.monthMenuOpen) {
    closeMonthMenu();
    return;
  }

  if (
    e.key === 'n' &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !inTextField &&
    !state.quickAdd.open &&
    !state.splitBill.open &&
    !state.showPasteModal &&
    !state.selectedTxId &&
    !state.walletDetail.walletId &&
    !state.groupDetail.groupId &&
    !state.groupAction &&
    !state.showSavingsLedger &&
    !state.monthMenuOpen &&
    !hasOpenWalletSheet() &&
    !state.dataSheetMode
  ) {
    e.preventDefault();
    openQuickAdd(document.activeElement);
  }
});

window.addEventListener(
  'scroll',
  () => {
    document.body.classList.toggle('is-scrolled', window.scrollY > 8);
  },
  { passive: true }
);

window.addEventListener('popstate', () => {
  state.route = getRouteFromLocation();
  if (state.route === 'analytics') {
    state.planTab = getInitialPlanTabFromLocation();
  }
  if (state.route === 'review' && state.toast) {
    dismissToast({ immediate: true });
  }
  state.currentMonthKey = getMonthFromLocation();
  state.reviewTab = getReviewTabFromLocation();
  state.monthMenuOpen = false;
  state.groupDetail = { groupId: null, tab: 'history' };
  state.groupAction = null;
  resetWalletSheetFlags();
  state.dataSheetMode = null;
  state.dataActionError = '';
  renderAll();
});

window.addEventListener('resize', syncVisualViewport);
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncVisualViewport);
  window.visualViewport.addEventListener('scroll', syncVisualViewport);
}

document.addEventListener('focusin', (e) => {
  const target = e.target;
  if (isEditableTextElement(target)) {
    if (keyboardBlurTimer) {
      clearTimeout(keyboardBlurTimer);
      keyboardBlurTimer = null;
    }
    keyboardDismissedWhileFocused = false;
    if (state.toast) {
      dismissToast({ immediate: true });
    }
    syncVisualViewport();
  }
  if (!target || !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
  if (!target.closest('dialog.sheet-dialog')) return;
  syncVisualViewport();
  requestAnimationFrame(() => {
    if (document.contains(target)) {
      target.scrollIntoView({ block: 'nearest' });
    }
  });
});

document.addEventListener('focusout', () => {
  if (keyboardBlurTimer) clearTimeout(keyboardBlurTimer);
  keyboardBlurTimer = setTimeout(() => {
    keyboardBlurTimer = null;
    updateKeyboardOpenState();
  }, 60);
});

document.addEventListener(
  'pointerdown',
  (e) => {
    if (keyboardDismissedWhileFocused && isEditableTextElement(e.target)) {
      keyboardDismissedWhileFocused = false;
      updateKeyboardOpenState();
    }
  },
  { passive: true }
);

async function ingestSharedText(shareTitle, shareText) {
  const combined = [shareTitle, shareText].filter(Boolean).join('\n').trim();
  if (!combined) return 0;

  const chunks = splitPasteMessages(combined);
  const createdRecords = [];
  for (const chunk of chunks) {
    const res = await ledgerStore.ingestRawNotification({
      title: shareTitle || '',
      body: chunk,
    });
    if (res.status === 'created' && res.record) {
      createdRecords.push(res.record);
    }
  }

  state.reviewTab = 'pending';
  navigate('review', false);
  if (createdRecords.length > 0) {
    await notifyBalanceFluctuations(createdRecords);
  }
  return createdRecords.length;
}

async function handleIncomingShareParams() {
  const params = new URLSearchParams(window.location.search);
  const shareText = params.get('shareText');
  const shareTitle = params.get('shareTitle');
  if (!shareText && !shareTitle) return;
  await ingestSharedText(shareTitle, shareText);
}

window.__onAndroidNotificationsAvailable = () => {
  drainAndroidNotifications();
};

window.__onAndroidResume = () => {
  renderShell();
  drainAndroidNotifications();
};

window.__navigateFromAndroid = (route) => {
  if (route === 'review') state.reviewTab = 'pending';
  navigate(route || 'review', false);
  drainAndroidNotifications();
};

window.__ingestSharedTextFromAndroid = (title, text) => {
  ingestSharedText(title, text);
};

window.__handleAndroidBack = () => {
  if (state.timePicker.open) {
    closeTimePicker();
    return true;
  }
  if (hasOpenWalletSheet()) {
    closeWalletSheet();
    return true;
  }
  if (state.splitBill.open) {
    closeSplitBillModal();
    return true;
  }
  if (state.quickAdd.open) {
    closeQuickAdd();
    return true;
  }
  if (state.showPasteModal) {
    closePasteModal();
    return true;
  }
  if (state.selectedTxId) {
    closeTxDetail();
    return true;
  }
  if (state.dataSheetMode) {
    if (!state.dataActionBusy) closeDataSheet();
    return true;
  }
  if (state.monthMenuOpen) {
    closeMonthMenu();
    return true;
  }
  if (state.walletDetail.walletId) {
    closeWalletDetail();
    return true;
  }
  if (state.groupAction) {
    closeGroupAction();
    return true;
  }
  if (state.groupDetail.groupId) {
    closeGroupDetail();
    return true;
  }
  if (state.showSavingsLedger) {
    closeSavingsLedger();
    return true;
  }
  if (state.route !== 'overview') {
    navigate('overview', false);
    return true;
  }
  return false;
};

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    drainAndroidNotifications();
  }
});

// Boot Application
(async () => {
  syncVisualViewport();
  await ledgerStore.init();
  ledgerStore.subscribe(async (event) => {
    await refreshSnapshot();
    if (event?.type === 'notifications_pulled' && Array.isArray(event.records) && event.records.length > 0) {
      await notifyBalanceFluctuations(event.records);
    }
  });
  await refreshSnapshot();
  await drainAndroidNotifications();
  await handleIncomingShareParams();
  startSyncLifecycle();
  startDailyReminderLoop();
  if (!isAndroidApp() && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch((error) => {
      console.warn('Service worker registration failed:', error);
    });
  }
})();
