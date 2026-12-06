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
    const { direction, amount, reason, referenceEntryId, memberCode, memberName, actor } = body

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
          { success: false, error: 'Chỉ Ban Chủ nhiệm mới có quyền điều chỉnh trực tiếp Sổ cái.' },
          { status: 403, headers: NO_STORE_HEADERS }
        )
      }
    }

    if (direction !== 'increase' && direction !== 'decrease') {
      return NextResponse.json(
        { success: false, error: 'Loại điều chỉnh không hợp lệ (increase / decrease).' },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    const numericAmount = Number(amount)
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return NextResponse.json(
        { success: false, error: 'Số tiền điều chỉnh phải lớn hơn 0.' },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    const entry = await FinancialStore.addManualLedgerAdjustment({
      direction,
      amount: numericAmount,
      reason: String(reason || ''),
      referenceEntryId: referenceEntryId ? String(referenceEntryId) : undefined,
      memberCode: memberCode ? String(memberCode) : undefined,
      memberName: memberName ? String(memberName) : undefined,
      actor: actor ? String(actor) : 'Ban Chủ nhiệm (Điều chỉnh)',
    })

    return NextResponse.json(
      {
        success: true,
        message: `Đã ghi nhận bút toán điều chỉnh ${entry.id} (${direction === 'increase' ? '+' : '-'}${entry.amount.toLocaleString('vi-VN')}đ) vào Sổ cái bất biến và cập nhật số dư quỹ.`,
        data: entry,
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi ghi bút toán điều chỉnh' },
      { status: 400, headers: NO_STORE_HEADERS }
    )
  }
}
