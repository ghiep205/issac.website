import { NextResponse } from 'next/server'
import { extractFinanceActorFromHeaders, resolveFinanceActorPermissions } from '@/lib/finance/rbac'
import { syncRecentSePayTransactions } from '@/lib/finance/sepaySync'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function POST(request: Request) {
  try {
    const actor = extractFinanceActorFromHeaders(request.headers)
    if (actor) {
      const perms = resolveFinanceActorPermissions(actor)
      if (!perms.canViewFinance) {
        return NextResponse.json(
          { success: false, error: 'Chỉ Ban Chủ nhiệm và Core Ban Nhân sự mới có quyền đồng bộ SePay.' },
          { status: 403, headers: NO_STORE_HEADERS }
        )
      }
    }
    const status = await syncRecentSePayTransactions({ force: true })
    const hasError = Boolean(status.error && (status.httpStatus === 401 || status.httpStatus === 0))
    return NextResponse.json(
      {
        success: !hasError,
        data: status,
        message: hasError
          ? `Lỗi kết nối SePay API (${status.error})`
          : `Đã đồng bộ SePay API (${status.endpointUsed || 'SePay'}): quét ${status.transactionsFetched} giao dịch, khớp mới ${status.matchedCount} giao dịch.`,
      },
      { status: hasError ? 502 : 200, headers: NO_STORE_HEADERS }
    )
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi đồng bộ SePay API' },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
