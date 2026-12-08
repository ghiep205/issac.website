import { NextResponse } from 'next/server'
import { FinancialStore } from '@/lib/finance/store'
import { extractFinanceActorFromHeaders, resolveFinanceActorPermissions } from '@/lib/finance/rbac'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const {
      action,
      intentId,
      sepayId,
      campaignId,
      memberCode,
      fullName,
      studentId,
      adjustedAmount,
      reason,
      actor,
    } = body

    const headerActor = extractFinanceActorFromHeaders(request.headers)
    if (headerActor) {
      const perms = resolveFinanceActorPermissions(headerActor)
      if (!perms.canManageLedger) {
        return NextResponse.json(
          { success: false, error: 'Chỉ Ban Chủ nhiệm mới có quyền đối soát và ghi sổ cái.' },
          { status: 403, headers: NO_STORE_HEADERS }
        )
      }
    } else if (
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

    const actorName = actor ? String(actor) : 'Ban Chủ nhiệm (Đối soát)'

    if (action === 'dismiss_unmatched') {
      if (!sepayId) {
        return NextResponse.json(
          { success: false, error: 'Thiếu mã SePay cần ẩn.' },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }
      await FinancialStore.dismissUnmatchedTransaction({
        sepayId: String(sepayId),
        actor: actorName,
        reason: reason ? String(reason) : undefined,
      })
      return NextResponse.json(
        {
          success: true,
          message: `Đã ẩn giao dịch SP-${String(sepayId).replace(/^SP-/i, '')} khỏi hàng đợi đối soát.`,
        },
        { headers: NO_STORE_HEADERS }
      )
    }

    if (sepayId && !intentId) {
      if (!campaignId) {
        return NextResponse.json(
          { success: false, error: 'Vui lòng chọn chiến dịch / sự kiện thu quỹ để gắn giao dịch.' },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }
      const result = await FinancialStore.reconcileUnmatchedTransaction({
        sepayId: String(sepayId),
        campaignId: String(campaignId),
        memberCode: memberCode ? String(memberCode) : undefined,
        fullName: fullName ? String(fullName) : undefined,
        studentId: studentId ? String(studentId) : undefined,
        amount: adjustedAmount !== undefined ? Number(adjustedAmount) : undefined,
        reason: reason ? String(reason) : undefined,
        actor: actorName,
      })
      return NextResponse.json(
        {
          success: true,
          message: `Đã đối soát SP-${String(sepayId).replace(/^SP-/i, '')} (+${result.ledgerEntry.amount.toLocaleString('vi-VN')}đ) vào Sổ quỹ (${result.ledgerEntry.id}) & cập nhật danh sách đóng quỹ.`,
          data: result,
        },
        { headers: NO_STORE_HEADERS }
      )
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
      actor: actorName,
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
