package com.taducuet.sothuchi

import java.security.MessageDigest
import java.text.Normalizer
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.util.Locale
import kotlin.math.abs

object BankAlertFilter {
    const val DEDUP_FALLBACK_WINDOW_MS = 5L * 60L * 1000L

    data class DedupFingerprint(
        val dedupKey: String,
        val bankCode: String,
        val accountId: String,
        val signedAmount: String,
        val postBalance: Long?,
        val dateYYYYMMDD: String,
        val fallbackKey: String,
        val occurredAtMs: Long,
    )

    val KNOWN_BANK_PACKAGES: Set<String> = setOf(
        "com.vnpay.bidv",
        "com.VCB",
        "vn.com.techcombank.bb.app",
        "com.techcombank.mobile",
        "xyz.be.cake",
        "com.vnpay.vpbankonline",
        "com.mservice.momotransfer",
        "com.bplus.vtpay",
        "com.mbmobile",
        "mobile.acb.com.vn",
        "com.tpb.mb.gprsandroid",
        "com.vietinbank.ipay",
        "com.vnpay.Agribank3g",
        "com.sacombank.ewallet",
        "com.vnpay.sacombank",
        "com.vib.myvib2",
        "vn.com.vng.zalopay",
        "com.shopeepay.vn",
    )

    private val PACKAGE_KEYWORD_REGEX = Regex(
        """bidv|smartbanking|\bvcb\b|vietcombank|techcombank|\bmomo\b|vtpay|viettel|vpbank|\bcake\b|mbmobile|vietinbank|agribank|sacombank|\btpb\b|\bacb\b|\bvib\b|zalopay|shopeepay""",
        RegexOption.IGNORE_CASE,
    )

    private val SMS_PACKAGE_REGEX = Regex(
        """messaging|mms|sms|telecom|dialer|messages""",
        RegexOption.IGNORE_CASE,
    )

    private val SIGNED_VND_REGEX = Regex(
        """([+-])\s*([\d.,]+)\s*(?:VND|vnđ|đ)""",
        RegexOption.IGNORE_CASE,
    )

    private val UNSIGNED_VND_ACTION_REGEX = Regex(
        """(?:Số\s*tiền(?:\s*GD)?|So\s*tien(?:\s*GD)?|Nạp\s*tiền|Nhận\s*tiền|Thanh\s*toán|Chuyển\s*tiền)\D{0,24}([\d.,]+)\s*(?:VND|vnđ|đ)""",
        RegexOption.IGNORE_CASE,
    )

    private val BALANCE_CUE_REGEX = Regex(
        """Số\s*dư|So\s*du|\bSD\s*:|\bSD\s+TK\b|Tài\s*khoản\s*thanh\s*toán|Số\s*tiền\s*GD""",
        RegexOption.IGNORE_CASE,
    )

    private val BALANCE_VALUE_REGEX = Regex(
        """(?:Số\s*dư(?:\s*(?:cuối|khả\s*dụng|ví))?|So\s*du(?:\s*(?:cuoi|kha\s*dung|vi))?|SD)\s*:?\s*([\d.,]+)\s*(?:VND|vnđ|đ)""",
        RegexOption.IGNORE_CASE,
    )

    private val BANK_KEYWORD_REGEX = Regex(
        """\b(?:BIDV|VCB|Vietcombank|Techcombank|TCB|Cake|VPBank|MoMo|Viettel\s*Money|ViettelPay|MBBank|ACB|TPBank|VietinBank)\b""",
        RegexOption.IGNORE_CASE,
    )

    private val OTP_ONLY_REGEX = Regex(
        """\b(?:ma\s*xac\s*thuc|mã\s*xác\s*thực|otp|smart\s*otp|verify\s*code)\b""",
        RegexOption.IGNORE_CASE,
    )

    private val ACCOUNT_REGEX = Regex(
        """(?:Tài\s*khoản\s*thanh\s*toán|Tai\s*khoan\s*thanh\s*toan|Tài\s*khoản|Số\s*dư\s+TK(?:\s+VCB)?|So\s*du\s+TK(?:\s+VCB)?|SD\s+TK(?:\s+VCB)?|TK(?:\s+VCB)?|Cake)\s*:?\s*([\dxX*]{4,})""",
        RegexOption.IGNORE_CASE,
    )

    private val DATE_TIME_REGEX = Regex(
        """(?:(\d{1,2}:\d{2}(?::\d{2})?)\s+(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})|(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\s+(\d{1,2}:\d{2}(?::\d{2})?))""",
    )

    private val MEMO_REGEX = Regex(
        """(?:Nội\s*dung(?:\s*giao\s*dịch)?|Noi\s*dung(?:\s*giao\s*dich)?|ND|Lời\s*nhắn|Ref)\s*:?\s*([\s\S]+?)(?:\r?\n\s*(?:Mã\s*giao\s*dịch|Ma\s*giao\s*dich)\s*:|$)""",
        RegexOption.IGNORE_CASE,
    )

    fun shouldCapture(
        packageName: String,
        ownPackage: String,
        appLabel: String,
        title: String,
        body: String,
        isOngoing: Boolean,
        isGroupSummary: Boolean,
    ): Boolean {
        if (packageName.isBlank() || packageName == ownPackage) return false
        if (isOngoing || isGroupSummary) return false

        val combined = "$title\n$body".trim()
        if (combined.isBlank()) return false

        val hasAmount = SIGNED_VND_REGEX.containsMatchIn(combined) ||
            UNSIGNED_VND_ACTION_REGEX.containsMatchIn(combined)
        if (!hasAmount) return false

        if (OTP_ONLY_REGEX.containsMatchIn(combined) && !SIGNED_VND_REGEX.containsMatchIn(combined)) {
            return false
        }

        val isKnownBankPkg = packageName in KNOWN_BANK_PACKAGES ||
            PACKAGE_KEYWORD_REGEX.containsMatchIn("$packageName $appLabel")
        if (isKnownBankPkg) return true

        val hasBalanceAndBankCue = BALANCE_CUE_REGEX.containsMatchIn(combined) &&
            (SMS_PACKAGE_REGEX.containsMatchIn(packageName) || BANK_KEYWORD_REGEX.containsMatchIn(combined))
        return hasBalanceAndBankCue
    }

    fun formatVndNumber(rawDigitsOrFormatted: String): String {
        val digits = rawDigitsOrFormatted.filter { it.isDigit() }
        if (digits.isEmpty()) return "0 ₫"
        val len = digits.length
        val sb = StringBuilder()
        for (i in digits.indices) {
            sb.append(digits[i])
            val rem = len - 1 - i
            if (rem > 0 && rem % 3 == 0) sb.append('.')
        }
        return "$sb ₫"
    }

    fun buildPreview(appLabel: String, title: String, body: String): Pair<String, String> {
        val combined = "$title\n$body".trim()
        val source = when {
            title.contains("VCB", ignoreCase = true) || appLabel.contains("VCB", ignoreCase = true) -> "VCB"
            appLabel.contains("SmartBanking", ignoreCase = true) || combined.contains("BIDV", ignoreCase = true) -> "BIDV"
            appLabel.isNotBlank() -> appLabel
            else -> title.ifBlank { "Ngân hàng" }
        }

        val signedMatch = SIGNED_VND_REGEX.find(combined)
        val unsignedMatch = if (signedMatch == null) UNSIGNED_VND_ACTION_REGEX.find(combined) else null

        val formattedAmt = when {
            signedMatch != null -> "${signedMatch.groupValues[1]}${formatVndNumber(signedMatch.groupValues[2])}"
            unsignedMatch != null -> {
                val isIn = Regex("""nạp\s*tiền|nhận|hoàn""", RegexOption.IGNORE_CASE).containsMatchIn(combined)
                "${if (isIn) "+" else "-"}${formatVndNumber(unsignedMatch.groupValues[1])}"
            }
            else -> ""
        }

        val headline = if (formattedAmt.isNotBlank()) "$source $formattedAmt" else source

        val balMatch = BALANCE_VALUE_REGEX.find(combined)
        val balPart = balMatch?.let { "Số dư: ${formatVndNumber(it.groupValues[1])}" }.orEmpty()
        val cleanSnippet = body
            .replace(Regex("""\s+"""), " ")
            .trim()
            .take(110)

        val detail = listOf(balPart, cleanSnippet)
            .filter { it.isNotBlank() }
            .joinToString(" • ")

        return headline to detail
    }

    fun normalizeDedupText(str: String): String {
        val nfd = Normalizer.normalize(str, Normalizer.Form.NFD)
        return nfd
            .replace(Regex("""\p{InCombiningDiacriticalMarks}+"""), "")
            .replace('đ', 'd')
            .replace('Đ', 'd')
            .lowercase(Locale.ROOT)
            .replace(Regex("""[^a-z0-9\s]+"""), " ")
            .replace(Regex("""\s+"""), " ")
            .trim()
    }

    fun normalizeDedupAccountId(accountMask: String): String {
        return accountMask
            .trim()
            .lowercase(Locale.ROOT)
            .replace(Regex("""[^a-z0-9*]"""), "")
    }

    private fun resolveBankCode(packageName: String, appLabel: String, combined: String): String {
        val pkgAndApp = "$packageName $appLabel"
        val lowerAll = "$pkgAndApp $combined".lowercase(Locale.ROOT)
        return when {
            pkgAndApp.contains("com.vnpay.bidv", ignoreCase = true) ||
                Regex("""\bbidv\b|smartbanking|tai\s+bidv|smb-tkthe""", RegexOption.IGNORE_CASE).containsMatchIn(lowerAll) -> "bidv"
            pkgAndApp.contains("com.vcb", ignoreCase = true) ||
                Regex("""\bvcb\b|vietcombank|sd\s+tk\s+\d""", RegexOption.IGNORE_CASE).containsMatchIn(lowerAll) -> "vcb"
            Regex("""techcombank|\btcb\b|\b190\d[\dxX*]+""", RegexOption.IGNORE_CASE).containsMatchIn(lowerAll) -> "techcombank"
            Regex("""cake|vpbank""", RegexOption.IGNORE_CASE).containsMatchIn(lowerAll) -> "cake"
            Regex("""momo|vi\s*momo""", RegexOption.IGNORE_CASE).containsMatchIn(lowerAll) &&
                !Regex("""tai\s+bidv""", RegexOption.IGNORE_CASE).containsMatchIn(lowerAll) -> "momo"
            Regex("""viettel\s*money|viettelpay|vtpay""", RegexOption.IGNORE_CASE).containsMatchIn(lowerAll) -> "viettel_money"
            else -> normalizeDedupText(appLabel.ifBlank { packageName })
                .replace(Regex("""\s+"""), "_")
                .ifBlank { "generic" }
        }
    }

    private fun parseOccurredTime(combined: String, receivedAtIso: String): Pair<String, Long> {
        val vnOffset = ZoneOffset.ofHours(7)
        val dtMatch = DATE_TIME_REGEX.find(combined)
        if (dtMatch != null) {
            val timeStr = dtMatch.groupValues[1].ifBlank { dtMatch.groupValues[4] }
            val dateStr = dtMatch.groupValues[2].ifBlank { dtMatch.groupValues[3] }
            val dateParts = dateStr.split('/', '-')
            val timeParts = timeStr.split(':')
            if (dateParts.size == 3 && timeParts.size >= 2) {
                val day = dateParts[0].toIntOrNull()
                val month = dateParts[1].toIntOrNull()
                val yearRaw = dateParts[2].toIntOrNull()
                val hour = timeParts[0].toIntOrNull()
                val min = timeParts[1].toIntOrNull()
                val sec = if (timeParts.size >= 3) timeParts[2].toIntOrNull() ?: 0 else 0
                if (day != null && month != null && yearRaw != null && hour != null && min != null) {
                    val year = if (yearRaw < 100) 2000 + yearRaw else yearRaw
                    try {
                        val ldt = LocalDateTime.of(year, month, day, hour, min, sec)
                        val zdt = ZonedDateTime.of(ldt, vnOffset)
                        val yyyyMmDd = "%04d-%02d-%02d".format(Locale.ROOT, year, month, day)
                        return yyyyMmDd to zdt.toInstant().toEpochMilli()
                    } catch (_: Exception) {
                        // Fall through to receivedAtIso
                    }
                }
            }
        }

        val instant = try {
            Instant.parse(receivedAtIso)
        } catch (_: Exception) {
            Instant.now()
        }
        val zdt = ZonedDateTime.ofInstant(instant, vnOffset)
        val yyyyMmDd = "%04d-%02d-%02d".format(Locale.ROOT, zdt.year, zdt.monthValue, zdt.dayOfMonth)
        return yyyyMmDd to instant.toEpochMilli()
    }

    fun extractDedupFingerprint(
        packageName: String,
        appLabel: String,
        title: String,
        body: String,
        receivedAtIso: String = Instant.now().toString(),
    ): DedupFingerprint {
        val combined = "$title\n$body".trim()
        val bankCode = resolveBankCode(packageName, appLabel, combined)
        val acctRaw = ACCOUNT_REGEX.find(combined)?.groupValues?.getOrNull(1).orEmpty()
        val accountId = normalizeDedupAccountId(acctRaw)

        val signedMatch = SIGNED_VND_REGEX.find(combined)
        val unsignedMatch = if (signedMatch == null) UNSIGNED_VND_ACTION_REGEX.find(combined) else null
        val (dirSign, rawDigits) = when {
            signedMatch != null -> signedMatch.groupValues[1] to signedMatch.groupValues[2]
            unsignedMatch != null -> {
                val isIn = Regex("""nạp\s*tiền|nhận|hoàn""", RegexOption.IGNORE_CASE).containsMatchIn(combined)
                (if (isIn) "+" else "-") to unsignedMatch.groupValues[1]
            }
            else -> "-" to "0"
        }
        val absAmount = rawDigits.filter { it.isDigit() }.toLongOrNull() ?: 0L
        val signedAmount = "$dirSign$absAmount"

        val balRaw = BALANCE_VALUE_REGEX.find(combined)?.groupValues?.getOrNull(1)
        val postBalance = balRaw?.filter { it.isDigit() }?.toLongOrNull()

        val (dateYYYYMMDD, occurredAtMs) = parseOccurredTime(combined, receivedAtIso)
        val rawMemo = MEMO_REGEX.find(body)?.groupValues?.getOrNull(1)?.trim()?.ifBlank { body } ?: body
        val normalizedMemo = normalizeDedupText(rawMemo)

        val fallbackKey = "$bankCode|$signedAmount|${normalizedMemo.take(60)}"
        val dedupKey = if (postBalance != null) {
            "$bankCode|$accountId|$signedAmount|$postBalance|$dateYYYYMMDD"
        } else {
            fallbackKey
        }

        return DedupFingerprint(
            dedupKey = dedupKey,
            bankCode = bankCode,
            accountId = accountId,
            signedAmount = signedAmount,
            postBalance = postBalance,
            dateYYYYMMDD = dateYYYYMMDD,
            fallbackKey = fallbackKey,
            occurredAtMs = occurredAtMs,
        )
    }

    fun computeDedupKey(
        packageName: String,
        appLabel: String,
        title: String,
        body: String,
        receivedAtIso: String = Instant.now().toString(),
    ): String {
        return extractDedupFingerprint(packageName, appLabel, title, body, receivedAtIso).dedupKey
    }

    private fun accountsCompatible(acctA: String, acctB: String): Boolean {
        if (acctA.isEmpty() || acctB.isEmpty()) return true
        if (acctA == acctB) return true
        val digitsA = acctA.filter { it.isDigit() }
        val digitsB = acctB.filter { it.isDigit() }
        return digitsA.length >= 4 && digitsB.length >= 4 && digitsA.takeLast(4) == digitsB.takeLast(4)
    }

    fun isDuplicateFingerprint(
        candidate: DedupFingerprint,
        existing: DedupFingerprint,
        windowMs: Long = DEDUP_FALLBACK_WINDOW_MS,
    ): Boolean {
        if (candidate.postBalance != null && existing.postBalance != null) {
            if (candidate.dedupKey == existing.dedupKey) return true
            if (
                candidate.bankCode == existing.bankCode &&
                candidate.signedAmount == existing.signedAmount &&
                candidate.postBalance == existing.postBalance &&
                candidate.dateYYYYMMDD == existing.dateYYYYMMDD
            ) {
                return accountsCompatible(candidate.accountId, existing.accountId)
            }
            return false
        }

        if (candidate.fallbackKey != existing.fallbackKey) return false
        return abs(candidate.occurredAtMs - existing.occurredAtMs) <= windowMs
    }

    fun computeHash(packageName: String, title: String, body: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest("$packageName|$title|$body".toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}
