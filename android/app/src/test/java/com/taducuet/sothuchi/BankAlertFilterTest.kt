package com.taducuet.sothuchi

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BankAlertFilterTest {
    @Test
    fun capturesRealVcbDigibankAndBidvSmartBankingNotifications() {
        val vcbBody =
            "Số dư TK VCB 9973267521 +2,000 VND lúc 07-12-2026 10:37:13. Số dư 35,459 VND. Ref TA MINH DUC Chuyen tien#SP#020097048812071037132026l2bt404503.5389.87920.103713"
        assertTrue(
            BankAlertFilter.shouldCapture(
                packageName = "com.VCB",
                ownPackage = "com.taducuet.sothuchi",
                appLabel = "VCB Digibank",
                title = "Thông báo VCB",
                body = vcbBody,
                isOngoing = false,
                isGroupSummary = false,
            ),
        )
        val (vcbHead, vcbDetail) = BankAlertFilter.buildPreview("VCB Digibank", "Thông báo VCB", vcbBody)
        assertEquals("VCB +2.000 ₫", vcbHead)
        assertTrue(vcbDetail.contains("35.459 ₫"))

        val bidvBody = """
            Thời gian giao dịch: 10:37 07/12/2026
            Tài khoản thanh toán: 2152863578
            Số tiền GD: -2,000 VND
            Số dư cuối: 18,630 VND
            Nội dung giao dịch: SMB-TkThe :9973267521, tai BFTVVNVX. TA MINH DUC Chuyen tien-020097048812071037132026l2bt404503
            Mã giao dịch: 8681HTJe-8EAPIqzrU
        """.trimIndent()
        assertTrue(
            BankAlertFilter.shouldCapture(
                packageName = "com.vnpay.bidv",
                ownPackage = "com.taducuet.sothuchi",
                appLabel = "SmartBanking",
                title = "SmartBanking",
                body = bidvBody,
                isOngoing = false,
                isGroupSummary = false,
            ),
        )
        val (bidvHead, bidvDetail) = BankAlertFilter.buildPreview("SmartBanking", "SmartBanking", bidvBody)
        assertEquals("BIDV -2.000 ₫", bidvHead)
        assertTrue(bidvDetail.contains("18.630 ₫"))
    }

    @Test
    fun capturesSmsBankFallbackWhenContainsBalanceAndBankKeyword() {
        assertTrue(
            BankAlertFilter.shouldCapture(
                packageName = "com.samsung.android.messaging",
                ownPackage = "com.taducuet.sothuchi",
                appLabel = "Tin nhắn",
                title = "BIDV",
                body = "TK 215xxx3578 tai BIDV -600,000VND vao 18:17 29/11/2026. So du:22,630VND. ND: Chuyen tien",
                isOngoing = false,
                isGroupSummary = false,
            ),
        )
    }

    @Test
    fun rejectsOngoingMediaPromosOwnPackageAndOtp() {
        assertFalse(
            BankAlertFilter.shouldCapture(
                packageName = "com.android.systemui",
                ownPackage = "com.taducuet.sothuchi",
                appLabel = "Buds2 Pro của Duc",
                title = "Anh Thôi Nhân Nhượng",
                body = "kenhnhacsuy1",
                isOngoing = true,
                isGroupSummary = false,
            ),
        )
        assertFalse(
            BankAlertFilter.shouldCapture(
                packageName = "com.mservice.momotransfer",
                ownPackage = "com.taducuet.sothuchi",
                appLabel = "MoMo",
                title = "Ưu đãi hôm nay",
                body = "Nhận voucher giảm 50% cho đơn đầu tiên",
                isOngoing = false,
                isGroupSummary = false,
            ),
        )
        assertFalse(
            BankAlertFilter.shouldCapture(
                packageName = "com.taducuet.sothuchi",
                ownPackage = "com.taducuet.sothuchi",
                appLabel = "Sổ Thu Chi",
                title = "BIDV -2.000 ₫",
                body = "Biến động -2,000 VND",
                isOngoing = false,
                isGroupSummary = false,
            ),
        )
        assertFalse(
            BankAlertFilter.shouldCapture(
                packageName = "com.VCB",
                ownPackage = "com.taducuet.sothuchi",
                appLabel = "VCB Digibank",
                title = "Mã xác thực OTP",
                body = "Ma xac thuc OTP 123456 cho giao dich chuyen tien 500,000 VND",
                isOngoing = false,
                isGroupSummary = false,
            ),
        )
    }

    @Test
    fun deduplicatesDuplicateBidvAlertsWhileAllowingRepeatPurchasesWithDifferentBalance() {
        val bidvOtt = """
            Thời gian giao dịch: 08:30 08/12/2026
            Tài khoản thanh toán: 2152863578
            Số tiền GD: -40,000 VND
            Số dư cuối: 17,153,723 VND
            Nội dung giao dịch: SMB-TkThe :9973267521, tai BFTVVNVX. Ta Minh Duc chuyen khoan nha
        """.trimIndent()
        val bidvSms =
            "TK 215xxx3578 tai BIDV -40,000VND vao 08:30 08/12/2026. So du: 17,153,723VND. ND: Ta Minh Duc chuyen khoan nha"

        val fpOtt = BankAlertFilter.extractDedupFingerprint(
            packageName = "com.vnpay.bidv",
            appLabel = "SmartBanking",
            title = "SmartBanking",
            body = bidvOtt,
            receivedAtIso = "2026-12-08T01:30:01Z",
        )
        val fpSms = BankAlertFilter.extractDedupFingerprint(
            packageName = "com.samsung.android.messaging",
            appLabel = "Tin nhắn",
            title = "BIDV",
            body = bidvSms,
            receivedAtIso = "2026-12-08T01:30:02Z",
        )

        assertEquals("bidv|2152863578|-40000|17153723|2026-12-08", fpOtt.dedupKey)
        assertTrue(BankAlertFilter.isDuplicateFingerprint(fpOtt, fpSms))

        val secondPurchaseSameAmount = """
            Thời gian giao dịch: 08:31 08/12/2026
            Tài khoản thanh toán: 2152863578
            Số tiền GD: -40,000 VND
            Số dư cuối: 17,113,723 VND
            Nội dung giao dịch: SMB-TkThe :9973267521, tai BFTVVNVX. Ta Minh Duc chuyen khoan nha
        """.trimIndent()
        val fpSecond = BankAlertFilter.extractDedupFingerprint(
            packageName = "com.vnpay.bidv",
            appLabel = "SmartBanking",
            title = "SmartBanking",
            body = secondPurchaseSameAmount,
            receivedAtIso = "2026-12-08T01:31:00Z",
        )
        assertFalse(BankAlertFilter.isDuplicateFingerprint(fpOtt, fpSecond))

        val fpNoBal1 = BankAlertFilter.extractDedupFingerprint(
            packageName = "com.mservice.momotransfer",
            appLabel = "MoMo",
            title = "MoMo",
            body = "Bạn đã thanh toán -35.000đ cho Highlands Coffee",
            receivedAtIso = "2026-12-08T01:30:00Z",
        )
        val fpNoBal2Min = BankAlertFilter.extractDedupFingerprint(
            packageName = "com.mservice.momotransfer",
            appLabel = "MoMo",
            title = "MoMo",
            body = "Bạn đã thanh toán -35.000đ cho Highlands Coffee",
            receivedAtIso = "2026-12-08T01:32:00Z",
        )
        val fpNoBal6Min = BankAlertFilter.extractDedupFingerprint(
            packageName = "com.mservice.momotransfer",
            appLabel = "MoMo",
            title = "MoMo",
            body = "Bạn đã thanh toán -35.000đ cho Highlands Coffee",
            receivedAtIso = "2026-12-08T01:36:00Z",
        )
        assertTrue(BankAlertFilter.isDuplicateFingerprint(fpNoBal1, fpNoBal2Min))
        assertFalse(BankAlertFilter.isDuplicateFingerprint(fpNoBal1, fpNoBal6Min))
    }
}
