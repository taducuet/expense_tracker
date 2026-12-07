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
  syncSystemBarTheme,
  triggerNativeTestAlert,
} from './lib/native/android-bridge.js';
import { toDateKey } from './lib/ledger/balances.js';
import { parseBankNotification } from './lib/parsers/bank-notifications.js';
import { parseSmartText } from './lib/parsers/smart-text.js';
import { renderAnalyticsView } from './ui/analytics-view.js';
import { parseCurrencyValue, resetCurrencyInputsInForm, syncCurrencyInputElement } from './ui/currency-input.js';
import { escapeHtml, formatDateHeading, formatMonthLabel, formatTimeShort } from './ui/dom.js';
import { renderCategoryIcon, renderTransferIcon, renderWalletIcon } from './ui/entity-icons.js';
import { icon } from './ui/icons.js';
import { renderOverviewView } from './ui/overview-view.js';
import { renderQuickAddSheet, renderSmartQuickAddPreview } from './ui/quick-add-sheet.js';
import { renderPasteModal, renderReviewView } from './ui/review-view.js';
import { renderDataActionSheet, renderSettingsView } from './ui/settings-view.js';
import { renderWalletActionSheet, renderWalletsPlanView } from './ui/wallets-plan-view.js';

const ROUTE_PATHS = {
  overview: '/',
  review: '/review',
  analytics: '/analytics',
  wallets: '/wallets',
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
  if (p === '/analytics') return 'analytics';
  if (p === '/wallets' || p === '/budgets') return 'wallets';
  if (p === '/settings') return 'settings';
  return 'overview';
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
  inlineCashText: '',
  inlineCashError: '',
  pasteDraft: '',
  pasteError: '',
  pendingDelete: null,
  selectedTxId: null,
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
  selectedCalendarDate: null,
  showCalendarHistory: false,
  showPasteModal: false,
  dataSheetMode: null,
  clearHistoryResetBalances: true,
  resetConfirmText: '',
  dataActionBusy: false,
  dataActionError: '',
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
  },
};

function syncVisualViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  const keyboardInset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  document.documentElement.style.setProperty('--keyboard-inset', `${keyboardInset}px`);
  document.documentElement.style.setProperty('--vv-height', `${Math.round(vv.height)}px`);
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
let quickAddDialog = null;
let pasteDialog = null;
let txDetailDialog = null;
let monthDialog = null;
let walletSheetDialog = null;
let dataSheetDialog = null;
let toastRoot = null;
let lastDialogOpener = null;

function buildHref(route, overrides = {}) {
  const path = ROUTE_PATHS[route] || '/';
  const params = new URLSearchParams();
  const month = overrides.month ?? state.currentMonthKey;
  const tab = overrides.tab ?? state.reviewTab;
  if ((route === 'overview' || route === 'analytics' || route === 'wallets') && month !== currentIsoMonth()) {
    params.set('month', month);
  }
  if (route === 'review' && tab && tab !== 'pending') {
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

  toastRoot = document.createElement('div');
  toastRoot.id = 'toast-root';

  app.append(shellRoot, quickAddDialog, pasteDialog, txDetailDialog, monthDialog, walletSheetDialog, dataSheetDialog, toastRoot);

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
      txDetailDialog.innerHTML = '';
      restoreOpenerFocus();
    }
  });
  txDetailDialog.addEventListener('click', (e) => {
    if (e.target === txDetailDialog) closeTxDetail();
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
    if (
      state.showAddWallet ||
      state.editingOpeningWalletId ||
      state.walletMenuId ||
      state.showAddCategory ||
      state.editingCategoryId
    ) {
      state.showAddWallet = false;
      state.editingOpeningWalletId = null;
      state.walletMenuId = null;
      state.showAddCategory = false;
      state.editingCategoryId = null;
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

function renderToast() {
  ensureMount();
  if (!state.toast) {
    toastRoot.innerHTML = '';
    return;
  }
  const { message, actionLabel, actionName } = state.toast;
  toastRoot.innerHTML = `
    <div class="toast-banner" role="status" aria-live="polite">
      <span>${escapeHtml(message)}</span>
      ${
        actionLabel && actionName
          ? `<button type="button" class="toast-undo-btn" data-action="${escapeHtml(actionName)}">${escapeHtml(actionLabel)}</button>`
          : ''
      }
    </div>
  `;
}

function showToast(message, options = {}) {
  state.toast = {
    message,
    actionLabel: options.actionLabel || null,
    actionName: options.actionName || null,
  };
  if (state.toastTimer) clearTimeout(state.toastTimer);
  renderToast();
  state.toastTimer = setTimeout(() => {
    state.toast = null;
    renderToast();
  }, options.durationMs || 3200);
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
  state.route = route;
  state.monthMenuOpen = false;
  state.walletMenuId = null;
  state.dataSheetMode = null;
  state.dataActionError = '';
  if (route !== 'wallets' && route !== 'overview') {
    state.showAddWallet = false;
    state.editingOpeningWalletId = null;
    state.showAddCategory = false;
    state.editingCategoryId = null;
  }
  syncUrl(push);
  renderAll();
}

function renderShell() {
  if (!state.snapshot) return;
  ensureMount();

  const viewState = effectiveState();
  const lang = viewState.snapshot.settings.language || 'vi';
  const pendingCount = viewState.snapshot.notificationRecords.filter((r) => r.status === 'pending').length;

  applyThemeAndLang(viewState.snapshot.settings);

  let mainHtml = '';
  if (state.route === 'overview') mainHtml = renderOverviewView(viewState);
  else if (state.route === 'review') mainHtml = renderReviewView(viewState);
  else if (state.route === 'analytics') mainHtml = renderAnalyticsView(viewState);
  else if (state.route === 'wallets') mainHtml = renderWalletsPlanView(viewState);
  else if (state.route === 'settings') mainHtml = renderSettingsView(viewState);

  const mobileNavItems = [
    { id: 'overview', label: t(lang, 'navOverview'), iconName: 'home' },
    { id: 'review', label: t(lang, 'navReview'), iconName: 'list', badge: pendingCount },
    { id: 'analytics', label: t(lang, 'navAnalytics'), iconName: 'chartBar' },
    { id: 'wallets', label: t(lang, 'navWallets'), iconName: 'wallet' },
  ];
  const desktopNavItems = [
    ...mobileNavItems,
    { id: 'settings', label: t(lang, 'navSettings'), iconName: 'gear' },
  ];
  const activeRouteLabel = desktopNavItems.find((n) => n.id === state.route)?.label || '';
  const showMonthPill = state.route === 'overview' || state.route === 'analytics' || state.route === 'wallets';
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
    <div class="app-shell${state.route === 'overview' ? ' is-dashboard-hero' : ''}">
      <aside class="desktop-sidebar" aria-label="Sidebar Navigation">
        <div class="brand-lockup" style="padding:0 12px;">
          <div class="brand-mark">${icon('wallet', 18)}</div>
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
            .map(
              (item) => `
            <a href="${escapeHtml(buildHref(item.id))}" class="sidebar-item ${state.route === item.id ? 'active' : ''}" data-nav="${item.id}" ${state.route === item.id ? 'aria-current="page"' : ''}>
              ${icon(item.iconName, 20)}
              <span>${escapeHtml(item.label)}</span>
              ${item.badge > 0 ? `<span class="sidebar-badge tabular">${item.badge}</span>` : ''}
            </a>
          `
            )
            .join('')}
        </nav>
      </aside>

      <div class="main-column">
        <header class="top-bar">
          <div class="top-bar-inner">
            <div class="brand-wordmark">${escapeHtml(t(lang, 'appName'))}</div>
            <div class="top-bar-route">${escapeHtml(activeRouteLabel)}</div>
            <div class="top-actions">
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

        <main class="content-container">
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
}

function renderTxDetailModal() {
  if (!state.snapshot) return;
  ensureMount();
  if (!state.selectedTxId) {
    if (txDetailDialog.open) txDetailDialog.close();
    txDetailDialog.innerHTML = '';
    return;
  }

  const viewState = effectiveState();
  const tx = viewState.snapshot.transactions.find((item) => item.id === state.selectedTxId);
  if (!tx) {
    closeTxDetail();
    return;
  }

  const lang = viewState.snapshot.settings.language || 'vi';
  const walletMap = new Map(viewState.snapshot.wallets.map((w) => [w.id, w]));
  const catMap = new Map(viewState.snapshot.categories.map((c) => [c.id, c]));
  const wallet = walletMap.get(tx.walletId);
  const toWallet = tx.toWalletId ? walletMap.get(tx.toWalletId) : null;
  const cat = catMap.get(tx.categoryId);
  const isTransfer = tx.type === 'transfer';
  const isIncome = tx.type === 'income';
  const amtPrefix = isTransfer ? '' : isIncome ? '+' : '-';
  const amtClass = isIncome ? 'text-income' : isTransfer ? 'text-transfer' : 'text-expense';
  const catLabel = isTransfer
    ? `${wallet?.name || ''} → ${toWallet?.name || ''}`
    : cat
      ? lang === 'vi'
        ? cat.nameVi
        : cat.nameEn
      : t(lang, 'autoClassifiedHint');

  const wasOpen = txDetailDialog.open;
  const detailIcon = isTransfer
    ? renderTransferIcon(40)
    : renderCategoryIcon(cat || { color: isIncome ? '#10B981' : '#64748B' }, 40);
  txDetailDialog.innerHTML = `
    <div class="sheet-body">
      <div class="sheet-drag-handle" aria-hidden="true"></div>
      <div class="card-header" style="margin-bottom:0;">
        <div class="card-header-main">
          <h2 id="tx-detail-title" class="card-title">${escapeHtml(t(lang, 'txDetailTitle'))}</h2>
        </div>
        <button type="button" class="icon-btn" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
      </div>

      <div class="calc-display" style="align-items:flex-start;gap:8px;">
        <div style="display:flex;align-items:center;gap:12px;width:100%;">
          ${detailIcon}
          <div class="calc-value tabular ${amtClass}" style="text-align:left;">${amtPrefix}${escapeHtml(formatVnd(tx.amount, lang))}</div>
        </div>
        <div style="font-weight:600;font-size:0.9375rem;">${escapeHtml(tx.note || catLabel)}</div>
        <div class="text-muted tabular" style="font-size:0.75rem;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span>${escapeHtml(formatDateHeading(toDateKey(tx.occurredAt), lang))} • ${escapeHtml(formatTimeShort(tx.occurredAt))}</span>
          ${wallet ? `<span class="tx-wallet-mini">${renderWalletIcon(wallet, 15)}<span>${escapeHtml(wallet.name)}</span></span>` : ''}
          ${toWallet ? `<span>→</span><span class="tx-wallet-mini">${renderWalletIcon(toWallet, 15)}<span>${escapeHtml(toWallet.name)}</span></span>` : ''}
        </div>
      </div>

      ${
        !isTransfer
          ? `<div>
              <label class="field-label" for="detail-cat-select">${escapeHtml(t(lang, 'categoryLabel'))}</label>
              <select id="detail-cat-select" class="select" data-action="change-tx-cat" data-tx-id="${escapeHtml(tx.id)}">
                ${viewState.snapshot.categories
                  .filter((c) => c.type === tx.type)
                  .map(
                    (c) => `<option value="${escapeHtml(c.id)}" ${c.id === tx.categoryId ? 'selected' : ''}>${escapeHtml(lang === 'vi' ? c.nameVi : c.nameEn)}</option>`
                  )
                  .join('')}
              </select>
            </div>`
          : ''
      }

      <button type="button" class="btn btn-danger-soft" data-action="delete-tx" data-tx-id="${escapeHtml(tx.id)}">
        ${icon('trash', 16)}
        <span>${escapeHtml(t(lang, 'deleteTransactionBtn'))}</span>
      </button>
    </div>
  `;

  if (!wasOpen) {
    txDetailDialog.showModal();
    const initial = txDetailDialog.querySelector('#detail-cat-select, [data-action="delete-tx"]');
    initial?.focus({ preventScroll: true });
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
    monthDialog.showModal();
    const initialEl = monthDialog.querySelector('.month-choice-btn.active') || monthDialog.querySelector('button');
    initialEl?.focus({ preventScroll: true });
  } else {
    restoreFocusState(monthDialog, focusSaved);
  }
}

function closeMonthMenu() {
  state.monthMenuOpen = false;
  if (monthDialog?.open) monthDialog.close();
  if (monthDialog) monthDialog.innerHTML = '';
  renderShell();
  restoreOpenerFocus();
}

function renderWalletSheet() {
  if (!state.snapshot) return;
  ensureMount();
  const hasSheet = Boolean(
    state.showAddWallet ||
      state.editingOpeningWalletId ||
      state.walletMenuId ||
      state.showAddCategory ||
      state.editingCategoryId
  );
  if (!hasSheet) {
    if (walletSheetDialog.open) walletSheetDialog.close();
    walletSheetDialog.innerHTML = '';
    return;
  }

  const html = renderWalletActionSheet(effectiveState());
  if (!html) {
    state.showAddWallet = false;
    state.editingOpeningWalletId = null;
    state.walletMenuId = null;
    state.showAddCategory = false;
    state.editingCategoryId = null;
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
    walletSheetDialog.showModal();
    const initialEl = walletSheetDialog.querySelector('[data-initial-focus]') || walletSheetDialog.querySelector('input, button');
    initialEl?.focus({ preventScroll: true });
  } else {
    restoreFocusState(walletSheetDialog, focusSaved);
  }
}

function closeWalletSheet() {
  state.showAddWallet = false;
  state.editingOpeningWalletId = null;
  state.walletMenuId = null;
  state.showAddCategory = false;
  state.editingCategoryId = null;
  if (walletSheetDialog?.open) walletSheetDialog.close();
  if (walletSheetDialog) walletSheetDialog.innerHTML = '';
  renderShell();
  restoreOpenerFocus();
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
    dataSheetDialog.showModal();
    const initialEl = dataSheetDialog.querySelector('[data-initial-focus]') || dataSheetDialog.querySelector('input, button');
    initialEl?.focus({ preventScroll: true });
  } else {
    restoreFocusState(dataSheetDialog, focusSaved);
  }
}

function closeDataSheet() {
  state.dataSheetMode = null;
  state.resetConfirmText = '';
  state.dataActionError = '';
  if (dataSheetDialog?.open) dataSheetDialog.close();
  if (dataSheetDialog) dataSheetDialog.innerHTML = '';
  restoreOpenerFocus();
}

function openQuickAdd(openerEl = null) {
  state.monthMenuOpen = false;
  if (monthDialog?.open) monthDialog.close();
  if (openerEl) lastDialogOpener = openerEl;
  else if (document.activeElement && document.activeElement !== document.body) {
    lastDialogOpener = document.activeElement;
  }
  syncQuickAddWallets();
  syncVisualViewport();
  state.quickAdd.open = true;
  renderQuickAddModal(true);
}

function closeQuickAdd() {
  state.quickAdd.open = false;
  if (quickAddDialog?.open) quickAddDialog.close();
  if (quickAddDialog) quickAddDialog.innerHTML = '';
  restoreOpenerFocus();
}

function openPasteModal(openerEl = null) {
  state.monthMenuOpen = false;
  if (monthDialog?.open) monthDialog.close();
  if (openerEl) lastDialogOpener = openerEl;
  syncVisualViewport();
  state.pasteError = '';
  state.showPasteModal = true;
  renderPasteModalDialog();
}

function closePasteModal() {
  state.showPasteModal = false;
  state.pasteError = '';
  if (pasteDialog?.open) pasteDialog.close();
  if (pasteDialog) pasteDialog.innerHTML = '';
  restoreOpenerFocus();
}

function openTxDetail(txId, openerEl = null) {
  state.monthMenuOpen = false;
  if (monthDialog?.open) monthDialog.close();
  if (openerEl) lastDialogOpener = openerEl;
  syncVisualViewport();
  state.selectedTxId = txId;
  renderTxDetailModal();
}

function closeTxDetail() {
  state.selectedTxId = null;
  if (txDetailDialog?.open) txDetailDialog.close();
  if (txDetailDialog) txDetailDialog.innerHTML = '';
  restoreOpenerFocus();
}

function renderAll() {
  renderShell();
  renderQuickAddModal();
  renderPasteModalDialog();
  renderTxDetailModal();
  renderMonthSheet();
  renderWalletSheet();
  renderDataSheet();
  renderToast();
}

async function refreshSnapshot() {
  state.snapshot = await ledgerStore.getSnapshot();
  syncQuickAddWallets();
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
    const createdRecords = [];
    for (const item of items) {
      const res = await ledgerStore.ingestRawNotification({
        app: item.app || '',
        title: item.title || '',
        body: item.body || '',
        serverId: item.id || null,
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

  showToast(toastMsg, {
    actionLabel: t(lang, 'reviewNowAction'),
    actionName: 'open-review',
    durationMs: 6500,
  });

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

async function triggerReminderNotification(isTest = false) {
  const snap = await ledgerStore.getSnapshot();
  const lang = snap.settings.language || 'vi';
  const pendingCount = snap.notificationRecords.filter((r) => r.status === 'pending').length;

  const title = lang === 'vi' ? 'Sổ Thu Chi — Kiểm tra cuối ngày' : 'LedgerVND — Daily Check-in';
  const body =
    lang === 'vi'
      ? pendingCount > 0
        ? `Bạn có ${pendingCount} biến động ngân hàng/ví chờ duyệt + đừng quên ghi chi tiêu tiền mặt hôm nay.`
        : 'Chạm để ghi nhanh các khoản chi tiêu tiền mặt hôm nay!'
      : pendingCount > 0
        ? `You have ${pendingCount} bank/wallet record(s) awaiting approval + log today's cash expenses.`
        : 'Tap to log any cash expenses from today!';

  if ('Notification' in window && Notification.permission === 'granted') {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg?.showNotification) {
      await reg.showNotification(title, { body, icon: '/icons/icon-192.png', data: { url: '/review' } });
    } else {
      new Notification(title, { body });
    }
    if (isTest) showToast(title);
  } else if (isTest) {
    showToast(`${title}: ${body}`);
  }
}

function startDailyReminderLoop() {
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
    showToast(t(lang, 'simulateSuccess'), {
      actionLabel: t(lang, 'reviewNowAction'),
      actionName: 'open-review',
      durationMs: 5000,
    });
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
    if (state.quickAdd.open) closeQuickAdd();
    if (state.showPasteModal) closePasteModal();
    if (state.selectedTxId) closeTxDetail();
    if (state.monthMenuOpen) closeMonthMenu();
    if (
      state.showAddWallet ||
      state.editingOpeningWalletId ||
      state.walletMenuId ||
      state.showAddCategory ||
      state.editingCategoryId
    ) {
      closeWalletSheet();
    }
    if (state.dataSheetMode && !state.dataActionBusy) closeDataSheet();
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
    syncUrl(false);
    closeMonthMenu();
  } else if (action === 'prev-month') {
    state.currentMonthKey = shiftMonth(state.currentMonthKey, -1);
    state.selectedCalendarDate = null;
    syncUrl(false);
    renderShell();
    renderMonthSheet();
  } else if (action === 'next-month') {
    state.currentMonthKey = shiftMonth(state.currentMonthKey, 1);
    state.selectedCalendarDate = null;
    syncUrl(false);
    renderShell();
    renderMonthSheet();
  } else if (action === 'current-month') {
    state.currentMonthKey = currentIsoMonth();
    state.selectedCalendarDate = null;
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
  } else if (action === 'open-review') {
    state.toast = null;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    renderToast();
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
    showToast(t(lang, 'deletedUndoToast'), {
      actionLabel: t(lang, 'undoAction'),
      actionName: 'undo-delete',
      durationMs: 5000,
    });
  } else if (action === 'undo-delete') {
    if (state.pendingDelete) {
      clearTimeout(state.pendingDelete.timer);
      state.pendingDelete = null;
      renderShell();
      showToast(t(lang, 'restoredToast'));
    }
  } else if (action === 'set-review-tab') {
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
    delete state.reviewDrafts[id];
    await ledgerStore.ignoreNotificationRecord(id);
  } else if (action === 'approve-record') {
    const id = actionEl.getAttribute('data-record-id');
    const card = actionEl.closest('article[data-record-id]');
    const draft = state.reviewDrafts[id];
    const note = draft?.note ?? card?.querySelector('[data-field="note"]')?.value;
    const mode = draft?.mode ?? card?.querySelector('[data-field="mode"]')?.value;
    const selVal = draft?.targetValue ?? card?.querySelector('[data-field="categoryOrTarget"]')?.value ?? '';

    const overrides = { note };
    if (mode === 'transfer' || (!mode && selVal.startsWith('wallet:'))) {
      overrides.asTransfer = true;
      if (selVal.startsWith('wallet:')) overrides.toWalletId = selVal.slice(7);
    } else if (mode === 'category') {
      overrides.asTransfer = false;
      if (selVal.startsWith('cat:')) overrides.categoryId = selVal.slice(4);
    }
    delete state.reviewDrafts[id];
    await ledgerStore.approveNotificationRecord(id, overrides);
  } else if (action === 'approve-all-pending') {
    state.reviewDrafts = {};
    await ledgerStore.approveAllPending();
  } else if (action === 'toggle-add-wallet') {
    state.showAddWallet = !state.showAddWallet;
    if (!state.showAddWallet) {
      state.selectedWalletIcon = '';
      closeWalletSheet();
    } else {
      state.editingOpeningWalletId = null;
      state.walletMenuId = null;
      state.showAddCategory = false;
      state.editingCategoryId = null;
      lastDialogOpener = actionEl;
      renderWalletSheet();
    }
  } else if (action === 'set-wallet-filter') {
    state.walletFilterType = actionEl.getAttribute('data-filter-type') || 'all';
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
    state.showAddWallet = true;
    state.editingOpeningWalletId = null;
    state.walletMenuId = null;
    state.showAddCategory = false;
    state.editingCategoryId = null;
    lastDialogOpener = actionEl;
    navigate('wallets');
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
    const walletId = actionEl.getAttribute('data-wallet-id');
    if (walletId) {
      state.walletMenuId = walletId;
      state.showAddWallet = false;
      state.editingOpeningWalletId = null;
      state.showAddCategory = false;
      state.editingCategoryId = null;
      lastDialogOpener = actionEl;
      renderWalletSheet();
    }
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
    state.editingOpeningWalletId = walletId;
    state.showAddWallet = false;
    state.walletMenuId = null;
    state.showAddCategory = false;
    state.editingCategoryId = null;
    if (!walletSheetDialog?.open) {
      lastDialogOpener = actionEl;
    }
    renderWalletSheet();
  } else if (action === 'toggle-add-category') {
    state.showAddCategory = !state.showAddCategory;
    state.editingCategoryId = null;
    if (state.showAddCategory) {
      state.showAddWallet = false;
      state.editingOpeningWalletId = null;
      state.walletMenuId = null;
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
    state.editingCategoryId = state.editingCategoryId === catId ? null : catId;
    state.showAddCategory = false;
    state.showAddWallet = false;
    state.editingOpeningWalletId = null;
    state.walletMenuId = null;
    if (state.editingCategoryId) {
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
  } else if (action === 'post-recurring') {
    await ledgerStore.postRecurringForMonth(actionEl.getAttribute('data-rule-id'), state.currentMonthKey);
  } else if (action === 'simulate-bidv') {
    await simulateBidvAndMomo();
  } else if (action === 'android-open-notif-access') {
    openNotificationAccessSettings();
  } else if (action === 'android-open-app-details') {
    openAppDetailsSettings();
  } else if (action === 'android-request-post-notif') {
    requestPostNotificationsPermission();
  } else if (action === 'android-open-battery-opt') {
    openBatteryOptimizationSettings();
  } else if (action === 'android-test-native-alert') {
    triggerNativeTestAlert();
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
      state.selectedCalendarDate = null;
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
      state.showAddWallet = false;
      state.editingOpeningWalletId = null;
      state.walletMenuId = null;
      state.walletFilterType = 'all';
      state.walletSearchOpen = false;
      state.walletSearchQuery = '';
      state.walletsCollapsed = false;
      state.selectedWalletIcon = '';
      state.showAddCategory = false;
      state.editingCategoryId = null;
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
    if (state.snapshot && quickAddDialog) {
      const previewState = renderSmartQuickAddPreview(effectiveState());
      const previewEl = quickAddDialog.querySelector('[data-role="smart-preview"]');
      const submitBtn = quickAddDialog.querySelector('[data-role="smart-submit"]');
      if (previewEl) previewEl.innerHTML = previewState.html;
      if (submitBtn) submitBtn.disabled = !previewState.hasAmount;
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
    if (id) {
      const existing = state.reviewDrafts[id] || {};
      state.reviewDrafts[id] = {
        ...existing,
        note: e.target.value,
      };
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
  } else if (action === 'qa-to-wallet') {
    state.quickAdd.toWalletId = e.target.value;
    renderQuickAddModal();
  } else if (action === 'qa-cat-override') {
    state.quickAdd.overrideCategoryId = e.target.value;
    renderQuickAddModal();
  } else if (action === 'auto-save-reminder') {
    const form = e.target.closest('form[data-form="save-reminder"]');
    const enabledInput = form?.querySelector('input[name="dailyReminderEnabled"]');
    const timeInput = form?.querySelector('input[name="dailyReminderTime"]');
    await ledgerStore.updateSettings({
      dailyReminderEnabled: Boolean(enabledInput?.checked),
      dailyReminderTime: String(timeInput?.value || '21:00'),
    });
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
          rec.suggestedTargetWalletId && rec.suggestedTargetWalletId !== rec.walletId
            ? rec.suggestedTargetWalletId
            : otherWallets[0]?.id || '';
        nextTarget = targetId ? `wallet:${targetId}` : '';
      } else {
        const txType = rec.direction === 'in' ? 'income' : 'expense';
        const compatibleCats = state.snapshot.categories.filter((c) => c.type === txType);
        const catId = rec.suggestedCategoryId || compatibleCats[0]?.id || '';
        nextTarget = catId ? `cat:${catId}` : '';
      }
      state.reviewDrafts[id] = { ...prevDraft, note: noteVal, mode: nextMode, targetValue: nextTarget };
      renderShell();
    } else {
      const modeVal = card.querySelector('[data-field="mode"]')?.value || (rec.isSuggestedTransfer ? 'transfer' : 'category');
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
    const raw = String(fd.get('smartText') || '');
    const parsed = parseSmartText(raw, state.snapshot.wallets, state.quickAdd.walletId);
    if (!parsed || !parsed.amount || !parsed.walletId) return;
    const tx = await ledgerStore.addManualTransaction({
      type: parsed.type,
      amount: parsed.amount,
      walletId: parsed.walletId,
      note: parsed.cleanNote,
      source: 'smart_text',
    });
    const cat = state.snapshot.categories.find((c) => c.id === tx.categoryId);
    const catLabel = cat ? (lang === 'vi' ? cat.nameVi : cat.nameEn) : '';
    state.quickAdd.smartText = '';
    closeQuickAdd();
    showToast(t(lang, 'savedToast', { category: catLabel }));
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
      state.showAddWallet = true;
      navigate('wallets');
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
    });
    closeWalletSheet();
    showToast(t(lang, 'categoryCreatedToast', { name: createdCat.nameVi }));
  } else if (formType === 'save-budget') {
    const limitAmount = parseCurrencyValue(fd.get('limitAmount'));
    if (limitAmount <= 0) {
      form.querySelector('[data-currency-input="true"]')?.focus();
      return;
    }
    await ledgerStore.saveBudget({
      monthKey: 'default',
      categoryId: String(fd.get('categoryId') || '') || null,
      limitAmount,
    });
    form.reset();
    resetCurrencyInputsInForm(form);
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
    await ledgerStore.saveRecurringRule({
      title: String(fd.get('title') || ''),
      amount,
      type: String(fd.get('type') || 'expense'),
      walletId: selectedWalletId,
      dayOfMonth: Number(fd.get('dayOfMonth') || 1),
    });
    form.reset();
    resetCurrencyInputsInForm(form);
    showToast(t(lang, 'settingsSavedToast'));
  } else if (formType === 'save-reminder') {
    await ledgerStore.updateSettings({
      dailyReminderEnabled: fd.get('dailyReminderEnabled') === 'on',
      dailyReminderTime: String(fd.get('dailyReminderTime') || '21:00'),
    });
    showToast(t(lang, 'settingsSavedToast'));
  } else if (formType === 'save-cloud') {
    await ledgerStore.updateSettings({
      webhookSecret: String(fd.get('webhookSecret') || ''),
      supabaseUrl: String(fd.get('supabaseUrl') || ''),
      supabaseAnonKey: String(fd.get('supabaseAnonKey') || ''),
    });
    showToast(t(lang, 'settingsSavedToast'));
  }
});

// Keyboard shortcuts: 'N' to open Quick Add, Escape to close month menu
document.addEventListener('keydown', (e) => {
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
    !state.showPasteModal &&
    !state.selectedTxId &&
    !state.monthMenuOpen &&
    !state.showAddWallet &&
    !state.editingOpeningWalletId &&
    !state.walletMenuId &&
    !state.showAddCategory &&
    !state.editingCategoryId &&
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
  state.currentMonthKey = getMonthFromLocation();
  state.reviewTab = getReviewTabFromLocation();
  state.monthMenuOpen = false;
  state.showAddWallet = false;
  state.editingOpeningWalletId = null;
  state.walletMenuId = null;
  state.showAddCategory = false;
  state.editingCategoryId = null;
  state.dataSheetMode = null;
  state.dataActionError = '';
  renderAll();
});

if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncVisualViewport);
  window.visualViewport.addEventListener('scroll', syncVisualViewport);
}

document.addEventListener('focusin', (e) => {
  const target = e.target;
  if (!target || !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
  if (!target.closest('dialog.sheet-dialog')) return;
  syncVisualViewport();
  requestAnimationFrame(() => {
    if (document.contains(target)) {
      target.scrollIntoView({ block: 'nearest' });
    }
  });
});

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
  if (
    state.showAddWallet ||
    state.editingOpeningWalletId ||
    state.walletMenuId ||
    state.showAddCategory ||
    state.editingCategoryId
  ) {
    closeWalletSheet();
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
