package com.taducuet.sothuchi

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.webkit.JavascriptInterface
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.time.Instant
import java.util.UUID

class AndroidLedgerBridge(activity: MainActivity) {
    private val activityRef = WeakReference(activity)
    private val appContext: Context = activity.applicationContext
    private val store = NativeNotificationStore(appContext)

    @JavascriptInterface
    fun getStatus(): String {
        val enabledListeners = NotificationManagerCompat.getEnabledListenerPackages(appContext)
        val notificationAccessGranted = enabledListeners.contains(appContext.packageName)
        val postNotificationsGranted = NotificationHelper.hasPostNotificationsPermission(appContext)
        val powerManager = appContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        val batteryIgnored = powerManager.isIgnoringBatteryOptimizations(appContext.packageName)
        val versionName = try {
            appContext.packageManager.getPackageInfo(appContext.packageName, 0).versionName ?: "1.0.0"
        } catch (_: Exception) {
            "1.0.0"
        }

        return JSONObject().apply {
            put("isAndroid", true)
            put("notificationAccessGranted", notificationAccessGranted)
            put("postNotificationsGranted", postNotificationsGranted)
            put("batteryOptimizationIgnored", batteryIgnored)
            put("pendingCount", store.pendingCount())
            put("appVersion", versionName)
        }.toString()
    }

    @JavascriptInterface
    fun consumePendingNotifications(): String {
        return store.consumeAllJson()
    }

    @JavascriptInterface
    fun openNotificationAccessSettings() {
        val act = activityRef.get() ?: return
        act.runOnUiThread {
            try {
                act.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            } catch (_: Exception) {
                openAppDetailsSettings()
            }
        }
    }

    @JavascriptInterface
    fun openAppDetailsSettings() {
        val act = activityRef.get() ?: return
        act.runOnUiThread {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", appContext.packageName, null)
            }
            act.startActivity(intent)
        }
    }

    @JavascriptInterface
    fun requestPostNotificationsPermission() {
        val act = activityRef.get() ?: return
        act.runOnUiThread {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                !NotificationHelper.hasPostNotificationsPermission(appContext)
            ) {
                act.requestPostNotificationPermission(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, appContext.packageName)
                }
                act.startActivity(intent)
            }
        }
    }

    @JavascriptInterface
    fun openBatteryOptimizationSettings() {
        val act = activityRef.get() ?: return
        act.runOnUiThread {
            try {
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:${appContext.packageName}")
                }
                act.startActivity(intent)
            } catch (_: Exception) {
                try {
                    act.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                } catch (_: Exception) {
                    openAppDetailsSettings()
                }
            }
        }
    }

    @JavascriptInterface
    fun setSystemBarTheme(theme: String) {
        val act = activityRef.get() ?: return
        act.runOnUiThread {
            act.applySystemBarTheme(theme)
        }
    }

    @JavascriptInterface
    fun exportFile(filename: String, content: String, @Suppress("UNUSED_PARAMETER") mimeType: String): Boolean {
        val act = activityRef.get() ?: return false
        return try {
            act.runOnUiThread {
                val shareIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, filename)
                    putExtra(Intent.EXTRA_TEXT, content)
                }
                act.startActivity(Intent.createChooser(shareIntent, filename))
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    @JavascriptInterface
    fun triggerTestNotification() {
        val act = activityRef.get() ?: return
        val stamp = Instant.now().toString()
        val refSuffix = stamp.replace(Regex("[^0-9]"), "").takeLast(6)
        val bidvBody = """
            Thời gian giao dịch: 10:37 07/12/2026
            Tài khoản thanh toán: 2152863578
            Số tiền GD: -2,000 VND
            Số dư cuối: 18,630 VND
            Nội dung giao dịch: SMB-TkThe :9973267521, tai BFTVVNVX. TA MINH DUC Chuyen tien-$refSuffix
            Mã giao dịch: TEST$refSuffix
        """.trimIndent()
        val vcbBody =
            "Số dư TK VCB 9973267521 +2,000 VND lúc 07-12-2026 10:37:13. Số dư 35,459 VND. Ref TA MINH DUC Chuyen tien#SP#$refSuffix"

        store.enqueue(
            id = "test_${UUID.randomUUID()}",
            app = "SmartBanking",
            title = "SmartBanking",
            body = bidvBody,
            packageName = "com.vnpay.bidv",
            receivedAt = stamp,
        )
        store.enqueue(
            id = "test_${UUID.randomUUID()}",
            app = "VCB Digibank",
            title = "Thông báo VCB",
            body = vcbBody,
            packageName = "com.VCB",
            receivedAt = stamp,
        )

        NotificationHelper.showBalanceAlert(
            context = appContext,
            notifId = store.nextNotificationId(),
            headline = "BIDV -2.000 ₫ • VCB +2.000 ₫",
            detail = "Test thông báo biến động số dư thành công • Chạm để duyệt giao dịch",
        )

        act.runOnUiThread {
            act.notifyWebViewNewNotifications()
        }
    }

    @JavascriptInterface
    fun scheduleDailyReminder(enabled: Boolean, timeHHmm: String): Boolean {
        return DailyReminderScheduler.syncAndReschedule(appContext, enabled, timeHHmm)
    }

    @JavascriptInterface
    fun syncDailySummary(summaryJson: String) {
        DailyReminderStore(appContext).saveSummaryJson(summaryJson)
    }
}
