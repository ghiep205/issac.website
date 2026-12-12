import type { IssuedAccount } from './accountData'

export function normalizeAccountIdentity(value?: string | null): string {
  return String(value || '').toLowerCase().trim()
}

export const THANG_DELETED_IDENTITIES = [
  'acc-thang',
  '24310088',
  'tdthang@vnuis.edu.vn',
  'trần đức thắng',
  'tran duc thang',
] as const

const THANG_IDENTITY_SET = new Set<string>(THANG_DELETED_IDENTITIES)

const THUY_NGUYEN_PROTECTED_SET = new Set<string>([
  'acc-nguyen',
  '24310069',
  'tnguyenletran@gmail.com',
  'nguyenttl@vnuis.edu.vn',
  'lê trần thuỷ nguyên',
  'lê trần thủy nguyên',
  'le tran thuy nguyen',
])

function normalizeNameFold(value?: string | null): string {
  return String(value || '')
    .toLowerCase()
    .trim()
}

export function isThuyNguyenEntity(entity: any): boolean {
  if (!entity || typeof entity !== 'object') return false
  const candidates = [
    entity.id,
    entity.memberCode,
    entity.studentId,
    entity.member_code,
    entity.student_id,
    entity.email,
    entity.fullName,
    entity.full_name,
    entity.name,
  ]
  return candidates.some((v) => {
    const clean = normalizeNameFold(v)
    return Boolean(clean && THUY_NGUYEN_PROTECTED_SET.has(clean))
  })
}

export function isThangEntity(entity: any): boolean {
  if (!entity) return false
  if (typeof entity === 'string') {
    return THANG_IDENTITY_SET.has(normalizeNameFold(entity))
  }
  const idClean = normalizeNameFold(entity.id)
  if (idClean === 'acc-thang') return true
  if (idClean === 'user-dept-head' && !isThuyNguyenEntity(entity)) {
    return true
  }
  const directCandidates = [
    entity.memberCode,
    entity.studentId,
    entity.member_code,
    entity.student_id,
    entity.email,
    entity.fullName,
    entity.full_name,
    entity.name,
  ]
  return directCandidates.some((v) => {
    const clean = normalizeNameFold(v)
    return Boolean(clean && THANG_IDENTITY_SET.has(clean))
  })
}

/**
 * Kiểm tra một bản ghi IssuedAccount (luôn có id duy nhất) có nằm trong blacklist xóa tài khoản không.
 * Lưu ý quan trọng: Nếu bản ghi có `acc.id` hợp lệ mà `acc.id` KHÔNG bị xóa và không phải Trần Đức Thắng,
 * tuyệt đối không dùng `studentId`/`email` cũ của một bản ghi trùng lặp khác để xóa nhầm tài khoản đang hoạt động.
 */
export function isAccountDeletedBySet(acc: any, delSet: Set<string>): boolean {
  if (!acc || delSet.size === 0) return false

  const lowerDel = new Set<string>()
  delSet.forEach((v) => {
    if (v) lowerDel.add(normalizeAccountIdentity(v))
  })

  const idClean = normalizeAccountIdentity(acc.id)
  if (idClean) {
    // Chỉ mở rộng alias cũ của Trần Đức Thắng đối với bản ghi ID cũ ('acc-thang' hoặc 'user-dept-head' không phải Thuỷ Nguyên).
    // Tài khoản mới cấp lại (vd: acc-1797...) có id hợp lệ riêng -> chỉ bị xóa khi chính id mới này nằm trong blacklist!
    if (idClean === 'acc-thang' || (idClean === 'user-dept-head' && !isThuyNguyenEntity(acc))) {
      return (
        lowerDel.has('acc-thang') ||
        lowerDel.has('24310088') ||
        lowerDel.has('tdthang@vnuis.edu.vn') ||
        lowerDel.has('user-dept-head') ||
        lowerDel.has('trần đức thắng')
      )
    }
    return lowerDel.has(idClean)
  }

  if (isThangEntity(acc)) {
    return (
      lowerDel.has('acc-thang') ||
      lowerDel.has('24310088') ||
      lowerDel.has('tdthang@vnuis.edu.vn') ||
      lowerDel.has('user-dept-head') ||
      lowerDel.has('trần đức thắng')
    )
  }

  const candidates = [acc.studentId, acc.memberCode, acc.email]
  return candidates.some((val) => val && lowerDel.has(normalizeAccountIdentity(val)))
}

/**
 * Tự động làm sạch các định danh (studentId/email/fullName) của những tài khoản đang hoạt động
 * hoặc nạn nhân bị nhiễm từ bug 'user-dept-head' (24310069 / Lê Trần Thuỷ Nguyên),
 * trong khi vẫn giữ nguyên ID tài khoản cụ thể đã bị xóa (vd: acc-old-123).
 */
export function healDeletedAccountIds(params: {
  rawDeletedIds: Iterable<string>
  activeAccounts: Array<Partial<IssuedAccount> & Record<string, any>>
  deletedMemberCodes?: Iterable<string>
}): string[] {
  const { rawDeletedIds, activeAccounts, deletedMemberCodes } = params
  const delMemberLower = new Set<string>()
  if (deletedMemberCodes) {
    for (const c of deletedMemberCodes) {
      const clean = normalizeAccountIdentity(c)
      if (clean) delMemberLower.add(clean)
    }
  }

  const rawList = Array.from(rawDeletedIds || []).filter(Boolean)
  const rawLower = new Set(rawList.map((v) => normalizeAccountIdentity(v)).filter(Boolean))

  // Thu thập những thuộc tính phụ (email, MSSV, họ tên) thuộc về tài khoản ĐANG HOẠT ĐỘNG
  const activeIdentityLower = new Set<string>()
  for (const acc of activeAccounts || []) {
    if (!acc) continue
    const idClean = normalizeAccountIdentity(acc.id)
    // Tài khoản legacy đã thu hồi ('acc-thang', 'user-dept-head' không phải Thuỷ Nguyên) không tự mở khóa
    if (idClean === 'acc-thang' || (idClean === 'user-dept-head' && !isThuyNguyenEntity(acc))) continue
    // Nếu chính ID của tài khoản này bị xóa -> không gỡ
    if (idClean && rawLower.has(idClean)) continue

    const stuClean = normalizeAccountIdentity(acc.studentId)
    if (stuClean && stuClean !== 'staff-001' && delMemberLower.has(stuClean)) continue

    if (acc.email) activeIdentityLower.add(normalizeAccountIdentity(acc.email))
    if (stuClean && stuClean !== 'staff-001') activeIdentityLower.add(stuClean)
    if (acc.fullName) activeIdentityLower.add(normalizeAccountIdentity(acc.fullName))
  }

  // Bảo vệ Lê Trần Thuỷ Nguyên khỏi bug nhiễm chéo của 'user-dept-head'
  // trừ phi chính 'acc-nguyen' bị xóa hoặc '24310069' nằm trong deletedMemberCodes
  const shouldProtectThuyNguyen = !rawLower.has('acc-nguyen') && !delMemberLower.has('24310069')

  const result: string[] = []
  const seen = new Set<string>()
  for (const raw of rawList) {
    const clean = normalizeAccountIdentity(raw)
    if (!clean || seen.has(clean)) continue
    if (activeIdentityLower.has(clean)) continue
    if (shouldProtectThuyNguyen && THUY_NGUYEN_PROTECTED_SET.has(clean) && clean !== 'acc-nguyen') {
      continue
    }
    seen.add(clean)
    result.push(raw)
  }
  return result
}

export function reconcileAccountsAndTombstones<T extends Partial<IssuedAccount> & Record<string, any>>(params: {
  rawAccounts: T[] | null | undefined
  defaultAccounts: T[]
  rawDeletedAccountIds: Iterable<string>
  rawDeletedMemberCodes?: Iterable<string>
}): { accounts: T[]; deletedAccountIds: string[] } {
  const { rawAccounts, defaultAccounts, rawDeletedAccountIds, rawDeletedMemberCodes } = params
  const deletedMemberLower = new Set<string>()
  if (rawDeletedMemberCodes) {
    for (const code of rawDeletedMemberCodes) {
      const clean = normalizeAccountIdentity(code)
      if (clean) deletedMemberLower.add(clean)
    }
  }

  const initialDeletedArr = Array.from(rawDeletedAccountIds || []).filter(Boolean)
  const preHealedArr = healDeletedAccountIds({
    rawDeletedIds: initialDeletedArr,
    activeAccounts: Array.isArray(rawAccounts) ? rawAccounts : [],
    deletedMemberCodes: deletedMemberLower,
  })
  const delAccSet = new Set<string>(preHealedArr.map((v) => normalizeAccountIdentity(v)))

  const baseList = Array.isArray(rawAccounts) ? rawAccounts : defaultAccounts
  const kept: T[] = baseList.filter((a: any) => {
    if (!a || typeof a !== 'object') return false
    if (isAccountDeletedBySet(a, delAccSet)) return false
    const stuClean = normalizeAccountIdentity(a.studentId)
    if (stuClean && stuClean !== 'staff-001' && deletedMemberLower.has(stuClean)) return false
    return true
  })

  const existingIds = new Set(kept.map((a: any) => String(a?.id || '').trim()).filter(Boolean))
  for (const defAcc of defaultAccounts) {
    const defId = String(defAcc?.id || '').trim()
    if (!defId || existingIds.has(defId)) continue
    if (isThangEntity(defAcc)) continue

    if (defAcc.isFixed) {
      kept.unshift(defAcc)
      existingIds.add(defId)
      continue
    }

    const defIdLower = normalizeAccountIdentity(defId)
    if (delAccSet.has(defIdLower)) continue

    const defStuLower = normalizeAccountIdentity(defAcc.studentId)
    if (defStuLower && defStuLower !== 'staff-001' && deletedMemberLower.has(defStuLower)) continue

    const defEmailLower = normalizeAccountIdentity(defAcc.email)
    const isThuyNguyenRecoverable = defIdLower === 'acc-nguyen'
    const stuBlocked = Boolean(defStuLower && defStuLower !== 'staff-001' && delAccSet.has(defStuLower))
    const emailBlocked = Boolean(defEmailLower && delAccSet.has(defEmailLower))

    if (isThuyNguyenRecoverable || (!stuBlocked && !emailBlocked)) {
      kept.push(defAcc)
      existingIds.add(defId)
    }
  }

  const deduped = dedupeAccounts(kept)
  const healedDeleted = healDeletedAccountIds({
    rawDeletedIds: preHealedArr,
    activeAccounts: deduped,
    deletedMemberCodes: deletedMemberLower,
  })
  return { accounts: deduped, deletedAccountIds: healedDeleted }
}

export function dedupeAccounts<T extends Partial<IssuedAccount> & Record<string, any>>(list: T[]): T[] {
  const seenIds = new Set<string>()
  const seenEmails = new Set<string>()
  const seenStudentIds = new Set<string>()
  const result: T[] = []

  for (const acc of list) {
    if (!acc || typeof acc !== 'object') continue
    const id = String(acc.id || '').trim()
    if (!id || seenIds.has(id)) continue

    const emailKey = normalizeAccountIdentity(acc.email)
    if (emailKey && seenEmails.has(emailKey)) continue

    const studentKey = normalizeAccountIdentity(acc.studentId)
    if (studentKey && studentKey !== 'staff-001' && seenStudentIds.has(studentKey)) continue

    seenIds.add(id)
    if (emailKey) seenEmails.add(emailKey)
    if (studentKey && studentKey !== 'staff-001') seenStudentIds.add(studentKey)
    result.push(acc)
  }

  return result
}

export function sanitizeAccountsForViewer<T extends Partial<IssuedAccount> & Record<string, any>>(
  accounts: T[] | null | undefined,
  canViewPasswords: boolean
): T[] {
  if (!Array.isArray(accounts)) return []
  if (canViewPasswords) return accounts
  return accounts.map((acc) => ({
    ...acc,
    passwordPlain: '',
  }))
}

export function mergeIssuedAccountsList<T extends Partial<IssuedAccount> & Record<string, any>>(params: {
  existingAccounts: T[]
  incomingAccounts: T[]
  deletedSet: Set<string>
  explicitTargetId?: string
}): T[] {
  const { existingAccounts, incomingAccounts, deletedSet, explicitTargetId } = params
  const existingById = new Map<string, T>()
  for (const a of existingAccounts) {
    if (a?.id && !isAccountDeletedBySet(a, deletedSet)) {
      existingById.set(a.id, a)
    }
  }

  const accMap = new Map<string, T>()
  for (const a of incomingAccounts) {
    if (!a?.id || isAccountDeletedBySet(a, deletedSet)) continue
    const prev = existingById.get(a.id)
    const already = accMap.get(a.id)
    const base = already || prev
    if (!base) {
      accMap.set(a.id, { ...a, updatedAt: Number(a.updatedAt || 0) || Date.now() })
    } else {
      const baseTime = Number(base.updatedAt || 0)
      const inTime = Number(a.updatedAt || 0)
      const isExplicitTarget = Boolean(explicitTargetId && explicitTargetId === a.id)
      if (isExplicitTarget || inTime >= baseTime) {
        const basePass = String(base.passwordPlain || '')
        const incomingPass = typeof a.passwordPlain === 'string' && a.passwordPlain.trim() ? a.passwordPlain : basePass
        const passChanged = Boolean(basePass && incomingPass && basePass.trim() !== incomingPass.trim())
        const maxPwVer = Math.max(Number(base.passwordUpdatedAt || 0), Number(a.passwordUpdatedAt || 0))
        const nextPwVer = passChanged ? Math.max(maxPwVer, Number(a.updatedAt || 0) || Date.now()) : maxPwVer || undefined
        accMap.set(a.id, {
          ...base,
          ...a,
          passwordPlain: incomingPass,
          ...(nextPwVer ? { passwordUpdatedAt: nextPwVer } : {}),
          updatedAt: Math.max(baseTime, inTime) || a.updatedAt || base.updatedAt,
        })
      } else if (!already) {
        accMap.set(a.id, base)
      }
    }
  }

  for (const [id, existingAcc] of existingById.entries()) {
    if (!accMap.has(id)) {
      accMap.set(id, existingAcc)
    }
  }

  return dedupeAccounts(Array.from(accMap.values()))
}

export function findIssuedAccountForLogin(params: {
  activeIssued: IssuedAccount[]
  cleanInput: string
  member?: {
    member_code?: string
    student_id?: string
    email?: string
  }
}): IssuedAccount | undefined {
  const { activeIssued, cleanInput, member } = params
  const memberStudentClean = normalizeAccountIdentity(member?.student_id)
  const memberCodeClean = normalizeAccountIdentity(member?.member_code)
  const memberEmailClean = normalizeAccountIdentity(member?.email)

  return (
    activeIssued.find(
      (a) =>
        normalizeAccountIdentity(a.email) === cleanInput ||
        normalizeAccountIdentity(a.id) === cleanInput
    ) ||
    activeIssued.find((a) => {
      if (a.isFixed) return false
      const aStudent = normalizeAccountIdentity(a.studentId)
      const aEmail = normalizeAccountIdentity(a.email)
      const aName = normalizeAccountIdentity(a.fullName)
      return (
        (aStudent && aStudent === cleanInput) ||
        (Boolean(member) &&
          Boolean(aStudent) &&
          aStudent !== 'staff-001' &&
          (aStudent === memberStudentClean || aStudent === memberCodeClean)) ||
        (Boolean(memberEmailClean) && Boolean(aEmail) && aEmail === memberEmailClean) ||
        aName === cleanInput
      )
    }) ||
    activeIssued.find((a) => {
      const aStudent = normalizeAccountIdentity(a.studentId)
      const aEmail = normalizeAccountIdentity(a.email)
      const aName = normalizeAccountIdentity(a.fullName)
      return (
        (aStudent && aStudent !== 'staff-001' && aStudent === cleanInput) ||
        (Boolean(member) &&
          Boolean(aStudent) &&
          aStudent !== 'staff-001' &&
          (aStudent === memberStudentClean || aStudent === memberCodeClean)) ||
        (Boolean(memberEmailClean) && Boolean(aEmail) && aEmail === memberEmailClean) ||
        aName === cleanInput
      )
    })
  )
}

