package com.taducuet.sothuchi

import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

data class WalletBalance(
    val name: String,
    val balance: Long,
)

data class DailySummarySnapshot(
    val dateYYYYMMDD: String = "",
    val totalExpense: Long = 0L,
    val totalIncome: Long = 0L,
    val txCount: Int = 0,
    val pendingCount: Int = 0,
    val totalBalance: Long = 0L,
    val wallets: List<WalletBalance> = emptyList(),
    val hideBalance: Boolean = false,
)

data class FormattedReminderNotification(
    val title: String,
    val contentText: String,
    val bigText: String,
    val targetRoute: String,
    val hideBalance: Boolean,
)

object DailyReminderFormatter {
    private val DD_MM_FORMATTER: DateTimeFormatter = DateTimeFormatter.ofPattern("dd/MM")
    private val VND_SYMBOLS = DecimalFormatSymbols(Locale("vi", "VN")).apply {
        groupingSeparator = '.'
    }

    fun parseTimeHHmm(timeHHmm: String?): Pair<Int, Int> {
        val raw = timeHHmm?.trim().orEmpty()
        val match = Regex("^(\\d{1,2}):(\\d{2})$").matchEntire(raw) ?: return 21 to 0
        val h = match.groupValues[1].toIntOrNull() ?: return 21 to 0
        val m = match.groupValues[2].toIntOrNull() ?: return 21 to 0
        if (h !in 0..23 || m !in 0..59) return 21 to 0
        return h to m
    }

    fun computeNextTriggerMillis(
        nowMillis: Long,
        hour: Int,
        minute: Int,
        zoneId: ZoneId = ZoneId.systemDefault(),
    ): Long {
        val now = Instant.ofEpochMilli(nowMillis).atZone(zoneId)
        var candidate = now
            .withHour(hour.coerceIn(0, 23))
            .withMinute(minute.coerceIn(0, 59))
            .withSecond(0)
            .withNano(0)
        if (!candidate.isAfter(now)) {
            candidate = candidate.plusDays(1)
        }
        return candidate.toInstant().toEpochMilli()
    }

    fun computeNextTriggerAfterFire(
        nowMillis: Long,
        hour: Int,
        minute: Int,
        zoneId: ZoneId = ZoneId.systemDefault(),
    ): Long {
        val now = Instant.ofEpochMilli(nowMillis).atZone(zoneId)
        var candidate = now
            .withHour(hour.coerceIn(0, 23))
            .withMinute(minute.coerceIn(0, 59))
            .withSecond(0)
            .withNano(0)
        if (!candidate.isAfter(now.plusMinutes(2))) {
            candidate = candidate.plusDays(1)
        }
        return candidate.toInstant().toEpochMilli()
    }

    fun formatVnd(amount: Long, hideBalance: Boolean = false): String {
        if (hideBalance) return "•••••• ₫"
        val formatter = DecimalFormat("#,###", VND_SYMBOLS)
        val formatted = formatter.format(abs(amount))
        val prefix = if (amount < 0) "-" else ""
        return "$prefix$formatted ₫"
    }

    fun formatNotification(
        snapshot: DailySummarySnapshot,
        today: LocalDate = LocalDate.now(),
        extraNativePendingCount: Int = 0,
    ): FormattedReminderNotification {
        val todayStr = today.format(DateTimeFormatter.ISO_LOCAL_DATE)
        val ddMM = today.format(DD_MM_FORMATTER)
        val isSameDay = snapshot.dateYYYYMMDD == todayStr

        val effExpense = if (isSameDay) abs(snapshot.totalExpense) else 0L
        val effIncome = if (isSameDay) abs(snapshot.totalIncome) else 0L
        val effTxCount = if (isSameDay) maxOf(0, snapshot.txCount) else 0
        val effPending = maxOf(0, snapshot.pendingCount) + maxOf(0, extraNativePendingCount)
        val hide = snapshot.hideBalance

        val expStr = if (hide) "•••••• ₫" else "-${formatVnd(effExpense, false)}"
        val incStr = if (hide) "•••••• ₫" else "+${formatVnd(effIncome, false)}"
        val totalStr = formatVnd(snapshot.totalBalance, hide)

        val title = "Tổng kết hôm nay ($ddMM)"
        val contentText = if (effTxCount > 0) {
            "Chi: $expStr • Thu: $incStr | Tổng: $totalStr"
        } else {
            "Chưa có GD hôm nay | Tổng: $totalStr"
        }

        val lines = mutableListOf<String>()
        if (effTxCount > 0) {
            lines.add("Hôm nay: Chi $expStr • Thu $incStr ($effTxCount GD)")
        } else {
            lines.add("Hôm nay chưa có giao dịch nào.")
        }
        if (effPending > 0) {
            lines.add("⏳ Còn $effPending biến động chờ duyệt")
        }
        lines.add("")
        lines.add("Tổng số dư: $totalStr")

        if (snapshot.wallets.size > 5) {
            val topWallets = snapshot.wallets.sortedByDescending { it.balance }.take(5)
            for (w in topWallets) {
                lines.add("• ${w.name}: ${formatVnd(w.balance, hide)}")
            }
            lines.add("• và ${snapshot.wallets.size - 5} ví khác")
        } else {
            for (w in snapshot.wallets) {
                lines.add("• ${w.name}: ${formatVnd(w.balance, hide)}")
            }
        }

        val targetRoute = if (effPending > 0) "review" else "overview"
        return FormattedReminderNotification(
            title = title,
            contentText = contentText,
            bigText = lines.joinToString("\n"),
            targetRoute = targetRoute,
            hideBalance = hide,
        )
    }
}
