package com.taducuet.sothuchi

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

object NotificationHelper {
    const val CHANNEL_ID = "balance_fluctuations"
    const val DAILY_REMINDER_CHANNEL_ID = "daily_reminder"
    const val DAILY_REMINDER_NOTIF_ID = 42001
    const val ACTION_NEW_BANK_NOTIFICATION = "com.taducuet.sothuchi.NEW_BANK_NOTIFICATION"
    const val EXTRA_ROUTE = "route"

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val existing = manager.getNotificationChannel(CHANNEL_ID)
            if (existing == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "Biến động số dư",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    description = "Thông báo ngay khi nhận biến động số dư từ ngân hàng / ví"
                }
                manager.createNotificationChannel(channel)
            }
        }
    }

    fun ensureDailyReminderChannel(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val existing = manager.getNotificationChannel(DAILY_REMINDER_CHANNEL_ID)
            if (existing == null) {
                val channel = NotificationChannel(
                    DAILY_REMINDER_CHANNEL_ID,
                    "Nhắc nhở hằng ngày",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    description = "Tổng kết thu chi cuối ngày và số dư các ví"
                    enableVibration(true)
                }
                manager.createNotificationChannel(channel)
            }
        }
    }

    fun hasPostNotificationsPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun showBalanceAlert(
        context: Context,
        notifId: Int,
        headline: String,
        detail: String,
    ) {
        if (!hasPostNotificationsPermission(context)) return
        ensureChannel(context)

        val tapIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_ROUTE, "review")
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            notifId,
            tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_ledger)
            .setContentTitle(headline)
            .setContentText(detail)
            .setStyle(NotificationCompat.BigTextStyle().bigText(detail))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        try {
            NotificationManagerCompat.from(context).notify(notifId, notification)
        } catch (_: SecurityException) {
            // Ignored if permission was revoked concurrently
        }
    }

    fun showDailyReminder(
        context: Context,
        formatted: FormattedReminderNotification,
    ) {
        if (!hasPostNotificationsPermission(context)) return
        ensureDailyReminderChannel(context)

        val tapIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_ROUTE, formatted.targetRoute)
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            DAILY_REMINDER_NOTIF_ID,
            tapIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(context, DAILY_REMINDER_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_ledger)
            .setContentTitle(formatted.title)
            .setContentText(formatted.contentText)
            .setStyle(NotificationCompat.BigTextStyle().bigText(formatted.bigText))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(
                if (formatted.hideBalance) {
                    NotificationCompat.VISIBILITY_PRIVATE
                } else {
                    NotificationCompat.VISIBILITY_PUBLIC
                },
            )
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        try {
            NotificationManagerCompat.from(context).notify(DAILY_REMINDER_NOTIF_ID, notification)
        } catch (_: SecurityException) {
            // Ignored if permission was revoked concurrently
        }
    }
}
