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

    if (!code) {
      return NextResponse.json(
        { success: false, error: 'Thiếu mã thanh toán' },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    let intent = await FinancialStore.getPaymentIntentByCode(code)
    if (!intent) {
      return NextResponse.json(
        { success: false, error: 'Không tìm thấy giao dịch với mã này' },
        { status: 404, headers: NO_STORE_HEADERS }
      )
    }

    // Real-time dual-channel sync: check SePay REST API directly if not yet confirmed (handles missed/unconfigured webhooks!)
    if (intent.status !== 'success') {
      await syncRecentSePayTransactions()
      const refreshed = await FinancialStore.getPaymentIntentByCode(code)
      if (refreshed) intent = refreshed
    }

    // Check expiration only if still pending AFTER live SePay sync
    const now = new Date().toISOString()
    if (intent.status === 'pending' && intent.expiresAt < now) {
      intent.status = 'expired'
      await FinancialStore.savePaymentIntent(intent)
    }

    const ledgerEntry =
      intent.status === 'success'
        ? await FinancialStore.getLedgerEntryByPaymentCode(intent.paymentCode)
        : null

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
