package com.taducuet.sothuchi

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

class DailyReminderStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun saveSchedule(enabled: Boolean, hour: Int, minute: Int) = synchronized(LOCK) {
        prefs.edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putInt(KEY_HOUR, hour.coerceIn(0, 23))
            .putInt(KEY_MINUTE, minute.coerceIn(0, 59))
            .putBoolean(KEY_CONFIGURED, true)
            .apply()
    }

    fun isEnabled(): Boolean = synchronized(LOCK) {
        prefs.getBoolean(KEY_ENABLED, false)
    }

    fun getHour(): Int = synchronized(LOCK) {
        prefs.getInt(KEY_HOUR, 21).coerceIn(0, 23)
    }

    fun getMinute(): Int = synchronized(LOCK) {
        prefs.getInt(KEY_MINUTE, 0).coerceIn(0, 59)
    }

    fun saveSummaryJson(json: String) = synchronized(LOCK) {
        prefs.edit().putString(KEY_SUMMARY_JSON, json).apply()
    }

    fun loadSummarySnapshot(): DailySummarySnapshot = synchronized(LOCK) {
        val raw = prefs.getString(KEY_SUMMARY_JSON, null) ?: return DailySummarySnapshot()
        return try {
            val obj = JSONObject(raw)
            val walletsArr = obj.optJSONArray("wallets") ?: JSONArray()
            val wallets = ArrayList<WalletBalance>(walletsArr.length())
            for (i in 0 until walletsArr.length()) {
                val wObj = walletsArr.optJSONObject(i) ?: continue
                val name = wObj.optString("name", "").trim()
                if (name.isEmpty()) continue
                wallets.add(
                    WalletBalance(
                        name = name,
                        balance = wObj.optLong("balance", 0L),
                    ),
                )
            }
            DailySummarySnapshot(
                dateYYYYMMDD = obj.optString("dateYYYYMMDD", ""),
                totalExpense = obj.optLong("totalExpense", 0L),
                totalIncome = obj.optLong("totalIncome", 0L),
                txCount = obj.optInt("txCount", 0),
                pendingCount = obj.optInt("pendingCount", 0),
                totalBalance = obj.optLong("totalBalance", 0L),
                wallets = wallets,
                hideBalance = obj.optBoolean("hideBalance", false),
            )
        } catch (_: Exception) {
            DailySummarySnapshot()
        }
    }

    companion object {
        private val LOCK = Any()
        private const val PREFS_NAME = "iet_daily_reminder"
        private const val KEY_ENABLED = "reminder_enabled"
        private const val KEY_HOUR = "reminder_hour"
        private const val KEY_MINUTE = "reminder_minute"
        private const val KEY_CONFIGURED = "reminder_configured"
        private const val KEY_SUMMARY_JSON = "summary_snapshot_json"
    }
}
