package com.taducuet.sothuchi

import android.app.Notification
import android.content.Intent
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.time.Instant
import java.util.UUID

class BankNotificationListenerService : NotificationListenerService() {
    override fun onListenerConnected() {
        super.onListenerConnected()
        NotificationHelper.ensureChannel(applicationContext)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val statusBarNotif = sbn ?: return
        val notification = statusBarNotif.notification ?: return
        val pkg = statusBarNotif.packageName ?: return

        val isOngoing = (notification.flags and Notification.FLAG_ONGOING_EVENT) != 0
        val isGroupSummary = (notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0

        val extras = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()?.trim().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()?.trim().orEmpty()
        val textLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            ?.mapNotNull { it?.toString()?.trim() }
            ?.filter { it.isNotEmpty() }
            ?.joinToString("\n")
            .orEmpty()
        val shortText = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()?.trim().orEmpty()

        val body = listOf(bigText, textLines, shortText)
            .filter { it.isNotBlank() }
            .maxByOrNull { it.length }
            .orEmpty()

        val appLabel = resolveAppLabel(pkg)

        if (!BankAlertFilter.shouldCapture(
                packageName = pkg,
                ownPackage = packageName,
                appLabel = appLabel,
                title = title,
                body = body,
                isOngoing = isOngoing,
                isGroupSummary = isGroupSummary,
            )
        ) {
            return
        }

        val store = NativeNotificationStore(applicationContext)
        val recordId = "and_${UUID.randomUUID()}"
        val inserted = store.enqueue(
            id = recordId,
            app = appLabel,
            title = title,
            body = body,
            packageName = pkg,
            receivedAt = Instant.now().toString(),
        )
        if (!inserted) return

        val (headline, detail) = BankAlertFilter.buildPreview(appLabel, title, body)
        NotificationHelper.showBalanceAlert(
            context = applicationContext,
            notifId = store.nextNotificationId(),
            headline = headline,
            detail = detail,
        )

        val broadcast = Intent(NotificationHelper.ACTION_NEW_BANK_NOTIFICATION).apply {
            setPackage(packageName)
        }
        sendBroadcast(broadcast)
    }

    private fun resolveAppLabel(pkg: String): String {
        return try {
            val info = packageManager.getApplicationInfo(pkg, 0)
            packageManager.getApplicationLabel(info).toString().trim().ifBlank { pkg }
        } catch (_: Exception) {
            pkg
        }
    }
}
