import {
  GENESIS_HASH,
  calculateAuditHash,
  calculateEntryHash,
  verifyLedgerIntegrity,
} from './hashChain'
import { INITIAL_MEMBERS } from '@/lib/clubData'
import { createAdminClient } from '@/lib/supabase/admin'
import { getVietnamSqlDateTime } from '@/lib/vietnamTime'
import type {
  CampaignStatus,
  ExpenseRequest,
  ExpenseStatus,
  FinancialAuditLog,
  FinancialDashboardStats,
  FinancialLedgerEntry,
  FundCampaign,
  LedgerCategory,
  LedgerEntryType,
  PaymentEvidence,
  PaymentIntent,
  PaymentIntentSummary,
  PaymentStatus,
  UnmatchedSePayTransaction,
} from '@/types/finance'

// Initial Seed Data matching the user's mockup (media_1795365733666_216f3244.jpg)
const INITIAL_CAMPAIGNS: FundCampaign[] = [
  {
    id: 'camp-nov-2026',
    slug: 'quy-thang-11-2026',
    title: 'Quỹ sinh hoạt tháng 11/2026',
    description:
      'Quỹ hoạt động thường niên của CLB Đại sứ sinh viên iSSAC - Học kỳ I năm học 2026 - 2027',
    defaultAmount: 100000,
    startDate: '2026-11-01T00:00:00Z',
    endDate: '2026-11-30T23:59:59Z',
    targetCount: 47,
    status: 'active',
    isFrozen: false,
    createdBy: 'STAFF-001 (Nguyễn Thị Hồng Hân)',
    createdAt: '2026-11-01T08:00:00Z',
    updatedAt: '2026-11-01T08:00:00Z',
  },
  {
    id: 'camp-first-meeting',
    slug: 'su-kien-first-meeting',
    title: 'Phí sự kiện: First Meeting 2026',
    description: 'Chi phí tham gia chương trình First Meeting & Teambuilding tân đại sứ',
    defaultAmount: 150000,
    startDate: '2026-11-05T00:00:00Z',
    endDate: '2026-11-20T23:59:59Z',
    targetCount: 47,
    status: 'active',
    isFrozen: false,
    createdBy: '23070691 (Giang Lê Hiệp)',
    createdAt: '2026-11-05T09:00:00Z',
    updatedAt: '2026-11-05T09:00:00Z',
  },
]

// Raw seed items before hash chaining
const RAW_SEED_LEDGER: Array<Omit<FinancialLedgerEntry, 'currentHash' | 'previousHash'>> = [
  // Prior historical transactions bringing balance to base
  {
    id: 'BT-00120',
    entryNumber: 1,
    type: 'INCOME',
    category: 'fund_collection',
    categoryLabel: 'Thu quỹ đầu kỳ',
    amount: 5000000,
    description: 'Kết chuyển số dư đầu kỳ năm học 2026-2027',
    status: 'confirmed',
    actor: 'Hệ thống kế toán',
    timestamp: '2026-11-01 08:00:00',
    sepayTransactionId: 'SP-INIT-001',
  },
  {
    id: 'BT-00121',
    entryNumber: 2,
    type: 'INCOME',
    category: 'sponsorship',
    categoryLabel: 'Tài trợ',
    amount: 3150000,
    description: 'Tài trợ hoạt động từ Phòng TT&TS VNUIS',
    status: 'confirmed',
    actor: 'Nguyễn Thị Hồng Hân',
    timestamp: '2026-11-03 14:20:00',
    sepayTransactionId: 'SP-FUND-2026',
  },
  {
    id: 'BT-00122',
    entryNumber: 3,
    type: 'EXPENSE',
    category: 'logistics',
    categoryLabel: 'Hậu cần',
    amount: 1600000,
    description: 'Đặt cọc địa điểm Gala Ra mắt',
    status: 'approved',
    actor: 'Giang Lê Hiệp',
    timestamp: '2026-11-05 09:15:00',
    sepayTransactionId: 'SP-EXP-0881',
  },
  // Row 1 on Mockup: BT-00128
  {
    id: 'BT-00128',
    entryNumber: 4,
    type: 'INCOME',
    category: 'fund_collection',
    categoryLabel: 'Thu quỹ',
    amount: 100000,
    description: 'Thu quỹ tháng 11',
    memberCode: 'TV-002',
    memberName: 'Giang Lê Hiệp',
    paymentCode: 'ISSAC8F3K9P2A',
    sepayTransactionId: 'SP-****582',
    status: 'confirmed',
    actor: 'SePay Webhook',
    timestamp: '2026-11-07 10:43:00',
  },
  // Row 2 on Mockup: BT-00129
  {
    id: 'BT-00129',
    entryNumber: 5,
    type: 'INCOME',
    category: 'event_fee',
    categoryLabel: 'Phí sự kiện',
    amount: 150000,
    description: 'Phí sự kiện: First Meeting',
    memberCode: 'TV-005',
    memberName: 'Vũ Đình Hải',
    paymentCode: 'ISSAC9D4L2M8E',
    sepayTransactionId: 'SP-****847',
    status: 'confirmed',
    actor: 'SePay Webhook',
    timestamp: '2026-11-07 10:50:00',
  },
  // Row 3 on Mockup: BT-00130
  {
    id: 'BT-00130',
    entryNumber: 6,
    type: 'EXPENSE',
    category: 'materials',
    categoryLabel: 'Vật tư',
    amount: 350000,
    description: 'Chi vật tư sự kiện',
    memberCode: 'TV-001',
    memberName: 'Nguyễn Thị Hồng Hân',
    sepayTransactionId: 'SP-****913',
    status: 'approved',
    actor: 'Nguyễn Trịnh Minh Trang',
    timestamp: '2026-11-07 11:12:00',
  },
  // Row 4 on Mockup: BT-00131
  {
    id: 'BT-00131',
    entryNumber: 7,
    type: 'EXPENSE',
    category: 'refund',
    categoryLabel: 'Hoàn phí',
    amount: 200000,
    description: 'Hoàn phí đăng ký (hủy tham dự)',
    memberCode: 'TV-006',
    memberName: 'Lâm Thị Bình Dương',
    sepayTransactionId: 'SP-****276',
    status: 'adjusted',
    actor: 'Giang Lê Hiệp',
    timestamp: '2026-11-07 11:28:00',
  },
  // Row 5 on Mockup: BT-00132
  {
    id: 'BT-00132',
    entryNumber: 8,
    type: 'INCOME',
    category: 'fund_collection',
    categoryLabel: 'Thu bổ sung',
    amount: 100000,
    description: 'Thu quỹ bổ sung',
    memberCode: 'TV-003',
    memberName: 'Nguyễn Trịnh Minh Trang',
    paymentCode: 'ISSAC2X7Q5N1W',
    sepayTransactionId: 'SP-****401',
    status: 'reconciled',
    actor: 'Kế toán viên',
    timestamp: '2026-11-07 11:45:00',
  },
]

// Build cryptographic chained ledger
function buildInitialLedger(): FinancialLedgerEntry[] {
  let prevHash = GENESIS_HASH
  const chainedEntries: FinancialLedgerEntry[] = []

  for (const raw of RAW_SEED_LEDGER) {
    const hash = calculateEntryHash(prevHash, raw)
    const entry: FinancialLedgerEntry = {
      ...raw,
      previousHash: prevHash,
      currentHash: hash,
    }
    chainedEntries.push(entry)
    prevHash = hash
  }

  return chainedEntries
}

// Initial Sample Expenses
const INITIAL_EXPENSES: ExpenseRequest[] = [
  {
    id: 'EXP-2026-001',
    category: 'materials',
    categoryLabel: 'Chi vật tư sự kiện',
    amount: 350000,
    reason: 'Mua thẻ đeo, dây ruy băng và in ấn backdrop sự kiện ra mắt',
    description: 'In ấn 40 thẻ đeo thành viên + 1 backdrop bạt hiflex',
    recipient: 'Công ty In Nhanh Hà Nội',
    relatedEvent: 'iSSAC Annual Launch Conference',
    creatorId: '24310088',
    creatorName: 'Trần Đức Thắng (Ban TT)',
    creatorRole: 'Trưởng ban',
    status: 'approved',
    approverId: '22073125',
    approverName: 'Nguyễn Trịnh Minh Trang',
    approverRole: 'Phó chủ nhiệm',
    approvedAt: '2026-11-07 11:10:00',
    ledgerEntryId: 'BT-00130',
    createdAt: '2026-11-06 18:30:00',
  },
  {
    id: 'EXP-2026-002',
    category: 'food_drink',
    categoryLabel: 'Teambuilding & Nước uống',
    amount: 450000,
    reason: 'Chi nước uống cho buổi sinh hoạt định kỳ tháng 11',
    description: 'Nước lọc và teabreak nhẹ cho 47 thành viên',
    recipient: 'Circle K Phan Tây Nhạc',
    creatorId: '25070407',
    creatorName: 'Vũ Đình Hải',
    creatorRole: 'Phó ban',
    status: 'pending',
    createdAt: '2026-11-08 14:00:00',
  },
]

// Initial Audit Logs
const INITIAL_AUDIT_LOGS: FinancialAuditLog[] = [
  {
    id: 'AUD-001',
    actor: 'Hệ thống kế toán',
    actorRole: 'SYSTEM',
    action: 'KHỞI_TẠO_SỔ_CÁI',
    targetRecord: 'GENESIS',
    details: 'Khởi tạo sổ cái bất biến với mã hash khởi nguyên GENESIS_HASH',
    timestamp: '2026-11-01 08:00:00',
    previousHash: GENESIS_HASH,
    currentHash: 'b7f0e91a62d5e3c8f8b1c4d9a2e3f5b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3',
  },
  {
    id: 'AUD-002',
    actor: 'SePay Webhook',
    actorRole: 'GATEWAY',
    action: 'XÁC_NHẬN_THANH_TOÁN',
    targetRecord: 'BT-00128',
    details: 'Ghi nhận giao dịch thu quỹ 100.000đ cho thành viên Giang Lê Hiệp (Mã: ISSAC8F3K9P2A)',
    timestamp: '2026-11-07 10:43:00',
    previousHash: 'b7f0e91a62d5e3c8f8b1c4d9a2e3f5b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3',
    currentHash: 'c8a1e2f3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1',
  },
]

// In-Memory store instance with global singleton persistence across hot-reloads
interface FinanceStoreState {
  campaigns: FundCampaign[]
  intents: PaymentIntent[]
  ledger: FinancialLedgerEntry[]
  expenses: ExpenseRequest[]
  evidence: PaymentEvidence[]
  auditLogs: FinancialAuditLog[]
  deletedIntentIds?: string[]
  unmatchedTransactions?: UnmatchedSePayTransaction[]
  dismissedSepayIds?: string[]
  resetEpoch?: number
}

function isTestRuntime(): boolean {
  return Boolean(
    typeof process !== 'undefined' && (process.env.VITEST || process.env.NODE_ENV === 'test')
  )
}

function getLedgerIdOffset(resetEpoch = 0): number {
  return isTestRuntime() && resetEpoch === 0 ? 127 : 0
}

function createInitialFinanceState(resetEpoch = 0): FinanceStoreState {
  if (isTestRuntime() && resetEpoch === 0) {
    return {
      campaigns: [...INITIAL_CAMPAIGNS],
      intents: [],
      ledger: buildInitialLedger(),
      expenses: [...INITIAL_EXPENSES],
      evidence: [],
      auditLogs: [...INITIAL_AUDIT_LOGS],
      deletedIntentIds: [],
      unmatchedTransactions: [],
      dismissedSepayIds: [],
      resetEpoch: 0,
    }
  }

  return {
    campaigns: [],
    intents: [],
    ledger: [],
    expenses: [],
    evidence: [],
    auditLogs: [],
    deletedIntentIds: [],
    unmatchedTransactions: [],
    dismissedSepayIds: [],
    resetEpoch,
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __ISSAC_FINANCE_STORE__: FinanceStoreState | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_FINANCE_WRITE_QUEUE__: Promise<void> | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_FINANCE_READ_INFLIGHT__: Promise<boolean> | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_FINANCE_LAST_LOADED_AT__: number | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_FINANCE_CLOUD_UPDATED_AT__: string | null | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_FINANCE_HAS_LOADED_CLOUD__: boolean | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_FINANCE_LAST_LOAD_ERROR__: string | null | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_WEBHOOK_LOG_QUEUE__: Promise<void> | undefined
}

if (!global.__ISSAC_FINANCE_STORE__) {
  global.__ISSAC_FINANCE_STORE__ = createInitialFinanceState(0)
}

const store = global.__ISSAC_FINANCE_STORE__

const FINANCE_SETTINGS_KEY = 'issac_finance_store_v2'
const SEPAY_WEBHOOK_LOGS_KEY = 'issac_sepay_webhook_logs_v2'
export const SEPAY_API_SYNC_STATUS_KEY = 'issac_sepay_api_sync_status_v2'

export interface SePayWebhookDiagnosticLog {
  receivedAt: string
  httpStatus: number
  outcome: 'confirmed' | 'disputed' | 'unmatched' | 'ignored_outgoing' | 'duplicate' | 'unauthorized' | 'bad_request' | 'error'
  transferType?: string
  transferAmount?: number
  paymentCode?: string | null
  sepayId?: string | number
  message: string
}

const INTENT_STATUS_PRIORITY: Record<PaymentStatus, number> = {
  pending: 0,
  confirming: 1,
  expired: 2,
  waived: 3,
  disputed: 4,
  success: 5,
}

const EXPENSE_STATUS_PRIORITY: Record<ExpenseStatus, number> = {
  pending: 0,
  rejected: 2,
  approved: 3,
}

function normalizeFinanceState(
  raw: Partial<FinanceStoreState> | null | undefined,
  resetEpoch: number
): FinanceStoreState {
  return healIntentsFromLedger({
    campaigns: Array.isArray(raw?.campaigns) ? raw.campaigns : [],
    intents: Array.isArray(raw?.intents) ? raw.intents : [],
    ledger: Array.isArray(raw?.ledger) ? raw.ledger : [],
    expenses: Array.isArray(raw?.expenses) ? raw.expenses : [],
    evidence: Array.isArray(raw?.evidence) ? raw.evidence : [],
    auditLogs: Array.isArray(raw?.auditLogs) ? raw.auditLogs : [],
    deletedIntentIds: Array.isArray(raw?.deletedIntentIds) ? raw.deletedIntentIds : [],
    unmatchedTransactions: Array.isArray(raw?.unmatchedTransactions) ? raw.unmatchedTransactions : [],
    dismissedSepayIds: Array.isArray(raw?.dismissedSepayIds) ? raw.dismissedSepayIds : [],
    resetEpoch,
  })
}

export function mergeFinanceStates(
  cloud: Partial<FinanceStoreState> | null | undefined,
  local: FinanceStoreState
): FinanceStoreState {
  if (!cloud) return local

  const localEpoch =
    typeof local.resetEpoch === 'number' && Number.isFinite(local.resetEpoch) ? local.resetEpoch : 0
  const cloudEpoch =
    typeof cloud.resetEpoch === 'number' && Number.isFinite(cloud.resetEpoch) ? cloud.resetEpoch : 0

  if (cloudEpoch > localEpoch) {
    return normalizeFinanceState(cloud, cloudEpoch)
  }

  if (localEpoch > cloudEpoch) {
    return normalizeFinanceState(local, localEpoch)
  }

  // Tombstones for manually cancelled/deleted unpaid payment intents (prevents cross-instance resurrection)
  const deletedSet = new Set<string>([
    ...(Array.isArray(cloud.deletedIntentIds) ? cloud.deletedIntentIds : []),
    ...(Array.isArray(local.deletedIntentIds) ? local.deletedIntentIds : []),
  ])
  const deletedIntentIds = Array.from(deletedSet).slice(-200)
  const activeDeletedSet = new Set(deletedIntentIds)

  // 1. Campaigns: union by id, preferring newer updatedAt (tie-break: approved/rejected over pending_bcn)
  const campMap = new Map<string, FundCampaign>()
  for (const c of Array.isArray(cloud.campaigns) ? cloud.campaigns : []) {
    if (c?.id) campMap.set(c.id, c)
  }
  for (const c of local.campaigns) {
    if (!c?.id) continue
    const existing = campMap.get(c.id)
    const cTime = c.updatedAt || ''
    const eTime = existing?.updatedAt || ''
    const cFinalized = c.approvalStatus === 'approved' || c.approvalStatus === 'rejected'
    const ePending = existing?.approvalStatus === 'pending_bcn'
    if (!existing || cTime > eTime || (cTime === eTime && cFinalized && ePending)) {
      campMap.set(c.id, c)
    }
  }
  const campaigns = Array.from(campMap.values())

  // 2. Payment Intents: union by id, preferring higher status priority (success > disputed > waived > expired > confirming > pending)
  const intentMap = new Map<string, PaymentIntent>()
  const mergeOneIntent = (a: PaymentIntent, b: PaymentIntent): PaymentIntent => {
    const priA = INTENT_STATUS_PRIORITY[a.status] ?? 0
    const priB = INTENT_STATUS_PRIORITY[b.status] ?? 0
    const primary = priB > priA || (priB === priA && (b.updatedAt || '') >= (a.updatedAt || '')) ? b : a
    const secondary = primary === b ? a : b
    return {
      ...secondary,
      ...primary,
      evidenceUrl: primary.evidenceUrl || secondary.evidenceUrl,
      evidenceFileName: primary.evidenceFileName || secondary.evidenceFileName,
      evidenceUploadedAt: primary.evidenceUploadedAt || secondary.evidenceUploadedAt,
    }
  }
  for (const intent of Array.isArray(cloud.intents) ? cloud.intents : []) {
    if (!intent?.id) continue
    if (activeDeletedSet.has(intent.id) && intent.status !== 'success') continue
    intentMap.set(intent.id, intent)
  }
  for (const intent of local.intents) {
    if (!intent?.id) continue
    if (activeDeletedSet.has(intent.id) && intent.status !== 'success') continue
    const existing = intentMap.get(intent.id)
    intentMap.set(intent.id, existing ? mergeOneIntent(existing, intent) : intent)
  }
  const intents = Array.from(intentMap.values())

  // 3. Expenses: union by id, preferring terminal state (approved / rejected)
  const expMap = new Map<string, ExpenseRequest>()
  for (const exp of Array.isArray(cloud.expenses) ? cloud.expenses : []) {
    if (exp?.id) expMap.set(exp.id, exp)
  }
  for (const exp of local.expenses) {
    if (!exp?.id) continue
    const existing = expMap.get(exp.id)
    if (!existing) {
      expMap.set(exp.id, exp)
    } else {
      const priE = EXPENSE_STATUS_PRIORITY[existing.status] ?? 0
      const priL = EXPENSE_STATUS_PRIORITY[exp.status] ?? 0
      if (priL > priE || (priL === priE && (exp.approvedAt || exp.createdAt || '') >= (existing.approvedAt || existing.createdAt || ''))) {
        expMap.set(exp.id, exp)
      }
    }
  }
  const expenses = Array.from(expMap.values())

  // 4. Ledger: append-only hash-chained entries (cloud prefix preserved, append any new local entries safely)
  const cloudLedger = Array.isArray(cloud.ledger) ? cloud.ledger : []
  let ledger: FinancialLedgerEntry[] = cloudLedger.length > 0 ? [...cloudLedger] : [...local.ledger]
  if (cloudLedger.length > 0 && local.ledger.length > 0) {
    const cloudPayKeys = new Set(
      cloudLedger
        .map((e) => (e.paymentCode || e.sepayTransactionId || '').toUpperCase())
        .filter((k): k is string => Boolean(k))
    )
    const toLedgerSemanticKey = (e: FinancialLedgerEntry) =>
      `${e.type}|${e.category}|${e.amount}|${e.description}|${e.actor}|${e.timestamp}`
    const cloudExactHashes = new Set(cloudLedger.map((e) => `${e.id}:${e.currentHash}`))
    const cloudSemanticKeys = new Set(cloudLedger.map(toLedgerSemanticKey))

    const isCloudStrictPrefix =
      local.ledger.length >= cloudLedger.length &&
      cloudLedger.every((e, i) => local.ledger[i]?.id === e.id && local.ledger[i]?.currentHash === e.currentHash)

    if (isCloudStrictPrefix) {
      ledger = [...local.ledger]
    } else {
      for (const localEntry of local.ledger) {
        const payKey = (localEntry.paymentCode || localEntry.sepayTransactionId || '').toUpperCase()
        const semKey = toLedgerSemanticKey(localEntry)
        if (
          cloudExactHashes.has(`${localEntry.id}:${localEntry.currentHash}`) ||
          (payKey && cloudPayKeys.has(payKey)) ||
          cloudSemanticKeys.has(semKey)
        ) {
          continue
        }
        const prevHash = ledger.length > 0 ? ledger[ledger.length - 1].currentHash : GENESIS_HASH
        const entryNumber = ledger.length + 1
        const id = `BT-${String(getLedgerIdOffset(cloudEpoch) + entryNumber).padStart(5, '0')}`
        const base = {
          type: localEntry.type,
          category: localEntry.category,
          categoryLabel: localEntry.categoryLabel,
          amount: localEntry.amount,
          description: localEntry.description,
          memberCode: localEntry.memberCode,
          memberName: localEntry.memberName,
          campaignId: localEntry.campaignId,
          campaignTitle: localEntry.campaignTitle,
          paymentCode: localEntry.paymentCode,
          sepayTransactionId: localEntry.sepayTransactionId,
          referenceEntryId: localEntry.referenceEntryId,
          adjustmentDirection: localEntry.adjustmentDirection,
          status: localEntry.status,
          actor: localEntry.actor,
          timestamp: localEntry.timestamp,
          id,
          entryNumber,
        }
        const currentHash = calculateEntryHash(prevHash, base)
        ledger.push({
          ...base,
          previousHash: prevHash,
          currentHash,
        })
        cloudExactHashes.add(`${id}:${currentHash}`)
        cloudSemanticKeys.add(semKey)
        if (payKey) cloudPayKeys.add(payKey)
      }
    }
  }

  // 5. Evidence: union by id
  const evMap = new Map<string, PaymentEvidence>()
  for (const ev of Array.isArray(cloud.evidence) ? cloud.evidence : []) {
    if (ev?.id) evMap.set(ev.id, ev)
  }
  for (const ev of local.evidence) {
    if (ev?.id && !evMap.has(ev.id)) evMap.set(ev.id, ev)
  }
  const evidence = Array.from(evMap.values())

  // 6. Audit logs: preserve cloud history and append new local logs
  const cloudLogs = Array.isArray(cloud.auditLogs) ? cloud.auditLogs : []
  let auditLogs: FinancialAuditLog[] = cloudLogs.length > 0 ? [...cloudLogs] : [...local.auditLogs]
  if (cloudLogs.length > 0 && local.auditLogs.length > 0) {
    const isPrefix =
      local.auditLogs.length >= cloudLogs.length &&
      cloudLogs.every((l, i) => local.auditLogs[i]?.id === l.id && local.auditLogs[i]?.currentHash === l.currentHash)
    if (isPrefix) {
      auditLogs = [...local.auditLogs]
    } else {
      const seenKeys = new Set(
        cloudLogs.map((l) => `${l.action}|${l.targetRecord}|${l.timestamp}|${l.details || ''}`)
      )
      for (const log of local.auditLogs) {
        const key = `${log.action}|${log.targetRecord}|${log.timestamp}|${log.details || ''}`
        if (seenKeys.has(key)) continue
        const prevHash =
          auditLogs.length > 0 ? auditLogs[auditLogs.length - 1].currentHash : GENESIS_HASH
        const id = `AUD-${String(auditLogs.length + 1).padStart(3, '0')}`
        const raw = {
          actor: log.actor,
          actorRole: log.actorRole,
          action: log.action,
          targetRecord: log.targetRecord,
          details: log.details,
          metadata: log.metadata,
          id,
          timestamp: log.timestamp,
        }
        auditLogs.push({
          ...raw,
          previousHash: prevHash,
          currentHash: calculateAuditHash(prevHash, raw),
        })
        seenKeys.add(key)
      }
    }
  }

  // 7. Unmatched incoming SePay transfers & dismissed bank IDs
  const dismissedSepayIds = Array.from(
    new Set<string>([
      ...(Array.isArray(cloud.dismissedSepayIds) ? cloud.dismissedSepayIds : []),
      ...(Array.isArray(local.dismissedSepayIds) ? local.dismissedSepayIds : []),
    ])
  ).slice(-300)
  const dismissedSepaySet = new Set(dismissedSepayIds.map((id) => id.toUpperCase()))
  const recordedSepayRefs = new Set<string>()
  for (const entry of ledger) {
    if (entry.type === 'INCOME' && entry.sepayTransactionId) {
      recordedSepayRefs.add(entry.sepayTransactionId.toUpperCase())
      recordedSepayRefs.add(entry.sepayTransactionId.replace(/^SP-/i, '').toUpperCase())
    }
  }
  const unmatchedMap = new Map<string, UnmatchedSePayTransaction>()
  for (const rawTx of [
    ...(Array.isArray(cloud.unmatchedTransactions) ? cloud.unmatchedTransactions : []),
    ...(Array.isArray(local.unmatchedTransactions) ? local.unmatchedTransactions : []),
  ]) {
    if (!rawTx?.sepayId) continue
    const cleanId = String(rawTx.sepayId).trim()
    const cleanRef = `SP-${cleanId}`.toUpperCase()
    if (
      dismissedSepaySet.has(cleanId.toUpperCase()) ||
      dismissedSepaySet.has(cleanRef) ||
      recordedSepayRefs.has(cleanId.toUpperCase()) ||
      recordedSepayRefs.has(cleanRef)
    ) {
      continue
    }
    if (!unmatchedMap.has(cleanId)) {
      unmatchedMap.set(cleanId, rawTx)
    }
  }
  const unmatchedTransactions = Array.from(unmatchedMap.values())
    .sort((a, b) => (b.transactionDate || b.detectedAt).localeCompare(a.transactionDate || a.detectedAt))
    .slice(0, 50)

  return healIntentsFromLedger({
    campaigns,
    intents,
    ledger,
    expenses,
    evidence,
    auditLogs,
    deletedIntentIds,
    unmatchedTransactions,
    dismissedSepayIds,
    resetEpoch: cloudEpoch,
  })
}

function healIntentsFromLedger(state: FinanceStoreState): FinanceStoreState {
  const incomeByPaymentCode = new Map<string, FinancialLedgerEntry>()
  for (const entry of state.ledger) {
    if (entry.type === 'INCOME' && entry.paymentCode) {
      incomeByPaymentCode.set(entry.paymentCode.toUpperCase(), entry)
    }
  }
  const healedIntents = state.intents.map((intent) => {
    const matchedLedger = incomeByPaymentCode.get((intent.paymentCode || '').toUpperCase())
    if (matchedLedger && intent.status !== 'success') {
      return {
        ...intent,
        status: 'success' as const,
        paidAmount: intent.paidAmount || matchedLedger.amount,
        sepayTransactionId: intent.sepayTransactionId || matchedLedger.sepayTransactionId,
        paidAt: intent.paidAt || matchedLedger.timestamp,
      }
    }
    return intent
  })
  return { ...state, intents: healedIntents }
}

function canUseFinanceSupabase(): boolean {
  if (typeof process === 'undefined') return false
  if (process.env.VITEST || process.env.NODE_ENV === 'test') return false
  return Boolean(
    (process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL) &&
      (process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SECRET_KEY ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  )
}

function applyFinanceStateToMemory(next: FinanceStoreState): void {
  store.campaigns = next.campaigns
  store.intents = next.intents
  store.ledger = next.ledger
  store.expenses = next.expenses
  store.evidence = next.evidence
  store.auditLogs = next.auditLogs
  store.deletedIntentIds = next.deletedIntentIds || []
  store.unmatchedTransactions = next.unmatchedTransactions || []
  store.dismissedSepayIds = next.dismissedSepayIds || []
  store.resetEpoch = next.resetEpoch || 0
}

function hasNonEmptyFinanceData(raw: Partial<FinanceStoreState> | null | undefined): boolean {
  if (!raw) return false
  return Boolean(
    (Array.isArray(raw.campaigns) && raw.campaigns.length > 0) ||
      (Array.isArray(raw.ledger) && raw.ledger.length > 0) ||
      (Array.isArray(raw.intents) && raw.intents.length > 0) ||
      (Array.isArray(raw.expenses) && raw.expenses.length > 0) ||
      (Array.isArray(raw.auditLogs) && raw.auditLogs.length > 0)
  )
}

const READ_CACHE_TTL_MS = 600

async function ensureFinanceStoreLoaded(options?: { force?: boolean }): Promise<boolean> {
  if (!canUseFinanceSupabase()) return true
  const force = Boolean(options?.force)
  const now = Date.now()
  if (
    !force &&
    global.__ISSAC_FINANCE_HAS_LOADED_CLOUD__ &&
    !global.__ISSAC_FINANCE_LAST_LOAD_ERROR__ &&
    now - (global.__ISSAC_FINANCE_LAST_LOADED_AT__ || 0) < READ_CACHE_TTL_MS
  ) {
    return true
  }

  if (global.__ISSAC_FINANCE_READ_INFLIGHT__) {
    const prevOk = await global.__ISSAC_FINANCE_READ_INFLIGHT__
    if (
      prevOk &&
      (!force || Date.now() - (global.__ISSAC_FINANCE_LAST_LOADED_AT__ || 0) < READ_CACHE_TTL_MS)
    ) {
      return true
    }
  }

  const readPromise = (async (): Promise<boolean> => {
    try {
      const supabase = createAdminClient()
      const { data, error } = await supabase
        .from('settings')
        .select('value, updated_at')
        .eq('key', FINANCE_SETTINGS_KEY)
        .maybeSingle()

      if (error) {
        global.__ISSAC_FINANCE_LAST_LOAD_ERROR__ = error.message
        console.error('Finance cloud load error:', error.message)
        return false
      }

      if (data?.updated_at !== undefined) {
        global.__ISSAC_FINANCE_CLOUD_UPDATED_AT__ = data.updated_at || null
      } else {
        global.__ISSAC_FINANCE_CLOUD_UPDATED_AT__ = null
      }

      if (data?.value) {
        const parsed = JSON.parse(data.value) as Partial<FinanceStoreState>
        const merged = mergeFinanceStates(parsed, store)
        applyFinanceStateToMemory(merged)
      } else {
        applyFinanceStateToMemory(healIntentsFromLedger(store))
      }
      global.__ISSAC_FINANCE_HAS_LOADED_CLOUD__ = true
      global.__ISSAC_FINANCE_LAST_LOAD_ERROR__ = null
      global.__ISSAC_FINANCE_LAST_LOADED_AT__ = Date.now()
      return true
    } catch (err: any) {
      global.__ISSAC_FINANCE_LAST_LOAD_ERROR__ = err?.message || 'Finance cloud read exception'
      console.warn('Finance cloud load notice:', err)
      return false
    }
  })()

  global.__ISSAC_FINANCE_READ_INFLIGHT__ = readPromise
  try {
    return await readPromise
  } finally {
    global.__ISSAC_FINANCE_READ_INFLIGHT__ = undefined
  }
}

async function persistFinanceStore(options?: { allowEpochResetWipe?: boolean }): Promise<void> {
  if (!canUseFinanceSupabase()) return
  const MAX_CAS_ATTEMPTS = 5
  const supabase = createAdminClient()
  let expectedUpdatedAt = global.__ISSAC_FINANCE_CLOUD_UPDATED_AT__

  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    // Reload fresh cloud snapshot when version isn't known or after CAS conflict
    if (expectedUpdatedAt === undefined || attempt > 0) {
      const { data: latestRow, error: latestError } = await supabase
        .from('settings')
        .select('value, updated_at')
        .eq('key', FINANCE_SETTINGS_KEY)
        .maybeSingle()

      if (latestError) {
        throw new Error(`Không thể xác thực dữ liệu quỹ trên Supabase trước khi lưu: ${latestError.message}`)
      }

      expectedUpdatedAt = latestRow?.updated_at || null
      if (latestRow?.value) {
        let cloudParsed: Partial<FinanceStoreState>
        try {
          cloudParsed = JSON.parse(latestRow.value) as Partial<FinanceStoreState>
        } catch {
          throw new Error('Dữ liệu quỹ trên Supabase không hợp lệ, đã hủy ghi để tránh ghi đè.')
        }
        const cloudEpoch =
          typeof cloudParsed.resetEpoch === 'number' && Number.isFinite(cloudParsed.resetEpoch)
            ? cloudParsed.resetEpoch
            : 0
        const localEpoch =
          typeof store.resetEpoch === 'number' && Number.isFinite(store.resetEpoch)
            ? store.resetEpoch
            : 0
        if (
          !options?.allowEpochResetWipe &&
          hasNonEmptyFinanceData(cloudParsed) &&
          !hasNonEmptyFinanceData(store) &&
          localEpoch <= cloudEpoch
        ) {
          applyFinanceStateToMemory(normalizeFinanceState(cloudParsed, cloudEpoch))
          global.__ISSAC_FINANCE_CLOUD_UPDATED_AT__ = latestRow.updated_at || null
          throw new Error('Phát hiện state rỗng trên serverless — đã chặn ghi đè dữ liệu quỹ hiện có.')
        }
        const merged = mergeFinanceStates(cloudParsed, store)
        applyFinanceStateToMemory(merged)
      }
    }

    const nextUpdatedAt = new Date().toISOString()
    const payloadJson = JSON.stringify(store)

    if (expectedUpdatedAt) {
      const { data: updatedRows, error } = await supabase
        .from('settings')
        .update({
          value: payloadJson,
          description: 'Cloud synchronized financial ledger and campaigns for iSSAC Web',
          updated_at: nextUpdatedAt,
        })
        .eq('key', FINANCE_SETTINGS_KEY)
        .eq('updated_at', expectedUpdatedAt)
        .select('updated_at')

      if (!error && Array.isArray(updatedRows) && updatedRows.length > 0) {
        global.__ISSAC_FINANCE_CLOUD_UPDATED_AT__ = updatedRows[0].updated_at || nextUpdatedAt
        global.__ISSAC_FINANCE_HAS_LOADED_CLOUD__ = true
        global.__ISSAC_FINANCE_LAST_LOAD_ERROR__ = null
        global.__ISSAC_FINANCE_LAST_LOADED_AT__ = Date.now()
        return
      }
      if (error) {
        throw new Error(`Lỗi cập nhật dữ liệu quỹ lên Supabase: ${error.message}`)
      }
      // CAS conflict (another serverless worker updated settings): brief randomized backoff then merge & retry
      const delayMs = 15 + Math.floor(Math.random() * 30)
      await new Promise((r) => setTimeout(r, delayMs))
      continue
    }

    // First row creation when settings row genuinely does not exist (insert fails cleanly on race instead of overwriting)
    const { error: insertError } = await supabase.from('settings').insert({
      key: FINANCE_SETTINGS_KEY,
      value: payloadJson,
      description: 'Cloud synchronized financial ledger and campaigns for iSSAC Web',
      updated_at: nextUpdatedAt,
    })
    if (!insertError) {
      global.__ISSAC_FINANCE_CLOUD_UPDATED_AT__ = nextUpdatedAt
      global.__ISSAC_FINANCE_HAS_LOADED_CLOUD__ = true
      global.__ISSAC_FINANCE_LAST_LOAD_ERROR__ = null
      global.__ISSAC_FINANCE_LAST_LOADED_AT__ = Date.now()
      return
    }
    expectedUpdatedAt = undefined
  }

  throw new Error('Xung đột đồng bộ dữ liệu quỹ (CAS) vượt quá số lần thử lại. Vui lòng thử lại.')
}

/**
 * Serializes all mutating finance operations on this server instance to eliminate interleaved
 * hash-chain mutations and read-modify-write races under high concurrent load.
 */
async function runFinanceWrite<T>(mutator: () => Promise<T> | T): Promise<T> {
  const prevQueue = global.__ISSAC_FINANCE_WRITE_QUEUE__ || Promise.resolve()
  let releaseLock!: () => void
  const nextQueue = new Promise<void>((resolve) => {
    releaseLock = resolve
  })
  global.__ISSAC_FINANCE_WRITE_QUEUE__ = prevQueue.then(() => nextQueue, () => nextQueue)

  await prevQueue
  try {
    let loaded = await ensureFinanceStoreLoaded({ force: true })
    if (canUseFinanceSupabase() && !loaded) {
      await new Promise((r) => setTimeout(r, 120))
      loaded = await ensureFinanceStoreLoaded({ force: true })
      if (!loaded) {
        throw new Error(
          global.__ISSAC_FINANCE_LAST_LOAD_ERROR__ ||
            'Không thể đọc dữ liệu quỹ từ Supabase — đã tạm khóa thao tác ghi để bảo vệ dữ liệu.'
        )
      }
    }
    return await mutator()
  } finally {
    releaseLock()
  }
}

export async function broadcastFinanceRealtimeEvent(payload: {
  type: 'payment_updated' | 'ledger_updated' | 'campaign_updated'
  paymentCode?: string
  status?: string
  campaignId?: string
}): Promise<void> {
  if (!canUseFinanceSupabase()) return
  const supabase = createAdminClient()
  const channel = supabase.channel('issac-finance-realtime')
  try {
    await channel.httpSend(
      'finance_update',
      {
        ...payload,
        timestamp: new Date().toISOString(),
      },
      { timeout: 1200 }
    )
  } catch {
    // Non-fatal: polling fallback guarantees eventual consistency if Realtime is unavailable
  } finally {
    try {
      await supabase.removeChannel(channel)
    } catch {}
  }
}

async function getActiveClubMemberCount(): Promise<number> {
  if (!canUseFinanceSupabase()) return INITIAL_MEMBERS.length
  try {
    const supabase = createAdminClient()
    const { data } = await supabase
      .from('settings')
      .select('key, value')
      .in('key', ['issac_members_cloud', 'issac_deleted_member_codes_v2'])
    if (data && data.length > 0) {
      const memRow = data.find((r) => r.key === 'issac_members_cloud')
      const delRow = data.find((r) => r.key === 'issac_deleted_member_codes_v2')
      const delSet = new Set<string>(delRow?.value ? JSON.parse(delRow.value) : [])
      if (memRow?.value) {
        const parsed = JSON.parse(memRow.value)
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.filter((m: any) => m?.member_code && !delSet.has(m.member_code)).length
        }
      }
    }
  } catch {}
  return INITIAL_MEMBERS.length
}

// ==========================================
// STORE INTERFACES & METHODS
// ==========================================

export function normalizeCampaignSlug(input: string): string {
  const normalized = (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim()
    .replace(/^\/?dong-quy\//, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return normalized
}

export class FinancialStore {
  // Campaigns
  static async getCampaigns(): Promise<FundCampaign[]> {
    await ensureFinanceStoreLoaded()
    return [...store.campaigns].sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || '')
    )
  }

  static async getCampaignBySlug(
    slugOrId: string,
    preferredId?: string
  ): Promise<FundCampaign | null> {
    await ensureFinanceStoreLoaded()
    if (preferredId) {
      const byPreferredId = store.campaigns.find((c) => c.id === preferredId.trim())
      if (byPreferredId) return { ...byPreferredId }
    }

    const cleanKey = slugOrId.trim()
    const byExactId = store.campaigns.find((c) => c.id === cleanKey)
    if (byExactId) return { ...byExactId }

    const normalizedKey = normalizeCampaignSlug(cleanKey)
    const slugMatches = store.campaigns.filter(
      (c) => c.slug === cleanKey || (normalizedKey && c.slug === normalizedKey)
    )
    if (slugMatches.length === 0) return null

    // If legacy duplicates exist for the same slug, always prefer the most recently created campaign
    slugMatches.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    return { ...slugMatches[0] }
  }

  static async createCampaign(
    campaign: Omit<FundCampaign, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<FundCampaign> {
    return await runFinanceWrite(async () => {
      const baseSlug =
        normalizeCampaignSlug(campaign.slug) ||
        normalizeCampaignSlug(campaign.title) ||
        `chien-dich-${Date.now()}`

      let uniqueSlug = baseSlug
      let counter = 2
      const existingSlugs = new Set(store.campaigns.map((c) => c.slug.toLowerCase()))
      while (existingSlugs.has(uniqueSlug.toLowerCase())) {
        uniqueSlug = `${baseSlug}-${counter}`
        counter += 1
      }

      const inferredType: 'fund' | 'event' =
        campaign.campaignType ||
        (uniqueSlug.startsWith('su-kien-') ||
        campaign.title.toLowerCase().includes('sự kiện') ||
        campaign.title.toLowerCase().includes('event')
          ? 'event'
          : 'fund')

      const nowIso = new Date().toISOString()
      let uniqueId = `camp-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`
      while (store.campaigns.some((c) => c.id === uniqueId)) {
        uniqueId = `camp-${Date.now()}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`
      }

      const approvalStatus = campaign.approvalStatus || 'approved'
      const normalizedStatus: CampaignStatus =
        approvalStatus === 'pending_bcn'
          ? 'draft'
          : approvalStatus === 'rejected'
          ? 'closed'
          : campaign.status || 'active'

      const newCamp: FundCampaign = {
        ...campaign,
        slug: uniqueSlug,
        campaignType: inferredType,
        status: normalizedStatus,
        approvalStatus,
        approvedBy:
          approvalStatus === 'approved'
            ? campaign.approvedBy || campaign.createdBy
            : undefined,
        approvedAt: approvalStatus === 'approved' ? campaign.approvedAt || nowIso : undefined,
        id: uniqueId,
        createdAt: nowIso,
        updatedAt: nowIso,
      }
      store.campaigns.unshift(newCamp)

      this.pushAuditLog({
        actor: campaign.createdBy,
        actorRole: campaign.createdByRole || (approvalStatus === 'pending_bcn' ? 'CORE_HR' : 'MANAGER'),
        action: approvalStatus === 'pending_bcn' ? 'ĐỀ_XUẤT_CHIẾN_DỊCH_THU' : 'TẠO_CHIẾN_DỊCH_THU',
        targetRecord: newCamp.id,
        details: `${
          approvalStatus === 'pending_bcn' ? 'Đề xuất tạo' : 'Tạo'
        } chiến dịch (${inferredType === 'event' ? 'Sự kiện' : 'Quỹ CLB'}): ${newCamp.title} [${uniqueSlug}] - Mức thu: ${newCamp.defaultAmount.toLocaleString('vi-VN')}đ${
          approvalStatus === 'pending_bcn' ? ' (Chờ Ban Chủ nhiệm duyệt cuối)' : ''
        }`,
      })

      await persistFinanceStore()
      void broadcastFinanceRealtimeEvent({ type: 'ledger_updated' })
      return newCamp
    })
  }

  static async approveCampaign(params: {
    campaignId: string
    approverName: string
    approverRole?: string
  }): Promise<FundCampaign> {
    return await runFinanceWrite(async () => {
      const idx = store.campaigns.findIndex((c) => c.id === params.campaignId)
      if (idx < 0) {
        throw new Error('Không tìm thấy chiến dịch / sự kiện thu quỹ cần phê duyệt.')
      }

      const current = store.campaigns[idx]
      const currentApproval = current.approvalStatus || 'approved'
      if (currentApproval === 'approved' && current.status === 'active') {
        return current
      }

      const nowIso = new Date().toISOString()
      const updated: FundCampaign = {
        ...current,
        status: 'active',
        approvalStatus: 'approved',
        isFrozen: false,
        approvedBy: params.approverName || 'Ban Chủ nhiệm',
        approvedAt: nowIso,
        updatedAt: nowIso,
      }
      store.campaigns[idx] = updated

      this.pushAuditLog({
        actor: params.approverName || 'Ban Chủ nhiệm',
        actorRole: params.approverRole || 'BCN',
        action: 'DUYỆT_CHIẾN_DỊCH_THU',
        targetRecord: updated.id,
        details: `Ban Chủ nhiệm phê duyệt cuối chiến dịch "${updated.title}" [${updated.slug}] (Người tạo: ${updated.createdBy}). Cổng đóng quỹ đã mở.`,
      })

      await persistFinanceStore()
      void broadcastFinanceRealtimeEvent({ type: 'ledger_updated' })
      return updated
    })
  }

  static async rejectCampaign(params: {
    campaignId: string
    approverName: string
    approverRole?: string
    reason?: string
  }): Promise<FundCampaign> {
    return await runFinanceWrite(async () => {
      const idx = store.campaigns.findIndex((c) => c.id === params.campaignId)
      if (idx < 0) {
        throw new Error('Không tìm thấy chiến dịch / sự kiện thu quỹ cần từ chối.')
      }

      const current = store.campaigns[idx]
      const nowIso = new Date().toISOString()
      const cleanReason =
        params.reason?.trim() || 'Ban Chủ nhiệm chưa phê duyệt mở cổng thu này'
      const updated: FundCampaign = {
        ...current,
        status: 'closed',
        approvalStatus: 'rejected',
        rejectedBy: params.approverName || 'Ban Chủ nhiệm',
        rejectedAt: nowIso,
        rejectionReason: cleanReason,
        updatedAt: nowIso,
      }
      store.campaigns[idx] = updated

      this.pushAuditLog({
        actor: params.approverName || 'Ban Chủ nhiệm',
        actorRole: params.approverRole || 'BCN',
        action: 'TỪ_CHỐI_CHIẾN_DỊCH_THU',
        targetRecord: updated.id,
        details: `Ban Chủ nhiệm từ chối chiến dịch "${updated.title}" [${updated.slug}]. Lý do: ${cleanReason}`,
      })

      await persistFinanceStore()
      void broadcastFinanceRealtimeEvent({ type: 'ledger_updated' })
      return updated
    })
  }

  // Payment Intents
  static async getPaymentIntents(): Promise<PaymentIntent[]> {
    await ensureFinanceStoreLoaded()
    return [...store.intents]
  }

  static async getPaymentIntentByCode(
    paymentCode: string,
    options?: { fresh?: boolean }
  ): Promise<PaymentIntent | null> {
    await ensureFinanceStoreLoaded({ force: options?.fresh })
    const upper = paymentCode.toUpperCase().trim()
    const found = store.intents.find((p) => p.paymentCode.toUpperCase() === upper)
    return found ? { ...found } : null
  }

  /**
   * Single-read lookup returning both the PaymentIntent and its corresponding ledger block
   * (used by /api/finance/payment-status to eliminate duplicate cloud fetches).
   */
  static async getPaymentStatusWithBlock(
    paymentCode: string,
    options?: { fresh?: boolean }
  ): Promise<{ intent: PaymentIntent | null; ledgerEntry: FinancialLedgerEntry | null }> {
    await ensureFinanceStoreLoaded({ force: options?.fresh })
    const upper = paymentCode.toUpperCase().trim()
    const found = store.intents.find((p) => p.paymentCode.toUpperCase() === upper)
    if (!found) {
      return { intent: null, ledgerEntry: null }
    }
    const intentCopy = { ...found }
    if (intentCopy.status !== 'success') {
      return { intent: intentCopy, ledgerEntry: null }
    }
    const block = [...store.ledger]
      .reverse()
      .find((e) => e.type === 'INCOME' && (e.paymentCode || '').toUpperCase() === upper)
    return { intent: intentCopy, ledgerEntry: block ? { ...block } : null }
  }

  static async getActiveIntentForMember(
    campaignId: string,
    studentId: string
  ): Promise<PaymentIntent | null> {
    await ensureFinanceStoreLoaded()
    const now = new Date().toISOString()
    const found = store.intents.find(
      (p) =>
        p.campaignId === campaignId &&
        p.studentId.trim().toUpperCase() === studentId.trim().toUpperCase() &&
        (p.status === 'pending' || p.status === 'confirming') &&
        p.expiresAt > now
    )
    return found ? { ...found } : null
  }

  static async getSuccessIntentForMember(
    campaignId: string,
    studentId: string
  ): Promise<PaymentIntent | null> {
    await ensureFinanceStoreLoaded()
    const found = store.intents.find(
      (p) =>
        p.campaignId === campaignId &&
        p.studentId.trim().toUpperCase() === studentId.trim().toUpperCase() &&
        p.status === 'success'
    )
    return found ? { ...found } : null
  }

  static async savePaymentIntent(intent: PaymentIntent): Promise<PaymentIntent> {
    return await runFinanceWrite(async () => {
      const idx = store.intents.findIndex((p) => p.id === intent.id)
      const nextIntent = { ...intent, updatedAt: new Date().toISOString() }
      if (idx >= 0) {
        store.intents[idx] = nextIntent
      } else {
        store.intents.push(nextIntent)
      }
      await persistFinanceStore()
      return nextIntent
    })
  }

  static async createPaymentIntentWithAudit(
    intent: PaymentIntent,
    audit: {
      actor: string
      actorRole: string
      action: string
      targetRecord: string
      details?: string
    }
  ): Promise<PaymentIntent> {
    return await runFinanceWrite(async () => {
      const idx = store.intents.findIndex((p) => p.id === intent.id)
      const nextIntent = { ...intent, updatedAt: new Date().toISOString() }
      if (idx >= 0) {
        store.intents[idx] = nextIntent
      } else {
        store.intents.push(nextIntent)
      }
      this.pushAuditLog(audit)
      await persistFinanceStore()
      return nextIntent
    })
  }

  /**
   * Automatically cancels/expires stale pending/confirming payment intents whose countdown elapsed
   * without receiving funds, keeping the Admin reconciliation queue clean.
   * Note: Late SePay transfers matching an 'expired' code are still reconciled safely if money arrives later.
   */
  static async expireStalePaymentIntents(nowIso: string = new Date().toISOString()): Promise<number> {
    await ensureFinanceStoreLoaded()
    const hasStale = store.intents.some(
      (p) =>
        (p.status === 'pending' || p.status === 'confirming') &&
        Boolean(p.expiresAt) &&
        p.expiresAt <= nowIso
    )
    if (!hasStale) return 0

    return await runFinanceWrite(async () => {
      let expiredCount = 0
      const updatedTimestamp = nowIso
      store.intents = store.intents.map((p) => {
        if (
          (p.status === 'pending' || p.status === 'confirming') &&
          Boolean(p.expiresAt) &&
          p.expiresAt <= updatedTimestamp
        ) {
          expiredCount += 1
          return {
            ...p,
            status: 'expired' as const,
            updatedAt: updatedTimestamp,
          }
        }
        return p
      })

      if (expiredCount > 0) {
        await persistFinanceStore()
      }
      return expiredCount
    })
  }

  /**
   * Safely deletes an unpaid/pending/expired/disputed PaymentIntent that has NOT been committed to the immutable ledger.
   * Rejects deleting any confirmed ('success') transaction or ledger entry.
   */
  static async deleteUnpaidPaymentIntent(
    intentIdOrCode: string,
    actor: string = 'Ban Quản trị'
  ): Promise<PaymentIntent> {
    const cleanKey = intentIdOrCode.trim()
    if (!cleanKey) {
      throw new Error('Thiếu mã giao dịch cần xóa.')
    }

    return await runFinanceWrite(async () => {
      const idx = store.intents.findIndex(
        (p) => p.id === cleanKey || p.paymentCode.toUpperCase() === cleanKey.toUpperCase()
      )
      if (idx < 0) {
        throw new Error('Không tìm thấy mã giao dịch chờ thanh toán cần xóa.')
      }

      const target = store.intents[idx]
      const existsInLedger = store.ledger.some(
        (e) =>
          e.type === 'INCOME' &&
          (e.paymentCode || '').toUpperCase() === target.paymentCode.toUpperCase()
      )
      if (target.status === 'success' || existsInLedger) {
        throw new Error(
          `Không thể xóa giao dịch ${target.paymentCode} vì đã thanh toán thành công và ghi vào sổ cái bất biến.`
        )
      }

      store.intents.splice(idx, 1)
      const nextTombstones = new Set(store.deletedIntentIds || [])
      nextTombstones.add(target.id)
      store.deletedIntentIds = Array.from(nextTombstones).slice(-200)

      this.pushAuditLog({
        actor,
        actorRole: 'MANAGER',
        action: 'XÓA_MÃ_CHỜ_THANH_TOÁN',
        targetRecord: target.paymentCode,
        details: `Hủy/xóa giao dịch chưa quyết toán: ${target.fullName} (${target.studentId}) - Mã ${target.paymentCode} (${target.amount.toLocaleString('vi-VN')}đ)`,
      })

      await persistFinanceStore()
      void broadcastFinanceRealtimeEvent({
        type: 'payment_updated',
        paymentCode: target.paymentCode,
        status: 'expired',
        campaignId: target.campaignId,
      })

      return target
    })
  }

  // Append-only Ledger
  static async getLedgerEntries(): Promise<FinancialLedgerEntry[]> {
    await ensureFinanceStoreLoaded()
    return [...store.ledger]
  }

  /**
   * Appends a cryptographically hash-chained block into `store.ledger` in memory without re-reading Supabase.
   * Callers MUST invoke `await ensureFinanceStoreLoaded()` before mutating in-memory state and `await persistFinanceStore()` after.
   */
  private static appendLedgerEntryInMemory(
    rawEntry: Omit<FinancialLedgerEntry, 'id' | 'entryNumber' | 'previousHash' | 'currentHash'>
  ): FinancialLedgerEntry {
    const nextEntryNumber = store.ledger.length + 1
    const nextId = `BT-${String(getLedgerIdOffset(store.resetEpoch || 0) + nextEntryNumber).padStart(5, '0')}`

    const prevHash =
      store.ledger.length > 0 ? store.ledger[store.ledger.length - 1].currentHash : GENESIS_HASH

    const entryToHash: Omit<FinancialLedgerEntry, 'currentHash' | 'previousHash'> = {
      ...rawEntry,
      id: nextId,
      entryNumber: nextEntryNumber,
    }

    const currentHash = calculateEntryHash(prevHash, entryToHash)

    const fullEntry: FinancialLedgerEntry = {
      ...entryToHash,
      previousHash: prevHash,
      currentHash,
    }

    store.ledger.push(fullEntry)

    this.pushAuditLog({
      actor: rawEntry.actor,
      actorRole: 'SYSTEM_LEDGER',
      action: rawEntry.type === 'INCOME' ? 'GHI_SỔ_THU' : 'GHI_SỔ_CHI',
      targetRecord: fullEntry.id,
      details: `${rawEntry.type}: ${rawEntry.amount.toLocaleString('vi-VN')}đ - ${rawEntry.description} (Hash: ${currentHash.slice(0, 10)}...)`,
    })

    return fullEntry
  }

  /**
   * Append-only insertion into ledger.
   * Absolutely no updating or deleting existing records.
   */
  static async addLedgerEntry(
    rawEntry: Omit<FinancialLedgerEntry, 'id' | 'entryNumber' | 'previousHash' | 'currentHash'>
  ): Promise<FinancialLedgerEntry> {
    return await runFinanceWrite(async () => {
      const fullEntry = this.appendLedgerEntryInMemory(rawEntry)
      await persistFinanceStore()
      return fullEntry
    })
  }

  static async getLedgerEntryByPaymentCode(
    paymentCode: string
  ): Promise<FinancialLedgerEntry | null> {
    await ensureFinanceStoreLoaded()
    const upper = paymentCode.trim().toUpperCase()
    const found = [...store.ledger]
      .reverse()
      .find((e) => e.type === 'INCOME' && (e.paymentCode || '').toUpperCase() === upper)
    return found ? { ...found } : null
  }

  /**
   * Adjustment entry to correct errors in prior records without overwriting or deleting.
   */
  static async addAdjustmentEntry(params: {
    referenceEntryId: string
    reason: string
    adjustmentAmount: number
    type: LedgerEntryType
    category: LedgerCategory
    actor: string
  }): Promise<FinancialLedgerEntry> {
    return await runFinanceWrite(async () => {
      const refEntry = store.ledger.find((e) => e.id === params.referenceEntryId)
      if (!refEntry) {
        throw new Error(`Bút toán gốc ${params.referenceEntryId} không tồn tại để điều chỉnh.`)
      }

      const fullEntry = this.appendLedgerEntryInMemory({
        type: params.type,
        category: params.category,
        categoryLabel: 'Bút toán điều chỉnh sai sót',
        amount: Math.abs(params.adjustmentAmount),
        description: `Điều chỉnh cho bút toán [${params.referenceEntryId}]: ${params.reason}`,
        referenceEntryId: params.referenceEntryId,
        status: 'adjusted',
        actor: params.actor,
        timestamp: getVietnamSqlDateTime(),
      })
      await persistFinanceStore()
      return fullEntry
    })
  }

  /**
   * Direct Admin Ledger Adjustment (Increase '+' or Decrease '-').
   * Uses INCOME/EXPENSE with status 'adjusted' so ledger, totalIncome/totalExpense, and balance update immediately.
   */
  static async addManualLedgerAdjustment(params: {
    direction: 'increase' | 'decrease'
    amount: number
    reason: string
    referenceEntryId?: string
    memberCode?: string
    memberName?: string
    actor: string
  }): Promise<FinancialLedgerEntry> {
    const cleanAmount = Math.round(Number(params.amount))
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      throw new Error('Số tiền điều chỉnh phải lớn hơn 0.')
    }
    const trimmedReason = params.reason.trim()
    if (!trimmedReason) {
      throw new Error('Vui lòng nhập lý do điều chỉnh sổ cái.')
    }

    return await runFinanceWrite(async () => {
      const refId = params.referenceEntryId?.trim() || undefined
      if (refId) {
        const refEntry = store.ledger.find((e) => e.id === refId)
        if (!refEntry) {
          throw new Error(`Không tìm thấy bút toán gốc ${refId} để tham chiếu.`)
        }
      }

      const isIncrease = params.direction === 'increase'
      const prefix = refId ? `Điều chỉnh [${refId}]` : 'Điều chỉnh sổ quỹ'
      const entry = this.appendLedgerEntryInMemory({
        type: isIncrease ? 'INCOME' : 'EXPENSE',
        category: isIncrease ? 'fund_collection' : 'reversal',
        categoryLabel: isIncrease ? 'Điều chỉnh tăng quỹ (+)' : 'Điều chỉnh giảm quỹ (-)',
        amount: cleanAmount,
        description: `${prefix}: ${trimmedReason}`,
        memberCode: params.memberCode?.trim() || undefined,
        memberName: params.memberName?.trim() || undefined,
        referenceEntryId: refId,
        adjustmentDirection: params.direction,
        status: 'adjusted',
        actor: params.actor,
        timestamp: getVietnamSqlDateTime(),
      })

      await persistFinanceStore()
      return entry
    })
  }

  /**
   * Reconciles/adjusts a disputed (or unconfirmed) payment intent:
   * marks it as 'success', posts an INCOME entry into the immutable ledger, and jumps club balance.
   */
  static async reconcilePaymentIntent(params: {
    intentId: string
    adjustedAmount?: number
    reason?: string
    actor: string
  }): Promise<{ intent: PaymentIntent; ledgerEntry: FinancialLedgerEntry }> {
    return await runFinanceWrite(async () => {
      const idx = store.intents.findIndex(
        (p) => p.id === params.intentId || p.paymentCode === params.intentId
      )
      if (idx < 0) {
        throw new Error('Không tìm thấy yêu cầu thanh toán cần đối soát / điều chỉnh.')
      }

      const current = store.intents[idx]
      if (current.status === 'success') {
        throw new Error(`Giao dịch ${current.paymentCode} đã được xác nhận thành công trước đó.`)
      }

      const finalAmount = Math.round(
        Number(params.adjustedAmount ?? current.paidAmount ?? current.amount)
      )
      if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
        throw new Error('Số tiền điều chỉnh phải lớn hơn 0.')
      }

      const nowIso = new Date().toISOString()
      const updatedIntent: PaymentIntent = {
        ...current,
        status: 'success',
        paidAmount: finalAmount,
        paidAt: current.paidAt || nowIso,
        disputeReason: params.reason?.trim()
          ? `Đã điều chỉnh (${params.reason.trim()})`
          : current.disputeReason,
        updatedAt: nowIso,
      }
      store.intents[idx] = updatedIntent

      const reasonSuffix = params.reason?.trim()
        ? ` • Điều chỉnh: ${params.reason.trim()}`
        : ' • Đối soát & điều chỉnh thủ công'
      const sepayRef = updatedIntent.sepayTransactionId
        ? updatedIntent.sepayTransactionId.startsWith('SP-')
          ? updatedIntent.sepayTransactionId
          : `SP-${updatedIntent.sepayTransactionId}`
        : `ADJ-${updatedIntent.paymentCode}`

      const existingLedger = store.ledger.find(
        (e) =>
          e.type === 'INCOME' &&
          (e.paymentCode || '').toUpperCase() === updatedIntent.paymentCode.toUpperCase()
      )
      const ledgerEntry =
        existingLedger ||
        this.appendLedgerEntryInMemory({
          type: 'INCOME',
          category: 'fund_collection',
          categoryLabel: `${updatedIntent.campaignTitle} (Điều chỉnh)`,
          amount: finalAmount,
          description: `Đối soát ${updatedIntent.campaignTitle} - ${updatedIntent.fullName} (${updatedIntent.studentId})${reasonSuffix}`,
          memberCode: updatedIntent.memberCode,
          memberName: updatedIntent.fullName,
          campaignId: updatedIntent.campaignId,
          campaignTitle: updatedIntent.campaignTitle,
          paymentCode: updatedIntent.paymentCode,
          sepayTransactionId: sepayRef,
          adjustmentDirection: 'increase',
          status: 'adjusted',
          actor: params.actor,
          timestamp: getVietnamSqlDateTime(nowIso),
        })

      await persistFinanceStore()
      void broadcastFinanceRealtimeEvent({
        type: 'payment_updated',
        paymentCode: updatedIntent.paymentCode,
        status: 'success',
        campaignId: updatedIntent.campaignId,
      })
      return { intent: updatedIntent, ledgerEntry }
    })
  }

  /**
   * Returns timestamp floor (ms) beyond which incoming unmatched SePay transactions
   * are surfaced for reconciliation (prevents showing unrelated old transfers prior to campaign start or reset).
   */
  static async getUnmatchedCutoffMs(): Promise<number> {
    await ensureFinanceStoreLoaded()
    const resetFloor = store.resetEpoch && store.resetEpoch > 0 ? store.resetEpoch : 0
    const activeCampaigns = store.campaigns.filter(
      (c) => c.status === 'active' && (c.approvalStatus || 'approved') === 'approved'
    )
    const campSource = activeCampaigns.length > 0 ? activeCampaigns : store.campaigns
    let earliestCampMs = Infinity
    for (const c of campSource) {
      const ts = Date.parse(c.createdAt || c.startDate || '')
      if (Number.isFinite(ts) && ts < earliestCampMs) {
        earliestCampMs = ts
      }
    }
    const campFloor = Number.isFinite(earliestCampMs)
      ? earliestCampMs - 12 * 60 * 60 * 1000
      : Date.now()
    return Math.max(resetFloor, campFloor)
  }

  static async getUnmatchedTransactions(): Promise<UnmatchedSePayTransaction[]> {
    await ensureFinanceStoreLoaded()
    const dismissedSet = new Set((store.dismissedSepayIds || []).map((id) => id.toUpperCase()))
    const recordedRefs = new Set<string>()
    for (const e of store.ledger) {
      if (e.type === 'INCOME' && e.sepayTransactionId) {
        recordedRefs.add(e.sepayTransactionId.toUpperCase())
        recordedRefs.add(e.sepayTransactionId.replace(/^SP-/i, '').toUpperCase())
      }
    }
    return (store.unmatchedTransactions || [])
      .filter((tx) => {
        const cleanId = String(tx.sepayId).toUpperCase()
        const cleanRef = `SP-${cleanId}`
        return !dismissedSet.has(cleanId) && !dismissedSet.has(cleanRef) && !recordedRefs.has(cleanId) && !recordedRefs.has(cleanRef)
      })
      .sort((a, b) => (b.transactionDate || b.detectedAt).localeCompare(a.transactionDate || a.detectedAt))
  }

  static async recordUnmatchedSePayTransactionsBatch(
    items: Array<{
      sepayId: string | number
      amount: number
      content: string
      extractedCode?: string | null
      transactionDate: string
      accountNumber?: string
      referenceNumber?: string
      sourceLabel: string
      reason: string
    }>
  ): Promise<number> {
    if (items.length === 0) return 0
    return await runFinanceWrite(async () => {
      const dismissedSet = new Set((store.dismissedSepayIds || []).map((id) => id.toUpperCase()))
      const recordedRefs = new Set<string>()
      for (const e of store.ledger) {
        if (e.type === 'INCOME' && e.sepayTransactionId) {
          recordedRefs.add(e.sepayTransactionId.toUpperCase())
          recordedRefs.add(e.sepayTransactionId.replace(/^SP-/i, '').toUpperCase())
        }
      }
      for (const i of store.intents) {
        if (i.sepayTransactionId) {
          recordedRefs.add(i.sepayTransactionId.toUpperCase())
          recordedRefs.add(i.sepayTransactionId.replace(/^SP-/i, '').toUpperCase())
        }
      }
      const existingList = [...(store.unmatchedTransactions || [])]
      const existingIds = new Set(existingList.map((t) => String(t.sepayId).toUpperCase()))
      let addedCount = 0

      for (const item of items) {
        const cleanId = String(item.sepayId || '').trim()
        if (!cleanId) continue
        const upperId = cleanId.toUpperCase()
        const upperRef = `SP-${upperId}`
        if (
          dismissedSet.has(upperId) ||
          dismissedSet.has(upperRef) ||
          recordedRefs.has(upperId) ||
          recordedRefs.has(upperRef) ||
          existingIds.has(upperId)
        ) {
          continue
        }
        existingIds.add(upperId)
        existingList.unshift({
          id: `UNMATCH-${cleanId}`,
          sepayId: cleanId,
          sepayTransactionId: `SP-${cleanId}`,
          amount: Math.round(Number(item.amount) || 0),
          content: item.content || '',
          extractedCode: item.extractedCode || null,
          transactionDate: item.transactionDate || new Date().toISOString(),
          accountNumber: item.accountNumber,
          referenceNumber: item.referenceNumber,
          sourceLabel: item.sourceLabel || 'SePay API Real-time',
          reason: item.reason,
          detectedAt: new Date().toISOString(),
        })
        addedCount += 1
      }

      if (addedCount > 0) {
        store.unmatchedTransactions = existingList
          .sort((a, b) => (b.transactionDate || b.detectedAt).localeCompare(a.transactionDate || a.detectedAt))
          .slice(0, 50)
        await persistFinanceStore()
      }
      return addedCount
    })
  }

  static async reconcileUnmatchedTransaction(params: {
    sepayId: string
    campaignId: string
    memberCode?: string
    fullName?: string
    studentId?: string
    amount?: number
    reason?: string
    actor: string
  }): Promise<{ ledgerEntry: FinancialLedgerEntry; intent?: PaymentIntent }> {
    const cleanSepayId = String(params.sepayId || '').replace(/^SP-/i, '').trim()
    if (!cleanSepayId) {
      throw new Error('Thiếu mã giao dịch SePay cần đối soát.')
    }
    const sepayRef = `SP-${cleanSepayId}`

    return await runFinanceWrite(async () => {
      const existingLedger = store.ledger.find(
        (e) =>
          e.type === 'INCOME' &&
          e.sepayTransactionId &&
          (e.sepayTransactionId.toUpperCase() === sepayRef.toUpperCase() ||
            e.sepayTransactionId.toUpperCase() === cleanSepayId.toUpperCase())
      )
      if (existingLedger) {
        store.unmatchedTransactions = (store.unmatchedTransactions || []).filter(
          (t) => String(t.sepayId).toUpperCase() !== cleanSepayId.toUpperCase()
        )
        await persistFinanceStore()
        throw new Error(`Giao dịch ${sepayRef} đã được ghi vào sổ cái (${existingLedger.id}) trước đó.`)
      }

      const campaign = store.campaigns.find((c) => c.id === params.campaignId)
      if (!campaign) {
        throw new Error('Vui lòng chọn chiến dịch / khoản thu quỹ hợp lệ.')
      }

      const unmatchedTx = (store.unmatchedTransactions || []).find(
        (t) => String(t.sepayId).toUpperCase() === cleanSepayId.toUpperCase()
      )
      const finalAmount = Math.round(
        Number(params.amount ?? unmatchedTx?.amount ?? campaign.defaultAmount)
      )
      if (!Number.isFinite(finalAmount) || finalAmount <= 0) {
        throw new Error('Số tiền đối soát phải lớn hơn 0.')
      }

      const nowIso = new Date().toISOString()
      const paidAtIso = unmatchedTx?.transactionDate
        ? getVietnamSqlDateTime(unmatchedTx.transactionDate)
        : getVietnamSqlDateTime(nowIso)

      const hasMember = Boolean(params.fullName?.trim() || params.studentId?.trim() || params.memberCode?.trim())
      const cleanStudentId = params.studentId?.trim() || ''
      const cleanMemberCode = params.memberCode?.trim() || cleanStudentId || ''
      const cleanFullName = params.fullName?.trim() || ''

      let matchedIntent: PaymentIntent | undefined
      if (hasMember) {
        const existingIdx = store.intents.findIndex(
          (p) =>
            p.campaignId === campaign.id &&
            ((cleanStudentId && p.studentId.trim().toUpperCase() === cleanStudentId.toUpperCase()) ||
              (cleanMemberCode && p.memberCode.trim().toUpperCase() === cleanMemberCode.toUpperCase()))
        )

        if (existingIdx >= 0 && store.intents[existingIdx].status !== 'success') {
          const prevIntent = store.intents[existingIdx]
          matchedIntent = {
            ...prevIntent,
            status: 'success',
            sepayTransactionId: cleanSepayId,
            paidAmount: finalAmount,
            paidAt: nowIso,
            disputeReason: params.reason?.trim() || 'Đối soát giao dịch SePay chưa khớp mã',
            updatedAt: nowIso,
          }
          store.intents[existingIdx] = matchedIntent
        } else {
          const generatedCode =
            unmatchedTx?.extractedCode &&
            !store.intents.some((p) => p.paymentCode.toUpperCase() === unmatchedTx.extractedCode!.toUpperCase())
              ? unmatchedTx.extractedCode.toUpperCase()
              : `SP${cleanSepayId.slice(-8).toUpperCase()}`
          matchedIntent = {
            id: `PI-REC-${cleanSepayId}`,
            campaignId: campaign.id,
            campaignSlug: campaign.slug,
            campaignTitle: campaign.title,
            memberCode: cleanMemberCode || 'MEMBER',
            fullName: cleanFullName || cleanMemberCode || 'Thành viên CLB',
            studentId: cleanStudentId || cleanMemberCode || '-',
            email: '',
            phone: '',
            amount: campaign.defaultAmount,
            paymentCode: generatedCode,
            qrUrl: '',
            status: 'success',
            sepayTransactionId: cleanSepayId,
            paidAmount: finalAmount,
            paidAt: nowIso,
            disputeReason: params.reason?.trim() || 'Đối soát giao dịch SePay chuyển khoản trực tiếp',
            createdAt: nowIso,
            updatedAt: nowIso,
            expiresAt: nowIso,
          }
          store.intents.push(matchedIntent)
        }
      }

      const memberLabel = hasMember
        ? `${cleanFullName || cleanMemberCode}${cleanStudentId ? ` (${cleanStudentId})` : ''}`
        : unmatchedTx?.content || 'Chuyển khoản SePay'
      const reasonNote = params.reason?.trim() ? ` • ${params.reason.trim()}` : ''

      const ledgerEntry = this.appendLedgerEntryInMemory({
        type: 'INCOME',
        category: campaign.campaignType === 'event' ? 'event_fee' : 'fund_collection',
        categoryLabel: `${campaign.title} (Đối soát SePay)`,
        amount: finalAmount,
        description: `Đối soát ${campaign.title} - ${memberLabel}${reasonNote}`,
        memberCode: hasMember ? cleanMemberCode : undefined,
        memberName: hasMember ? cleanFullName || cleanMemberCode : undefined,
        campaignId: campaign.id,
        campaignTitle: campaign.title,
        paymentCode: matchedIntent?.paymentCode || unmatchedTx?.extractedCode || sepayRef,
        sepayTransactionId: sepayRef,
        status: 'reconciled',
        actor: params.actor,
        timestamp: paidAtIso,
      })

      store.unmatchedTransactions = (store.unmatchedTransactions || []).filter(
        (t) => String(t.sepayId).toUpperCase() !== cleanSepayId.toUpperCase()
      )

      this.pushAuditLog({
        actor: params.actor,
        actorRole: 'MANAGER',
        action: 'ĐỐI_SOÁT_SEPAY_THỦ_CÔNG',
        targetRecord: sepayRef,
        details: `Khớp giao dịch ${sepayRef} (${finalAmount.toLocaleString('vi-VN')}đ) vào "${campaign.title}" cho ${memberLabel} -> ${ledgerEntry.id}`,
      })

      await persistFinanceStore()
      void broadcastFinanceRealtimeEvent({
        type: 'payment_updated',
        paymentCode: matchedIntent?.paymentCode,
        status: 'success',
        campaignId: campaign.id,
      })

      return { ledgerEntry, intent: matchedIntent }
    })
  }

  static async dismissUnmatchedTransaction(params: {
    sepayId: string
    actor: string
    reason?: string
  }): Promise<void> {
    const cleanSepayId = String(params.sepayId || '').replace(/^SP-/i, '').trim()
    if (!cleanSepayId) return
    return await runFinanceWrite(async () => {
      const target = (store.unmatchedTransactions || []).find(
        (t) => String(t.sepayId).toUpperCase() === cleanSepayId.toUpperCase()
      )
      store.unmatchedTransactions = (store.unmatchedTransactions || []).filter(
        (t) => String(t.sepayId).toUpperCase() !== cleanSepayId.toUpperCase()
      )
      const dismissed = new Set(store.dismissedSepayIds || [])
      dismissed.add(cleanSepayId)
      dismissed.add(`SP-${cleanSepayId}`)
      store.dismissedSepayIds = Array.from(dismissed).slice(-300)

      this.pushAuditLog({
        actor: params.actor,
        actorRole: 'MANAGER',
        action: 'BỎ_QUA_GIAO_DỊCH_SEPAY',
        targetRecord: `SP-${cleanSepayId}`,
        details: `Ẩn giao dịch SePay SP-${cleanSepayId} (${target ? target.amount.toLocaleString('vi-VN') + 'đ' : ''}): ${params.reason?.trim() || 'Không thuộc khoản thu quỹ CLB'}`,
      })
      await persistFinanceStore()
      void broadcastFinanceRealtimeEvent({ type: 'ledger_updated' })
    })
  }

  private static processOneSePayPaymentInMemory(params: {
    sepayId: string | number
    paymentCode: string
    transferAmount: number
    content?: string
    transactionDate?: string
    sourceLabel?: string
    fromApiPull?: boolean
  }): {
    changed: boolean
    outcome: 'confirmed' | 'disputed' | 'unmatched' | 'duplicate'
    message: string
    intent?: PaymentIntent
    ledgerEntry?: FinancialLedgerEntry
  } {
    const cleanCode = params.paymentCode.trim().toUpperCase()
    const receivedAmount = Math.round(Number(params.transferAmount) || 0)
    const sepayTxRef = `SP-${params.sepayId}`
    const sourceLabel = params.sourceLabel || 'SePay Webhook'

    const exactSepayMatch = store.ledger.find(
      (e) =>
        e.type === 'INCOME' &&
        e.sepayTransactionId &&
        (e.sepayTransactionId.toUpperCase() === sepayTxRef.toUpperCase() ||
          e.sepayTransactionId.toUpperCase() === String(params.sepayId).toUpperCase())
    )
    const codeLedgerMatch = store.ledger.find(
      (e) =>
        e.type === 'INCOME' &&
        (e.paymentCode || '').toUpperCase() === cleanCode
    )

    const idx = store.intents.findIndex(
      (p) => (p.paymentCode || '').toUpperCase() === cleanCode
    )

    if (exactSepayMatch) {
      if (idx >= 0 && store.intents[idx].status !== 'success') {
        store.intents[idx] = {
          ...store.intents[idx],
          status: 'success',
          sepayTransactionId: store.intents[idx].sepayTransactionId || String(params.sepayId),
          paidAmount: store.intents[idx].paidAmount || exactSepayMatch.amount,
          paidAt: store.intents[idx].paidAt || exactSepayMatch.timestamp,
          updatedAt: new Date().toISOString(),
        }
        return {
          changed: true,
          outcome: 'duplicate',
          message: 'Giao dịch đã được ghi nhận thành công trước đó (Idempotent response).',
          intent: store.intents[idx],
          ledgerEntry: exactSepayMatch,
        }
      }
      return {
        changed: false,
        outcome: 'duplicate',
        message: 'Giao dịch đã được ghi nhận thành công trước đó (Idempotent response).',
        intent: idx >= 0 ? store.intents[idx] : undefined,
        ledgerEntry: exactSepayMatch,
      }
    }

    if (idx < 0) {
      if (!params.fromApiPull) {
        this.pushAuditLog({
          actor: sourceLabel,
          actorRole: 'GATEWAY',
          action: 'GIAO_DỊCH_KHÔNG_KHỚP_MÃ',
          targetRecord: sepayTxRef,
          details: `Nhận ${receivedAmount.toLocaleString('vi-VN')}đ với nội dung "${params.content || ''}" nhưng mã ${cleanCode} không có trong hệ thống.`,
        })
        return {
          changed: true,
          outcome: 'unmatched',
          message: 'Không tìm thấy yêu cầu thanh toán tương ứng. Đã chuyển vào hàng đợi đối soát.',
        }
      }
      return {
        changed: false,
        outcome: 'unmatched',
        message: 'Không tìm thấy yêu cầu thanh toán tương ứng. Đã chuyển vào hàng đợi đối soát.',
      }
    }

    const intent = store.intents[idx]

    if (intent.status === 'success' || codeLedgerMatch) {
      const priorRef = (
        codeLedgerMatch?.sepayTransactionId ||
        intent.sepayTransactionId ||
        ''
      ).toUpperCase()
      const matchesSameTransfer =
        !priorRef ||
        priorRef === sepayTxRef.toUpperCase() ||
        priorRef === String(params.sepayId).toUpperCase()

      if (matchesSameTransfer) {
        let healed = false
        if (intent.status !== 'success' && codeLedgerMatch) {
          store.intents[idx] = {
            ...intent,
            status: 'success',
            sepayTransactionId: intent.sepayTransactionId || String(params.sepayId),
            paidAmount: intent.paidAmount || codeLedgerMatch.amount,
            paidAt: intent.paidAt || codeLedgerMatch.timestamp,
            updatedAt: new Date().toISOString(),
          }
          healed = true
        }
        return {
          changed: healed,
          outcome: 'duplicate',
          message: 'Giao dịch đã được ghi nhận thành công trước đó (Idempotent response).',
          intent: store.intents[idx],
          ledgerEntry: codeLedgerMatch,
        }
      }

      // Brand-new bank transfer (different sepayId) reusing an already-completed paymentCode -> surface for BCN reconciliation
      return {
        changed: false,
        outcome: 'unmatched',
        message: `Mã ${cleanCode} đã thanh toán trước đó (${priorRef}). Giao dịch mới ${sepayTxRef} cần BCN đối soát gắn đúng thành viên.`,
      }
    }

    const expectedAmount = Math.round(Number(intent.amount))
    const nowIso = new Date().toISOString()

    if (receivedAmount !== expectedAmount) {
      if (intent.status === 'disputed' && intent.sepayTransactionId === String(params.sepayId)) {
        return {
          changed: false,
          outcome: 'duplicate',
          message: 'Giao dịch lệch số tiền đã được ghi nhận chờ đối soát trước đó.',
          intent,
        }
      }

      const updatedDisputed: PaymentIntent = {
        ...intent,
        status: 'disputed',
        sepayTransactionId: String(params.sepayId),
        paidAmount: receivedAmount,
        disputeReason: `Sai lệch số tiền: Thực nhận ${receivedAmount.toLocaleString('vi-VN')}đ, dự kiến ${expectedAmount.toLocaleString('vi-VN')}đ`,
        updatedAt: nowIso,
      }
      store.intents[idx] = updatedDisputed

      this.pushAuditLog({
        actor: sourceLabel,
        actorRole: 'GATEWAY',
        action: 'LỆCH_SỐ_TIỀN_THANH_TOÁN',
        targetRecord: intent.id,
        details: `Thành viên ${intent.fullName} (${intent.studentId}) chuyển ${receivedAmount.toLocaleString('vi-VN')}đ thay vì ${expectedAmount.toLocaleString('vi-VN')}đ. Trạng thái: Cần đối soát.`,
      })

      return {
        changed: true,
        outcome: 'disputed',
        message: 'Giao dịch sai lệch số tiền. Đã chuyển sang trạng thái chờ đối soát.',
        intent: updatedDisputed,
      }
    }

    const updatedSuccess: PaymentIntent = {
      ...intent,
      status: 'success',
      sepayTransactionId: String(params.sepayId),
      paidAmount: receivedAmount,
      paidAt: nowIso,
      updatedAt: nowIso,
    }
    store.intents[idx] = updatedSuccess
    store.unmatchedTransactions = (store.unmatchedTransactions || []).filter(
      (t) => String(t.sepayId).toUpperCase() !== String(params.sepayId).toUpperCase()
    )

    const ledgerEntry = this.appendLedgerEntryInMemory({
      type: 'INCOME',
      category: 'fund_collection',
      categoryLabel: intent.campaignTitle,
      amount: receivedAmount,
      description: `${intent.campaignTitle} - ${intent.fullName} (${intent.studentId})`,
      memberCode: intent.memberCode,
      memberName: intent.fullName,
      campaignId: intent.campaignId,
      campaignTitle: intent.campaignTitle,
      paymentCode: intent.paymentCode,
      sepayTransactionId: sepayTxRef,
      status: 'confirmed',
      actor: sourceLabel,
      timestamp: getVietnamSqlDateTime(params.transactionDate || nowIso),
    })

    return {
      changed: true,
      outcome: 'confirmed',
      message: 'Thanh toán đã được xác nhận tự động và ghi vào sổ cái bất biến thành công.',
      intent: updatedSuccess,
      ledgerEntry,
    }
  }

  /**
   * Shared atomic handler for incoming SePay bank transfers (called by both Webhook Push & SePay API Pull).
   */
  static async processIncomingSePayPayment(params: {
    sepayId: string | number
    paymentCode: string
    transferAmount: number
    content?: string
    transactionDate?: string
    sourceLabel?: string
    fromApiPull?: boolean
  }): Promise<{
    outcome: 'confirmed' | 'disputed' | 'unmatched' | 'duplicate'
    message: string
    intent?: PaymentIntent
    ledgerEntry?: FinancialLedgerEntry
  }> {
    return await runFinanceWrite(async () => {
      const res = this.processOneSePayPaymentInMemory(params)
      if (res.changed) {
        await persistFinanceStore()
      }
      return {
        outcome: res.outcome,
        message: res.message,
        intent: res.intent,
        ledgerEntry: res.ledgerEntry,
      }
    })
  }

  /**
   * Processes a batch of matched SePay API transactions under ONE lock and ONE cloud write
   * so concurrent member payments are confirmed together without blocking or racing each other.
   */
  static async processIncomingSePayPaymentsBatch(
    items: Array<{
      sepayId: string | number
      paymentCode: string
      transferAmount: number
      content?: string
      transactionDate?: string
      sourceLabel?: string
      fromApiPull?: boolean
    }>
  ): Promise<
    Array<{
      sepayId: string | number
      paymentCode: string
      transferAmount: number
      outcome: 'confirmed' | 'disputed' | 'unmatched' | 'duplicate'
      message: string
      intent?: PaymentIntent
      ledgerEntry?: FinancialLedgerEntry
    }>
  > {
    if (items.length === 0) return []
    return await runFinanceWrite(async () => {
      let anyChanged = false
      const results = items.map((item) => {
        const res = this.processOneSePayPaymentInMemory(item)
        if (res.changed) anyChanged = true
        return {
          sepayId: item.sepayId,
          paymentCode: item.paymentCode,
          transferAmount: item.transferAmount,
          outcome: res.outcome,
          message: res.message,
          intent: res.intent,
          ledgerEntry: res.ledgerEntry,
        }
      })

      if (anyChanged) {
        await persistFinanceStore()
      }
      return results
    })
  }

  static async getPaymentIntentSummaries(): Promise<PaymentIntentSummary[]> {
    await ensureFinanceStoreLoaded()
    return store.intents
      .map((p) => ({
        id: p.id,
        campaignId: p.campaignId,
        campaignSlug: p.campaignSlug,
        campaignTitle: p.campaignTitle,
        memberCode: p.memberCode,
        fullName: p.fullName,
        studentId: p.studentId,
        amount: p.amount,
        paymentCode: p.paymentCode,
        status: p.status,
        sepayTransactionId: p.sepayTransactionId,
        paidAmount: p.paidAmount,
        paidAt: p.paidAt,
        disputeReason: p.disputeReason,
        hasEvidence: Boolean(p.evidenceUrl),
        evidenceFileName: p.evidenceFileName,
        evidenceUploadedAt: p.evidenceUploadedAt,
        expiresAt: p.expiresAt,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      }))
      .sort((a, b) => (b.paidAt || b.updatedAt || b.createdAt).localeCompare(a.paidAt || a.updatedAt || a.createdAt))
  }

  // Expense Management
  static async getExpenses(): Promise<ExpenseRequest[]> {
    await ensureFinanceStoreLoaded()
    return [...store.expenses]
  }

  static async createExpenseRequest(
    data: Omit<ExpenseRequest, 'id' | 'status' | 'createdAt'>
  ): Promise<ExpenseRequest> {
    return await runFinanceWrite(async () => {
      const newExpense: ExpenseRequest = {
        ...data,
        id: `EXP-2026-${String(store.expenses.length + 1).padStart(3, '0')}`,
        status: 'pending',
        createdAt: new Date().toISOString(),
      }
      store.expenses.unshift(newExpense)

      this.pushAuditLog({
        actor: data.creatorName,
        actorRole: data.creatorRole,
        action: 'ĐỀ_XUẤT_CHI',
        targetRecord: newExpense.id,
        details: `Đề xuất chi ${data.amount.toLocaleString('vi-VN')}đ cho ${data.recipient}: ${data.reason}`,
      })

      await persistFinanceStore()
      return newExpense
    })
  }

  /**
   * Segregation of duties: Creator cannot approve their own expense request!
   */
  static async approveExpenseRequest(params: {
    expenseId: string
    approverId: string
    approverName: string
    approverRole: string
  }): Promise<ExpenseRequest> {
    return await runFinanceWrite(async () => {
      const expense = store.expenses.find((e) => e.id === params.expenseId)
      if (!expense) {
        throw new Error(`Đề xuất chi ${params.expenseId} không tồn tại.`)
      }

      if (expense.status !== 'pending') {
        throw new Error(`Đề xuất chi này đã được xử lý (trạng thái: ${expense.status}).`)
      }

      // Segregation of duties enforcement
      if (expense.creatorId === params.approverId) {
        throw new Error(
          'Vi phạm nguyên tắc phân tách nhiệm vụ (Segregation of Duties): Người tạo đề xuất không được tự phê duyệt khoản chi của chính mình!'
        )
      }

      expense.status = 'approved'
      expense.approverId = params.approverId
      expense.approverName = params.approverName
      expense.approverRole = params.approverRole
      expense.approvedAt = new Date().toISOString()

      // Post to append-only ledger atomically
      const ledgerEntry = this.appendLedgerEntryInMemory({
        type: 'EXPENSE',
        category: expense.category,
        categoryLabel: expense.categoryLabel,
        amount: expense.amount,
        description: `Chi: ${expense.reason} (${expense.recipient})`,
        status: 'approved',
        actor: `${params.approverName} (${params.approverRole})`,
        timestamp: getVietnamSqlDateTime(),
      })

      expense.ledgerEntryId = ledgerEntry.id

      await persistFinanceStore()
      return expense
    })
  }

  static async rejectExpenseRequest(params: {
    expenseId: string
    approverId: string
    approverName: string
    approverRole: string
    reason: string
  }): Promise<ExpenseRequest> {
    return await runFinanceWrite(async () => {
      const expense = store.expenses.find((e) => e.id === params.expenseId)
      if (!expense) {
        throw new Error(`Đề xuất chi ${params.expenseId} không tồn tại.`)
      }

      expense.status = 'rejected'
      expense.approverId = params.approverId
      expense.approverName = params.approverName
      expense.approverRole = params.approverRole
      expense.rejectionReason = params.reason

      this.pushAuditLog({
        actor: params.approverName,
        actorRole: params.approverRole,
        action: 'TỪ_CHỐI_CHI',
        targetRecord: expense.id,
        details: `Từ chối đề xuất chi ${expense.id}: ${params.reason}`,
      })

      await persistFinanceStore()
      return expense
    })
  }

  // Audit Logs
  static async getAuditLogs(): Promise<FinancialAuditLog[]> {
    await ensureFinanceStoreLoaded()
    return [...store.auditLogs]
  }

  private static pushAuditLog(log: {
    actor: string
    actorRole: string
    action: string
    targetRecord: string
    details?: string
    metadata?: Record<string, any>
  }): FinancialAuditLog {
    const prevHash =
      store.auditLogs.length > 0
        ? store.auditLogs[store.auditLogs.length - 1].currentHash
        : GENESIS_HASH

    const id = `AUD-${String(store.auditLogs.length + 1).padStart(3, '0')}`
    const timestamp = getVietnamSqlDateTime()

    const rawLog = {
      ...log,
      id,
      timestamp,
    }

    const currentHash = calculateAuditHash(prevHash, rawLog)

    const fullLog: FinancialAuditLog = {
      ...rawLog,
      previousHash: prevHash,
      currentHash,
    }

    store.auditLogs.push(fullLog)
    return fullLog
  }

  static addAuditLog(log: {
    actor: string
    actorRole: string
    action: string
    targetRecord: string
    details?: string
    metadata?: Record<string, any>
  }): FinancialAuditLog {
    const fullLog = this.pushAuditLog(log)
    void runFinanceWrite(async () => {
      await persistFinanceStore()
    })
    return fullLog
  }

  static async addAuditLogAndPersist(log: {
    actor: string
    actorRole: string
    action: string
    targetRecord: string
    details?: string
    metadata?: Record<string, any>
  }): Promise<FinancialAuditLog> {
    return await runFinanceWrite(async () => {
      const fullLog = this.pushAuditLog(log)
      await persistFinanceStore()
      return fullLog
    })
  }

  static isSupabasePersistent(): boolean {
    return canUseFinanceSupabase()
  }

  static isCloudLoadHealthy(): boolean {
    if (!canUseFinanceSupabase()) return true
    return Boolean(global.__ISSAC_FINANCE_HAS_LOADED_CLOUD__ && !global.__ISSAC_FINANCE_LAST_LOAD_ERROR__)
  }

  static async recordWebhookLogsBatch(entries: SePayWebhookDiagnosticLog[]): Promise<void> {
    if (!canUseFinanceSupabase() || entries.length === 0) return

    const prevQueue = global.__ISSAC_WEBHOOK_LOG_QUEUE__ || Promise.resolve()
    let release!: () => void
    const nextQueue = new Promise<void>((resolve) => {
      release = resolve
    })
    global.__ISSAC_WEBHOOK_LOG_QUEUE__ = prevQueue.then(() => nextQueue, () => nextQueue)

    await prevQueue
    try {
      const supabase = createAdminClient()
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', SEPAY_WEBHOOK_LOGS_KEY)
        .maybeSingle()

      let logs: SePayWebhookDiagnosticLog[] = []
      if (data?.value) {
        try {
          const parsed = JSON.parse(data.value)
          if (Array.isArray(parsed)) logs = parsed
        } catch {}
      }

      const merged = [...entries, ...logs].slice(0, 20)

      await supabase.from('settings').upsert(
        {
          key: SEPAY_WEBHOOK_LOGS_KEY,
          value: JSON.stringify(merged),
          description: 'Recent incoming SePay webhook delivery logs (sanitized)',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      )
    } catch (err) {
      console.warn('SePay webhook log error:', err)
    } finally {
      release()
    }
  }

  static async recordWebhookLog(entry: SePayWebhookDiagnosticLog): Promise<void> {
    await this.recordWebhookLogsBatch([entry])
  }

  static async getWebhookLogs(): Promise<SePayWebhookDiagnosticLog[]> {
    if (!canUseFinanceSupabase()) return []
    try {
      const supabase = createAdminClient()
      const { data, error } = await supabase
        .from('settings')
        .select('value')
        .eq('key', SEPAY_WEBHOOK_LOGS_KEY)
        .maybeSingle()
      if (!error && data?.value) {
        const parsed = JSON.parse(data.value)
        if (Array.isArray(parsed)) return parsed
      }
    } catch {}
    return []
  }

  // Dashboard Stats
  static async getDashboardStats(): Promise<FinancialDashboardStats> {
    await ensureFinanceStoreLoaded()
    let totalIncome = 0
    let totalExpense = 0

    for (const entry of store.ledger) {
      if (entry.type === 'INCOME') {
        totalIncome += entry.amount
      } else if (entry.type === 'EXPENSE') {
        totalExpense += entry.amount
      } else if (entry.type === 'ADJUSTMENT') {
        if (entry.adjustmentDirection === 'increase') {
          totalIncome += entry.amount
        } else {
          totalExpense += entry.amount
        }
      }
    }

    const balance = totalIncome - totalExpense

    const totalMemberCount = await getActiveClubMemberCount()
    const paidMembersCount = store.intents.filter((p) => p.status === 'success').length
    const disputedCount = store.intents.filter((p) => p.status === 'disputed').length
    const unmatchedCount = (store.unmatchedTransactions || []).length
    const pendingReconciliationCount = disputedCount + unmatchedCount
    const activeCampaignsCount = store.campaigns.filter(
      (c) => c.status === 'active' && (c.approvalStatus || 'approved') === 'approved'
    ).length

    return {
      totalIncome,
      totalExpense,
      balance,
      totalTransactions: store.ledger.length,
      paidMembersCount,
      unpaidMembersCount: Math.max(0, totalMemberCount - paidMembersCount),
      pendingReconciliationCount,
      activeCampaignsCount,
    }
  }

  // Reset all finance state back to a clean 0đ slate
  static async resetAllFinanceData(actor = 'Ban Chủ nhiệm'): Promise<{
    resetEpoch: number
    actor: string
    stats: FinancialDashboardStats
  }> {
    const sanitizedActor = String(actor || '').trim() || 'Ban Chủ nhiệm'
    return runFinanceWrite(async () => {
      const nextEpoch = Math.max((store.resetEpoch || 0) + 1, Date.now())
      const emptyState: FinanceStoreState = {
        campaigns: [],
        intents: [],
        ledger: [],
        expenses: [],
        evidence: [],
        auditLogs: [],
        deletedIntentIds: [],
        unmatchedTransactions: [],
        dismissedSepayIds: [],
        resetEpoch: nextEpoch,
      }
      applyFinanceStateToMemory(emptyState)

      const globalScope = globalThis as Record<string, unknown>
      globalScope.__ISSAC_SEPAY_API_STATUS__ = undefined
      globalScope.__ISSAC_SEPAY_STATUS_SAVED_AT__ = undefined
      globalScope.__ISSAC_SEPAY_API_COOLDOWN_UNTIL__ = undefined

      await persistFinanceStore({ allowEpochResetWipe: true })

      if (canUseFinanceSupabase()) {
        try {
          const supabase = createAdminClient()
          const nowIso = new Date().toISOString()
          await Promise.all([
            supabase.from('settings').upsert(
              {
                key: SEPAY_WEBHOOK_LOGS_KEY,
                value: '[]',
                description: 'Recent incoming SePay webhook delivery logs (sanitized)',
                updated_at: nowIso,
              },
              { onConflict: 'key' }
            ),
            supabase.from('settings').upsert(
              {
                key: SEPAY_API_SYNC_STATUS_KEY,
                value: JSON.stringify({
                  lastPullAt: null,
                  httpStatus: null,
                  endpointUsed: null,
                  transactionsFetched: 0,
                  matchedCount: 0,
                  error: null,
                }),
                description: 'Latest SePay UserAPI transaction polling diagnostic status',
                updated_at: nowIso,
              },
              { onConflict: 'key' }
            ),
          ])
        } catch (err) {
          console.warn('Finance cloud reset logs notice:', err)
        }
      }

      void broadcastFinanceRealtimeEvent({ type: 'ledger_updated' })

      const totalMemberCount = await getActiveClubMemberCount()
      return {
        resetEpoch: nextEpoch,
        actor: sanitizedActor,
        stats: {
          totalIncome: 0,
          totalExpense: 0,
          balance: 0,
          totalTransactions: 0,
          paidMembersCount: 0,
          unpaidMembersCount: totalMemberCount,
          pendingReconciliationCount: 0,
          activeCampaignsCount: 0,
        },
      }
    })
  }

  // Integrity Check
  static async verifyLedgerIntegrity(): Promise<{
    valid: boolean
    totalEntries: number
    lastHash: string
    firstHash: string
    reason?: string
  }> {
    await ensureFinanceStoreLoaded()
    const result = verifyLedgerIntegrity(store.ledger)
    return {
      valid: result.valid,
      totalEntries: store.ledger.length,
      lastHash: store.ledger.length > 0 ? store.ledger[store.ledger.length - 1].currentHash : '',
      firstHash: store.ledger.length > 0 ? store.ledger[0].currentHash : '',
      reason: result.reason,
    }
  }
}

