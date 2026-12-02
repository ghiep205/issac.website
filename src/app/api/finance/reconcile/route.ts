import { NextResponse } from 'next/server'
import { FinancialStore } from '@/lib/finance/store'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { intentId, adjustedAmount, reason, actor } = body

    if (!intentId) {
      return NextResponse.json(
        { success: false, error: 'Thiếu mã giao dịch / paymentCode cần đối soát.' },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    const result = await FinancialStore.reconcilePaymentIntent({
      intentId: String(intentId),
      adjustedAmount: adjustedAmount !== undefined ? Number(adjustedAmount) : undefined,
      reason: reason ? String(reason) : undefined,
      actor: actor ? String(actor) : 'Ban Chủ nhiệm (Đối soát)',
    })

    return NextResponse.json(
      {
        success: true,
        message: `Đã đối soát & cộng ${result.ledgerEntry.amount.toLocaleString('vi-VN')}đ vào Sổ cái (${result.ledgerEntry.id}). Số dư quỹ đã được cập nhật.`,
        data: result,
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi đối soát giao dịch' },
      { status: 400, headers: NO_STORE_HEADERS }
    )
  }
}
