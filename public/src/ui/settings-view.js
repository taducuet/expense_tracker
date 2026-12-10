import { t } from '../lib/i18n/dictionaries.js';
import { getStoredGeminiApiKey, hasGeminiApiKey } from '../services/geminiSmartEntry.js';
import { escapeHtml } from './dom.js';
import { icon } from './icons.js';

export function renderSettingsView(state) {
  const { snapshot, syncStatus, androidStatus } = state;
  const lang = snapshot.settings.language || 'vi';
  const settings = snapshot.settings;
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-app.vercel.app';
  const learnedRules = snapshot.rules.filter((r) => r.source === 'user_learned' || r.source === 'ai_cached');
  const catMap = new Map(snapshot.categories.map((c) => [c.id, c]));
  const isAndroid = Boolean(androidStatus?.isAndroid);

  const notifPermission = isAndroid
    ? androidStatus.postNotificationsGranted
      ? 'granted'
      : 'denied'
    : typeof Notification !== 'undefined'
      ? Notification.permission
      : 'unsupported';
  const notifBadgeClass =
    notifPermission === 'granted'
      ? 'badge-income'
      : notifPermission === 'denied'
        ? 'badge-expense'
        : 'badge-warning';
  const notifBadgeText =
    notifPermission === 'granted'
      ? t(lang, 'notifStatusGranted')
      : notifPermission === 'denied'
        ? t(lang, 'notifStatusDenied')
        : notifPermission === 'unsupported'
          ? t(lang, 'notifStatusUnsupported')
          : t(lang, 'notifStatusDefault');

  const webhookMode = syncStatus?.webhookMode;
  const webhookBadgeClass =
    webhookMode === 'supabase'
      ? 'badge-income'
      : webhookMode === 'memory'
        ? 'badge-warning'
        : 'badge-muted';
  const webhookBadgeText =
    webhookMode === 'supabase'
      ? t(lang, 'webhookStatusSupabase')
      : webhookMode === 'memory'
        ? t(lang, 'webhookStatusMemory')
        : t(lang, 'webhookStatusOffline');

  const macroDroidPayload = JSON.stringify(
    {
      app: '{not_app_name}',
      title: '{not_title}',
      body: '{not_text}',
    },
    null,
    2
  );

  const androidNotifGranted = Boolean(androidStatus?.notificationAccessGranted);

  return `
    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <div class="card-header-main">
            <h1 class="card-title">${escapeHtml(t(lang, 'appearanceSection'))}</h1>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:14px;">
          <div>
            <div class="field-label">${escapeHtml(t(lang, 'languageLabel'))}</div>
            <div class="segmented">
              <button type="button" class="${lang === 'vi' ? 'active' : ''}" data-action="set-lang" data-lang="vi">Tiếng Việt</button>
              <button type="button" class="${lang === 'en' ? 'active' : ''}" data-action="set-lang" data-lang="en">English</button>
            </div>
          </div>
          <div>
            <div class="field-label">${escapeHtml(t(lang, 'themeLabel'))}</div>
            <div class="segmented">
              <button type="button" class="${settings.theme === 'dark' ? 'active' : ''}" data-action="set-theme" data-theme="dark">${escapeHtml(t(lang, 'themeDark'))}</button>
              <button type="button" class="${settings.theme === 'light' ? 'active' : ''}" data-action="set-theme" data-theme="light">${escapeHtml(t(lang, 'themeLight'))}</button>
            </div>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'reminderSection'))}</h2>
          </div>
          <span class="badge ${notifBadgeClass}" data-role="notif-status">${icon('bell', 13)} ${escapeHtml(notifBadgeText)}</span>
        </div>
        <form data-form="save-reminder" style="display:flex;flex-direction:column;gap:8px;">
          <label class="toggle-row">
            <span>${escapeHtml(t(lang, 'reminderEnable'))}</span>
            <input type="checkbox" role="switch" class="toggle-switch" name="dailyReminderEnabled" data-action="auto-save-reminder" ${settings.dailyReminderEnabled ? 'checked' : ''} />
          </label>
          <div class="reminder-time-row">
            <span class="reminder-time-label">${escapeHtml(t(lang, 'reminderTimeLabel'))}</span>
            <button
              type="button"
              id="reminder-time-trigger"
              class="reminder-time-pill tabular"
              data-action="open-time-picker"
              aria-haspopup="dialog"
              aria-label="${escapeHtml(t(lang, 'reminderTimeLabel'))}: ${escapeHtml(/^\d{2}:\d{2}$/.test(String(settings.dailyReminderTime || '')) ? settings.dailyReminderTime : '21:00')}"
            >
              <span>${escapeHtml(/^\d{2}:\d{2}$/.test(String(settings.dailyReminderTime || '')) ? settings.dailyReminderTime : '21:00')}</span>
              ${icon('chevronDown', 14)}
            </button>
          </div>
        </form>
        ${
          !isAndroid || !androidStatus.postNotificationsGranted
            ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
                ${
                  isAndroid
                    ? `<button type="button" class="btn btn-primary btn-sm" data-action="android-request-post-notif">${icon('bell', 15)} ${escapeHtml(t(lang, 'androidEnablePostNotifBtn'))}</button>`
                    : `${
                        notifPermission !== 'granted' && notifPermission !== 'unsupported'
                          ? `<button type="button" class="btn btn-primary btn-sm" data-action="enable-push">${icon('bell', 15)} ${escapeHtml(t(lang, 'enablePushBtn'))}</button>`
                          : ''
                      }
                       <button type="button" class="btn btn-ghost btn-sm" data-action="test-push">${escapeHtml(t(lang, 'testPushBtn'))}</button>`
                }
              </div>`
            : ''
        }
      </section>
    </div>

    ${
      isAndroid
        ? `
      <section class="card" data-role="android-listener-card">
        <div class="card-header" style="margin-bottom:6px;flex-wrap:nowrap;gap:8px;">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'androidListenerSection'))}</h2>
          </div>
          <span class="badge badge-income" style="white-space:nowrap;flex-shrink:0;" data-role="android-native-badge">${escapeHtml(t(lang, 'androidNativeBadge'))}</span>
        </div>
        <p class="text-muted" style="margin:0 0 10px;font-size:0.8125rem;">${escapeHtml(t(lang, 'androidListenerDesc'))}</p>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 12px;">
          <span class="badge ${androidNotifGranted ? 'badge-income' : 'badge-expense'}" data-role="android-notif-access-status">
            ${escapeHtml(t(lang, androidNotifGranted ? 'androidNotifAccessOn' : 'androidNotifAccessOff'))}
          </span>
          <span class="badge ${androidStatus.postNotificationsGranted ? 'badge-income' : 'badge-warning'}" data-role="android-post-notif-status">
            ${escapeHtml(t(lang, androidStatus.postNotificationsGranted ? 'androidPostNotifOn' : 'androidPostNotifOff'))}
          </span>
          <span class="badge ${androidStatus.batteryOptimizationIgnored ? 'badge-income' : 'badge-warning'}" data-role="android-battery-status">
            ${escapeHtml(t(lang, androidStatus.batteryOptimizationIgnored ? 'androidBatteryOk' : 'androidBatteryNeedsOpt'))}
          </span>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            !androidNotifGranted
              ? `<button type="button" class="btn btn-primary btn-sm" data-action="android-open-notif-access">
                  ${escapeHtml(t(lang, 'androidOpenNotifAccessBtn'))}
                </button>
                <button type="button" class="btn btn-tinted btn-sm" data-action="android-open-app-details">
                  ${escapeHtml(t(lang, 'androidRestrictedSettingsBtn'))}
                </button>`
              : `<button type="button" class="btn btn-ghost btn-sm" data-action="android-open-notif-access">
                  ${escapeHtml(t(lang, 'managePermissionsBtn'))}
                </button>`
          }
          ${
            !androidStatus.postNotificationsGranted
              ? `<button type="button" class="btn btn-ghost btn-sm" data-action="android-request-post-notif">${escapeHtml(t(lang, 'androidEnablePostNotifBtn'))}</button>`
              : ''
          }
          ${
            !androidStatus.batteryOptimizationIgnored
              ? `<button type="button" class="btn ${androidNotifGranted ? 'btn-tinted' : 'btn-ghost'} btn-sm" data-action="android-open-battery-opt">${escapeHtml(t(lang, 'androidBatteryBtn'))}</button>`
              : ''
          }
        </div>

        ${
          !androidNotifGranted
            ? `<div class="alert-banner" style="font-size:0.8125rem;margin-top:12px;">
                ${escapeHtml(t(lang, 'androidRestrictedSettingsHint'))}
              </div>`
            : ''
        }
      </section>
    `
        : `
      <section class="card" data-role="macrodroid-card">
        <div class="card-header" style="margin-bottom:6px;">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'macrodroidSection'))}</h2>
          </div>
          <span class="badge ${webhookBadgeClass}" data-role="webhook-status">${escapeHtml(webhookBadgeText)}</span>
        </div>
        <p class="text-muted" style="margin:0 0 10px;font-size:0.8125rem;">${escapeHtml(t(lang, 'macrodroidDesc'))}</p>

        <div style="margin-bottom:12px;">
          <button type="button" class="btn btn-ghost btn-sm" data-action="simulate-bidv">
            ${icon('inbox', 16)}
            <span>${escapeHtml(t(lang, 'simulateBidvBtn'))}</span>
          </button>
        </div>

        ${
          webhookMode === 'memory'
            ? `<div class="alert-banner" style="margin:0 0 12px;font-size:0.8125rem;">${escapeHtml(t(lang, 'webhookStatusMemoryHint'))}</div>`
            : ''
        }

        <div class="macrodroid-grid">
          <div style="min-width:0;">
            <div class="field-label">1. Webhook URL (POST)</div>
            <div class="code-block">${escapeHtml(origin)}/api/ingest/notification</div>
            <div class="field-label" style="margin-top:10px;">2. Header</div>
            <div class="code-block">Authorization: Bearer ${escapeHtml(settings.webhookSecret || 'iet-s23-local-secret')}</div>
          </div>
          <div style="min-width:0;">
            <div class="field-label">3. MacroDroid HTTP POST Body (JSON)</div>
            <div class="code-block">${escapeHtml(macroDroidPayload)}</div>
            <div class="text-muted" style="font-size:0.75rem;margin-top:6px;">
              ${
                lang === 'vi'
                  ? 'Trigger trên Samsung S23+: Notification Received + SMS Received từ SmartBanking (BIDV), VCB Digibank, Techcombank, Cake, MoMo, Viettel Money. Ngoài ra có thể bấm Chia sẻ thông báo -> Sổ Thu Chi.'
                  : 'Trigger on Samsung S23+: Notification Received + SMS Received from SmartBanking (BIDV), VCB Digibank, Techcombank, Cake, MoMo, Viettel Money. Or Share notification text -> LedgerVND.'
              }
            </div>
          </div>
        </div>
      </section>
    `
    }

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'learnedRulesSection'))}</h2>
          </div>
          <span class="badge badge-muted tabular">${learnedRules.length}</span>
        </div>
        ${
          learnedRules.length === 0
            ? `<div class="text-muted" style="font-size:0.8125rem;">${lang === 'vi' ? 'Chưa có quy tắc học thêm. Mỗi khi bạn đổi danh mục cho giao dịch, app sẽ tự ghi nhớ tại đây.' : 'No custom learned rules yet. Editing any transaction category teaches the classifier automatically.'}</div>`
            : `<div style="display:flex;flex-wrap:wrap;gap:8px;">
                ${learnedRules
                  .map((r) => {
                    const cat = catMap.get(r.categoryId);
                    const catName = cat ? (lang === 'vi' ? cat.nameVi : cat.nameEn) : r.categoryId;
                    return `<span class="badge badge-transfer">"${escapeHtml(r.keywordNormalized)}" → ${escapeHtml(catName)}</span>`;
                  })
                  .join('')}
              </div>`
        }
      </section>

      <section class="card">
        <div class="card-header">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'exportSection'))}</h2>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
          <button type="button" class="btn btn-tinted btn-sm" data-action="export-csv">${icon('download', 15)} ${escapeHtml(t(lang, 'exportCsv'))}</button>
          <button type="button" class="btn btn-tinted btn-sm" data-action="export-json">${icon('download', 15)} ${escapeHtml(t(lang, 'exportJson'))}</button>
        </div>

        <h3 class="card-title" style="margin-bottom:8px;">${escapeHtml(t(lang, 'cloudConfigSection'))}</h3>
        <form data-form="save-cloud" style="display:flex;flex-direction:column;gap:8px;">
          <input class="input" name="webhookSecret" value="${escapeHtml(settings.webhookSecret || '')}" placeholder="Webhook Secret" />
          <input class="input" name="supabaseUrl" value="${escapeHtml(settings.supabaseUrl || '')}" placeholder="https://your-project.supabase.co" />
          <input class="input" name="supabaseAnonKey" value="${escapeHtml(settings.supabaseAnonKey || '')}" placeholder="Supabase Anon Key" />
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t(lang, 'save'))}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="sync-now">${escapeHtml(t(lang, 'syncNow'))}</button>
          </div>
        </form>
      </section>
    </div>

    <section class="card" data-role="gemini-ai-card">
      <div class="card-header" style="margin-bottom:6px;flex-wrap:nowrap;gap:8px;">
        <div class="card-header-main">
          <h2 class="card-title">${escapeHtml(t(lang, 'geminiSectionTitle'))}</h2>
        </div>
        <span class="badge ${hasGeminiApiKey() ? 'badge-income' : 'badge-muted'}" style="white-space:nowrap;flex-shrink:0;" data-role="gemini-status-badge">
          ${icon('sparkles', 12)}
          <span>${escapeHtml(t(lang, hasGeminiApiKey() ? 'geminiConnectedBadge' : 'geminiNotConfiguredBadge'))}</span>
        </span>
      </div>
      <p class="text-muted" style="margin:0 0 10px;font-size:0.8125rem;">${escapeHtml(t(lang, 'geminiKeyHint'))}</p>
      <form data-form="save-gemini-key" class="gemini-ai-form">
        <input
          id="gemini-api-key-input"
          class="input"
          type="password"
          name="geminiApiKey"
          autocomplete="off"
          spellcheck="false"
          value="${escapeHtml(getStoredGeminiApiKey())}"
          placeholder="${escapeHtml(t(lang, 'geminiKeyPlaceholder'))}"
        />
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="submit" class="btn btn-primary btn-sm" data-action="save-gemini-key">${escapeHtml(t(lang, 'save'))}</button>
          <button type="button" class="btn btn-tinted btn-sm" data-action="test-gemini-key">${escapeHtml(t(lang, 'geminiTestBtn'))}</button>
          ${
            hasGeminiApiKey()
              ? `<button type="button" class="btn btn-danger-soft btn-sm" data-action="clear-gemini-key">${escapeHtml(t(lang, 'geminiClearBtn'))}</button>`
              : ''
          }
        </div>
      </form>
    </section>

    <section class="card card-danger" data-role="data-management-card">
      <div class="card-header" style="margin-bottom:6px;">
        <div class="card-header-main">
          <h2 class="card-title">${escapeHtml(t(lang, 'dataManagementSection'))}</h2>
        </div>
      </div>

      <div class="danger-action-list">
        <button type="button" class="danger-action-row" data-action="open-clear-history">
          <span class="danger-action-icon danger-action-icon--warn">${icon('trash', 17)}</span>
          <span class="danger-action-text">
            <span class="danger-action-title">${escapeHtml(t(lang, 'clearHistoryTitle'))}</span>
            <span class="danger-action-sub">${escapeHtml(t(lang, 'clearHistorySub'))}</span>
          </span>
          <span class="danger-action-chevron">${icon('chevronRight', 16)}</span>
        </button>

        <button type="button" class="danger-action-row" data-action="open-reset-app">
          <span class="danger-action-icon danger-action-icon--danger">${icon('alertTriangle', 17)}</span>
          <span class="danger-action-text">
            <span class="danger-action-title danger-action-title--red">${escapeHtml(t(lang, 'resetAppTitle'))}</span>
            <span class="danger-action-sub">${escapeHtml(t(lang, 'resetAppSub'))}</span>
          </span>
          <span class="danger-action-chevron">${icon('chevronRight', 16)}</span>
        </button>
      </div>
    </section>
  `;
}

export function renderDataActionSheet(state) {
  const {
    snapshot,
    dataSheetMode = null,
    clearHistoryResetBalances = true,
    resetConfirmText = '',
    dataActionBusy = false,
    dataActionError = '',
  } = state;
  if (!snapshot || !dataSheetMode) return '';

  const lang = snapshot.settings.language || 'vi';

  if (dataSheetMode === 'clear-history') {
    const txCount = snapshot.transactions.length;
    const notifCount = snapshot.notificationRecords.length;
    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main" style="display:flex;align-items:center;gap:8px;">
            <span class="danger-action-icon danger-action-icon--warn" style="width:30px;height:30px;">${icon('trash', 15)}</span>
            <h2 id="data-sheet-title" class="card-title">${escapeHtml(t(lang, 'clearHistoryTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" ${dataActionBusy ? 'disabled' : ''} aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <p class="text-secondary" style="margin:0;font-size:0.8125rem;line-height:1.45;">
          ${escapeHtml(t(lang, 'clearHistorySub'))}
          <span class="tabular">(${txCount} ${lang === 'vi' ? 'giao dịch' : 'transactions'}, ${notifCount} ${lang === 'vi' ? 'biến động' : 'alerts'})</span>
        </p>

        <label class="toggle-row" style="background:var(--surface-elevated);border:var(--border-card);border-radius:var(--radius-box);padding:4px 12px;">
          <span style="font-size:0.8125rem;">${escapeHtml(t(lang, 'clearHistoryResetToggle'))}</span>
          <input
            type="checkbox"
            role="switch"
            class="toggle-switch"
            data-action="toggle-clear-reset-balances"
            ${clearHistoryResetBalances ? 'checked' : ''}
            ${dataActionBusy ? 'disabled' : ''}
          />
        </label>

        ${dataActionError ? `<p class="field-error" role="alert">${escapeHtml(dataActionError)}</p>` : ''}

        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost" data-action="close-modals" ${dataActionBusy ? 'disabled' : ''}>${escapeHtml(t(lang, 'cancel'))}</button>
          <button type="button" class="btn btn-danger" data-action="confirm-clear-history" ${dataActionBusy ? 'disabled' : ''}>
            ${icon('trash', 15)}
            <span>${escapeHtml(dataActionBusy ? t(lang, 'processing') : t(lang, 'clearHistoryConfirmBtn'))}</span>
          </button>
        </div>
      </div>
    `;
  }

  if (dataSheetMode === 'reset-app') {
    const normalizedConfirm = String(resetConfirmText || '').trim().toUpperCase();
    const canConfirm = !dataActionBusy && (normalizedConfirm === 'RESET' || normalizedConfirm === 'XOA' || normalizedConfirm === 'XÓA');
    return `
      <div class="sheet-body">
        <div class="sheet-drag-handle" aria-hidden="true"></div>
        <div class="card-header" style="margin-bottom:0;">
          <div class="card-header-main" style="display:flex;align-items:center;gap:8px;">
            <span class="danger-action-icon danger-action-icon--danger" style="width:30px;height:30px;">${icon('alertTriangle', 15)}</span>
            <h2 id="data-sheet-title" class="card-title">${escapeHtml(t(lang, 'resetAppTitle'))}</h2>
          </div>
          <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" ${dataActionBusy ? 'disabled' : ''} aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
        </div>

        <div class="dash-alert dash-alert--danger" style="align-items:flex-start;">
          <div class="dash-alert-sub dash-alert-sub--danger" style="white-space:normal;line-height:1.4;">
            ${escapeHtml(t(lang, 'resetAppWarning'))}
          </div>
        </div>

        <div>
          <label class="field-label" for="reset-confirm-input">${escapeHtml(t(lang, 'resetAppConfirmLabel'))}</label>
          <input
            id="reset-confirm-input"
            class="input"
            type="text"
            autocomplete="off"
            spellcheck="false"
            data-action="reset-confirm-input"
            data-initial-focus
            value="${escapeHtml(resetConfirmText)}"
            placeholder="RESET"
            ${dataActionBusy ? 'disabled' : ''}
          />
        </div>

        ${dataActionError ? `<p class="field-error" role="alert">${escapeHtml(dataActionError)}</p>` : ''}

        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;">
          <button type="button" class="btn btn-ghost" data-action="close-modals" ${dataActionBusy ? 'disabled' : ''}>${escapeHtml(t(lang, 'cancel'))}</button>
          <button type="button" class="btn btn-danger" data-role="confirm-reset-btn" data-action="confirm-reset-app" ${canConfirm ? '' : 'disabled'}>
            ${icon('alertTriangle', 15)}
            <span>${escapeHtml(dataActionBusy ? t(lang, 'processing') : t(lang, 'resetAppConfirmBtn'))}</span>
          </button>
        </div>
      </div>
    `;
  }

  return '';
}

export function renderTimePickerSheet(state) {
  const { snapshot, timePicker } = state;
  if (!snapshot || !timePicker?.open) return '';

  const lang = snapshot.settings?.language || 'vi';
  const selHour = Math.max(0, Math.min(23, Number(timePicker.hour) || 0));
  const selMinute = Math.max(0, Math.min(59, Number(timePicker.minute) || 0));
  const currentHHmm = `${String(selHour).padStart(2, '0')}:${String(selMinute).padStart(2, '0')}`;
  const presets = ['20:00', '21:00', '22:00', '22:30'];

  const hoursHtml = Array.from({ length: 24 }, (_, h) => {
    const active = h === selHour;
    return `<button type="button" role="option" aria-selected="${active ? 'true' : 'false'}" class="tp-wheel-item tabular${active ? ' is-selected' : ''}" data-action="tp-pick-wheel" data-wheel="hour" data-val="${h}">${String(h).padStart(2, '0')}</button>`;
  }).join('');

  const minutesHtml = Array.from({ length: 60 }, (_, m) => {
    const active = m === selMinute;
    return `<button type="button" role="option" aria-selected="${active ? 'true' : 'false'}" class="tp-wheel-item tabular${active ? ' is-selected' : ''}" data-action="tp-pick-wheel" data-wheel="minute" data-val="${m}">${String(m).padStart(2, '0')}</button>`;
  }).join('');

  return `
    <div class="sheet-body sheet-body--time-picker">
      <div class="sheet-drag-handle" aria-hidden="true"></div>
      <div class="card-header" style="margin-bottom:0;">
        <div class="card-header-main">
          <h2 id="time-picker-title" class="card-title">${escapeHtml(t(lang, 'timePickerTitle'))}</h2>
        </div>
        <button type="button" class="icon-btn" style="padding:0;" data-action="close-modals" aria-label="${escapeHtml(t(lang, 'close'))}">${icon('x', 18)}</button>
      </div>

      <div class="tp-col-headers" aria-hidden="true">
        <span class="tp-col-label">${escapeHtml(t(lang, 'timePickerHour'))}</span>
        <span class="tp-col-label">${escapeHtml(t(lang, 'timePickerMinute'))}</span>
      </div>

      <div class="tp-wheel-stage">
        <div class="tp-selection-band" aria-hidden="true"></div>
        <div class="tp-wheel-col" data-wheel="hour" role="listbox" aria-label="${escapeHtml(t(lang, 'timePickerHour'))}">
          ${hoursHtml}
        </div>
        <span class="tp-colon" aria-hidden="true">:</span>
        <div class="tp-wheel-col" data-wheel="minute" role="listbox" aria-label="${escapeHtml(t(lang, 'timePickerMinute'))}">
          ${minutesHtml}
        </div>
      </div>

      <div class="tp-presets" role="group" aria-label="${escapeHtml(t(lang, 'timePickerTitle'))}">
        ${presets
          .map(
            (p) =>
              `<button type="button" class="tp-preset-chip tabular${currentHHmm === p ? ' active' : ''}" data-action="tp-preset" data-time="${p}">${p}</button>`
          )
          .join('')}
      </div>

      <div class="tp-actions">
        <button type="button" class="btn btn-secondary" data-action="close-modals">${escapeHtml(t(lang, 'cancel'))}</button>
        <button type="button" class="btn btn-primary" data-action="save-time-picker">${escapeHtml(t(lang, 'save'))}</button>
      </div>
    </div>
  `;
}
