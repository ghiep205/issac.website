import { connection, NextResponse } from 'next/server'
import { syncRecentSePayTransactions } from '@/lib/finance/sepaySync'
import { FinancialStore } from '@/lib/finance/store'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function GET(request: Request) {
  await connection()
  try {
    const { searchParams } = new URL(request.url)
    const code = searchParams.get('code')
    const forceSync = searchParams.get('sync') === '1'
    const skipLivePull = searchParams.get('live') === '0'

    if (!code) {
      return NextResponse.json(
        { success: false, error: 'Thiếu mã thanh toán' },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    // 1. Single fast fresh read from cloud store (returns intent + ledger block together)
    let { intent, ledgerEntry } = await FinancialStore.getPaymentStatusWithBlock(code, {
      fresh: true,
    })
    if (!intent) {
      return NextResponse.json(
        { success: false, error: 'Không tìm thấy giao dịch với mã này' },
        { status: 404, headers: NO_STORE_HEADERS }
      )
    }

    // 2. Dual-channel SePay REST sync ONLY while pending/disputed/expired and unless caller triggered pure Realtime refresh (live=0)
    if (intent.status !== 'success' && !skipLivePull) {
      const syncStatus = await syncRecentSePayTransactions({
        force: forceSync,
        // Cap caller wait during background polls so slow SePay responses never block other users
        maxWaitMs: forceSync ? 2800 : 1100,
      })

      // Skip redundant 2nd DB fetch unless the sync batch actually confirmed/updated transactions
      if (syncStatus.matchedCount > 0 || forceSync) {
        const refreshed = await FinancialStore.getPaymentStatusWithBlock(code, { fresh: true })
        if (refreshed.intent) {
          intent = refreshed.intent
          ledgerEntry = refreshed.ledgerEntry
        }
      }
    }

    // 3. Check expiration only if still pending/confirming AFTER live SePay sync
    const now = new Date().toISOString()
    if (
      (intent.status === 'pending' || intent.status === 'confirming') &&
      Boolean(intent.expiresAt) &&
      intent.expiresAt <= now
    ) {
      intent.status = 'expired'
      intent = await FinancialStore.savePaymentIntent(intent)
    }

    // Return only safe fields for member payment portal - NEVER leak full club ledger or totals!
    return NextResponse.json(
      {
        success: true,
        data: {
          paymentCode: intent.paymentCode,
          campaignTitle: intent.campaignTitle,
          fullName: intent.fullName,
          studentId: intent.studentId,
          amount: intent.amount,
          status: intent.status,
          expiresAt: intent.expiresAt,
          sepayTransactionId: intent.sepayTransactionId || null,
          paidAmount: intent.paidAmount || null,
          paidAt: intent.paidAt || null,
          evidenceUploaded: Boolean(intent.evidenceUrl),
          evidenceFileName: intent.evidenceFileName || null,
          evidenceUploadedAt: intent.evidenceUploadedAt || null,
          ledgerBlock: ledgerEntry
            ? {
                id: ledgerEntry.id,
                entryNumber: ledgerEntry.entryNumber,
                currentHash: ledgerEntry.currentHash,
                previousHash: ledgerEntry.previousHash,
                timestamp: ledgerEntry.timestamp,
              }
            : null,
        },
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch (error: any) {
    if (error?.digest === 'NEXT_PRERENDER_INTERRUPTED') {
      throw error
    }
    console.error('Error fetching payment status:', error)
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi kiểm tra trạng thái' },
      { status: 500 }
    )
  }
}
