// ============================================================
// iSSAC_Web - Role & Scoring Permissions Matrix
// Quy định phân quyền chuẩn xác theo Quy chế iSSAC
// ============================================================

import type { AuthUser } from './AuthContext'
import type { RosterMember } from '@/lib/clubData'

export function isUserBCN(user: AuthUser | null | undefined): boolean {
  if (!user) return false
  return (
    user.role === 'bcn' ||
    user.role === 'admin' ||
    (user.departmentCode === 'B04' && user.role !== 'member') ||
    Boolean(user.roleTitle && user.roleTitle.toLowerCase().includes('chủ nhiệm'))
  )
}

export function isUserBanNhanSu(user: AuthUser | null | undefined): boolean {
  if (!user) return false
  return (
    user.role === 'hr' ||
    user.departmentCode === 'B03' ||
    Boolean(user.roleTitle && user.roleTitle.toLowerCase().includes('nhân sự')) ||
    Boolean(user.departmentName && user.departmentName.toLowerCase().includes('nhân sự'))
  )
}

/**
 * Core Ban Nhân sự:
 * - Cán bộ Ban Nhân sự (role === 'hr', hoặc Trưởng/Phó ban Nhân sự)
 * - Hoặc thành viên Ban Nhân sự (B03) được phân định nòng cốt chính thức (is_core === true trong danh sách CLB)
 * Thành viên thường của Ban Nhân sự (is_core === false) KHÔNG thuộc Core Ban Nhân sự.
 */
export function isUserCoreBanNhanSu(
  user: AuthUser | null | undefined,
  membersList?: RosterMember[]
): boolean {
  if (!user || isUserBCN(user) || !isUserBanNhanSu(user)) return false
  if (user.role === 'hr' || user.role === 'dept_head') {
    return true
  }
  return isUserCoreTeam(user, membersList)
}

/**
 * Quyền xem Sổ cái & Quỹ CLB:
 * DUY NHẤT Ban Chủ nhiệm (BCN) và Core Ban Nhân sự được xem.
 * Các ban khác (Truyền thông, Tư vấn, kể cả Trưởng/Phó ban) và thành viên thường KHÔNG có quyền xem.
 */
export function canUserViewFinance(
  user: AuthUser | null | undefined,
  membersList?: RosterMember[]
): boolean {
  if (!user) return false
  return isUserBCN(user) || isUserCoreBanNhanSu(user, membersList)
}

/**
 * Quyền tạo sự kiện thu quỹ / chiến dịch thu quỹ:
 * DUY NHẤT Ban Chủ nhiệm và Core Ban Nhân sự được phép tạo.
 * (Core Ban Nhân sự tạo xong phải chờ Ban Chủ nhiệm duyệt cuối).
 */
export function canUserCreateFinanceCampaign(
  user: AuthUser | null | undefined,
  membersList?: RosterMember[]
): boolean {
  if (!user) return false
  return isUserBCN(user) || isUserCoreBanNhanSu(user, membersList)
}

/**
 * Quyền duyệt cuối các sự kiện / chiến dịch thu quỹ và điều chỉnh trực tiếp sổ cái:
 * DUY NHẤT Ban Chủ nhiệm (BCN).
 */
export function canUserApproveFinanceCampaign(user: AuthUser | null | undefined): boolean {
  return isUserBCN(user)
}

export function isUserBanTruyenThong(user: AuthUser | null | undefined): boolean {
  if (!user) return false
  return (
    user.departmentCode === 'B01' ||
    Boolean(user.roleTitle && user.roleTitle.toLowerCase().includes('truyền thông')) ||
    Boolean(user.departmentName && user.departmentName.toLowerCase().includes('truyền thông'))
  )
}

/**
 * Core Ban Truyền thông:
 * - Cán bộ Ban Truyền thông (role === 'dept_head', Trưởng/Phó/Cán bộ ban Truyền thông)
 * - Hoặc thành viên Ban Truyền thông (B01) được phân định nòng cốt chính thức (is_core === true trong danh sách CLB)
 * Thành viên thường của Ban Truyền thông (is_core === false) KHÔNG thuộc Core Ban Truyền thông.
 * Ban Chủ nhiệm được phân tách riêng qua `isUserBCN` để giữ cơ chế Maker-Checker công bằng.
 */
export function isUserCoreTruyenThong(
  user: AuthUser | null | undefined,
  membersList?: RosterMember[]
): boolean {
  if (!user || isUserBCN(user) || !isUserBanTruyenThong(user)) return false
  if (user.role === 'dept_head') {
    return true
  }
  return isUserCoreTeam(user, membersList)
}

/**
 * Quyền truy cập trang Duyệt kế hoạch / ấn phẩm Truyền thông:
 * DUY NHẤT Ban Chủ nhiệm (duyệt) và Core Truyền thông (gửi bài duyệt).
 * Mọi ban khác (Ban Nhân sự, Ban Tư vấn) và thành viên thường tuyệt đối không được vào hoặc thao tác.
 */
export function canUserViewMediaPlans(
  user: AuthUser | null | undefined,
  membersList?: RosterMember[]
): boolean {
  if (!user) return false
  return isUserBCN(user) || isUserCoreTruyenThong(user, membersList)
}

/**
 * Quyền gửi, sửa, xóa ấn phẩm cần duyệt:
 * DUY NHẤT Core Truyền thông.
 */
export function canUserSubmitMediaPlan(
  user: AuthUser | null | undefined,
  membersList?: RosterMember[]
): boolean {
  return isUserCoreTruyenThong(user, membersList)
}

/**
 * Quyền phê duyệt / hoàn duyệt ấn phẩm truyền thông:
 * DUY NHẤT Ban Chủ nhiệm (BCN).
 */
export function canUserApproveMediaPlan(user: AuthUser | null | undefined): boolean {
  return isUserBCN(user)
}

/**
 * Kiểm tra xem người dùng có thuộc Core Team (hoặc BCN) hay không.
 * Thành viên thường của các ban (kể cả Ban Nhân sự, Ban Truyền thông, Ban Tư vấn) KHÔNG thuộc Core Team.
 * Chỉ có:
 * 1. Ban Chủ nhiệm (BCN: role === 'bcn' hoặc admin)
 * 2. Cán bộ quản lý: Trưởng ban, Phó ban (dept_head, hr)
 * 3. Thành viên được phân định nòng cốt chính thức (is_core === true trong danh sách CLB)
 */
export function isUserCoreTeam(
  user: AuthUser | null | undefined,
  membersList?: RosterMember[]
): boolean {
  if (!user) return false

  // 1. Ban Chủ nhiệm luôn thuộc Core Team
  if (isUserBCN(user)) {
    return true
  }

  // 2. Trưởng ban / Phó ban (dept_head) hoặc Trưởng/Phó ban Nhân sự (hr)
  if (user.role === 'dept_head' || user.role === 'hr') {
    return true
  }

  // 3. Thành viên thường (role: 'member' hoặc chức danh bắt đầu bằng "Thành viên" khi không có role quản lý):
  // Chỉ thuộc Core Team nếu được phân định chính thức is_core === true trong danh sách CLB
  const isRegularMember =
    user.role === 'member' ||
    Boolean(user.roleTitle && user.roleTitle.toLowerCase().startsWith('thành viên'))

  if (isRegularMember) {
    if (membersList && membersList.length > 0) {
      const found = membersList.find(
        (m) =>
          (user.memberCode && m.member_code === user.memberCode) ||
          (user.memberCode && m.student_id === user.memberCode) ||
          (m.full_name && user.name && m.full_name.trim().toLowerCase() === user.name.trim().toLowerCase())
      )
      return Boolean(found?.is_core)
    }
    return false
  }

  // 4. Nếu chức vụ chứa Trưởng ban / Phó ban / Chủ nhiệm
  if (
    user.roleTitle &&
    (user.roleTitle.includes('Trưởng') ||
      user.roleTitle.includes('Phó') ||
      user.roleTitle.includes('Chủ nhiệm'))
  ) {
    return true
  }

  // 5. Nếu có danh sách thành viên, kiểm tra cờ is_core chính thức
  if (membersList && membersList.length > 0) {
    const found = membersList.find(
      (m) =>
        (user.memberCode && m.member_code === user.memberCode) ||
        (user.memberCode && m.student_id === user.memberCode) ||
        (m.full_name && user.name && m.full_name.trim().toLowerCase() === user.name.trim().toLowerCase())
    )
    if (found) {
      return Boolean(found.is_core)
    }
  }

  // 6. Nếu user object có cờ isCore VÀ không phải là thành viên thường (member)
  if (user.isCore && user.role !== 'member') {
    return true
  }

  return false
}

/**
 * Kiểm tra quyền hạn cấp, chỉnh sửa hoặc xóa tài khoản cán bộ
 * Quy tắc: DUY NHẤT Ban Chủ nhiệm (BCN) mới có quyền cấp / sửa / xóa tài khoản.
 */
export function canUserManageAccounts(user: AuthUser | null): boolean {
  return isUserBCN(user)
}

/**
 * Kiểm tra quyền cho điểm thành viên:
 * 1. Ban Chủ nhiệm (BCN): Có toàn quyền cho điểm trực tiếp hoặc đề xuất cho TẤT CẢ thành viên mọi ban.
 * 2. Ban Nhân sự (HR): Toàn bộ tài khoản Ban Nhân sự (Trưởng ban, Phó ban và THÀNH VIÊN BAN NHÂN SỰ)
 *    đều có quyền gửi đề xuất cho điểm cho TẤT CẢ thành viên ở MỌI BAN trong CLB (Ban Chủ nhiệm duyệt cuối).
 * 3. Ban Truyền thông (B01), Ban Tư vấn (B02) và các ban chuyên môn khác:
 *    TUYỆT ĐỐI KHÔNG CÓ QUYỀN CHO ĐIỂM HOẶC ĐỀ XUẤT ĐIỂM! CHỈ CÓ QUYỀN GỬI KHIẾU NẠI (Q06).
 */
export function canUserAddOrProposeScore(user: AuthUser | null | undefined): boolean {
  if (!user) return false

  // 1. Ban Chủ nhiệm (BCN) có toàn quyền cho điểm trực tiếp hoặc đề xuất
  // 2. Ban Nhân sự: Cả cán bộ (Trưởng/Phó) VÀ THÀNH VIÊN BAN NHÂN SỰ
  return isUserBCN(user) || isUserBanNhanSu(user)
}

export function canUserScoreMember(
  user: AuthUser | null | undefined,
  targetMember: { department_code?: string; department_slug?: string; full_name?: string } | null
): { allowed: boolean; reason?: string } {
  if (!user) {
    return {
      allowed: false,
      reason: 'Bạn cần đăng nhập tài khoản để thực hiện thao tác!',
    }
  }

  if (!targetMember) {
    return {
      allowed: false,
      reason: 'Vui lòng chọn thành viên cần cho điểm.',
    }
  }

  // 1. Ban Chủ nhiệm (BCN) có toàn quyền cho điểm tất cả thành viên mọi ban
  // 2. Ban Nhân sự (HR): Toàn bộ tài khoản Ban Nhân sự đều có quyền đề xuất cho điểm tất cả thành viên
  if (isUserBCN(user) || isUserBanNhanSu(user)) {
    return { allowed: true }
  }

  // 3. Ban Truyền thông (B01), Ban Tư vấn (B02) và các ban khác: Tuyệt đối không có quyền cho điểm
  return {
    allowed: false,
    reason:
      'Tài khoản của bạn không thuộc Ban Chủ nhiệm hoặc Ban Nhân sự nên không có quyền cho điểm! Bạn chỉ có quyền gửi khiếu nại (Q06) nếu có thắc mắc về điểm.',
  }
}

/**
 * Trả về danh sách thành viên mà người dùng hiện tại được phép cho điểm
 */
export function getAllowedScoringMembers(
  user: AuthUser | null | undefined,
  members: RosterMember[]
): RosterMember[] {
  if (!user) return []

  // 1. BCN và Ban Nhân sự (kể cả Thành viên thường Ban Nhân sự): Cho điểm tất cả mọi người ở tất cả các ban
  if (isUserBCN(user) || isUserBanNhanSu(user)) {
    return members
  }

  // 2. Ban Truyền thông, Ban Tư vấn và các vai trò khác: Không có quyền cho điểm ai
  return []
}
