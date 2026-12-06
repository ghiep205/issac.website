import { connection, NextResponse } from 'next/server'
import { extractFinanceActorFromHeaders, resolveFinanceActorPermissions } from '@/lib/finance/rbac'
import { FinancialStore } from '@/lib/finance/store'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function GET(request: Request) {
  await connection()
  try {
    const actor = extractFinanceActorFromHeaders(request.headers)
    if (actor) {
      const perms = resolveFinanceActorPermissions(actor)
      if (!perms.canViewFinance) {
        return NextResponse.json(
          { success: false, error: 'Không có quyền kiểm toán Sổ quỹ.' },
          { status: 403, headers: NO_STORE_HEADERS }
        )
      }
    }
    const result = await FinancialStore.verifyLedgerIntegrity()
    return NextResponse.json({ success: true, ...result }, { headers: NO_STORE_HEADERS })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
