import { getMemberAvatarUrl, type RosterMember } from '@/lib/clubData'
import type { FundCampaign, PaymentIntentSummary } from '@/types/finance'

export interface PaidTrackingItem {
  key: string
  fullName: string
  studentId: string
  memberCode: string
  departmentName?: string
  departmentSlug?: string
  avatarUrl?: string
  campaignId: string
  campaignTitle: string
  amount: number
  paymentCode: string
  sepayTransactionId: string
  paidAt: string
  sourceLabel: string
}

export interface UnpaidTrackingItem {
  key: string
  fullName: string
  studentId: string
  memberCode: string
  departmentName: string
  departmentSlug: string
  position: string
  phone?: string
  avatarUrl?: string
  missingCampaignIds: string[]
  campaignTitle: string
  allMissingTitles: string[]
  amountDue: number
  pendingPaymentCode?: string
  pendingExpiresAt?: string
  statusType: 'unpaid' | 'pending' | 'disputed'
  statusLabel: string
}

export interface CampaignTrackingSummary {
  enrichedPaidRecords: PaidTrackingItem[]
  scopedPaidRecords: PaidTrackingItem[]
  unpaidMembers: UnpaidTrackingItem[]
  targetCampaigns: FundCampaign[]
  totalRosterCount: number
  rosterPaidCount: number
}

/**
 * Chuẩn hóa chuỗi tiếng Việt để so khớp tên thành viên và tên chiến dịch.
 */
export function normalizeMemberText(value?: string | null): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim()
}

function normalizeCodeToken(value?: string | null): string {
  const token = (value || '').trim().toUpperCase()
  return token && token !== '-' ? token : ''
}

/**
 * Kiểm tra một bản ghi thanh toán hoặc intent có khớp với thành viên trong danh sách CLB hay không.
 */
export function doesFinanceRecordMatchMember(
  record: { fullName?: string; studentId?: string; memberCode?: string },
  member: RosterMember
): boolean {
  const memberCodes = new Set(
    [normalizeCodeToken(member.member_code), normalizeCodeToken(member.student_id)].filter(Boolean)
  )
  const recordCodes = [
    normalizeCodeToken(record.memberCode),
    normalizeCodeToken(record.studentId),
  ].filter(Boolean)

  if (recordCodes.some((code) => memberCodes.has(code))) {
    return true
  }

  const normalizedRecordName = normalizeMemberText(record.fullName)
  const normalizedMemberName = normalizeMemberText(member.full_name)
  return Boolean(normalizedRecordName && normalizedRecordName === normalizedMemberName)
}

/**
 * Kiểm tra một bản ghi thanh toán có thuộc chiến dịch mục tiêu hay không (hỗ trợ dữ liệu sổ cái cũ).
 */
export function doesRecordBelongToCampaign(
  record: { campaignId?: string; campaignTitle?: string },
  campaign: FundCampaign
): boolean {
  if (record.campaignId) {
    return record.campaignId === campaign.id
  }

  const normalizedRecTitle = normalizeMemberText(record.campaignTitle)
  const normalizedCampTitle = normalizeMemberText(campaign.title)
  if (!normalizedRecTitle || !normalizedCampTitle) return false

  if (
    normalizedRecTitle === normalizedCampTitle ||
    normalizedRecTitle.includes(normalizedCampTitle) ||
    normalizedCampTitle.includes(normalizedRecTitle)
  ) {
    return true
  }

  if (campaign.slug === 'quy-thang-11-2026' && normalizedRecTitle.includes('thang 11')) {
    return true
  }
  if (campaign.slug === 'su-kien-first-meeting' && normalizedRecTitle.includes('first meeting')) {
    return true
  }

  return false
}

/**
 * Đối chiếu danh sách thành viên CLB với giao dịch đã nhận và intent hiện có để xác định ai đã đóng / chưa đóng.
 */
export function buildCampaignTrackingSummary(params: {
  clubMembers: RosterMember[]
  paidRecords: PaidTrackingItem[]
  campaigns: FundCampaign[]
  activeIntents: PaymentIntentSummary[]
  activeTab: string
  selectedCampaignId: string
  isEventCampaign: (camp: FundCampaign) => boolean
}): CampaignTrackingSummary {
  const {
    clubMembers,
    paidRecords,
    campaigns,
    activeIntents,
    activeTab,
    selectedCampaignId,
    isEventCampaign,
  } = params

  const enrichedPaidRecords: PaidTrackingItem[] = paidRecords.map((record) => {
    const matchedMember = clubMembers.find((member) =>
      doesFinanceRecordMatchMember(record, member)
    )
    if (!matchedMember) return record
    return {
      ...record,
      departmentName: matchedMember.department_name,
      departmentSlug: matchedMember.department_slug,
      studentId:
        record.studentId && record.studentId !== '-'
          ? record.studentId
          : matchedMember.student_id || record.studentId,
      memberCode:
        record.memberCode && record.memberCode !== '-'
          ? record.memberCode
          : matchedMember.member_code,
      avatarUrl: record.avatarUrl || getMemberAvatarUrl(matchedMember) || undefined,
    }
  })

  const tabFilteredPaidRecords = enrichedPaidRecords.filter((item) => {
    if (activeTab !== 'events') return true
    const matchedCamp = campaigns.find((c) => doesRecordBelongToCampaign(item, c))
    if (matchedCamp) return isEventCampaign(matchedCamp)
    const lowerTitle = item.campaignTitle.toLowerCase()
    return lowerTitle.includes('sự kiện') || lowerTitle.includes('first meeting')
  })

  const selectedCampaign =
    selectedCampaignId !== 'all'
      ? campaigns.find((c) => c.id === selectedCampaignId) || null
      : null

  const scopedPaidRecords = selectedCampaign
    ? tabFilteredPaidRecords.filter((item) => doesRecordBelongToCampaign(item, selectedCampaign))
    : tabFilteredPaidRecords

  const scopedCampaigns =
    activeTab === 'events' ? campaigns.filter(isEventCampaign) : campaigns
  const activeScopedCampaigns = scopedCampaigns.filter(
    (c) => c.status === 'active' && (c.approvalStatus || 'approved') === 'approved'
  )
  const targetCampaigns = selectedCampaign
    ? [selectedCampaign]
    : activeScopedCampaigns.length > 0
    ? activeScopedCampaigns
    : scopedCampaigns

  const unpaidMembers: UnpaidTrackingItem[] = []

  for (const member of clubMembers) {
    const missingCampaigns = targetCampaigns.filter(
      (camp) =>
        !enrichedPaidRecords.some(
          (rec) => doesRecordBelongToCampaign(rec, camp) && doesFinanceRecordMatchMember(rec, member)
        )
    )

    if (missingCampaigns.length === 0) continue

    const relatedIntent = activeIntents.find(
      (intent) =>
        missingCampaigns.some((c) => c.id === intent.campaignId) &&
        doesFinanceRecordMatchMember(intent, member)
    )

    const statusType: UnpaidTrackingItem['statusType'] =
      relatedIntent?.status === 'disputed'
        ? 'disputed'
        : relatedIntent
        ? 'pending'
        : 'unpaid'

    const statusLabel =
      statusType === 'disputed'
        ? 'Lệch số tiền'
        : statusType === 'pending'
        ? 'Đang chờ CK'
        : 'Chưa đóng'

    const campaignTitle =
      missingCampaigns.length === 1
        ? missingCampaigns[0].title
        : `${missingCampaigns[0].title} (+${missingCampaigns.length - 1} đợt khác)`

    unpaidMembers.push({
      key: `unpaid-${member.member_code}-${selectedCampaignId}`,
      fullName: member.full_name,
      studentId: member.student_id || '-',
      memberCode: member.member_code,
      departmentName: member.department_name,
      departmentSlug: member.department_slug,
      position: member.position,
      phone: member.phone,
      avatarUrl: getMemberAvatarUrl(member) || undefined,
      missingCampaignIds: missingCampaigns.map((c) => c.id),
      campaignTitle,
      allMissingTitles: missingCampaigns.map((c) => c.title),
      amountDue: missingCampaigns.reduce((sum, c) => sum + (c.defaultAmount || 0), 0),
      pendingPaymentCode: relatedIntent?.paymentCode,
      pendingExpiresAt: relatedIntent?.expiresAt,
      statusType,
      statusLabel,
    })
  }

  const rosterPaidCount =
    targetCampaigns.length === 0
      ? 0
      : clubMembers.length - unpaidMembers.length

  return {
    enrichedPaidRecords,
    scopedPaidRecords,
    unpaidMembers,
    targetCampaigns,
    totalRosterCount: clubMembers.length,
    rosterPaidCount: Math.max(0, rosterPaidCount),
  }
}

/**
 * Tạo nội dung nhắc đóng quỹ gọn gàng để Ban Chủ nhiệm sao chép gửi nhóm CLB.
 */
export function formatUnpaidCopyText(
  unpaidMembers: UnpaidTrackingItem[],
  campaignLabel: string
): string {
  const header = `Danh sách thành viên chưa đóng (${campaignLabel}) - Tổng ${unpaidMembers.length} thành viên:`
  const lines = unpaidMembers.map((member, index) => {
    const idDisplay =
      member.studentId && member.studentId !== '-' ? member.studentId : member.memberCode
    return `${index + 1}. ${member.fullName} (${idDisplay}) - ${member.departmentName} • ${member.amountDue.toLocaleString('vi-VN')}đ [${member.statusLabel}]`
  })
  return [header, ...lines].join('\n')
}
