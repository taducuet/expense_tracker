/**
 * Safe bridge wrapper around native Android WebView @JavascriptInterface (`window.AndroidLedgerBridge`).
 * All functions gracefully no-op when running in a standard browser / Vercel PWA.
 */

function bridge() {
  if (typeof window === 'undefined') return null;
  return window.AndroidLedgerBridge || null;
}

export function isAndroidApp() {
  return Boolean(bridge());
}

export function getAndroidStatus() {
  const b = bridge();
  if (!b || typeof b.getStatus !== 'function') {
    return { isAndroid: false };
  }
  try {
    const parsed = JSON.parse(b.getStatus());
    return {
      isAndroid: true,
      notificationAccessGranted: Boolean(parsed.notificationAccessGranted),
      postNotificationsGranted: parsed.postNotificationsGranted !== false,
      batteryOptimizationIgnored: Boolean(parsed.batteryOptimizationIgnored),
      pendingCount: Number(parsed.pendingCount) || 0,
      appVersion: String(parsed.appVersion || '1.0.0'),
    };
  } catch (_) {
    return { isAndroid: true };
  }
}

export function consumeAndroidNotifications() {
  const b = bridge();
  if (!b || typeof b.consumePendingNotifications !== 'function') return [];
  try {
    const list = JSON.parse(b.consumePendingNotifications());
    return Array.isArray(list) ? list : [];
  } catch (_) {
    return [];
  }
}

export function openNotificationAccessSettings() {
  bridge()?.openNotificationAccessSettings?.();
}

export function openAppDetailsSettings() {
  bridge()?.openAppDetailsSettings?.();
}

export function requestPostNotificationsPermission() {
  bridge()?.requestPostNotificationsPermission?.();
}

export function openBatteryOptimizationSettings() {
  bridge()?.openBatteryOptimizationSettings?.();
}

export function syncSystemBarTheme(theme) {
  bridge()?.setSystemBarTheme?.(String(theme || 'dark'));
}

export function exportFileNative(filename, content, mimeType) {
  const b = bridge();
  if (!b || typeof b.exportFile !== 'function') return false;
  try {
    return Boolean(b.exportFile(String(filename), String(content), String(mimeType)));
  } catch (_) {
    return false;
  }
}

export function triggerNativeTestAlert() {
  const b = bridge();
  if (!b || typeof b.triggerTestNotification !== 'function') return false;
  try {
    b.triggerTestNotification();
    return true;
  } catch (_) {
    return false;
  }
}

export function scheduleNativeDailyReminder(enabled, timeHHmm) {
  const b = bridge();
  if (!b || typeof b.scheduleDailyReminder !== 'function') return false;
  try {
    return Boolean(b.scheduleDailyReminder(Boolean(enabled), String(timeHHmm || '21:00')));
  } catch (_) {
    return false;
  }
}

export function syncNativeDailySummary(summaryObj) {
  const b = bridge();
  if (!b || typeof b.syncDailySummary !== 'function') return false;
  try {
    b.syncDailySummary(JSON.stringify(summaryObj || {}));
    return true;
  } catch (_) {
    return false;
  }
}
