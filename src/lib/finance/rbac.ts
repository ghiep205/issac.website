// ============================================================
// iSSAC_Web - Shared Server/Client Finance RBAC Evaluator
// ============================================================

export interface FinanceActorInput {
  role?: string | null
  departmentCode?: string | null
  departmentSlug?: string | null
  departmentName?: string | null
  roleTitle?: string | null
  isCore?: boolean | null
}

export interface FinancePermissionSet {
  isBCN: boolean
  isCoreBanNhanSu: boolean
  canViewFinance: boolean
  canCreateCampaign: boolean
  canApproveCampaign: boolean
  canManageLedger: boolean
  canCreateExpenseRequest: boolean
}

export function resolveFinanceActorPermissions(
  actor?: FinanceActorInput | null
): FinancePermissionSet {
  if (!actor) {
    return {
      isBCN: false,
      isCoreBanNhanSu: false,
      canViewFinance: false,
      canCreateCampaign: false,
      canApproveCampaign: false,
      canManageLedger: false,
      canCreateExpenseRequest: false,
    }
  }

  const role = String(actor.role || '').trim().toLowerCase()
  const deptCode = String(actor.departmentCode || '').trim().toUpperCase()
  const deptSlug = String(actor.departmentSlug || '').trim().toLowerCase()
  const deptName = String(actor.departmentName || '').trim().toLowerCase()
  const roleTitle = String(actor.roleTitle || '').trim().toLowerCase()

  const isBCN =
    role === 'bcn' ||
    role === 'admin' ||
    (deptCode === 'B04' && role !== 'member') ||
    (deptSlug === 'bcn' && role !== 'member') ||
    roleTitle.includes('chủ nhiệm')

  const isBanNhanSu =
    role === 'hr' ||
    deptCode === 'B03' ||
    deptSlug === 'nhan-su' ||
    deptName.includes('nhân sự') ||
    roleTitle.includes('nhân sự')

  const hasCoreRankInNhanSu =
    role === 'hr' ||
    role === 'dept_head' ||
    Boolean(actor.isCore) ||
    roleTitle.includes('trưởng') ||
    roleTitle.includes('phó')

  const isCoreBanNhanSu = !isBCN && isBanNhanSu && hasCoreRankInNhanSu
  const canViewFinance = isBCN || isCoreBanNhanSu

  return {
    isBCN,
    isCoreBanNhanSu,
    canViewFinance,
    canCreateCampaign: canViewFinance,
    canApproveCampaign: isBCN,
    canManageLedger: isBCN,
    canCreateExpenseRequest: canViewFinance,
  }
}

function safeDecodeHeader(value: string | null): string | null {
  if (!value) return value
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function extractFinanceActorFromHeaders(headers: Headers): FinanceActorInput | null {
  const role = headers.get('x-issac-role')
  const departmentCode = headers.get('x-issac-dept')
  const isCoreRaw = headers.get('x-issac-core')
  const roleTitle = safeDecodeHeader(headers.get('x-issac-title'))
  if (!role && !departmentCode && !roleTitle) {
    return null
  }
  return {
    role,
    departmentCode,
    isCore: isCoreRaw === 'true' || isCoreRaw === '1',
    roleTitle,
  }
}
