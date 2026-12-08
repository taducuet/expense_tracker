package com.taducuet.sothuchi

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

class NativeNotificationStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun enqueue(
        id: String,
        app: String,
        title: String,
        body: String,
        packageName: String,
        receivedAt: String,
    ): Boolean = synchronized(LOCK) {
        val dedupeHash = BankAlertFilter.computeHash(packageName, title, body)
        val hashesArr = parseJsonArray(prefs.getString(KEY_RECENT_HASHES, "[]"))
        for (i in 0 until hashesArr.length()) {
            if (hashesArr.optString(i) == dedupeHash) {
                return false
            }
        }

        val fp = BankAlertFilter.extractDedupFingerprint(
            packageName = packageName,
            appLabel = app,
            title = title,
            body = body,
            receivedAtIso = receivedAt,
        )
        val fpsArr = parseJsonArray(prefs.getString(KEY_RECENT_FINGERPRINTS, "[]"))
        for (i in 0 until fpsArr.length()) {
            val obj = fpsArr.optJSONObject(i) ?: continue
            val existingFp = BankAlertFilter.DedupFingerprint(
                dedupKey = obj.optString("dedupKey"),
                bankCode = obj.optString("bankCode"),
                accountId = obj.optString("accountId"),
                signedAmount = obj.optString("signedAmount"),
                postBalance = if (obj.has("postBalance") && !obj.isNull("postBalance")) obj.optLong("postBalance") else null,
                dateYYYYMMDD = obj.optString("dateYYYYMMDD"),
                fallbackKey = obj.optString("fallbackKey"),
                occurredAtMs = obj.optLong("occurredAtMs"),
            )
            if (BankAlertFilter.isDuplicateFingerprint(fp, existingFp)) {
                return false
            }
        }

        hashesArr.put(dedupeHash)
        val trimmedHashes = JSONArray()
        val startHashIdx = maxOf(0, hashesArr.length() - MAX_HASHES)
        for (i in startHashIdx until hashesArr.length()) {
            trimmedHashes.put(hashesArr.optString(i))
        }

        val fpJson = JSONObject().apply {
            put("dedupKey", fp.dedupKey)
            put("bankCode", fp.bankCode)
            put("accountId", fp.accountId)
            put("signedAmount", fp.signedAmount)
            put("postBalance", fp.postBalance ?: JSONObject.NULL)
            put("dateYYYYMMDD", fp.dateYYYYMMDD)
            put("fallbackKey", fp.fallbackKey)
            put("occurredAtMs", fp.occurredAtMs)
        }
        fpsArr.put(fpJson)
        val trimmedFps = JSONArray()
        val startFpIdx = maxOf(0, fpsArr.length() - MAX_HASHES)
        for (i in startFpIdx until fpsArr.length()) {
            fpsArr.optJSONObject(i)?.let { trimmedFps.put(it) }
        }

        val item = JSONObject().apply {
            put("id", id)
            put("app", app)
            put("title", title)
            put("body", body)
            put("packageName", packageName)
            put("receivedAt", receivedAt)
            put("dedupKey", fp.dedupKey)
        }

        val queueArr = parseJsonArray(prefs.getString(KEY_PENDING_QUEUE, "[]"))
        queueArr.put(item)
        val trimmedQueue = JSONArray()
        val startQueueIdx = maxOf(0, queueArr.length() - MAX_QUEUE)
        for (i in startQueueIdx until queueArr.length()) {
            trimmedQueue.put(queueArr.getJSONObject(i))
        }

        prefs.edit()
            .putString(KEY_RECENT_HASHES, trimmedHashes.toString())
            .putString(KEY_RECENT_FINGERPRINTS, trimmedFps.toString())
            .putString(KEY_PENDING_QUEUE, trimmedQueue.toString())
            .apply()
        return true
    }

    fun consumeAllJson(): String = synchronized(LOCK) {
        val raw = prefs.getString(KEY_PENDING_QUEUE, "[]") ?: "[]"
        val validated = parseJsonArray(raw).toString()
        if (validated != "[]") {
            prefs.edit().putString(KEY_PENDING_QUEUE, "[]").apply()
        }
        return validated
    }

    fun pendingCount(): Int = synchronized(LOCK) {
        return parseJsonArray(prefs.getString(KEY_PENDING_QUEUE, "[]")).length()
    }

    fun nextNotificationId(): Int = synchronized(LOCK) {
        val next = (prefs.getInt(KEY_NOTIF_COUNTER, 1000) + 1)
        val bounded = if (next > 999_999) 1001 else next
        prefs.edit().putInt(KEY_NOTIF_COUNTER, bounded).apply()
        return bounded
    }

    private fun parseJsonArray(raw: String?): JSONArray {
        return try {
            if (raw.isNullOrBlank()) JSONArray() else JSONArray(raw)
        } catch (_: Exception) {
            JSONArray()
        }
    }

    companion object {
        private val LOCK = Any()
        private const val PREFS_NAME = "iet_native_notifications"
        private const val KEY_PENDING_QUEUE = "pending_queue"
        private const val KEY_RECENT_HASHES = "recent_hashes"
        private const val KEY_RECENT_FINGERPRINTS = "recent_fingerprints"
        private const val KEY_NOTIF_COUNTER = "notif_counter"
        private const val MAX_QUEUE = 200
        private const val MAX_HASHES = 200
    }
}
