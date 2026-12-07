package com.taducuet.sothuchi

import java.security.MessageDigest

object BankAlertFilter {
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

    fun computeHash(packageName: String, title: String, body: String): String {
        val digest = MessageDigest.getInstance("SHA-256")
            .digest("$packageName|$title|$body".toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }
}
