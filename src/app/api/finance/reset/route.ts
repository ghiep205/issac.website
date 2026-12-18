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
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        {
          success: false,
          error: 'Tính năng reset dữ liệu tài chính đã bị tắt khi hệ thống vận hành chính thức.',
        },
        { status: 403, headers: NO_STORE_HEADERS }
      )
    }

    const body = await request.json().catch(() => null)
    if (!body || body.confirm !== true) {
      return NextResponse.json(
        { success: false, error: 'Thiếu xác nhận reset dữ liệu (confirm: true).' },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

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
          { success: false, error: 'Chỉ Ban Chủ nhiệm mới có quyền reset dữ liệu tài chính CLB.' },
          { status: 403, headers: NO_STORE_HEADERS }
        )
      }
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
