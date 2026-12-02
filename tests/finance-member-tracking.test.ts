import { describe, it, expect } from 'vitest'
import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'
import {
  buildCampaignTrackingSummary,
  doesFinanceRecordMatchMember,
  doesRecordBelongToCampaign,
  formatUnpaidCopyText,
  type PaidTrackingItem,
} from '@/lib/finance/memberTracking'
import type { FundCampaign, PaymentIntentSummary } from '@/types/finance'

const sampleCampaigns: FundCampaign[] = [
  {
    id: 'camp-hello',
    slug: 'hello-issac',
    title: 'Hello iSSAC',
    description: 'Chiến dịch test thu quỹ',
    defaultAmount: 2000,
    startDate: '2026-12-01T00:00:00Z',
    endDate: '2026-12-31T23:59:59Z',
    targetCount: 4,
    status: 'active',
    isFrozen: false,
    createdBy: '23070691',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'camp-event',
    slug: 'su-kien-gala',
    title: 'Phí sự kiện: Gala 2026',
    description: 'Sự kiện nội bộ',
    defaultAmount: 50000,
    startDate: '2026-12-05T00:00:00Z',
    endDate: '2026-12-20T23:59:59Z',
    targetCount: 4,
    status: 'active',
    isFrozen: false,
    createdBy: '23070691',
    createdAt: '2026-12-05T00:00:00Z',
    updatedAt: '2026-12-05T00:00:00Z',
    campaignType: 'event',
  },
]

const sampleRoster: RosterMember[] = INITIAL_MEMBERS.slice(1, 5) // 4 thành viên thực tế có MSSV

describe('Campaign Member Paid / Unpaid Tracking', () => {
  it('1. Khớp đúng thành viên đã đóng qua MSSV hoặc tên tiếng Việt có dấu (legacy code)', () => {
    const hiep = sampleRoster[0] // 23070691 - Giang Lê Hiệp
    expect(
      doesFinanceRecordMatchMember(
        { memberCode: '23070691', studentId: '23070691', fullName: 'Giang Lê Hiệp' },
        hiep
      )
    ).toBe(true)

    expect(
      doesFinanceRecordMatchMember(
        { memberCode: 'TV-002', studentId: '-', fullName: 'giang le hiep' },
        hiep
      )
    ).toBe(true)

    expect(
      doesFinanceRecordMatchMember(
        { memberCode: '99999999', studentId: '99999999', fullName: 'Người Khác' },
        hiep
      )
    ).toBe(false)
  })

  it('2. Xác định chính xác danh sách người chưa đóng và gắn trạng thái Đang chờ CK / Lệch số tiền', () => {
    const paidRecords: PaidTrackingItem[] = [
      {
        key: 'p1',
        fullName: sampleRoster[0].full_name,
        studentId: sampleRoster[0].student_id || '-',
        memberCode: sampleRoster[0].member_code,
        campaignId: 'camp-hello',
        campaignTitle: 'Hello iSSAC',
        amount: 2000,
        paymentCode: 'ISSAC1',
        sepayTransactionId: 'SP-1',
        paidAt: '13:22:43 02/12/2026',
        sourceLabel: 'Đã nhận qua SePay',
      },
    ]

    const activeIntents: PaymentIntentSummary[] = [
      {
        id: 'intent-pending',
        campaignId: 'camp-hello',
        campaignSlug: 'hello-issac',
        campaignTitle: 'Hello iSSAC',
        memberCode: sampleRoster[1].member_code,
        studentId: sampleRoster[1].student_id || '-',
        fullName: sampleRoster[1].full_name,
        amount: 2000,
        paymentCode: 'ISSACPEND',
        status: 'pending',
        hasEvidence: false,
        expiresAt: '2026-12-02T14:15:00Z',
        createdAt: '2026-12-02T14:00:00Z',
        updatedAt: '2026-12-02T14:00:00Z',
      },
      {
        id: 'intent-disputed',
        campaignId: 'camp-hello',
        campaignSlug: 'hello-issac',
        campaignTitle: 'Hello iSSAC',
        memberCode: sampleRoster[2].member_code,
        studentId: sampleRoster[2].student_id || '-',
        fullName: sampleRoster[2].full_name,
        amount: 2000,
        paidAmount: 1000,
        paymentCode: 'ISSACDISP',
        status: 'disputed',
        hasEvidence: false,
        expiresAt: '2026-12-02T14:20:00Z',
        createdAt: '2026-12-02T14:05:00Z',
        updatedAt: '2026-12-02T14:05:00Z',
      },
    ]

    const summary = buildCampaignTrackingSummary({
      clubMembers: sampleRoster,
      paidRecords,
      campaigns: sampleCampaigns,
      activeIntents,
      activeTab: 'fund',
      selectedCampaignId: 'camp-hello',
      isEventCampaign: (c) => c.campaignType === 'event',
    })

    expect(summary.scopedPaidRecords).toHaveLength(1)
    expect(summary.rosterPaidCount).toBe(1)
    expect(summary.totalRosterCount).toBe(4)
    expect(summary.unpaidMembers).toHaveLength(3)

    const statusByCode = new Map(
      summary.unpaidMembers.map((u) => [u.memberCode, u.statusType])
    )
    expect(statusByCode.get(sampleRoster[1].member_code)).toBe('pending')
    expect(statusByCode.get(sampleRoster[2].member_code)).toBe('disputed')
    expect(statusByCode.get(sampleRoster[3].member_code)).toBe('unpaid')
  })

  it('3. Cộng dồn số đợt còn thiếu khi xem Tất cả chiến dịch và xuất danh sách copy rõ ràng', () => {
    const summary = buildCampaignTrackingSummary({
      clubMembers: sampleRoster.slice(0, 2),
      paidRecords: [
        {
          key: 'p1',
          fullName: sampleRoster[0].full_name,
          studentId: sampleRoster[0].student_id || '-',
          memberCode: sampleRoster[0].member_code,
          campaignId: 'camp-hello',
          campaignTitle: 'Hello iSSAC',
          amount: 2000,
          paymentCode: 'ISSAC1',
          sepayTransactionId: 'SP-1',
          paidAt: '13:22:43 02/12/2026',
          sourceLabel: 'Đã nhận qua SePay',
        },
      ],
      campaigns: sampleCampaigns,
      activeIntents: [],
      activeTab: 'fund',
      selectedCampaignId: 'all',
      isEventCampaign: (c) => c.campaignType === 'event',
    })

    expect(summary.unpaidMembers).toHaveLength(2)
    // Member 0 đã đóng Hello iSSAC (2k), chỉ còn thiếu Gala 50k
    expect(summary.unpaidMembers[0].amountDue).toBe(50000)
    expect(summary.unpaidMembers[0].allMissingTitles).toEqual(['Phí sự kiện: Gala 2026'])
    // Member 1 chưa đóng cả 2 đợt: 52.000đ
    expect(summary.unpaidMembers[1].amountDue).toBe(52000)
    expect(summary.unpaidMembers[1].allMissingTitles).toHaveLength(2)

    const copyText = formatUnpaidCopyText(summary.unpaidMembers, 'Tất cả chiến dịch')
    expect(copyText).toContain('Tổng 2 thành viên')
    expect(copyText).toContain(sampleRoster[0].full_name)
    expect(copyText).toContain('52.000đ')
  })

  it('4. Hỗ trợ khớp chiến dịch từ dữ liệu sổ cái cũ không có campaignId', () => {
    expect(
      doesRecordBelongToCampaign(
        { campaignId: '', campaignTitle: 'Phí sự kiện: Gala 2026' },
        sampleCampaigns[1]
      )
    ).toBe(true)
  })
})
