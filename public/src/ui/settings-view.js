import { t } from '../lib/i18n/dictionaries.js';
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
        <form data-form="save-reminder" style="display:flex;flex-direction:column;gap:10px;">
          <label class="toggle-row">
            <span>${escapeHtml(t(lang, 'reminderEnable'))}</span>
            <input type="checkbox" role="switch" class="toggle-switch" name="dailyReminderEnabled" data-action="auto-save-reminder" ${settings.dailyReminderEnabled ? 'checked' : ''} />
          </label>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <label for="reminder-time-input" class="text-muted" style="font-size:0.875rem;flex:1;min-width:140px;">${escapeHtml(t(lang, 'reminderTimeLabel'))}</label>
            <input id="reminder-time-input" class="input tabular" style="width:136px;flex-shrink:0;" type="time" name="dailyReminderTime" data-action="auto-save-reminder" value="${escapeHtml(settings.dailyReminderTime || '21:00')}" />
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
        <div class="card-header" style="margin-bottom:6px;">
          <div class="card-header-main">
            <h2 class="card-title">${escapeHtml(t(lang, 'androidListenerSection'))}</h2>
          </div>
          <span class="badge badge-income" data-role="android-native-badge">${escapeHtml(t(lang, 'androidNativeBadge'))}</span>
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
          <button type="button" class="btn btn-ghost btn-sm" data-action="android-test-native-alert">
            ${icon('inbox', 16)}
            <span>${escapeHtml(t(lang, 'androidTestAlertBtn'))}</span>
          </button>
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
  `;
}
