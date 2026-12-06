import { connection, NextResponse } from 'next/server'
import { FinancialStore } from '@/lib/finance/store'
import { resolveFinanceActorPermissions } from '@/lib/finance/rbac'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function GET(request: Request) {
  await connection()
  try {
    const { searchParams } = new URL(request.url)
    const slug = searchParams.get('slug')
    const cid = searchParams.get('cid') || undefined

    if (slug || cid) {
      const campaign = await FinancialStore.getCampaignBySlug(slug || cid || '', cid)
      if (!campaign) {
        return NextResponse.json(
          { success: false, error: 'Chiến dịch thu quỹ / sự kiện không tồn tại.' },
          { status: 404, headers: NO_STORE_HEADERS }
        )
      }
      return NextResponse.json({ success: true, data: campaign }, { headers: NO_STORE_HEADERS })
    }

    const campaigns = await FinancialStore.getCampaigns()
    return NextResponse.json({ success: true, data: campaigns }, { headers: NO_STORE_HEADERS })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const action = String(body?.action || 'create')

    if (action === 'approve' || action === 'reject') {
      const {
        campaignId,
        approverName,
        approverRole,
        approverDepartmentCode,
        approverDepartmentSlug,
        approverRoleTitle,
        approverIsCore,
        reason,
      } = body

      if (!campaignId) {
        return NextResponse.json(
          { success: false, error: 'Thiếu mã chiến dịch cần xử lý.' },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }

      const approverPerms = resolveFinanceActorPermissions({
        role: approverRole,
        departmentCode: approverDepartmentCode,
        departmentSlug: approverDepartmentSlug,
        roleTitle: approverRoleTitle,
        isCore: approverIsCore,
      })

      if (!approverPerms.canApproveCampaign) {
        return NextResponse.json(
          {
            success: false,
            error: 'Chỉ Ban Chủ nhiệm mới có quyền duyệt cuối sự kiện / chiến dịch thu quỹ.',
          },
          { status: 403, headers: NO_STORE_HEADERS }
        )
      }

      const updated =
        action === 'approve'
          ? await FinancialStore.approveCampaign({
              campaignId: String(campaignId),
              approverName: String(approverName || 'Ban Chủ nhiệm').trim(),
              approverRole: String(approverRoleTitle || 'Ban Chủ nhiệm').trim(),
            })
          : await FinancialStore.rejectCampaign({
              campaignId: String(campaignId),
              approverName: String(approverName || 'Ban Chủ nhiệm').trim(),
              approverRole: String(approverRoleTitle || 'Ban Chủ nhiệm').trim(),
              reason: reason ? String(reason) : undefined,
            })

      return NextResponse.json(
        {
          success: true,
          message:
            action === 'approve'
              ? `Đã duyệt cuối chiến dịch "${updated.title}". Cổng thu quỹ đã mở.`
              : `Đã từ chối chiến dịch "${updated.title}".`,
          data: updated,
        },
        { headers: NO_STORE_HEADERS }
      )
    }

    const {
      title,
      slug,
      description,
      defaultAmount,
      startDate,
      endDate,
      targetCount,
      createdBy,
      creatorRole,
      creatorDepartmentCode,
      creatorDepartmentSlug,
      creatorDepartmentName,
      creatorRoleTitle,
      creatorIsCore,
      campaignType,
      eventId,
    } = body

    const hasActorMetadata =
      creatorRole !== undefined ||
      creatorDepartmentCode !== undefined ||
      creatorDepartmentSlug !== undefined

    let isBcnCreator = true
    if (hasActorMetadata) {
      const creatorPerms = resolveFinanceActorPermissions({
        role: creatorRole,
        departmentCode: creatorDepartmentCode,
        departmentSlug: creatorDepartmentSlug,
        departmentName: creatorDepartmentName,
        roleTitle: creatorRoleTitle,
        isCore: creatorIsCore,
      })

      if (!creatorPerms.canCreateCampaign) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Chỉ Ban Chủ nhiệm và Core Ban Nhân sự mới có quyền tạo sự kiện / chiến dịch thu quỹ.',
          },
          { status: 403, headers: NO_STORE_HEADERS }
        )
      }
      isBcnCreator = creatorPerms.isBCN
    }

    const numericAmount = Math.round(Number(defaultAmount))
    if (!title?.trim() || !Number.isFinite(numericAmount) || numericAmount < 1000) {
      return NextResponse.json(
        {
          success: false,
          error: 'Vui lòng cung cấp tiêu đề và mức thu tối thiểu 1.000đ.',
        },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    const campaign = await FinancialStore.createCampaign({
      title: String(title).trim(),
      slug: String(slug || title).trim(),
      description: description ? String(description).trim() : '',
      campaignType: campaignType === 'event' ? 'event' : campaignType === 'fund' ? 'fund' : undefined,
      eventId: eventId ? String(eventId) : undefined,
      defaultAmount: numericAmount,
      startDate: startDate || new Date().toISOString(),
      endDate: endDate || new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      targetCount: Number(targetCount) || 47,
      status: isBcnCreator ? 'active' : 'draft',
      approvalStatus: isBcnCreator ? 'approved' : 'pending_bcn',
      isFrozen: false,
      createdBy: createdBy || 'Ban Quản trị',
      createdByRole: creatorRoleTitle || creatorRole || undefined,
      createdByDepartmentCode: creatorDepartmentCode || undefined,
    })

    return NextResponse.json({ success: true, data: campaign }, { headers: NO_STORE_HEADERS })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
