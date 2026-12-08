package com.taducuet.sothuchi

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime

class DailyReminderTest {
    private val vnZone: ZoneId = ZoneId.of("Asia/Ho_Chi_Minh")

    @Test
    fun nextTriggerSchedulesTodayWhenFutureAndTomorrowWhenPast() {
        val baseNow = ZonedDateTime.of(2026, 12, 8, 21, 59, 10, 0, vnZone)
        val nowMillis = baseNow.toInstant().toEpochMilli()

        // 1 minute ahead -> same day
        val futureMs = DailyReminderFormatter.computeNextTriggerMillis(nowMillis, 22, 0, vnZone)
        val expectedFuture = ZonedDateTime.of(2026, 12, 8, 22, 0, 0, 0, vnZone).toInstant().toEpochMilli()
        assertEquals(expectedFuture, futureMs)

        // Strictly in past -> tomorrow
        val pastMs = DailyReminderFormatter.computeNextTriggerMillis(nowMillis, 21, 58, vnZone)
        val expectedPast = ZonedDateTime.of(2026, 12, 9, 21, 58, 0, 0, vnZone).toInstant().toEpochMilli()
        assertEquals(expectedPast, pastMs)

        // Same HH:mm but seconds already past -> tomorrow
        val sameMinMs = DailyReminderFormatter.computeNextTriggerMillis(nowMillis, 21, 59, vnZone)
        val expectedSameMin = ZonedDateTime.of(2026, 12, 9, 21, 59, 0, 0, vnZone).toInstant().toEpochMilli()
        assertEquals(expectedSameMin, sameMinMs)

        // Midnight rollover test
        val lateNow = ZonedDateTime.of(2026, 12, 8, 23, 55, 0, 0, vnZone).toInstant().toEpochMilli()
        val earlyAlarm = DailyReminderFormatter.computeNextTriggerMillis(lateNow, 0, 5, vnZone)
        val expectedEarly = ZonedDateTime.of(2026, 12, 9, 0, 5, 0, 0, vnZone).toInstant().toEpochMilli()
        assertEquals(expectedEarly, earlyAlarm)
    }

    @Test
    fun nextTriggerAfterFireAvoidsDoubleFiringOnEarlyWakeupJitter() {
        val jitterWakeMs = ZonedDateTime.of(2026, 12, 8, 21, 59, 59, 500_000_000, vnZone).toInstant().toEpochMilli()
        val nextMs = DailyReminderFormatter.computeNextTriggerAfterFire(jitterWakeMs, 22, 0, vnZone)
        val expectedTomorrow = ZonedDateTime.of(2026, 12, 9, 22, 0, 0, 0, vnZone).toInstant().toEpochMilli()
        assertEquals(expectedTomorrow, nextMs)
    }

    @Test
    fun formatsActiveDaySummaryAndWalletsAndRoutesToOverviewWhenNoPending() {
        val today = LocalDate.of(2026, 12, 8)
        val snapshot = DailySummarySnapshot(
            dateYYYYMMDD = "2026-12-08",
            totalExpense = 125_000L,
            totalIncome = 0L,
            txCount = 3,
            pendingCount = 0,
            totalBalance = 13_878_723L,
            wallets = listOf(
                WalletBalance("BIDV", 13_378_723L),
                WalletBalance("Tiền mặt", 500_000L),
            ),
            hideBalance = false,
        )

        val formatted = DailyReminderFormatter.formatNotification(snapshot, today)
        assertEquals("Tổng kết hôm nay (08/12)", formatted.title)
        assertEquals("Chi: -125.000 ₫ • Thu: +0 ₫ | Tổng: 13.878.723 ₫", formatted.contentText)
        assertEquals("overview", formatted.targetRoute)
        assertTrue(formatted.bigText.contains("Hôm nay: Chi -125.000 ₫ • Thu +0 ₫ (3 GD)"))
        assertFalse(formatted.bigText.contains("chờ duyệt"))
        assertTrue(formatted.bigText.contains("\n\nTổng số dư: 13.878.723 ₫"))
        assertTrue(formatted.bigText.contains("• BIDV: 13.378.723 ₫"))
        assertTrue(formatted.bigText.contains("• Tiền mặt: 500.000 ₫"))
    }

    @Test
    fun resetsStaleDayStatsIncludesPendingCountCapsWalletsAndMasksPrivacy() {
        val today = LocalDate.of(2026, 12, 8)
        val staleSnapshot = DailySummarySnapshot(
            dateYYYYMMDD = "2026-12-07",
            totalExpense = 900_000L,
            totalIncome = 2_000_000L,
            txCount = 4,
            pendingCount = 1,
            totalBalance = 10_000_000L,
            wallets = listOf(
                WalletBalance("W1", 100_000L),
                WalletBalance("W2", 5_000_000L),
                WalletBalance("W3", 2_000_000L),
                WalletBalance("W4", 1_500_000L),
                WalletBalance("W5", 800_000L),
                WalletBalance("W6", 400_000L),
                WalletBalance("W7", 200_000L),
            ),
            hideBalance = false,
        )

        val formatted = DailyReminderFormatter.formatNotification(
            snapshot = staleSnapshot,
            today = today,
            extraNativePendingCount = 2,
        )
        assertEquals("Chưa có GD hôm nay | Tổng: 10.000.000 ₫", formatted.contentText)
        assertEquals("review", formatted.targetRoute)
        assertTrue(formatted.bigText.contains("Hôm nay chưa có giao dịch nào."))
        assertTrue(formatted.bigText.contains("⏳ Còn 3 biến động chờ duyệt"))
        assertTrue(formatted.bigText.contains("• W2: 5.000.000 ₫"))
        assertTrue(formatted.bigText.contains("• W6: 400.000 ₫"))
        assertFalse(formatted.bigText.contains("• W7:"))
        assertFalse(formatted.bigText.contains("• W1:"))
        assertTrue(formatted.bigText.contains("• và 2 ví khác"))

        val hidden = DailyReminderFormatter.formatNotification(
            snapshot = staleSnapshot.copy(dateYYYYMMDD = "2026-12-08", hideBalance = true),
            today = today,
            extraNativePendingCount = 0,
        )
        assertEquals("Chi: •••••• ₫ • Thu: •••••• ₫ | Tổng: •••••• ₫", hidden.contentText)
        assertTrue(hidden.bigText.contains("Hôm nay: Chi •••••• ₫ • Thu •••••• ₫ (4 GD)"))
        assertTrue(hidden.bigText.contains("⏳ Còn 1 biến động chờ duyệt"))
        assertTrue(hidden.bigText.contains("Tổng số dư: •••••• ₫"))
        assertTrue(hidden.bigText.contains("• W2: •••••• ₫"))
    }
}
