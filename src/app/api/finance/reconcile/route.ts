import { NextResponse } from 'next/server'
import { FinancialStore } from '@/lib/finance/store'
import { resolveFinanceActorPermissions } from '@/lib/finance/rbac'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { intentId, adjustedAmount, reason, actor } = body

    if (
      body.actorRole !== undefined ||
      body.actorDepartmentCode !== undefined ||
      body.actorDepartmentSlug !== undefined
    ) {
      const perms = resolveFinanceActorPermissions({
        role: body.actorRole,
        departmentCode: body.actorDepartmentCode,
        departmentSlug: body.actorDepartmentSlug,
        roleTitle: body.actorRoleTitle,
        isCore: body.actorIsCore,
      })
      if (!perms.canManageLedger) {
        return NextResponse.json(
          { success: false, error: 'Chỉ Ban Chủ nhiệm mới có quyền đối soát và ghi sổ cái.' },
          { status: 403, headers: NO_STORE_HEADERS }
        )
      }
    }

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
