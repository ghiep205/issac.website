import { connection, NextResponse } from 'next/server'
import { FinancialStore } from '@/lib/finance/store'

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
    const {
      title,
      slug,
      description,
      defaultAmount,
      startDate,
      endDate,
      targetCount,
      createdBy,
      campaignType,
      eventId,
    } = body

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
      status: 'active',
      isFrozen: false,
      createdBy: createdBy || 'Ban Quản trị',
    })

    return NextResponse.json({ success: true, data: campaign }, { headers: NO_STORE_HEADERS })
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
