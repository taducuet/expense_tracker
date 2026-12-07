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

  return `
    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <h1 class="card-title" style="font-size:17px;">${escapeHtml(t(lang, 'appearanceSection'))}</h1>
        </div>
        <div style="display:flex;flex-direction:column;gap:14px;">
          <div>
            <div class="text-muted" style="font-size:12px;margin-bottom:6px;">${escapeHtml(t(lang, 'languageLabel'))}</div>
            <div class="segmented">
              <button type="button" class="${lang === 'vi' ? 'active' : ''}" data-action="set-lang" data-lang="vi">Tiếng Việt</button>
              <button type="button" class="${lang === 'en' ? 'active' : ''}" data-action="set-lang" data-lang="en">English</button>
            </div>
          </div>
          <div>
            <div class="text-muted" style="font-size:12px;margin-bottom:6px;">${escapeHtml(t(lang, 'themeLabel'))}</div>
            <div class="segmented">
              <button type="button" class="${settings.theme === 'dark' ? 'active' : ''}" data-action="set-theme" data-theme="dark">${escapeHtml(t(lang, 'themeDark'))}</button>
              <button type="button" class="${settings.theme === 'light' ? 'active' : ''}" data-action="set-theme" data-theme="light">${escapeHtml(t(lang, 'themeLight'))}</button>
            </div>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">${escapeHtml(t(lang, 'reminderSection'))}</h2>
          <span class="badge ${notifBadgeClass}" data-role="notif-status">${icon('bell', 13)} ${escapeHtml(notifBadgeText)}</span>
        </div>
        <form data-form="save-reminder" style="display:flex;flex-direction:column;gap:12px;">
          <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:14px;font-weight:600;">
            <span>${escapeHtml(t(lang, 'reminderEnable'))}</span>
            <input type="checkbox" name="dailyReminderEnabled" ${settings.dailyReminderEnabled ? 'checked' : ''} style="width:20px;height:20px;" />
          </label>
          <div style="display:flex;align-items:center;gap:10px;">
            <span class="text-muted" style="font-size:13px;flex:1;">${escapeHtml(t(lang, 'reminderTimeLabel'))}</span>
            <input class="input" style="width:130px;" type="time" name="dailyReminderTime" value="${escapeHtml(settings.dailyReminderTime || '21:00')}" />
            <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t(lang, 'save'))}</button>
          </div>
        </form>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
          ${
            isAndroid
              ? `<button type="button" class="btn btn-secondary btn-sm" data-action="android-request-post-notif">${icon('bell', 15)} ${escapeHtml(t(lang, 'androidEnablePostNotifBtn'))}</button>`
              : `<button type="button" class="btn btn-secondary btn-sm" data-action="enable-push">${icon('bell', 15)} ${escapeHtml(t(lang, 'enablePushBtn'))}</button>
                 <button type="button" class="btn btn-ghost btn-sm" data-action="test-push">${escapeHtml(t(lang, 'testPushBtn'))}</button>`
          }
        </div>
      </section>
    </div>

    ${
      isAndroid
        ? `
      <section class="card" data-role="android-listener-card">
        <div class="card-header">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <h2 class="card-title">${escapeHtml(t(lang, 'androidListenerSection'))}</h2>
              <span class="badge badge-income" data-role="android-native-badge">${escapeHtml(t(lang, 'androidNativeBadge'))}</span>
            </div>
            <p class="text-muted" style="margin:4px 0 0;font-size:13px;">${escapeHtml(t(lang, 'androidListenerDesc'))}</p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="android-test-native-alert">
            ${icon('inbox', 16)}
            <span>${escapeHtml(t(lang, 'androidTestAlertBtn'))}</span>
          </button>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 12px;">
          <span class="badge ${androidStatus.notificationAccessGranted ? 'badge-income' : 'badge-expense'}" data-role="android-notif-access-status">
            ${escapeHtml(t(lang, androidStatus.notificationAccessGranted ? 'androidNotifAccessOn' : 'androidNotifAccessOff'))}
          </span>
          <span class="badge ${androidStatus.postNotificationsGranted ? 'badge-income' : 'badge-warning'}" data-role="android-post-notif-status">
            ${escapeHtml(t(lang, androidStatus.postNotificationsGranted ? 'androidPostNotifOn' : 'androidPostNotifOff'))}
          </span>
          <span class="badge ${androidStatus.batteryOptimizationIgnored ? 'badge-income' : 'badge-warning'}" data-role="android-battery-status">
            ${escapeHtml(t(lang, androidStatus.batteryOptimizationIgnored ? 'androidBatteryOk' : 'androidBatteryNeedsOpt'))}
          </span>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
          <button type="button" class="btn ${androidStatus.notificationAccessGranted ? 'btn-secondary' : 'btn-primary'} btn-sm" data-action="android-open-notif-access">
            ${escapeHtml(t(lang, 'androidOpenNotifAccessBtn'))}
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="android-open-app-details">
            ${escapeHtml(t(lang, 'androidRestrictedSettingsBtn'))}
          </button>
          ${
            !androidStatus.postNotificationsGranted
              ? `<button type="button" class="btn btn-secondary btn-sm" data-action="android-request-post-notif">${escapeHtml(t(lang, 'androidEnablePostNotifBtn'))}</button>`
              : ''
          }
          ${
            !androidStatus.batteryOptimizationIgnored
              ? `<button type="button" class="btn btn-ghost btn-sm" data-action="android-open-battery-opt">${escapeHtml(t(lang, 'androidBatteryBtn'))}</button>`
              : ''
          }
        </div>

        <div class="alert-banner" style="font-size:0.8125rem;margin-top:4px;">
          ${escapeHtml(t(lang, 'androidRestrictedSettingsHint'))}
        </div>
      </section>
    `
        : `
      <section class="card" data-role="macrodroid-card">
        <div class="card-header">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <h2 class="card-title">${escapeHtml(t(lang, 'macrodroidSection'))}</h2>
              <span class="badge ${webhookBadgeClass}" data-role="webhook-status">${escapeHtml(webhookBadgeText)}</span>
            </div>
            <p class="text-muted" style="margin:4px 0 0;font-size:13px;">${escapeHtml(t(lang, 'macrodroidDesc'))}</p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="simulate-bidv">
            ${icon('inbox', 16)}
            <span>${escapeHtml(t(lang, 'simulateBidvBtn'))}</span>
          </button>
        </div>

        ${
          webhookMode === 'memory'
            ? `<div class="alert-banner" style="margin:8px 0 12px;font-size:0.8125rem;">${escapeHtml(t(lang, 'webhookStatusMemoryHint'))}</div>`
            : ''
        }

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-top:10px;">
          <div>
            <div class="text-muted" style="font-size:12px;font-weight:700;margin-bottom:6px;">1. Webhook URL (POST)</div>
            <div class="code-block">${escapeHtml(origin)}/api/ingest/notification</div>
            <div class="text-muted" style="font-size:12px;font-weight:700;margin:10px 0 6px;">2. Header</div>
            <div class="code-block">Authorization: Bearer ${escapeHtml(settings.webhookSecret || 'iet-s23-local-secret')}</div>
          </div>
          <div>
            <div class="text-muted" style="font-size:12px;font-weight:700;margin-bottom:6px;">3. MacroDroid HTTP POST Body (JSON)</div>
            <div class="code-block">${escapeHtml(macroDroidPayload)}</div>
            <div class="text-muted" style="font-size:12px;margin-top:6px;">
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
          <h2 class="card-title">${escapeHtml(t(lang, 'learnedRulesSection'))}</h2>
          <span class="badge badge-muted tabular">${learnedRules.length}</span>
        </div>
        ${
          learnedRules.length === 0
            ? `<div class="text-muted" style="font-size:13px;">${lang === 'vi' ? 'Chưa có quy tắc học thêm. Mỗi khi bạn đổi danh mục cho giao dịch, app sẽ tự ghi nhớ tại đây.' : 'No custom learned rules yet. Editing any transaction category teaches the classifier automatically.'}</div>`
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
          <h2 class="card-title">${escapeHtml(t(lang, 'exportSection'))}</h2>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;">
          <button type="button" class="btn btn-secondary btn-sm" data-action="export-csv">${icon('download', 15)} ${escapeHtml(t(lang, 'exportCsv'))}</button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="export-json">${icon('download', 15)} ${escapeHtml(t(lang, 'exportJson'))}</button>
        </div>

        <h3 class="card-title" style="font-size:14px;margin-bottom:8px;">${escapeHtml(t(lang, 'cloudConfigSection'))}</h3>
        <form data-form="save-cloud" style="display:flex;flex-direction:column;gap:8px;">
          <input class="input" name="webhookSecret" value="${escapeHtml(settings.webhookSecret || '')}" placeholder="Webhook Secret" />
          <input class="input" name="supabaseUrl" value="${escapeHtml(settings.supabaseUrl || '')}" placeholder="https://your-project.supabase.co" />
          <input class="input" name="supabaseAnonKey" value="${escapeHtml(settings.supabaseAnonKey || '')}" placeholder="Supabase Anon Key" />
          <div style="display:flex;gap:8px;">
            <button type="submit" class="btn btn-primary btn-sm">${escapeHtml(t(lang, 'save'))}</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="sync-now">${escapeHtml(t(lang, 'syncNow'))}</button>
          </div>
        </form>
      </section>
    </div>
  `;
}
