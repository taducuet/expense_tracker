package com.taducuet.sothuchi

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build

object DailyReminderScheduler {
    const val ACTION_DAILY_REMINDER = "com.taducuet.sothuchi.ACTION_DAILY_REMINDER"
    private const val REQUEST_CODE = 42001

    private fun buildPendingIntent(context: Context): PendingIntent {
        val intent = Intent(context.applicationContext, DailyReminderReceiver::class.java).apply {
            action = ACTION_DAILY_REMINDER
        }
        return PendingIntent.getBroadcast(
            context.applicationContext,
            REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun cancel(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pi = buildPendingIntent(context)
        alarmManager.cancel(pi)
        pi.cancel()
    }

    fun schedule(
        context: Context,
        hour: Int,
        minute: Int,
        triggerAtMillis: Long = DailyReminderFormatter.computeNextTriggerMillis(
            System.currentTimeMillis(),
            hour,
            minute,
        ),
    ) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val pi = buildPendingIntent(context)
        alarmManager.cancel(pi)

        val canUseExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()
        if (canUseExact) {
            try {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi)
                return
            } catch (_: SecurityException) {
                // Fallback cleanly if exact alarm permission is denied/revoked
            }
        }
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pi)
    }

    fun syncAndReschedule(context: Context, enabled: Boolean, timeHHmm: String): Boolean {
        val (hour, minute) = DailyReminderFormatter.parseTimeHHmm(timeHHmm)
        val appContext = context.applicationContext
        DailyReminderStore(appContext).saveSchedule(enabled, hour, minute)
        if (enabled) {
            schedule(appContext, hour, minute)
        } else {
            cancel(appContext)
        }
        return true
    }

    fun rescheduleFromPrefs(context: Context) {
        val appContext = context.applicationContext
        val store = DailyReminderStore(appContext)
        if (store.isEnabled()) {
            schedule(appContext, store.getHour(), store.getMinute())
        } else {
            cancel(appContext)
        }
    }
}
