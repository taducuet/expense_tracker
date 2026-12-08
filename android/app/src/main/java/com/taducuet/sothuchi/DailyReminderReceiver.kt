package com.taducuet.sothuchi

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.time.LocalDate

class DailyReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != DailyReminderScheduler.ACTION_DAILY_REMINDER) return
        val appContext = context.applicationContext
        val store = DailyReminderStore(appContext)
        if (!store.isEnabled()) return

        val snapshot = store.loadSummarySnapshot()
        val extraNativePending = NativeNotificationStore(appContext).pendingCount()
        val formatted = DailyReminderFormatter.formatNotification(
            snapshot = snapshot,
            today = LocalDate.now(),
            extraNativePendingCount = extraNativePending,
        )

        NotificationHelper.showDailyReminder(appContext, formatted)

        val hour = store.getHour()
        val minute = store.getMinute()
        val nextTriggerMillis = DailyReminderFormatter.computeNextTriggerAfterFire(
            nowMillis = System.currentTimeMillis(),
            hour = hour,
            minute = minute,
        )
        DailyReminderScheduler.schedule(appContext, hour, minute, nextTriggerMillis)
    }
}
