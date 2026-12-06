import { NextResponse } from 'next/server'
import { extractFinanceActorFromHeaders, resolveFinanceActorPermissions } from '@/lib/finance/rbac'
import { generatePaymentCode, generateVietQrUrl, getSePayConfig } from '@/lib/finance/sepay'
import { FinancialStore } from '@/lib/finance/store'
import { verifyClubMemberIdentityWithCloud } from '@/lib/finance/verifyMember'
import type { PaymentIntent } from '@/types/finance'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const { campaignSlug, campaignId, fullName, studentId, email, phone } = body

    const campaign = await FinancialStore.getCampaignBySlug(
      campaignSlug || campaignId || '',
      campaignId
    )
    if (!campaign) {
      return NextResponse.json(
        { success: false, error: 'Chiến dịch thu quỹ không tồn tại.' },
        { status: 404 }
      )
    }

    if (campaign.approvalStatus === 'pending_bcn' || campaign.status === 'draft') {
      return NextResponse.json(
        {
          success: false,
          error: 'Chiến dịch thu quỹ đang chờ Ban Chủ nhiệm phê duyệt cuối.',
        },
        { status: 400 }
      )
    }

    if (campaign.approvalStatus === 'rejected' || campaign.status === 'closed' || campaign.isFrozen) {
      return NextResponse.json(
        { success: false, error: 'Chiến dịch thu quỹ đã đóng.' },
        { status: 400 }
      )
    }

    // Re-verify member details against live cloud roster + initial roster
    const verification = await verifyClubMemberIdentityWithCloud({
      fullName,
      studentId,
      email,
      phone,
    })
    if (!verification.isValid || !verification.member) {
      return NextResponse.json(
        { success: false, error: verification.errorMessage },
        { status: 400 }
      )
    }

    // Check if already paid
    const existingSuccess = await FinancialStore.getSuccessIntentForMember(
      campaign.id,
      verification.member.studentId
    )
    if (existingSuccess) {
      return NextResponse.json(
        {
          success: false,
          alreadyPaid: true,
          message: `Bạn đã hoàn tất đóng quỹ cho "${campaign.title}" (Mã: ${existingSuccess.paymentCode}).`,
        },
        { status: 400 }
      )
    }

    // Resume existing pending intent if valid and unexpired
    const existingPending = await FinancialStore.getActiveIntentForMember(
      campaign.id,
      verification.member.studentId
    )
    if (existingPending) {
      return NextResponse.json({
        success: true,
        intent: existingPending,
        bankInfo: {
          accountNumber: getSePayConfig().bankAccount,
          bankCode: getSePayConfig().bankCode,
          accountHolder: getSePayConfig().accountHolder,
        },
      })
    }

    // Generate new single-use cryptographically random payment code
    const paymentCode = generatePaymentCode()
    const config = getSePayConfig()
    const qrUrl = generateVietQrUrl({
      bankAccount: config.bankAccount,
      bankCode: config.bankCode,
      amount: campaign.defaultAmount,
      paymentCode,
      template: 'compact',
    })

    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString() // 15 mins expiry
    const newIntent: PaymentIntent = {
      id: `PI-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`,
      campaignId: campaign.id,
      campaignSlug: campaign.slug,
      campaignTitle: campaign.title,
      memberCode: verification.member.memberCode,
      fullName: verification.member.fullName,
      studentId: verification.member.studentId,
      email: verification.member.email,
      phone: verification.member.phone,
      amount: campaign.defaultAmount,
      paymentCode,
      qrUrl,
      status: 'pending',
      expiresAt,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    await FinancialStore.createPaymentIntentWithAudit(newIntent, {
      actor: `${verification.member.fullName} (${verification.member.studentId})`,
      actorRole: 'MEMBER',
      action: 'TẠO_MÃ_THANH_TOÁN',
      targetRecord: paymentCode,
      details: `Tạo mã thanh toán ${paymentCode} cho chiến dịch ${campaign.title} (${campaign.defaultAmount.toLocaleString('vi-VN')}đ)`,
    })

    return NextResponse.json({
      success: true,
      intent: newIntent,
      bankInfo: {
        accountNumber: config.bankAccount,
        bankCode: config.bankCode,
        accountHolder: config.accountHolder,
      },
    })
  } catch (error: any) {
    console.error('Error generating payment intent:', error)
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi khi tạo mã thanh toán' },
      { status: 500 }
    )
  }
}

export async function DELETE(request: Request) {
  try {
    const headerActor = extractFinanceActorFromHeaders(request.headers)
    if (headerActor) {
      const perms = resolveFinanceActorPermissions(headerActor)
      if (!perms.canManageLedger) {
        return NextResponse.json(
          { success: false, error: 'Chỉ Ban Chủ nhiệm mới có quyền hủy mã thanh toán chờ.' },
          { status: 403 }
        )
      }
    }

    const { searchParams } = new URL(request.url)
    let idOrCode = searchParams.get('id') || searchParams.get('code') || ''
    let actor = searchParams.get('actor') || 'Ban Quản trị'

    if (!idOrCode) {
      try {
        const body = await request.json()
        idOrCode = body?.intentId || body?.id || body?.paymentCode || ''
        if (body?.actor) actor = body.actor
      } catch {}
    }

    if (!idOrCode) {
      return NextResponse.json(
        { success: false, error: 'Thiếu mã giao dịch cần hủy / xóa.' },
        { status: 400 }
      )
    }

    const deleted = await FinancialStore.deleteUnpaidPaymentIntent(idOrCode, actor)
    return NextResponse.json({
      success: true,
      message: `Đã hủy/xóa mã chờ ${deleted.paymentCode} (${deleted.fullName}).`,
      deleted,
    })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Không thể xóa giao dịch chờ này.' },
      { status: 400 }
    )
  }
}

