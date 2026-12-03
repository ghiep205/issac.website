import { NextResponse } from 'next/server'
import { FinancialStore } from '@/lib/finance/store'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    if (!body || body.confirm !== true) {
      return NextResponse.json(
        { success: false, error: 'Thiếu xác nhận reset dữ liệu (confirm: true).' },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    const actor =
      typeof body.actor === 'string' && body.actor.trim() ? body.actor.trim() : 'Ban Chủ nhiệm'

    const result = await FinancialStore.resetAllFinanceData(actor)

    return NextResponse.json(
      {
        success: true,
        message: 'Đã reset toàn bộ dữ liệu sổ quỹ, chiến dịch và lịch sử SePay về 0đ.',
        data: result,
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi reset dữ liệu tài chính' },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
