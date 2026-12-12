import type { UserRole, DepartmentCode } from '@/types/database'
import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'
import { INITIAL_ISSUED_ACCOUNTS, type IssuedAccount } from './accountData'
import {
  findIssuedAccountForLogin,
  healDeletedAccountIds,
  isAccountDeletedBySet,
  isThangEntity,
  isThuyNguyenEntity,
  normalizeAccountIdentity,
} from './accountSync'

export interface AuthUser {
  id: string
  name: string
  role: UserRole
  roleTitle: string
  departmentCode?: DepartmentCode
  departmentName?: string
  memberCode?: string
  isCore: boolean
  avatarBg: string
  avatarUrl?: string
  passwordVersion?: number
}

export const PRESET_USERS: AuthUser[] = [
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

/**
 * Hàm phân định quyền và vai trò chuẩn hóa cho từng thành viên CLB iSSAC
 * Đảm bảo đồng bộ tuyệt đối trên mọi thiết bị (Mobile, Tablet, Desktop)
 */
export function getRoleForMember(m: RosterMember): { role: UserRole; isCore: boolean; roleTitle: string } {
  if (m.department_slug === 'bcn' || m.position.includes('Chủ nhiệm')) {
    return {
      role: 'bcn',
      isCore: true,
      roleTitle: `${m.position} - ${m.department_name}`,
    }
  }

  if (m.department_slug === 'nhan-su') {
    if (m.position.includes('Trưởng') || m.position.includes('Phó')) {
      return {
        role: 'hr',
        isCore: true,
        roleTitle: `${m.position} - ${m.department_name} (HR)`,
      }
    }
    return {
      role: 'member',
      isCore: Boolean(m.is_core),
      roleTitle: `${m.position} - ${m.department_name}`,
    }
  }

  if (m.position.includes('Trưởng') || m.position.includes('Phó') || m.position.includes('Cố vấn')) {
    return {
      role: 'dept_head',
      isCore: true,
      roleTitle: `${m.position} - ${m.department_name}`,
    }
  }

  return {
    role: 'member',
    isCore: Boolean(m.is_core),
    roleTitle: `${m.position} - ${m.department_name}`,
  }
}

// Danh sách các định danh tài khoản đã bị Ban Chủ nhiệm xóa trên Cloud / Hệ thống
export const DEFAULT_DELETED_ACCOUNT_IDS: string[] = [
  'acc-thang',
  '24310088',
  'tdthang@vnuis.edu.vn',
  'user-dept-head',
  'Trần Đức Thắng',
]

/**
 * Thu thập tất cả các định danh liên quan (ID, MSSV, Email, Họ tên, Mã thành viên)
 * của một người dùng dựa trên bất kỳ định danh nào truyền vào.
 */
export function resolveAllAssociatedIdentities(
  rawId: string,
  extraAccounts?: IssuedAccount[]
): string[] {
  if (!rawId) return []
  const clean = rawId.trim().toLowerCase()
  const results = new Set<string>()
  results.add(rawId.trim())
  results.add(clean)

  if (
    clean === 'acc-thang' ||
    clean === '24310088' ||
    clean === 'tdthang@vnuis.edu.vn' ||
    clean === 'trần đức thắng' ||
    clean === 'tran duc thang' ||
    clean === 'user-dept-head'
  ) {
    results.add('acc-thang')
    results.add('24310088')
    results.add('tdthang@vnuis.edu.vn')
    results.add('trần đức thắng')
    results.add('user-dept-head')
    return Array.from(results)
  }

  const allAccs = [...INITIAL_ISSUED_ACCOUNTS, ...(extraAccounts || [])]
  for (const acc of allAccs) {
    const match =
      acc.id.toLowerCase() === clean ||
      (acc.studentId && acc.studentId.toLowerCase() === clean) ||
      acc.email.toLowerCase() === clean ||
      acc.fullName.toLowerCase() === clean
    if (match) {
      results.add(acc.id)
      if (acc.studentId) results.add(acc.studentId)
      if (acc.email) results.add(acc.email.toLowerCase())
      if (acc.fullName) results.add(acc.fullName.toLowerCase())
    }
  }

  for (const m of INITIAL_MEMBERS) {
    const match =
      m.member_code.toLowerCase() === clean ||
      (m.student_id && m.student_id.toLowerCase() === clean) ||
      m.email.toLowerCase() === clean ||
      m.full_name.toLowerCase() === clean
    if (match) {
      results.add(m.member_code)
      if (m.student_id) results.add(m.student_id)
      if (m.email) results.add(m.email.toLowerCase())
      if (m.full_name) results.add(m.full_name.toLowerCase())
    }
  }

  for (const p of PRESET_USERS) {
    const matchById = p.id.toLowerCase() === clean && p.id.toLowerCase() !== 'user-dept-head'
    const match =
      matchById ||
      (p.memberCode && p.memberCode.toLowerCase() === clean) ||
      p.name.toLowerCase() === clean
    if (match) {
      results.add(p.id)
      if (p.memberCode) results.add(p.memberCode)
      if (p.name) results.add(p.name.toLowerCase())
    }
  }

  return Array.from(results)
}

const STATIC_MEMBER_BASELINE_MS = Date.parse('2026-11-01T00:00:00.000Z')

export function resolveAuthUserSession(params: {
  issued?: IssuedAccount
  member?: RosterMember
  preset?: AuthUser
}): AuthUser {
  const { issued, member, preset } = params
  let finalRole: UserRole = 'member'
  let finalRoleTitle = ''
  let isCore = false
  let resolvedDeptCode: DepartmentCode | undefined
  let resolvedDeptName: string | undefined

  const issuedUpdatedMs = Number(issued?.updatedAt || 0)
  const memberUpdatedMs = member?.updated_at ? Date.parse(member.updated_at) : 0
  const memberProfileIsNewer = Boolean(
    member &&
      issued &&
      !issued.isFixed &&
      Number.isFinite(memberUpdatedMs) &&
      memberUpdatedMs > STATIC_MEMBER_BASELINE_MS &&
      memberUpdatedMs > issuedUpdatedMs
  )

  if (issued && (!member || !issued.isFixed) && !memberProfileIsNewer) {
    finalRole = issued.role
    finalRoleTitle = issued.roleTitle
    resolvedDeptCode = issued.departmentCode
    resolvedDeptName = issued.departmentName
    isCore = issued.role === 'bcn' || issued.role === 'admin' || issued.role === 'hr' || issued.role === 'dept_head'
    if (
      (issued.departmentCode === 'B03' || issued.departmentSlug === 'nhan-su') &&
      issued.role !== 'bcn' &&
      issued.role !== 'admin' &&
      (issued.roleTitle.includes('Trưởng') || issued.roleTitle.includes('Phó'))
    ) {
      finalRole = 'hr'
      isCore = true
    } else if (
      (issued.departmentCode === 'B04' || issued.departmentSlug === 'bcn') &&
      issued.role !== 'member'
    ) {
      finalRole = 'bcn'
      isCore = true
    } else if (issued.role === 'member' && member?.is_core) {
      isCore = true
    }
  } else if (member) {
    const derived = getRoleForMember(member)
    finalRole = derived.role
    isCore = derived.isCore
    finalRoleTitle = derived.roleTitle
    resolvedDeptCode = member.department_code
    resolvedDeptName = member.department_name
  } else if (preset) {
    finalRole = preset.role
    finalRoleTitle = preset.roleTitle
    isCore = preset.isCore
    resolvedDeptCode = preset.departmentCode
    resolvedDeptName = preset.departmentName
  }

  const cleanIssuedStudentId =
    issued?.studentId && issued.studentId.toUpperCase() !== 'STAFF-001' ? issued.studentId : undefined

  const passwordVersion = issued ? Number(issued.passwordUpdatedAt || 0) : preset?.passwordVersion

  return {
    id: issued?.id || member?.member_code || preset?.id || `user-${Date.now()}`,
    name:
      memberProfileIsNewer && member?.full_name
        ? member.full_name
        : issued?.fullName || member?.full_name || preset?.name || 'Thành viên iSSAC',
    role: finalRole,
    roleTitle:
      finalRoleTitle ||
      issued?.roleTitle ||
      `${member?.position || 'Thành viên'} - ${member?.department_name || 'CLB iSSAC'}`,
    departmentCode: resolvedDeptCode || issued?.departmentCode || member?.department_code || preset?.departmentCode,
    departmentName: resolvedDeptName || issued?.departmentName || member?.department_name || preset?.departmentName,
    memberCode: member?.member_code || cleanIssuedStudentId || preset?.memberCode || issued?.id || member?.student_id,
    isCore,
    avatarBg: 'bg-blue-600',
    avatarUrl: member?.avatar_url || issued?.avatarUrl || preset?.avatarUrl,
    ...(passwordVersion ? { passwordVersion } : {}),
  }
}

export function isRecordEntityDeleted(
  entity: any,
  deletedAccountIds: Set<string>,
  deletedMemberCodes: Set<string> = new Set()
): boolean {
  if (!entity) return false
  const isDeletedString = (val?: string | null): boolean => {
    if (!val) return false
    const clean = val.trim().toLowerCase()
    if (deletedMemberCodes.has(val.trim()) || deletedMemberCodes.has(clean)) return true
    for (const d of deletedAccountIds) {
      if (d && clean === d.trim().toLowerCase()) return true
    }
    return false
  }

  if (typeof entity === 'string') return isDeletedString(entity)

  const rawIdLower = normalizeAccountIdentity(entity.id)
  const isDistinctIssuedRecord = Boolean(
    rawIdLower &&
      rawIdLower !== 'acc-thang' &&
      rawIdLower !== 'user-dept-head' &&
      (entity.passwordPlain !== undefined || entity.createdAt !== undefined || rawIdLower.startsWith('acc-'))
  )

  if (!isDistinctIssuedRecord && isThangEntity(entity)) {
    return (
      isDeletedString('acc-thang') ||
      isDeletedString('24310088') ||
      isDeletedString('tdthang@vnuis.edu.vn') ||
      isDeletedString('user-dept-head') ||
      isDeletedString('trần đức thắng')
    )
  }

  const memCode = entity.memberCode || entity.member_code
  const stuId = entity.studentId || entity.student_id
  const memCodeLower = memCode ? String(memCode).toLowerCase().trim() : ''
  const stuIdLower = stuId ? String(stuId).toLowerCase().trim() : ''
  if (
    !entity.isFixed &&
    ((memCode &&
      memCodeLower !== 'staff-001' &&
      (deletedMemberCodes.has(String(memCode)) || deletedMemberCodes.has(memCodeLower))) ||
      (stuId &&
        stuIdLower !== 'staff-001' &&
        (deletedMemberCodes.has(String(stuId)) || deletedMemberCodes.has(stuIdLower))))
  ) {
    return true
  }

  const idClean = normalizeAccountIdentity(entity.id)
  const shouldCheckId = idClean && !(idClean === 'user-dept-head' && isThuyNguyenEntity(entity))
  if (shouldCheckId && isDeletedString(entity.id)) {
    return true
  }

  const isIssuedRecord = Boolean(entity.passwordPlain !== undefined || entity.createdAt !== undefined)
  if (isIssuedRecord) {
    return false
  }

  return (
    isDeletedString(entity.memberCode) ||
    isDeletedString(entity.studentId) ||
    isDeletedString(entity.member_code) ||
    isDeletedString(entity.student_id) ||
    isDeletedString(entity.email)
  )
}

export function evaluateCredentialLogin(params: {
  accountInput: string
  passwordInput?: string
  issuedAccountsList: IssuedAccount[]
  membersList: RosterMember[]
  deletedAccountIds: Iterable<string>
  deletedMemberCodes?: Iterable<string>
}): {
  success: boolean
  user?: AuthUser
  message: string
  healedDeletedAccountIds?: string[]
} {
  const {
    accountInput,
    passwordInput,
    issuedAccountsList,
    membersList,
    deletedAccountIds,
    deletedMemberCodes,
  } = params

  const clean = accountInput.trim().toLowerCase()
  if (!clean) {
    return { success: false, message: 'Vui lòng nhập Email sinh viên hoặc Mã số sinh viên (MSSV).' }
  }

  if (!passwordInput || !passwordInput.trim()) {
    return { success: false, message: 'Vui lòng nhập mật khẩu tài khoản.' }
  }
  const cleanPass = passwordInput.trim()

  const delAccSet = new Set<string>()
  for (const d of deletedAccountIds || []) {
    if (d) {
      delAccSet.add(d)
      delAccSet.add(d.toLowerCase().trim())
    }
  }
  const delMemberSet = new Set<string>()
  for (const c of deletedMemberCodes || []) {
    if (c) delMemberSet.add(normalizeAccountIdentity(c))
  }

  if (delMemberSet.has(clean)) {
    return {
      success: false,
      message: 'Tài khoản hoặc thông tin thành viên này đã bị xóa khỏi hệ thống bởi Ban Chủ nhiệm.',
    }
  }

  const rawDeletedMemberMatch = [...(membersList || []), ...INITIAL_MEMBERS].find(
    (m) =>
      m?.member_code &&
      delMemberSet.has(normalizeAccountIdentity(m.member_code)) &&
      (normalizeAccountIdentity(m.member_code) === clean ||
        normalizeAccountIdentity(m.student_id) === clean ||
        normalizeAccountIdentity(m.email) === clean ||
        normalizeAccountIdentity(m.full_name) === clean)
  )
  if (rawDeletedMemberMatch) {
    return {
      success: false,
      message: 'Tài khoản hoặc thông tin thành viên này đã bị xóa khỏi hệ thống bởi Ban Chủ nhiệm.',
    }
  }

  const activeIssued = (issuedAccountsList || []).filter(
    (a) =>
      !isAccountDeletedBySet(a, delAccSet) &&
      !(
        a.studentId &&
        a.studentId.toUpperCase() !== 'STAFF-001' &&
        delMemberSet.has(normalizeAccountIdentity(a.studentId))
      )
  )

  const hasActiveThangIssued = activeIssued.some((a) => isThangEntity(a))
  if (isThangEntity(clean) && (!hasActiveThangIssued || clean === 'acc-thang')) {
    return {
      success: false,
      message: 'Tài khoản hoặc thông tin thành viên này đã bị xóa khỏi hệ thống bởi Ban Chủ nhiệm.',
    }
  }

  const activeMemberList = (membersList || []).filter(
    (m) =>
      m?.member_code &&
      !delMemberSet.has(normalizeAccountIdentity(m.member_code)) &&
      !(m.student_id && delMemberSet.has(normalizeAccountIdentity(m.student_id))) &&
      (hasActiveThangIssued || !isThangEntity(m))
  )

  const member = activeMemberList.find(
    (m) =>
      normalizeAccountIdentity(m.member_code) === clean ||
      normalizeAccountIdentity(m.student_id) === clean ||
      normalizeAccountIdentity(m.email) === clean ||
      normalizeAccountIdentity(m.full_name) === clean
  )

  const issued = findIssuedAccountForLogin({
    activeIssued,
    cleanInput: clean,
    member,
  })

  const resolvedMember =
    member ||
    (issued?.studentId && issued.studentId.toUpperCase() !== 'STAFF-001'
      ? activeMemberList.find(
          (m) =>
            normalizeAccountIdentity(m.student_id) === normalizeAccountIdentity(issued.studentId) ||
            normalizeAccountIdentity(m.member_code) === normalizeAccountIdentity(issued.studentId)
        )
      : undefined)

  const preset = PRESET_USERS.find(
    (u) =>
      !isRecordEntityDeleted(u, delAccSet, delMemberSet) &&
      (u.id.toLowerCase() === clean ||
        u.memberCode?.toLowerCase() === clean ||
        (resolvedMember && u.memberCode?.toLowerCase() === resolvedMember.member_code.toLowerCase()) ||
        u.name.toLowerCase() === clean)
  )

  // Liên kết ngược từ Preset (ví dụ user-dept-head -> 24310069 / acc-nguyen) để không bao giờ bypass mật khẩu mới đổi bằng Preset ID
  const effectiveIssued =
    issued ||
    (preset?.memberCode && preset.memberCode.toUpperCase() !== 'STAFF-001'
      ? activeIssued.find(
          (a) =>
            !a.isFixed &&
            a.studentId &&
            normalizeAccountIdentity(a.studentId) === normalizeAccountIdentity(preset.memberCode)
        )
      : preset?.id === 'user-bcn'
      ? activeIssued.find((a) => a.id === 'acc-master')
      : undefined)

  let healedDeletedAccountIds: string[] | undefined
  if (effectiveIssued) {
    if (
      (effectiveIssued.studentId &&
        effectiveIssued.studentId.toUpperCase() !== 'STAFF-001' &&
        delMemberSet.has(normalizeAccountIdentity(effectiveIssued.studentId))) ||
      (resolvedMember && delMemberSet.has(normalizeAccountIdentity(resolvedMember.member_code)))
    ) {
      return {
        success: false,
        message: 'Tài khoản hoặc thông tin thành viên này đã bị xóa khỏi hệ thống bởi Ban Chủ nhiệm.',
      }
    }
    const staleRemoved = healDeletedAccountIds({
      rawDeletedIds: delAccSet,
      activeAccounts: [effectiveIssued],
      deletedMemberCodes: delMemberSet,
    })
    if (staleRemoved.length !== delAccSet.size) {
      healedDeletedAccountIds = staleRemoved
    }
  } else if (
    (isRecordEntityDeleted(clean, delAccSet, delMemberSet) && !(clean === 'user-dept-head' && preset)) ||
    (resolvedMember && isRecordEntityDeleted(resolvedMember, delAccSet, delMemberSet)) ||
    (preset && isRecordEntityDeleted(preset, delAccSet, delMemberSet))
  ) {
    return {
      success: false,
      message: 'Tài khoản hoặc thông tin thành viên này đã bị xóa khỏi hệ thống bởi Ban Chủ nhiệm.',
    }
  }

  if (effectiveIssued && effectiveIssued.status === 'suspended') {
    return {
      success: false,
      message: 'Tài khoản của bạn hiện đang bị tạm khóa bởi Ban Chủ nhiệm. Vui lòng liên hệ BCN.',
    }
  }

  if (!effectiveIssued && !preset && !resolvedMember) {
    return {
      success: false,
      message: 'Không tìm thấy tài khoản trong hệ thống. Vui lòng kiểm tra lại Email sinh viên hoặc MSSV của bạn.',
    }
  }

  // CHÍNH SÁCH BẢO MẬT MẬT KHẨU NGHIÊM NGẶT:
  // - Tài khoản đã được cấp (effectiveIssued) CHỈ chấp nhận duy nhất passwordPlain hiện hành!
  //   Tuyệt đối không cho đăng nhập lại bằng mật khẩu cũ (ISSAC2026@MSSV), 'issac2026', 'issac2025', '123456', MSSV hay SĐT.
  // - Chỉ thành viên thường chưa có tài khoản cán bộ riêng (!effectiveIssued) mới dùng mật khẩu thành viên mặc định.
  const validPasswords = new Set<string>()
  if (effectiveIssued) {
    const pStr = String(effectiveIssued.passwordPlain || '')
    if (pStr.trim()) {
      validPasswords.add(pStr)
      validPasswords.add(pStr.trim())
    }
  } else {
    validPasswords.add('issac2026')
    validPasswords.add('issac2025')
    if (resolvedMember?.student_id) validPasswords.add(resolvedMember.student_id)
    if (resolvedMember?.member_code) validPasswords.add(resolvedMember.member_code)
    if (resolvedMember?.phone) validPasswords.add(resolvedMember.phone)
  }

  if (!validPasswords.has(cleanPass)) {
    return {
      success: false,
      message: effectiveIssued
        ? 'Mật khẩu không chính xác. Vui lòng nhập đúng mật khẩu hiện hành của tài khoản (mật khẩu cũ/mặc định đã bị vô hiệu hóa).'
        : 'Mật khẩu không chính xác. Vui lòng kiểm tra lại mật khẩu thành viên.',
    }
  }

  const authUser = resolveAuthUserSession({ issued: effectiveIssued, member: resolvedMember, preset })
  return {
    success: true,
    user: authUser,
    message: `Đăng nhập thành công! Chào mừng ${authUser.name} (${authUser.roleTitle}).`,
    healedDeletedAccountIds,
  }
}
