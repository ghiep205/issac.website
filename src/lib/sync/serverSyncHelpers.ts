import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'
import { INITIAL_ISSUED_ACCOUNTS, type IssuedAccount } from '@/lib/auth/accountData'
import type { AuthUser } from '@/lib/auth/AuthContext'
import {
  canUserAddOrProposeScore,
  isUserBanNhanSu,
  isUserBCN,
  isUserCoreTeam,
  isUserCoreTruyenThong,
} from '@/lib/auth/permissions'
import { isAccountDeletedBySet } from '@/lib/auth/accountSync'
import { parseFlexibleTimestampMs } from '@/lib/supabase/realtimeBus'
import { formatVietnamDateTime } from '@/lib/vietnamTime'
import type { DepartmentCode, UserRole } from '@/types/database'

export interface SettingRowVersion<T = any> {
  key: string
  exists: boolean
  rawValue: string | null
  parsedValue: T | null
  updatedAt: string | null
}

const KNOWN_PRESET_ACTORS: AuthUser[] = [
  {
    id: 'user-hiep',
    name: 'Giang Lê Hiệp',
    role: 'bcn',
    roleTitle: 'Phó chủ nhiệm CLB (BCN)',
    departmentCode: 'B04',
    departmentName: 'Ban Chủ nhiệm',
    memberCode: '23070691',
    isCore: true,
    avatarBg: 'bg-blue-600',
    avatarUrl: '/giang-le-hiep-avatar.png',
  },
  {
    id: 'user-bcn',
    name: 'Nguyễn Thị Hồng Hân',
    role: 'bcn',
    roleTitle: 'Chủ nhiệm CLB (BCN)',
    departmentCode: 'B04',
    departmentName: 'Ban Chủ nhiệm',
    memberCode: 'STAFF-001',
    isCore: true,
    avatarBg: 'bg-amber-500',
  },
  {
    id: 'user-hr',
    name: 'Vũ Thị Minh Ngọc',
    role: 'hr',
    roleTitle: 'Trưởng Ban Nhân sự (HR)',
    departmentCode: 'B03',
    departmentName: 'Ban Nhân sự',
    memberCode: '23070764',
    isCore: true,
    avatarBg: 'bg-purple-500',
  },
  {
    id: 'user-dept-head',
    name: 'Lê Trần Thuỷ Nguyên',
    role: 'dept_head',
    roleTitle: 'Trưởng Ban Tư vấn',
    departmentCode: 'B02',
    departmentName: 'Ban Tư vấn',
    memberCode: '24310069',
    isCore: true,
    avatarBg: 'bg-emerald-500',
    avatarUrl: '/thuy-nguyen-avatar.png',
  },
  {
    id: 'user-member',
    name: 'Lục Xuân Huy',
    role: 'member',
    roleTitle: 'Thành viên Ban Truyền thông',
    departmentCode: 'B01',
    departmentName: 'Ban Truyền thông',
    memberCode: '25071203',
    isCore: false,
    avatarBg: 'bg-emerald-500',
  },
]

const DEPT_NAME_BY_CODE: Record<string, string> = {
  B01: 'Ban Truyền thông',
  B02: 'Ban Tư vấn',
  B03: 'Ban Nhân sự',
  B04: 'Ban Chủ nhiệm',
}

function safeDecodeHeader(value: string | null): string {
  if (!value) return ''
  try {
    return decodeURIComponent(value).trim()
  } catch {
    return value.trim()
  }
}

function deriveRoleFromRosterMember(m: RosterMember): {
  role: UserRole
  isCore: boolean
  roleTitle: string
} {
  const pos = String(m.position || '')
  if (m.department_slug === 'bcn' || m.department_code === 'B04' || pos.includes('Chủ nhiệm')) {
    return { role: 'bcn', isCore: true, roleTitle: `${pos || 'Ban Chủ nhiệm'} - ${m.department_name}` }
  }
  if (
    m.department_slug === 'nhan-su' ||
    m.department_code === 'B03'
  ) {
    if (pos.includes('Trưởng') || pos.includes('Phó')) {
      return { role: 'hr', isCore: true, roleTitle: `${pos} - ${m.department_name}` }
    }
    return {
      role: 'member',
      isCore: Boolean(m.is_core),
      roleTitle: `${pos || 'Thành viên'} - ${m.department_name}`,
    }
  }
  if (pos.includes('Trưởng') || pos.includes('Phó')) {
    return { role: 'dept_head', isCore: true, roleTitle: `${pos} - ${m.department_name}` }
  }
  return {
    role: 'member',
    isCore: Boolean(m.is_core),
    roleTitle: `${pos || 'Thành viên'} - ${m.department_name}`,
  }
}

export interface VerifiedSyncActorResult {
  authenticated: boolean
  revoked?: boolean
  error?: string
  actor: AuthUser | null
  isBCN: boolean
  isCoreTruyenThong: boolean
  canProposeScore: boolean
  canReviewDispute: boolean
  canManageSchedule: boolean
}

/**
 * Xác thực tài khoản người gửi request POST `/api/db/sync` dựa trên dữ liệu DB thực tế
 * (issac_issued_accounts_cloud, issac_members_cloud, danh sách xóa).
 * Không cho phép client tự giả mạo `x-issac-role: bcn` nếu hồ sơ DB có role khác hoặc đã bị xóa.
 */
function isSharedStaffPlaceholder(code?: string | null): boolean {
  return Boolean(code && code.trim().toLowerCase() === 'staff-001')
}

export function resolveVerifiedSyncActor(params: {
  headers: Headers
  issuedAccounts: IssuedAccount[] | null | undefined
  members: RosterMember[] | null | undefined
  deletedAccountIds?: string[] | null
  deletedMemberCodes?: string[] | null
}): VerifiedSyncActorResult {
  const { headers, issuedAccounts, members, deletedAccountIds, deletedMemberCodes } = params

  const userId = headers.get('x-issac-user-id')?.trim() || ''
  const memberCode = headers.get('x-issac-member-code')?.trim() || ''
  const username = safeDecodeHeader(headers.get('x-issac-username'))
  const claimedRole = (headers.get('x-issac-role')?.trim() || '') as UserRole | ''
  const claimedDept = (headers.get('x-issac-dept')?.trim() || '') as DepartmentCode | ''
  const claimedCore = headers.get('x-issac-core')?.trim() === 'true'
  const claimedTitle = safeDecodeHeader(headers.get('x-issac-title'))

  const emptyResult: VerifiedSyncActorResult = {
    authenticated: false,
    actor: null,
    isBCN: false,
    isCoreTruyenThong: false,
    canProposeScore: false,
    canReviewDispute: false,
    canManageSchedule: false,
  }

  if (!userId && !memberCode && !username && !claimedRole) {
    return emptyResult
  }

  const delAccSet = new Set(
    (deletedAccountIds || []).map((v) => String(v || '').trim().toLowerCase()).filter(Boolean)
  )
  // Loại bỏ STAFF-001 khỏi blacklist thành viên để tài khoản cố định của Ban Chủ nhiệm (acc-master / user-bcn) không bị 401 nhầm
  const delMemSet = new Set(
    (deletedMemberCodes || [])
      .map((v) => String(v || '').trim().toLowerCase())
      .filter((v) => Boolean(v) && v !== 'staff-001')
  )

  const memberList =
    Array.isArray(members) && members.length > 0 ? members : INITIAL_MEMBERS
  const accountList =
    Array.isArray(issuedAccounts) && issuedAccounts.length > 0
      ? issuedAccounts
      : INITIAL_ISSUED_ACCOUNTS

  const cleanUserIdLower = userId.toLowerCase()
  const cleanMemberCodeLower = memberCode.toLowerCase()
  const cleanUsernameLower = username.toLowerCase()
  const reqPwVer = Number(headers.get('x-issac-pw-ver') || 0)

  const buildActorFromIssued = (acc: IssuedAccount): VerifiedSyncActorResult => {
    const matchedRoster = !isSharedStaffPlaceholder(acc.studentId)
      ? memberList.find(
          (m) =>
            acc.studentId &&
            (m.member_code === acc.studentId || m.student_id === acc.studentId)
        )
      : undefined
    const actor: AuthUser = {
      id: acc.id,
      name: acc.fullName,
      role: acc.role,
      roleTitle: acc.roleTitle,
      departmentCode: acc.departmentCode,
      departmentName:
        DEPT_NAME_BY_CODE[acc.departmentCode] || 'CLB iSSAC',
      memberCode:
        (!isSharedStaffPlaceholder(acc.studentId) && acc.studentId) ||
        (!isSharedStaffPlaceholder(memberCode) && memberCode) ||
        acc.studentId ||
        undefined,
      isCore:
        acc.role === 'bcn' ||
        acc.role === 'admin' ||
        acc.role === 'hr' ||
        acc.role === 'dept_head' ||
        Boolean(matchedRoster?.is_core),
      avatarBg: 'bg-blue-600',
    }
    return buildActorCapabilities(actor, memberList)
  }

  // 1a. Ưu tiên khớp CHÍNH XÁC theo userId với tài khoản đang hoạt động trong DB trước mọi blacklist gián tiếp
  const matchedIssuedById = userId
    ? accountList.find((acc) => acc && acc.id === userId)
    : undefined
  if (matchedIssuedById) {
    if (
      matchedIssuedById.status === 'suspended' ||
      isAccountDeletedBySet(matchedIssuedById, delAccSet) ||
      (matchedIssuedById.passwordUpdatedAt &&
        matchedIssuedById.passwordUpdatedAt > 0 &&
        reqPwVer < matchedIssuedById.passwordUpdatedAt) ||
      (!matchedIssuedById.isFixed &&
        matchedIssuedById.studentId &&
        !isSharedStaffPlaceholder(matchedIssuedById.studentId) &&
        delMemSet.has(matchedIssuedById.studentId.trim().toLowerCase()))
    ) {
      return {
        ...emptyResult,
        revoked: true,
        error:
          matchedIssuedById.passwordUpdatedAt &&
          matchedIssuedById.passwordUpdatedAt > 0 &&
          reqPwVer < matchedIssuedById.passwordUpdatedAt
            ? 'Mật khẩu tài khoản đã thay đổi. Vui lòng đăng nhập lại bằng mật khẩu mới.'
            : 'Tài khoản đã bị tạm khóa hoặc xóa bởi Ban Chủ nhiệm.',
      }
    }
    return buildActorFromIssued(matchedIssuedById)
  }

  // 1b. Kiểm tra blacklist tài khoản / thành viên thực tế bị BCN xóa (trừ placeholder STAFF-001)
  if (
    (!isSharedStaffPlaceholder(cleanMemberCodeLower) &&
      cleanMemberCodeLower &&
      delMemSet.has(cleanMemberCodeLower)) ||
    (cleanUserIdLower &&
      !(cleanUserIdLower === 'user-dept-head' && cleanMemberCodeLower === '24310069') &&
      delAccSet.has(cleanUserIdLower))
  ) {
    return {
      ...emptyResult,
      revoked: true,
      error: 'Tài khoản hoặc thành viên này đã bị Ban Chủ nhiệm xóa/thu hồi quyền truy cập.',
    }
  }

  // 1c. Khớp theo studentId / email / họ tên trong tài khoản được cấp
  const matchedIssued = accountList.find((acc) => {
    if (!acc) return false
    if (
      memberCode &&
      acc.studentId &&
      !isSharedStaffPlaceholder(acc.studentId) &&
      !isSharedStaffPlaceholder(memberCode) &&
      acc.studentId.trim().toLowerCase() === cleanMemberCodeLower
    ) {
      return true
    }
    if (
      cleanUsernameLower &&
      (acc.email?.trim().toLowerCase() === cleanUsernameLower ||
        acc.fullName?.trim().toLowerCase() === cleanUsernameLower)
    ) {
      return true
    }
    return false
  })

  if (matchedIssued) {
    if (
      matchedIssued.status === 'suspended' ||
      isAccountDeletedBySet(matchedIssued, delAccSet) ||
      (matchedIssued.passwordUpdatedAt &&
        matchedIssued.passwordUpdatedAt > 0 &&
        reqPwVer < matchedIssued.passwordUpdatedAt) ||
      (!matchedIssued.isFixed &&
        matchedIssued.studentId &&
        !isSharedStaffPlaceholder(matchedIssued.studentId) &&
        delMemSet.has(matchedIssued.studentId.trim().toLowerCase()))
    ) {
      return {
        ...emptyResult,
        revoked: true,
        error:
          matchedIssued.passwordUpdatedAt &&
          matchedIssued.passwordUpdatedAt > 0 &&
          reqPwVer < matchedIssued.passwordUpdatedAt
            ? 'Mật khẩu tài khoản đã thay đổi. Vui lòng đăng nhập lại bằng mật khẩu mới.'
            : 'Tài khoản đã bị tạm khóa hoặc xóa bởi Ban Chủ nhiệm.',
      }
    }
    return buildActorFromIssued(matchedIssued)
  }

  // 2. Khớp theo Preset User (nếu chưa bị xóa)
  const matchedPreset = KNOWN_PRESET_ACTORS.find(
    (p) =>
      (userId && p.id === userId) ||
      (memberCode &&
        p.memberCode &&
        !isSharedStaffPlaceholder(memberCode) &&
        !isSharedStaffPlaceholder(p.memberCode) &&
        p.memberCode.toLowerCase() === cleanMemberCodeLower)
  )
  if (matchedPreset) {
    const presetDeleted =
      delAccSet.has(matchedPreset.id.toLowerCase()) ||
      (matchedPreset.memberCode &&
        !isSharedStaffPlaceholder(matchedPreset.memberCode) &&
        delMemSet.has(matchedPreset.memberCode.toLowerCase()))
    if (presetDeleted) {
      return {
        ...emptyResult,
        revoked: true,
        error: 'Tài khoản hệ thống đã bị vô hiệu hóa.',
      }
    }
    return buildActorCapabilities(matchedPreset, memberList)
  }

  // 3. Khớp theo hồ sơ Thành viên DB (`memberCode` hoặc `member-${code}`)
  const derivedCodeFromUserId = userId.startsWith('member-') ? userId.slice(7) : ''
  const lookupCode = !isSharedStaffPlaceholder(cleanMemberCodeLower)
    ? (cleanMemberCodeLower || derivedCodeFromUserId.toLowerCase())
    : derivedCodeFromUserId.toLowerCase()
  const matchedMember = memberList.find(
    (m) =>
      (lookupCode &&
        !isSharedStaffPlaceholder(lookupCode) &&
        (m.member_code?.toLowerCase() === lookupCode ||
          m.student_id?.toLowerCase() === lookupCode)) ||
      (cleanUsernameLower &&
        m.full_name?.trim().toLowerCase() === cleanUsernameLower)
  )
  if (matchedMember) {
    if (
      !isSharedStaffPlaceholder(matchedMember.member_code) &&
      delMemSet.has(matchedMember.member_code.toLowerCase())
    ) {
      return {
        ...emptyResult,
        revoked: true,
        error: 'Thành viên này đã bị xóa khỏi danh sách CLB.',
      }
    }
    const roleInfo = deriveRoleFromRosterMember(matchedMember)
    const actor: AuthUser = {
      id: userId || `member-${matchedMember.member_code}`,
      name: matchedMember.full_name,
      role: roleInfo.role,
      roleTitle: roleInfo.roleTitle,
      departmentCode: matchedMember.department_code,
      departmentName: matchedMember.department_name,
      memberCode: matchedMember.member_code,
      isCore: roleInfo.isCore,
      avatarBg: 'bg-blue-600',
    }
    return buildActorCapabilities(actor, memberList)
  }

  // Không khớp với bất kỳ hồ sơ hợp lệ nào — từ chối nếu gửi claim bcn/admin không có danh tính
  if (claimedRole && !userId && !memberCode) {
    return emptyResult
  }

  // Trường hợp user vừa đăng nhập nhưng danh sách custom chưa sync xong (chỉ khi không có BCN/admin escalation giả mạo)
  if (userId && claimedRole === 'member') {
    const fallbackMember: AuthUser = {
      id: userId,
      name: username || userId,
      role: 'member',
      roleTitle: claimedTitle || 'Thành viên CLB iSSAC',
      departmentCode: claimedDept || 'B01',
      departmentName: DEPT_NAME_BY_CODE[claimedDept || 'B01'] || 'CLB iSSAC',
      memberCode: memberCode || undefined,
      isCore: claimedCore,
      avatarBg: 'bg-blue-600',
    }
    return buildActorCapabilities(fallbackMember, memberList)
  }

  return emptyResult
}

function buildActorCapabilities(
  actor: AuthUser,
  members: RosterMember[]
): VerifiedSyncActorResult {
  const isBCN = isUserBCN(actor)
  const isCoreTruyenThong = isUserCoreTruyenThong(actor, members)
  const canProposeScore = canUserAddOrProposeScore(actor)
  const canReviewDispute = isBCN || isUserBanNhanSu(actor)
  const canManageSchedule =
    isBCN || isUserCoreTeam(actor, members) || actor.role === 'hr' || actor.role === 'dept_head'
  return {
    authenticated: true,
    actor,
    isBCN,
    isCoreTruyenThong,
    canProposeScore,
    canReviewDispute,
    canManageSchedule,
  }
}

const BCN_ONLY_SYNC_ACTIONS = new Set([
  'approve_proposal',
  'reject_proposal',
  'update_proposal',
  'delete_proposal',
  'resolve_dispute',
  'finalize',
  'create_period',
  'update_period',
  'delete_period',
  'toggle_lock_period',
  'reset_period_scores',
  'switch_period',
  'lock_period',
  'unlock_period',
  'delete_member',
  'add_member',
  'update_members',
  'save_members',
  'create_account',
  'update_account',
  'delete_account',
  'save_survey_event',
  'update_survey_event',
  'update_survey_event_status',
  'delete_survey_event',
  'save_survey_custom_questions',
  'approve_media_plan',
  'request_media_revision',
  'unapprove_media_plan',
])

const MEDIA_PLAN_SUBMIT_ACTIONS = new Set([
  'submit_media_plan',
  'update_media_plan',
  'delete_media_plan',
])

const SCHEDULE_MANAGE_ACTIONS = new Set([
  'create_event',
  'update_event',
  'delete_event',
  'update_event_attendees',
  'delete_activity',
])

export function checkSyncActionPermission(params: {
  action?: string
  body: Record<string, any>
  verified: VerifiedSyncActorResult
}): { allowed: boolean; status?: number; error?: string } {
  const { action, body, verified } = params
  const act = String(action || '').trim()

  if (verified.revoked) {
    return {
      allowed: false,
      status: 401,
      error: verified.error || 'Tài khoản đã bị vô hiệu hóa.',
    }
  }

  // Nếu hành động rõ ràng là BCN-only
  if (BCN_ONLY_SYNC_ACTIONS.has(act)) {
    if (!verified.authenticated) {
      return {
        allowed: false,
        status: 401,
        error: 'Phiên đăng nhập không hợp lệ hoặc chưa xác thực tài khoản.',
      }
    }
    if (!verified.isBCN) {
      return {
        allowed: false,
        status: 403,
        error: `Chỉ Ban Chủ nhiệm mới có quyền thực hiện thao tác "${act}"!`,
      }
    }
    return { allowed: true }
  }

  // Tạo đề xuất điểm
  if (act === 'create_proposal') {
    if (!verified.authenticated) {
      return {
        allowed: false,
        status: 401,
        error: 'Vui lòng đăng nhập để gửi đề xuất điểm.',
      }
    }
    if (!verified.canProposeScore) {
      return {
        allowed: false,
        status: 403,
        error: 'Chỉ Ban Chủ nhiệm hoặc Ban Nhân sự mới có quyền đề xuất / ghi nhận điểm!',
      }
    }
    return { allowed: true }
  }

  // HR rà soát khiếu nại Q06
  if (act === 'review_dispute') {
    if (!verified.authenticated) {
      return {
        allowed: false,
        status: 401,
        error: 'Vui lòng đăng nhập để xử lý rà soát khiếu nại.',
      }
    }
    if (!verified.canReviewDispute) {
      return {
        allowed: false,
        status: 403,
        error: 'Chỉ Ban Chủ nhiệm hoặc Ban Nhân sự mới có quyền rà soát khiếu nại Q06!',
      }
    }
    return { allowed: true }
  }

  // Quản trị lịch hoạt động & sự kiện
  if (SCHEDULE_MANAGE_ACTIONS.has(act)) {
    if (!verified.authenticated) {
      return {
        allowed: false,
        status: 401,
        error: 'Vui lòng đăng nhập để quản lý sự kiện / lịch hoạt động.',
      }
    }
    if (!verified.canManageSchedule) {
      return {
        allowed: false,
        status: 403,
        error: 'Bạn không có quyền quản trị lịch hoạt động / sự kiện CLB!',
      }
    }
    return { allowed: true }
  }

  // Các payload tổng hợp không gắn action hẹp nhưng chứa dữ liệu nhạy cảm
  const touchesSensitiveAdminFields =
    body.accounts !== undefined ||
    body.account !== undefined ||
    body.deletedAccountIds !== undefined ||
    (Array.isArray(body.unblockAccountIdentities) && body.unblockAccountIdentities.length > 0) ||
    body.deletedMemberCodes !== undefined ||
    body.member !== undefined ||
    body.members !== undefined ||
    body.periods !== undefined ||
    body.deletedPeriodIds !== undefined ||
    body.activePeriodId !== undefined ||
    body.customRules !== undefined ||
    body.deletedProposalIds !== undefined ||
    body.customPeriodScores !== undefined ||
    body.surveyEvent !== undefined ||
    body.surveyEvents !== undefined ||
    body.deletedSurveyEventIds !== undefined ||
    body.surveyCustomQuestions !== undefined

  if (touchesSensitiveAdminFields) {
    if (!verified.authenticated) {
      return {
        allowed: false,
        status: 401,
        error: 'Phiên đăng nhập chưa được xác thực để cập nhật dữ liệu hệ thống.',
      }
    }
    if (!verified.isBCN) {
      return {
        allowed: false,
        status: 403,
        error: 'Chỉ Ban Chủ nhiệm mới có quyền cập nhật dữ liệu thành viên, chu kỳ, tài khoản hoặc bảng điểm!',
      }
    }
  }

  // Nếu gửi `proposals` mà không phải action `create_proposal` thì cũng chỉ BCN được phép
  if (body.proposals !== undefined && act !== 'create_proposal') {
    if (!verified.authenticated) {
      return { allowed: false, status: 401, error: 'Chưa xác thực tài khoản.' }
    }
    if (!verified.isBCN) {
      return {
        allowed: false,
        status: 403,
        error: 'Chỉ Ban Chủ nhiệm mới có quyền ghi trực tiếp danh sách đề xuất điểm!',
      }
    }
  }

  if (act === 'save_survey_feedback' || body.surveyFeedback !== undefined || body.surveyFeedbacks !== undefined) {
    if (!verified.authenticated) {
      return {
        allowed: false,
        status: 401,
        error: 'Vui lòng đăng nhập để gửi phiếu khảo sát Core Team.',
      }
    }
    if (!verified.isBCN && !verified.canManageSchedule) {
      return {
        allowed: false,
        status: 403,
        error: 'Chỉ thành viên Core Team hoặc Ban Chủ nhiệm mới có quyền gửi khảo sát Core Team!',
      }
    }
  }

  // Duyệt kế hoạch / ấn phẩm Truyền thông: CHỈ Core Truyền thông gửi/sửa/xóa, CHỈ BCN duyệt
  if (MEDIA_PLAN_SUBMIT_ACTIONS.has(act)) {
    if (!verified.authenticated) {
      return {
        allowed: false,
        status: 401,
        error: 'Vui lòng đăng nhập để gửi hoặc chỉnh sửa ấn phẩm truyền thông.',
      }
    }
    if (!verified.isCoreTruyenThong) {
      return {
        allowed: false,
        status: 403,
        error: 'Chỉ thành viên Core Ban Truyền thông mới có quyền gửi, sửa hoặc xóa ấn phẩm cần duyệt!',
      }
    }
    return { allowed: true }
  }

  if (act === 'mark_media_notification_read') {
    if (!verified.authenticated) {
      return {
        allowed: false,
        status: 401,
        error: 'Vui lòng đăng nhập để xác nhận thông báo duyệt ấn phẩm.',
      }
    }
    if (!verified.isCoreTruyenThong && !verified.isBCN) {
      return {
        allowed: false,
        status: 403,
        error: 'Bạn không có quyền truy cập thông báo duyệt ấn phẩm truyền thông!',
      }
    }
    return { allowed: true }
  }

  const touchesMediaPlanFields =
    body.mediaPlan !== undefined ||
    body.mediaPlans !== undefined ||
    body.deletedMediaPlanIds !== undefined ||
    body.mediaNotifications !== undefined

  if (touchesMediaPlanFields) {
    if (!verified.authenticated) {
      return {
        allowed: false,
        status: 401,
        error: 'Phiên đăng nhập chưa được xác thực để đồng bộ ấn phẩm truyền thông.',
      }
    }
    return {
      allowed: false,
      status: 403,
      error: 'Thao tác ấn phẩm truyền thông không hợp lệ hoặc không đúng phân quyền!',
    }
  }

  return { allowed: true }
}

/**
 * Đọc batch bảng `settings` kèm cột `updated_at` để phục vụ Compare-And-Swap (CAS).
 */
export async function loadSettingsBatchWithVersions(
  supabase: any,
  keys: string[],
  rawTextKeys: Set<string>
): Promise<Record<string, SettingRowVersion> | null> {
  if (!keys || keys.length === 0) return {}
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('key, value, updated_at')
      .in('key', keys)
    if (error || !Array.isArray(data)) return null

    const map: Record<string, SettingRowVersion> = {}
    for (const k of keys) {
      map[k] = {
        key: k,
        exists: false,
        rawValue: null,
        parsedValue: null,
        updatedAt: null,
      }
    }

    for (const row of data) {
      if (!row?.key) continue
      let parsed: any = null
      if (rawTextKeys.has(row.key)) {
        parsed = row.value ?? null
      } else if (typeof row.value === 'string' && row.value) {
        try {
          parsed = JSON.parse(row.value)
        } catch {
          parsed = null
        }
      }
      map[row.key] = {
        key: row.key,
        exists: true,
        rawValue: row.value ?? null,
        parsedValue: parsed,
        updatedAt: row.updated_at ? String(row.updated_at) : null,
      }
    }
    return map
  } catch {
    return null
  }
}

export interface CasConflictInfo {
  status: number
  error: string
  data?: any
}

export interface CasUpdateResult<T = any> {
  ok: boolean
  skipped?: boolean
  value?: T
  updatedAt?: string | null
  error?: string
  conflict?: CasConflictInfo
  latestValue?: T | null
}

/**
 * Cập nhật atomic Compare-And-Swap (CAS) trên bảng `settings` sử dụng điều kiện `eq('updated_at', expectedUpdatedAt)`.
 * Nếu bị request đồng thời khác ghi đè trước đó, tự động reload bản mới nhất từ DB và re-apply hàm `transform` (tối đa 5 lần).
 */
export async function updateSettingWithCAS<T = any>(params: {
  supabase: any
  key: string
  description: string
  isRawText?: boolean
  initialRow?: SettingRowVersion<T> | null
  maxRetries?: number
  transform: (currentValue: T | null) => {
    skip?: boolean
    conflict?: CasConflictInfo
    nextValue?: T
  }
}): Promise<CasUpdateResult<T>> {
  const {
    supabase,
    key,
    description,
    isRawText = false,
    initialRow,
    maxRetries = 5,
    transform,
  } = params

  let currentRow: SettingRowVersion<T> | null = initialRow || null

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    if (!currentRow || attempt > 0) {
      const { data, error } = await supabase
        .from('settings')
        .select('key, value, updated_at')
        .eq('key', key)
        .maybeSingle()

      if (error) {
        return { ok: false, error: error.message }
      }

      if (data) {
        let parsed: any = null
        if (isRawText) {
          parsed = data.value ?? null
        } else if (typeof data.value === 'string' && data.value) {
          try {
            parsed = JSON.parse(data.value)
          } catch {
            parsed = null
          }
        }
        currentRow = {
          key,
          exists: true,
          rawValue: data.value ?? null,
          parsedValue: parsed,
          updatedAt: data.updated_at ? String(data.updated_at) : null,
        }
      } else {
        currentRow = {
          key,
          exists: false,
          rawValue: null,
          parsedValue: null,
          updatedAt: null,
        }
      }
    }

    const outcome = transform(currentRow.parsedValue)
    if (outcome.conflict) {
      return {
        ok: false,
        conflict: outcome.conflict,
        latestValue: currentRow.parsedValue,
      }
    }
    if (outcome.skip) {
      return {
        ok: true,
        skipped: true,
        value: currentRow.parsedValue as T,
        updatedAt: currentRow.updatedAt,
      }
    }

    const rawNext = isRawText
      ? String(outcome.nextValue ?? '')
      : JSON.stringify(outcome.nextValue)

    const prevMs = currentRow.updatedAt ? Date.parse(currentRow.updatedAt) : 0
    const nextIso = new Date(
      Math.max(Date.now(), Number.isFinite(prevMs) ? prevMs + 1 : 0)
    ).toISOString()

    if (currentRow.exists && currentRow.updatedAt) {
      const { data: updatedRows, error: updateErr } = await supabase
        .from('settings')
        .update({
          value: rawNext,
          description,
          updated_at: nextIso,
        })
        .eq('key', key)
        .eq('updated_at', currentRow.updatedAt)
        .select('key, updated_at')

      if (updateErr) {
        return { ok: false, error: updateErr.message }
      }
      if (Array.isArray(updatedRows) && updatedRows.length > 0) {
        return {
          ok: true,
          value: outcome.nextValue,
          updatedAt: updatedRows[0]?.updated_at || nextIso,
        }
      }
      // CAS conflict — reload latest row and retry
      currentRow = null
      continue
    }

    if (currentRow.exists && !currentRow.updatedAt) {
      const { data: updatedRows, error: updateErr } = await supabase
        .from('settings')
        .update({
          value: rawNext,
          description,
          updated_at: nextIso,
        })
        .eq('key', key)
        .select('key, updated_at')

      if (updateErr) {
        return { ok: false, error: updateErr.message }
      }
      return {
        ok: true,
        value: outcome.nextValue,
        updatedAt: updatedRows?.[0]?.updated_at || nextIso,
      }
    }

    // Row does not exist yet — atomic insert
    const { data: insertedRows, error: insertErr } = await supabase
      .from('settings')
      .insert({
        key,
        value: rawNext,
        description,
        updated_at: nextIso,
      })
      .select('key, updated_at')

    if (!insertErr) {
      return {
        ok: true,
        value: outcome.nextValue,
        updatedAt: insertedRows?.[0]?.updated_at || nextIso,
      }
    }

    // Concurrent insert race — reload via CAS loop
    if (
      insertErr.code === '23505' ||
      /duplicate|unique/i.test(String(insertErr.message || ''))
    ) {
      currentRow = null
      continue
    }
    return { ok: false, error: insertErr.message }
  }

  return {
    ok: false,
    conflict: {
      status: 409,
      error: `Xung đột ghi đồng thời quá nhiều lần trên "${key}". Vui lòng thử lại.`,
    },
  }
}

/**
 * Chuẩn hóa đề xuất điểm bằng Server Timestamp thống nhất (bỏ qua đồng hồ lệch trên thiết bị client).
 */
export function buildServerProposalEntry(params: {
  incoming: any
  existing?: any
  serverNowMs: number
  actor?: AuthUser | null
  isBCN: boolean
}): any {
  const { incoming, existing, serverNowMs, actor, isBCN } = params
  const formattedServerTime = formatVietnamDateTime(new Date(serverNowMs))

  if (!existing) {
    const requestedStatus = incoming?.status
    const safeStatus =
      isBCN && (requestedStatus === 'approved' || requestedStatus === 'rejected')
        ? requestedStatus
        : 'pending_bcn'

    return {
      ...incoming,
      status: safeStatus,
      proposedBy: incoming?.proposedBy || actor?.name || 'Ban Nhân sự',
      proposedByRole: incoming?.proposedByRole || actor?.role || 'hr',
      createdAt: formattedServerTime,
      updatedAt: serverNowMs,
      ...(safeStatus === 'approved' || safeStatus === 'rejected'
        ? {
            reviewedAt: formattedServerTime,
            reviewedBy: actor?.name || 'Ban Chủ nhiệm',
          }
        : {}),
    }
  }

  const merged = {
    ...existing,
    ...incoming,
    createdAt: existing.createdAt || formattedServerTime,
    updatedAt: serverNowMs,
  }
  return merged
}

/**
 * Tính toán lại tổng điểm theo chu kỳ trực tiếp từ danh sách proposals đã duyệt trong DB.
 */
export function computeAuthoritativePeriodScoresMap(
  proposalsList: any[] | null | undefined,
  existingScores: Record<string, any> | null | undefined,
  deletedPeriodIds?: string[] | null,
  touchedPeriodIds?: string[] | null
): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {}
  const delPeriodSet = new Set(deletedPeriodIds || [])

  if (existingScores && typeof existingScores === 'object') {
    for (const [pid, map] of Object.entries(existingScores)) {
      if (!delPeriodSet.has(pid) && map && typeof map === 'object') {
        result[pid] = { ...(map as Record<string, number>) }
      }
    }
  }

  // Reset and recompute every period represented in authoritative proposals or explicitly touched
  const recomputedByPeriod: Record<string, Record<string, number>> = {}
  if (Array.isArray(touchedPeriodIds)) {
    for (const pid of touchedPeriodIds) {
      if (pid && !delPeriodSet.has(pid) && !recomputedByPeriod[pid]) {
        recomputedByPeriod[pid] = {}
      }
    }
  }
  if (Array.isArray(proposalsList)) {
    for (const p of proposalsList) {
      const pPid = p?.periodId || 'month-2026-10'
      if (delPeriodSet.has(pPid)) continue
      if (!recomputedByPeriod[pPid]) {
        recomputedByPeriod[pPid] = {}
      }
      if (p?.status === 'approved' && p?.memberCode && p.memberCode !== 'ALL-CLUB') {
        recomputedByPeriod[pPid][p.memberCode] =
          (recomputedByPeriod[pPid][p.memberCode] || 0) + Number(p.points || 0)
      }
    }
  }

  for (const [pid, scoresMap] of Object.entries(recomputedByPeriod)) {
    result[pid] = scoresMap
  }

  return result
}

export function normalizeIncomingTimestamp(ts: unknown, fallbackNowMs: number): number {
  const parsed = parseFlexibleTimestampMs(ts)
  return parsed > 0 ? parsed : fallbackNowMs
}
