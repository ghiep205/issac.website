'use client'

import React, { useState, useEffect, useRef } from 'react'
import {
  Coins,
  Lock,
  Database,
  ArrowUpRight,
  ArrowDownRight,
  Wallet,
  Hourglass,
  Zap,
  CheckCircle2,
  Shield,
  Download,
  Filter,
  Plus,
  RefreshCw,
  Search,
  Check,
  AlertTriangle,
  FileCheck,
  Eye,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Calendar,
  BookOpen,
  Users,
  ShieldCheck,
  Building,
  SlidersHorizontal,
  Copy,
  Trash2,
  Clock,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react'
import { useAuth } from '@/lib/auth/AuthContext'
import {
  canUserApproveFinanceCampaign,
  canUserCreateFinanceCampaign,
  canUserViewFinance,
  isUserBCN,
  isUserCoreBanNhanSu,
} from '@/lib/auth/permissions'
import { createClient as createSupabaseBrowserClient } from '@/lib/supabase/client'
import { getSyncActorHeaders } from '@/lib/supabase/realtimeBus'
import { useClub } from '@/lib/context/ClubContext'
import {
  buildCampaignTrackingSummary,
  doesRecordBelongToCampaign,
  formatUnpaidCopyText,
  normalizeMemberText,
  type PaidTrackingItem,
  type UnpaidTrackingItem,
} from '@/lib/finance/memberTracking'
import { formatVietnamDateTimeWithSeconds } from '@/lib/vietnamTime'
import type {
  ExpenseRequest,
  FinancialAuditLog,
  FinancialDashboardStats,
  FinancialLedgerEntry,
  FundCampaign,
  PaymentIntentSummary,
  SePayWebhookLogSummary,
  UnmatchedSePayTransaction,
} from '@/types/finance'

function toCampaignSlug(input: string): string {
  return (input || '')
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
}

export default function FinanceView() {
  const { currentUser } = useAuth()
  const { members: clubMembers, events: clubEvents } = useClub()

  const isBCN = isUserBCN(currentUser)
  const isCoreBanNhanSu = isUserCoreBanNhanSu(currentUser, clubMembers)
  const canViewFinance = canUserViewFinance(currentUser, clubMembers)
  const canCreateCampaign = canUserCreateFinanceCampaign(currentUser, clubMembers)
  const canApproveCampaign = canUserApproveFinanceCampaign(currentUser)
  const canManageFinance = isBCN

  const getFinanceAuthHeaders = (): Record<string, string> => ({
    ...getSyncActorHeaders(),
    'x-issac-role': currentUser?.role || '',
    'x-issac-dept': currentUser?.departmentCode || '',
    'x-issac-core': String(Boolean(currentUser?.isCore || isCoreBanNhanSu)),
    'x-issac-title': encodeURIComponent(currentUser?.roleTitle || ''),
  })

  // State
  const [activeTab, setActiveTab] = useState<
    'fund' | 'events' | 'ledger' | 'permissions' | 'audit'
  >('fund')
  const [filterType, setFilterType] = useState<string>('all')
  const [searchTerm, setSearchTerm] = useState<string>('')
  const [paidCampaignFilter, setPaidCampaignFilter] = useState<string>('all')
  const [paidStatusFilter, setPaidStatusFilter] = useState<'all' | 'paid' | 'unpaid'>('all')
  const [paidDeptFilter, setPaidDeptFilter] = useState<string>('all')
  const [paidSearchTerm, setPaidSearchTerm] = useState<string>('')
  const [trackingPage, setTrackingPage] = useState<number>(1)
  const [trackingPageSize, setTrackingPageSize] = useState<number>(20)
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmittingAction, setIsSubmittingAction] = useState(false)

  // Data
  const [stats, setStats] = useState<FinancialDashboardStats>({
    totalIncome: 0,
    totalExpense: 0,
    balance: 0,
    totalTransactions: 0,
    paidMembersCount: 0,
    unpaidMembersCount: 0,
    pendingReconciliationCount: 0,
    activeCampaignsCount: 0,
  })
  const [ledgerEntries, setLedgerEntries] = useState<FinancialLedgerEntry[]>([])
  const [campaigns, setCampaigns] = useState<FundCampaign[]>([])
  const [expenses, setExpenses] = useState<ExpenseRequest[]>([])
  const [auditLogs, setAuditLogs] = useState<FinancialAuditLog[]>([])
  const [paymentIntents, setPaymentIntents] = useState<PaymentIntentSummary[]>([])
  const [unmatchedTransactions, setUnmatchedTransactions] = useState<UnmatchedSePayTransaction[]>([])
  const [webhookLogs, setWebhookLogs] = useState<SePayWebhookLogSummary[]>([])
  const [sepayStatus, setSepayStatus] = useState<{
    storageMode: string
    bankAccount: string
    bankCode: string
    accountHolder: string
    apiKeyConfigured: boolean
    webhookSecretConfigured: boolean
    apiSyncStatus?: {
      lastPullAt: string | null
      httpStatus: number | null
      endpointUsed: string | null
      transactionsFetched: number
      matchedCount: number
      error: string | null
    }
  } | null>(null)
  const [integrityAudit, setIntegrityAudit] = useState<{
    valid: boolean
    totalEntries: number
    firstHash: string
    lastHash: string
    reason?: string
  }>({ valid: true, totalEntries: 0, firstHash: '', lastHash: '' })
  const [isSyncingSePay, setIsSyncingSePay] = useState(false)

  // Real-time diff tracking & countdown clock for auto-expiry
  const knownLedgerIdsRef = useRef<Set<string>>(new Set())
  const knownDisputedIdsRef = useRef<Set<string>>(new Set())
  const knownUnmatchedIdsRef = useRef<Set<string>>(new Set())
  const hasInitializedRefsRef = useRef(false)
  const expiredSyncTriggeredRef = useRef<Set<string>>(new Set())
  const fetchInFlightRef = useRef<Promise<void> | null>(null)
  const lastFetchSuccessAtRef = useRef<number>(0)
  const [showAllUnmatched, setShowAllUnmatched] = useState(false)
  const [nowMs, setNowMs] = useState<number>(() => Date.now())
  const [deletingIntentId, setDeletingIntentId] = useState<string | null>(null)
  const [dismissingSepayId, setDismissingSepayId] = useState<string | null>(null)

  // Modals
  const [showCreateCampaignModal, setShowCreateCampaignModal] = useState(false)
  const [showExpenseModal, setShowExpenseModal] = useState(false)
  const [showAuditModal, setShowAuditModal] = useState(false)
  const [showAdjustModal, setShowAdjustModal] = useState(false)
  const [showResetModal, setShowResetModal] = useState(false)
  const [reconcilingIntent, setReconcilingIntent] = useState<PaymentIntentSummary | null>(null)
  const [reconcilingUnmatched, setReconcilingUnmatched] = useState<UnmatchedSePayTransaction | null>(null)
  const [auditResult, setAuditResult] = useState<any>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)

  // Form states
  const [campaignForm, setCampaignForm] = useState<{
    title: string
    slug: string
    defaultAmount: number
    description: string
    campaignType: 'fund' | 'event'
    eventId: string
    slugEdited: boolean
  }>({
    title: '',
    slug: '',
    defaultAmount: 100000,
    description: '',
    campaignType: 'fund',
    eventId: '',
    slugEdited: false,
  })
  const [expenseForm, setExpenseForm] = useState({
    category: 'materials',
    amount: 250000,
    reason: '',
    recipient: '',
    relatedEvent: '',
  })
  const [adjustForm, setAdjustForm] = useState<{
    direction: 'increase' | 'decrease'
    amount: number
    reason: string
    referenceEntryId: string
    memberCode: string
    memberName: string
  }>({
    direction: 'increase',
    amount: 100000,
    reason: '',
    referenceEntryId: '',
    memberCode: '',
    memberName: '',
  })
  const [reconcileForm, setReconcileForm] = useState({
    adjustedAmount: 0,
    reason: '',
  })
  const [unmatchedForm, setUnmatchedForm] = useState({
    campaignId: '',
    memberCode: '',
    adjustedAmount: 0,
    reason: '',
  })

  // Fetch initial data & real-time background sync (coalesced so concurrent events never pile up)
  const fetchData = async (silent = false) => {
    if (!canViewFinance) {
      if (!silent) setIsLoading(false)
      return
    }
    if (fetchInFlightRef.current) {
      await fetchInFlightRef.current
      if (!silent) setIsLoading(false)
      return
    }
    if (!silent) setIsLoading(true)
    const runFetch = (async () => {
      try {
        const res = await fetch('/api/finance/dashboard', {
          cache: 'no-store',
          headers: getFinanceAuthHeaders(),
        })
        const json = await res.json()
        if (res.ok && json.success) {
          lastFetchSuccessAtRef.current = Date.now()
          const nextLedger: FinancialLedgerEntry[] = json.data.ledger || []
          const nextIntents: PaymentIntentSummary[] = json.data.intents || []
          const nextUnmatched: UnmatchedSePayTransaction[] = json.data.unmatchedTransactions || []
          const nextStats: FinancialDashboardStats = json.data.stats

          // Detect newly arrived income, disputed, or unmatched SePay transactions during silent real-time sync
          if (hasInitializedRefsRef.current && silent) {
            const newIncomeEntries = nextLedger.filter(
              (e) => e.type === 'INCOME' && !knownLedgerIdsRef.current.has(e.id)
            )
            if (newIncomeEntries.length > 0) {
              const latest = newIncomeEntries[newIncomeEntries.length - 1]
              setActionMessage(
                `Đã nhận được +${latest.amount.toLocaleString('vi-VN')}đ (${latest.description})! Số dư quỹ hiện tại: ${nextStats.balance.toLocaleString('vi-VN')}đ.`
              )
            } else {
              const newDisputed = nextIntents.filter(
                (p) => p.status === 'disputed' && !knownDisputedIdsRef.current.has(p.id)
              )
              const newUnmatched = nextUnmatched.filter(
                (u) => !knownUnmatchedIdsRef.current.has(u.sepayId)
              )
              if (newDisputed.length > 0) {
                const latestDisputed = newDisputed[0]
                setActionMessage(
                  `SePay vừa nhận ${(latestDisputed.paidAmount || 0).toLocaleString('vi-VN')}đ từ ${latestDisputed.fullName} (Mã ${latestDisputed.paymentCode}) nhưng lệch mức thu — vui lòng bấm Đối soát / Điều chỉnh để cộng vào sổ cái.`
                )
              } else if (newUnmatched.length > 0 && (json.data.campaigns || []).length > 0) {
                const latestUnmatched = newUnmatched[0]
                setActionMessage(
                  `SePay vừa nhận +${latestUnmatched.amount.toLocaleString('vi-VN')}đ (SP-${latestUnmatched.sepayId}) chưa khớp mã tự động — vui lòng bấm "Khớp & Ghi Sổ quỹ" để cộng vào Sổ quỹ & Chiến dịch.`
                )
              }
            }
          }

          knownLedgerIdsRef.current = new Set(nextLedger.map((e) => e.id))
          knownDisputedIdsRef.current = new Set(
            nextIntents.filter((p) => p.status === 'disputed').map((p) => p.id)
          )
          knownUnmatchedIdsRef.current = new Set(nextUnmatched.map((u) => u.sepayId))
          hasInitializedRefsRef.current = true

          setStats(nextStats)
          setLedgerEntries(nextLedger)
          setCampaigns(json.data.campaigns || [])
          setExpenses(json.data.expenses || [])
          setAuditLogs(json.data.auditLogs || [])
          setPaymentIntents(nextIntents)
          setUnmatchedTransactions(nextUnmatched)
          setWebhookLogs(json.data.webhookLogs || [])
          if (json.data.integrityAudit) {
            setIntegrityAudit(json.data.integrityAudit)
          }
          if (json.data.sepayStatus) {
            setSepayStatus(json.data.sepayStatus)
          }
        }
      } catch (err) {
        if (!silent) console.error('Error fetching finance data:', err)
      } finally {
        if (!silent) setIsLoading(false)
      }
    })()

    fetchInFlightRef.current = runFetch
    try {
      await runFetch
    } finally {
      if (fetchInFlightRef.current === runFetch) {
        fetchInFlightRef.current = null
      }
    }
  }

  const handleSyncSePayNow = async () => {
    if (isSyncingSePay || !canViewFinance) return
    setIsSyncingSePay(true)
    try {
      const res = await fetch('/api/finance/sync-sepay', {
        method: 'POST',
        cache: 'no-store',
        headers: getFinanceAuthHeaders(),
      })
      const json = await res.json()
      if (json.message) {
        setActionMessage(json.message)
      }
      await fetchData()
    } catch (err: any) {
      alert(err?.message || 'Lỗi kết nối SePay API')
    } finally {
      setIsSyncingSePay(false)
    }
  }

  useEffect(() => {
    if (!canViewFinance) {
      setIsLoading(false)
      return
    }
    let active = true
    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let reconnectAttempt = 0
    let wasDisconnected = false
    let channelHealthy = false

    void fetchData()

    const pollId = setInterval(() => {
      if (document.visibilityState === 'visible') {
        if (channelHealthy && Date.now() - lastFetchSuccessAtRef.current < 8000) {
          return
        }
        void fetchData(true)
      }
    }, 5000)

    const triggerDebouncedFetch = (delayMs = 180) => {
      if (!active) return
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        if (active) void fetchData(true)
      }, delayMs)
    }

    let supabaseChannel: ReturnType<ReturnType<typeof createSupabaseBrowserClient>['channel']> | null = null
    let supabaseClient: ReturnType<typeof createSupabaseBrowserClient> | null = null

    const cleanupFinanceChannel = () => {
      channelHealthy = false
      if (supabaseClient && supabaseChannel) {
        const ch = supabaseChannel
        supabaseChannel = null
        try {
          void supabaseClient.removeChannel(ch)
        } catch {}
      } else {
        supabaseChannel = null
      }
    }

    const connectFinanceRealtime = () => {
      if (!active || supabaseChannel) return
      try {
        const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
        if (!supaUrl || supaUrl.includes('placeholder.supabase.co')) return
        supabaseClient = supabaseClient || createSupabaseBrowserClient()
        const channel = supabaseClient
          .channel('issac-finance-realtime')
          .on('broadcast', { event: 'finance_update' }, () => {
            triggerDebouncedFetch(180)
          })
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'settings' },
            (pgPayload: any) => {
              const rowKey = pgPayload?.new?.key || pgPayload?.old?.key
              if (!rowKey || rowKey === 'issac_finance_store_v2') {
                triggerDebouncedFetch(220)
              }
            }
          )

        supabaseChannel = channel
        channel.subscribe((status) => {
          if (!active) return
          if (status === 'SUBSCRIBED') {
            reconnectAttempt = 0
            channelHealthy = true
            if (reconnectTimer) {
              clearTimeout(reconnectTimer)
              reconnectTimer = null
            }
            if (wasDisconnected) {
              wasDisconnected = false
              triggerDebouncedFetch(80)
            }
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            channelHealthy = false
            wasDisconnected = true
            if (supabaseChannel === channel) {
              cleanupFinanceChannel()
              if (!reconnectTimer) {
                const delayMs = Math.min(8000, 1000 * Math.pow(2, reconnectAttempt))
                reconnectAttempt = Math.min(reconnectAttempt + 1, 3)
                reconnectTimer = setTimeout(() => {
                  reconnectTimer = null
                  connectFinanceRealtime()
                }, delayMs)
              }
            }
          }
        })
      } catch {
        channelHealthy = false
        wasDisconnected = true
      }
    }

    connectFinanceRealtime()

    const handleResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      if (!channelHealthy || !supabaseChannel) {
        reconnectAttempt = 0
        cleanupFinanceChannel()
        connectFinanceRealtime()
      }
      triggerDebouncedFetch(80)
    }

    window.addEventListener('online', handleResume)
    window.addEventListener('pageshow', handleResume)
    document.addEventListener('visibilitychange', handleResume)

    return () => {
      active = false
      clearInterval(pollId)
      if (debounceTimer) clearTimeout(debounceTimer)
      if (reconnectTimer) clearTimeout(reconnectTimer)
      window.removeEventListener('online', handleResume)
      window.removeEventListener('pageshow', handleResume)
      document.removeEventListener('visibilitychange', handleResume)
      cleanupFinanceChannel()
    }
  }, [
    canViewFinance,
    currentUser?.id,
    currentUser?.role,
    currentUser?.departmentCode,
    currentUser?.isCore,
  ])

  // Create Campaign (BCN opens immediately; Core Ban Nhan su submits for BCN final approval)
  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmittingAction || !canCreateCampaign) return
    setIsSubmittingAction(true)
    try {
      const normalizedSlug = toCampaignSlug(campaignForm.slug) || toCampaignSlug(campaignForm.title)
      const res = await fetch('/api/finance/campaigns', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getFinanceAuthHeaders(),
        },
        body: JSON.stringify({
          action: 'create',
          title: campaignForm.title,
          slug: normalizedSlug,
          defaultAmount: Number(campaignForm.defaultAmount),
          description: campaignForm.description,
          campaignType: campaignForm.campaignType,
          eventId: campaignForm.eventId || undefined,
          createdBy: currentUser?.name
            ? `${currentUser.name} (${currentUser.roleTitle || 'Ban Nhân sự'})`
            : 'Ban Quản trị',
          creatorRole: currentUser?.role || '',
          creatorDepartmentCode: currentUser?.departmentCode || '',
          creatorDepartmentName: currentUser?.departmentName || '',
          creatorRoleTitle: currentUser?.roleTitle || '',
          creatorIsCore: Boolean(currentUser?.isCore || isCoreBanNhanSu),
        }),
      })
      const json = await res.json()
      if (res.ok && json.success) {
        const created: FundCampaign = json.data
        setActionMessage(
          created.approvalStatus === 'pending_bcn'
            ? `Đã gửi đề xuất "${created.title}" (${created.defaultAmount.toLocaleString('vi-VN')}đ) chờ Ban Chủ nhiệm duyệt cuối trước khi mở cổng VietQR.`
            : `Đã tạo "${created.title}" (${created.defaultAmount.toLocaleString('vi-VN')}đ) — Cổng thanh toán: /dong-quy/${created.slug}`
        )
        setShowCreateCampaignModal(false)
        setCampaignForm({
          title: '',
          slug: '',
          defaultAmount: 100000,
          description: '',
          campaignType: 'fund',
          eventId: '',
          slugEdited: false,
        })
        await fetchData()
      } else {
        alert(json.error || 'Lỗi khi tạo chiến dịch')
      }
    } catch (err: any) {
      alert(err.message)
    } finally {
      setIsSubmittingAction(false)
    }
  }

  // Final Approval / Rejection by BCN for Fund Campaigns
  const handleApproveCampaign = async (camp: FundCampaign) => {
    if (!canApproveCampaign || isSubmittingAction) return
    setIsSubmittingAction(true)
    try {
      const res = await fetch('/api/finance/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getFinanceAuthHeaders() },
        body: JSON.stringify({
          action: 'approve',
          campaignId: camp.id,
          approverName: currentUser?.name || 'Ban Chủ nhiệm',
          approverRole: currentUser?.role || '',
          approverDepartmentCode: currentUser?.departmentCode || '',
          approverRoleTitle: currentUser?.roleTitle || 'Ban Chủ nhiệm',
          approverIsCore: Boolean(currentUser?.isCore),
        }),
      })
      const json = await res.json()
      if (res.ok && json.success) {
        setActionMessage(json.message || `Đã duyệt cuối chiến dịch "${camp.title}".`)
        await fetchData()
      } else {
        alert(json.error || 'Không thể duyệt chiến dịch này.')
      }
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi duyệt chiến dịch')
    } finally {
      setIsSubmittingAction(false)
    }
  }

  const handleRejectCampaign = async (camp: FundCampaign) => {
    if (!canApproveCampaign || isSubmittingAction) return
    const reason =
      typeof window !== 'undefined'
        ? window.prompt(`Nhập lý do từ chối chiến dịch "${camp.title}" (tùy chọn):`)
        : ''
    if (reason === null) return
    setIsSubmittingAction(true)
    try {
      const res = await fetch('/api/finance/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getFinanceAuthHeaders() },
        body: JSON.stringify({
          action: 'reject',
          campaignId: camp.id,
          approverName: currentUser?.name || 'Ban Chủ nhiệm',
          approverRole: currentUser?.role || '',
          approverDepartmentCode: currentUser?.departmentCode || '',
          approverRoleTitle: currentUser?.roleTitle || 'Ban Chủ nhiệm',
          approverIsCore: Boolean(currentUser?.isCore),
          reason: reason.trim() || undefined,
        }),
      })
      const json = await res.json()
      if (res.ok && json.success) {
        setActionMessage(json.message || `Đã từ chối chiến dịch "${camp.title}".`)
        await fetchData()
      } else {
        alert(json.error || 'Không thể từ chối chiến dịch này.')
      }
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi từ chối chiến dịch')
    } finally {
      setIsSubmittingAction(false)
    }
  }

  // Create Expense Request
  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canCreateCampaign) return
    try {
      const res = await fetch('/api/finance/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getFinanceAuthHeaders() },
        body: JSON.stringify({
          action: 'create',
          ...expenseForm,
          creatorId: currentUser?.id || '23070691',
          creatorName: currentUser?.name || 'Ban Quản trị',
          creatorRole: currentUser?.role || '',
          creatorDepartmentCode: currentUser?.departmentCode || '',
          creatorIsCore: Boolean(currentUser?.isCore || isCoreBanNhanSu),
        }),
      })
      const json = await res.json()
      if (res.ok && json.success) {
        setActionMessage('Đề xuất chi quỹ đã được gửi để Ban Chủ nhiệm phê duyệt.')
        setShowExpenseModal(false)
        fetchData()
      } else {
        alert(json.error || 'Lỗi khi gửi đề xuất chi')
      }
    } catch (err: any) {
      alert(err.message)
    }
  }

  // Approve Expense with segregation of duties check (BCN only)
  const handleApproveExpense = async (expense: ExpenseRequest) => {
    if (!canManageFinance) {
      alert('Chỉ Ban Chủ nhiệm mới có quyền phê duyệt chi quỹ.')
      return
    }
    try {
      const approverId = currentUser?.id || '22073125'
      const approverName = currentUser?.name || 'Ban Chủ nhiệm'

      if (expense.creatorId === approverId) {
        alert(
          'Vi phạm nguyên tắc phân tách nhiệm vụ (Segregation of Duties): Bạn là người tạo đề xuất này, không thể tự phê duyệt khoản chi của chính mình!'
        )
        return
      }

      const res = await fetch('/api/finance/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getFinanceAuthHeaders() },
        body: JSON.stringify({
          action: 'approve',
          expenseId: expense.id,
          approverId,
          approverName,
          approverRole: currentUser?.roleTitle || 'Ban Chủ nhiệm',
          approverAuthRole: currentUser?.role || '',
          approverDepartmentCode: currentUser?.departmentCode || '',
        }),
      })
      const json = await res.json()
      if (res.ok && json.success) {
        setActionMessage('Khoản chi đã được duyệt và ghi sổ cái bất biến.')
        fetchData()
      } else {
        alert(json.error || 'Lỗi khi duyệt khoản chi')
      }
    } catch (err: any) {
      alert(err.message)
    }
  }

  // Verify Hash Chain
  const handleVerifyLedger = async () => {
    if (!canViewFinance) return
    try {
      const res = await fetch('/api/finance/verify-ledger', {
        headers: getFinanceAuthHeaders(),
      })
      const json = await res.json()
      setAuditResult(json)
      setShowAuditModal(true)
    } catch (err: any) {
      alert(err.message)
    }
  }

  // Direct Ledger Adjustment (+ / -) (BCN only)
  const handleAdjustLedger = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isSubmittingAction || !canManageFinance) return
    setIsSubmittingAction(true)
    try {
      const res = await fetch('/api/finance/ledger-adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getFinanceAuthHeaders() },
        body: JSON.stringify({
          ...adjustForm,
          amount: Number(adjustForm.amount),
          actor: currentUser?.name
            ? `${currentUser.name} (${currentUser.roleTitle || 'Ban Chủ nhiệm'})`
            : 'Ban Chủ nhiệm (Điều chỉnh)',
          actorRole: currentUser?.role || '',
          actorDepartmentCode: currentUser?.departmentCode || '',
          actorRoleTitle: currentUser?.roleTitle || '',
          actorIsCore: Boolean(currentUser?.isCore),
        }),
      })
      const json = await res.json()
      if (res.ok && json.success) {
        setActionMessage(json.message)
        setShowAdjustModal(false)
        setAdjustForm({
          direction: 'increase',
          amount: 100000,
          reason: '',
          referenceEntryId: '',
          memberCode: '',
          memberName: '',
        })
        await fetchData()
      } else {
        alert(json.error || 'Lỗi khi ghi bút toán điều chỉnh')
      }
    } catch (err: any) {
      alert(err.message)
    } finally {
      setIsSubmittingAction(false)
    }
  }

  // Full Reset to 0đ clean slate (BCN only)
  const handleResetFinanceData = async () => {
    if (isSubmittingAction || !canManageFinance) return
    setIsSubmittingAction(true)
    try {
      const res = await fetch('/api/finance/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getFinanceAuthHeaders() },
        cache: 'no-store',
        body: JSON.stringify({
          confirm: true,
          actor: currentUser?.name
            ? `${currentUser.name} (${currentUser.roleTitle || 'Ban Chủ nhiệm'})`
            : 'Ban Chủ nhiệm',
          actorRole: currentUser?.role || '',
          actorDepartmentCode: currentUser?.departmentCode || '',
          actorRoleTitle: currentUser?.roleTitle || '',
          actorIsCore: Boolean(currentUser?.isCore),
        }),
      })
      const json = await res.json()
      if (res.ok && json.success) {
        knownLedgerIdsRef.current = new Set()
        knownDisputedIdsRef.current = new Set()
        knownUnmatchedIdsRef.current = new Set()
        expiredSyncTriggeredRef.current = new Set()
        setPaidCampaignFilter('all')
        setFilterType('all')
        setSearchTerm('')
        setTrackingPage(1)
        setShowResetModal(false)
        setActionMessage(
          'Đã reset toàn bộ dữ liệu tài chính về 0đ. Hãy bấm "Điều chỉnh sổ cái" để nhập số dư quỹ CLB hiện tại.'
        )
        await fetchData()
      } else {
        alert(json.error || 'Lỗi khi reset dữ liệu tài chính')
      }
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi reset dữ liệu tài chính')
    } finally {
      setIsSubmittingAction(false)
    }
  }

  // Suggest matching club member & campaign from raw SePay bank transfer memo
  const findSuggestedMemberForTransfer = (content: string) => {
    const normContent = normalizeMemberText(content)
    if (!normContent) return null
    for (const m of clubMembers) {
      const sid = (m.student_id || '').trim().toLowerCase()
      const mcode = (m.member_code || '').trim().toLowerCase()
      const normName = normalizeMemberText(m.full_name)
      if ((sid && normContent.includes(sid)) || (mcode && normContent.includes(mcode))) {
        return m
      }
      if (normName && normName.length >= 6 && normContent.includes(normName)) {
        return m
      }
    }
    return null
  }

  const handleOpenReconcileUnmatched = (tx: UnmatchedSePayTransaction) => {
    const suggestedMember = findSuggestedMemberForTransfer(tx.content || '')
    const activeCamps = campaigns.filter(
      (c) => c.status === 'active' && (c.approvalStatus || 'approved') === 'approved'
    )
    const pool = activeCamps.length > 0 ? activeCamps : campaigns
    const matchedCamp = pool.find((c) => c.defaultAmount === tx.amount) || pool[0]
    setReconcilingUnmatched(tx)
    setUnmatchedForm({
      campaignId: matchedCamp?.id || '',
      memberCode: suggestedMember?.member_code || '',
      adjustedAmount: tx.amount,
      reason: `Đối soát chuyển khoản SePay ${tx.sepayTransactionId}: ${tx.content || 'Thu quỹ CLB'}`,
    })
  }

  const handleReconcileUnmatchedSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reconcilingUnmatched || isSubmittingAction || !canManageFinance) return
    setIsSubmittingAction(true)
    try {
      const selectedMember = clubMembers.find((m) => m.member_code === unmatchedForm.memberCode)
      const res = await fetch('/api/finance/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getFinanceAuthHeaders() },
        body: JSON.stringify({
          sepayId: reconcilingUnmatched.sepayId,
          campaignId: unmatchedForm.campaignId,
          memberCode: selectedMember?.member_code,
          fullName: selectedMember?.full_name,
          studentId: selectedMember?.student_id,
          adjustedAmount: Number(unmatchedForm.adjustedAmount),
          reason: unmatchedForm.reason,
          actor: currentUser?.name
            ? `${currentUser.name} (${currentUser.roleTitle || 'Ban Chủ nhiệm'})`
            : 'Ban Chủ nhiệm (Đối soát)',
          actorRole: currentUser?.role || '',
          actorDepartmentCode: currentUser?.departmentCode || '',
          actorRoleTitle: currentUser?.roleTitle || '',
          actorIsCore: Boolean(currentUser?.isCore),
        }),
      })
      const json = await res.json()
      if (res.ok && json.success) {
        setActionMessage(json.message)
        setReconcilingUnmatched(null)
        await fetchData()
      } else {
        alert(json.error || 'Lỗi khi đối soát giao dịch SePay')
      }
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi đối soát giao dịch SePay')
    } finally {
      setIsSubmittingAction(false)
    }
  }

  const handleDismissUnmatched = async (tx: UnmatchedSePayTransaction) => {
    if (dismissingSepayId || !canManageFinance) return
    setDismissingSepayId(tx.sepayId)
    try {
      const res = await fetch('/api/finance/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getFinanceAuthHeaders() },
        body: JSON.stringify({
          action: 'dismiss_unmatched',
          sepayId: tx.sepayId,
          reason: 'Giao dịch cá nhân / không thuộc khoản thu quỹ CLB',
          actor: currentUser?.name
            ? `${currentUser.name} (${currentUser.roleTitle || 'Ban Chủ nhiệm'})`
            : 'Ban Chủ nhiệm',
        }),
      })
      const json = await res.json()
      if (res.ok && json.success) {
        setUnmatchedTransactions((prev) => prev.filter((item) => item.sepayId !== tx.sepayId))
        setActionMessage(json.message)
        await fetchData(true)
      } else {
        alert(json.error || 'Không thể ẩn giao dịch này')
      }
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi ẩn giao dịch')
    } finally {
      setDismissingSepayId(null)
    }
  }

  // Open Reconciliation / Adjustment modal for a Disputed or Pending intent
  const handleOpenReconcile = (intent: PaymentIntentSummary) => {
    setReconcilingIntent(intent)
    setReconcileForm({
      adjustedAmount: intent.paidAmount ?? intent.amount,
      reason:
        intent.status === 'disputed'
          ? `Xác nhận số tiền thực nhận qua SePay (${(intent.paidAmount ?? intent.amount).toLocaleString('vi-VN')}đ)`
          : 'Xác nhận thủ công & cộng vào sổ quỹ',
    })
  }

  const handleReconcileSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reconcilingIntent || isSubmittingAction || !canManageFinance) return
    setIsSubmittingAction(true)
    try {
      const res = await fetch('/api/finance/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getFinanceAuthHeaders() },
        body: JSON.stringify({
          intentId: reconcilingIntent.id,
          adjustedAmount: Number(reconcileForm.adjustedAmount),
          reason: reconcileForm.reason,
          actor: currentUser?.name
            ? `${currentUser.name} (${currentUser.roleTitle || 'Ban Chủ nhiệm'})`
            : 'Ban Chủ nhiệm (Đối soát)',
          actorRole: currentUser?.role || '',
          actorDepartmentCode: currentUser?.departmentCode || '',
          actorRoleTitle: currentUser?.roleTitle || '',
          actorIsCore: Boolean(currentUser?.isCore),
        }),
      })
      const json = await res.json()
      if (res.ok && json.success) {
        setActionMessage(json.message)
        setReconcilingIntent(null)
        await fetchData()
      } else {
        alert(json.error || 'Lỗi khi đối soát giao dịch')
      }
    } catch (err: any) {
      alert(err.message)
    } finally {
      setIsSubmittingAction(false)
    }
  }

  // Auto-countdown & auto-cancel stale pending intents cleanly when timer elapses
  useEffect(() => {
    const activePending = paymentIntents.filter(
      (p) => p.status === 'pending' || p.status === 'confirming'
    )
    if (activePending.length === 0) return

    const timer = setInterval(() => {
      const current = Date.now()
      setNowMs(current)
      let newlyExpired = false
      for (const item of activePending) {
        if (
          item.expiresAt &&
          new Date(item.expiresAt).getTime() <= current &&
          !expiredSyncTriggeredRef.current.has(item.id)
        ) {
          expiredSyncTriggeredRef.current.add(item.id)
          newlyExpired = true
        }
      }
      if (newlyExpired) {
        void fetchData(true)
      }
    }, 1000)

    return () => clearInterval(timer)
  }, [paymentIntents])

  // Cancel & Delete an unpaid/pending/disputed payment intent manually (BCN only)
  const handleDeletePendingIntent = async (intent: PaymentIntentSummary) => {
    if (deletingIntentId || !canManageFinance) return
    setDeletingIntentId(intent.id)
    try {
      const actor = currentUser
        ? `${currentUser.name} (${currentUser.roleTitle || 'Ban Chủ nhiệm'})`
        : 'Ban Chủ nhiệm'
      const res = await fetch(
        `/api/finance/payment-intent?id=${encodeURIComponent(intent.id)}&actor=${encodeURIComponent(actor)}`,
        { method: 'DELETE', cache: 'no-store', headers: getFinanceAuthHeaders() }
      )
      const json = await res.json()
      if (res.ok && json.success) {
        setPaymentIntents((prev) => prev.filter((p) => p.id !== intent.id))
        setActionMessage(json.message || `Đã hủy và xóa mã ${intent.paymentCode}.`)
        await fetchData(true)
      } else {
        alert(json.error || 'Không thể xóa giao dịch này.')
      }
    } catch (err: any) {
      alert(err?.message || 'Lỗi khi xóa giao dịch.')
    } finally {
      setDeletingIntentId(null)
    }
  }

  // Filter ledger entries
  const filteredEntries = ledgerEntries.filter((entry) => {
    const isIncomeEntry =
      entry.type === 'INCOME' ||
      (entry.type === 'ADJUSTMENT' && entry.adjustmentDirection === 'increase')
    if (filterType === 'income' && !isIncomeEntry) return false
    if (filterType === 'expense' && isIncomeEntry) return false
    if (filterType === 'adjusted' && entry.status !== 'adjusted') return false
    if (searchTerm) {
      const term = searchTerm.toLowerCase()
      const matchText = `${entry.id} ${entry.description} ${entry.memberName || ''} ${entry.memberCode || ''} ${entry.sepayTransactionId || ''}`.toLowerCase()
      if (!matchText.includes(term)) return false
    }
    return true
  })

  // Disputed & Unexpired Pending Payment Intents (expired intents auto-cancel and disappear)
  const disputedIntents = paymentIntents.filter((p) => p.status === 'disputed')
  const pendingIntents = paymentIntents.filter(
    (p) =>
      (p.status === 'pending' || p.status === 'confirming') &&
      (!p.expiresAt || new Date(p.expiresAt).getTime() > nowMs)
  )

  // Combined list of members who paid successfully (from real intents + member-linked ledger entries)
  const paidMemberRecords = (() => {
    const records: Array<{
      key: string
      fullName: string
      studentId: string
      memberCode: string
      campaignId: string
      campaignTitle: string
      amount: number
      paymentCode: string
      sepayTransactionId: string
      paidAt: string
      sourceLabel: string
    }> = []
    const seenPaymentCodes = new Set<string>()

    for (const p of paymentIntents) {
      if (p.status !== 'success') continue
      if (p.paymentCode) seenPaymentCodes.add(p.paymentCode.toUpperCase())
      const isAdjusted = Boolean(
        ledgerEntries.some(
          (l) => l.paymentCode === p.paymentCode && l.status === 'adjusted'
        )
      )
      records.push({
        key: p.id,
        fullName: p.fullName,
        studentId: p.studentId,
        memberCode: p.memberCode,
        campaignId: p.campaignId,
        campaignTitle: p.campaignTitle,
        amount: p.paidAmount ?? p.amount,
        paymentCode: p.paymentCode,
        sepayTransactionId: p.sepayTransactionId
          ? p.sepayTransactionId.startsWith('SP-')
            ? p.sepayTransactionId
            : `SP-${p.sepayTransactionId}`
          : 'SePay Verified',
        paidAt: formatVietnamDateTimeWithSeconds(p.paidAt || p.updatedAt || p.createdAt),
        sourceLabel: isAdjusted ? 'Đã điều chỉnh & cộng quỹ' : 'Đã nhận qua SePay',
      })
    }

    for (const entry of [...ledgerEntries].reverse()) {
      if (entry.type !== 'INCOME') continue
      if (!entry.memberCode && !entry.memberName && !entry.paymentCode) continue
      const pCode = (entry.paymentCode || '').toUpperCase()
      if (pCode && seenPaymentCodes.has(pCode)) continue
      if (pCode) seenPaymentCodes.add(pCode)

      records.push({
        key: `ledger-${entry.id}`,
        fullName: entry.memberName || entry.memberCode || 'Thành viên CLB',
        studentId: '-',
        memberCode: entry.memberCode || '-',
        campaignId: entry.campaignId || '',
        campaignTitle: entry.campaignTitle || entry.categoryLabel || entry.description,
        amount: entry.amount,
        paymentCode: entry.paymentCode || entry.id,
        sepayTransactionId: entry.sepayTransactionId || entry.id,
        paidAt: formatVietnamDateTimeWithSeconds(entry.timestamp),
        sourceLabel: entry.status === 'adjusted' ? 'Đã điều chỉnh & cộng quỹ' : 'Đã ghi sổ quỹ',
      })
    }

    return records
  })()

  const isEventCampaign = (camp: FundCampaign) =>
    camp.campaignType === 'event' ||
    Boolean(camp.eventId) ||
    camp.slug.startsWith('su-kien-') ||
    camp.title.toLowerCase().includes('sự kiện')

  const slugCounts = campaigns.reduce((acc, c) => {
    acc.set(c.slug, (acc.get(c.slug) || 0) + 1)
    return acc
  }, new Map<string, number>())

  const getCampaignPortalUrl = (camp: FundCampaign) =>
    (slugCounts.get(camp.slug) || 0) > 1
      ? `/dong-quy/${encodeURIComponent(camp.slug)}?cid=${encodeURIComponent(camp.id)}`
      : `/dong-quy/${encodeURIComponent(camp.slug)}`

  const visibleCampaigns =
    activeTab === 'events' ? campaigns.filter(isEventCampaign) : campaigns

  const trackingSummary = buildCampaignTrackingSummary({
    clubMembers,
    paidRecords: paidMemberRecords,
    campaigns,
    activeIntents: [...disputedIntents, ...pendingIntents],
    activeTab,
    selectedCampaignId: paidCampaignFilter,
    isEventCampaign,
  })

  const normalizedTrackingSearch = normalizeMemberText(paidSearchTerm)

  const filteredPaidRows: PaidTrackingItem[] = trackingSummary.scopedPaidRecords.filter((item) => {
    if (paidDeptFilter !== 'all' && item.departmentSlug !== paidDeptFilter) {
      return false
    }
    if (normalizedTrackingSearch) {
      const text = normalizeMemberText(
        `${item.fullName} ${item.studentId} ${item.memberCode} ${item.departmentName || ''} ${item.campaignTitle} ${item.paymentCode} ${item.sepayTransactionId}`
      )
      if (!text.includes(normalizedTrackingSearch)) return false
    }
    return true
  })

  const filteredUnpaidRows: UnpaidTrackingItem[] = trackingSummary.unpaidMembers.filter((item) => {
    if (paidDeptFilter !== 'all' && item.departmentSlug !== paidDeptFilter) {
      return false
    }
    if (normalizedTrackingSearch) {
      const text = normalizeMemberText(
        `${item.fullName} ${item.studentId} ${item.memberCode} ${item.departmentName} ${item.position} ${item.phone || ''} ${item.allMissingTitles.join(' ')} ${item.pendingPaymentCode || ''} ${item.statusLabel}`
      )
      if (!text.includes(normalizedTrackingSearch)) return false
    }
    return true
  })

  type UnifiedTrackingRow =
    | { kind: 'paid'; item: PaidTrackingItem }
    | { kind: 'unpaid'; item: UnpaidTrackingItem }

  const displayedTrackingRows: UnifiedTrackingRow[] =
    paidStatusFilter === 'paid'
      ? filteredPaidRows.map((item) => ({ kind: 'paid', item }))
      : paidStatusFilter === 'unpaid'
      ? filteredUnpaidRows.map((item) => ({ kind: 'unpaid', item }))
      : [
          ...filteredPaidRows.map((item) => ({ kind: 'paid' as const, item })),
          ...filteredUnpaidRows.map((item) => ({ kind: 'unpaid' as const, item })),
        ]

  const trackingTotalPages =
    trackingPageSize === 0
      ? 1
      : Math.max(1, Math.ceil(displayedTrackingRows.length / trackingPageSize))
  const safeTrackingPage = Math.min(trackingPage, trackingTotalPages)
  const trackingStartIdx = trackingPageSize === 0 ? 0 : (safeTrackingPage - 1) * trackingPageSize
  const paginatedTrackingRows =
    trackingPageSize === 0
      ? displayedTrackingRows
      : displayedTrackingRows.slice(trackingStartIdx, trackingStartIdx + trackingPageSize)

  const selectedTrackingCampaign =
    paidCampaignFilter !== 'all'
      ? campaigns.find((c) => c.id === paidCampaignFilter) || null
      : trackingSummary.targetCampaigns.length === 1
      ? trackingSummary.targetCampaigns[0]
      : null

  const trackingProgressPercent =
    trackingSummary.totalRosterCount > 0
      ? Math.min(
          100,
          Math.round((trackingSummary.rosterPaidCount / trackingSummary.totalRosterCount) * 100)
        )
      : 0

  const handleCopyUnpaidList = () => {
    const campaignLabel =
      selectedTrackingCampaign?.title ||
      (activeTab === 'events' ? 'Chiến dịch sự kiện' : 'Tất cả chiến dịch đang mở')
    const text = formatUnpaidCopyText(filteredUnpaidRows, campaignLabel)
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(text)
    }
    setActionMessage(
      `Đã sao chép danh sách ${filteredUnpaidRows.length} thành viên chưa đóng (${campaignLabel}) vào bộ nhớ tạm.`
    )
  }

  // Hash info of last entry for footer
  const lastEntry = ledgerEntries.length > 0 ? ledgerEntries[ledgerEntries.length - 1] : null

  if (!canViewFinance) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/90 p-8 sm:p-12 text-center max-w-lg mx-auto my-12 shadow-sm space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200/90 flex items-center justify-center mx-auto shadow-2xs">
          <Lock className="w-8 h-8 text-amber-600" />
        </div>
        <div className="space-y-2">
          <h2 className="text-xl font-black text-[#061651]">Quyền Hạn Hạn Chế</h2>
          <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
            Chức năng Sổ quỹ &amp; Kiểm toán giao dịch chỉ dành riêng cho <strong>Ban Chủ nhiệm</strong> và <strong>Core Ban Nhân sự</strong>. Các ban khác và thành viên thường không có quyền xem sổ cái hay tạo sự kiện thu quỹ.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6 pb-12 font-sans antialiased text-slate-800">
      {/* Action Notification Toast */}
      {actionMessage && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between shadow-sm animate-in fade-in">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>{actionMessage}</span>
          </div>
          <button
            onClick={() => setActionMessage(null)}
            className="text-emerald-700 hover:text-emerald-900 text-xs underline"
          >
            Đóng
          </button>
        </div>
      )}

      {/* ======================================================== */}
      {/* 1. TOP HEADER & ACTION TRIGGERS (MembersView Style 3)    */}
      {/* ======================================================== */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-1">
        <div>
          <h1 className="text-2xl sm:text-[28px] font-extrabold text-[#061651] tracking-tight leading-tight">
            Sổ quỹ &amp; Kiểm toán giao dịch
          </h1>
          <p className="text-xs sm:text-[13px] text-[#64748B] mt-1 font-normal">
            Quản lý thu, chi nội bộ CLB Đại sứ sinh viên iSSAC.
          </p>
        </div>

        {/* Action Triggers */}
        <div className="flex flex-wrap items-center gap-2.5 flex-shrink-0 self-start md:self-center">
          {canManageFinance && (
            <button
              type="button"
              onClick={() => setShowResetModal(true)}
              className="px-3.5 py-2.5 rounded-xl bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 hover:border-rose-300 font-bold text-xs sm:text-[13px] transition shadow-2xs hover:shadow-xs flex items-center gap-1.5 whitespace-nowrap active:scale-95 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4 flex-shrink-0" />
              <span>Reset dữ liệu</span>
            </button>
          )}

          {canManageFinance && (
            <button
              type="button"
              onClick={() => {
                setAdjustForm({
                  direction: 'increase',
                  amount: 100000,
                  reason: '',
                  referenceEntryId: '',
                  memberCode: '',
                  memberName: '',
                })
                setShowAdjustModal(true)
              }}
              className="px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-[#061651] border border-slate-200/90 hover:border-slate-300 font-bold text-xs sm:text-[13px] transition shadow-2xs hover:shadow-xs flex items-center gap-1.5 whitespace-nowrap active:scale-95 cursor-pointer"
            >
              <SlidersHorizontal className="w-4 h-4 text-[#16A34A] flex-shrink-0" />
              <span>Điều chỉnh sổ cái</span>
            </button>
          )}

          {canCreateCampaign && (
            <button
              type="button"
              onClick={() => setShowExpenseModal(true)}
              className="px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-[#061651] border border-slate-200/90 hover:border-slate-300 font-bold text-xs sm:text-[13px] transition shadow-2xs hover:shadow-xs flex items-center gap-1.5 whitespace-nowrap active:scale-95 cursor-pointer"
            >
              <Plus className="w-4 h-4 text-[#D97706] flex-shrink-0" />
              <span>Đề xuất chi</span>
            </button>
          )}

          {canCreateCampaign && (
            <button
              type="button"
              onClick={() => setShowCreateCampaignModal(true)}
              className="px-4 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold text-xs sm:text-[13px] transition shadow-xs hover:shadow flex items-center gap-1.5 whitespace-nowrap active:scale-95 cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.2] flex-shrink-0" />
              <span>{canApproveCampaign ? 'Tạo chiến dịch' : 'Đề xuất tạo chiến dịch'}</span>
            </button>
          )}
        </div>
      </div>

      {/* ======================================================== */}
      {/* 2. 4 KPI STATS CARDS (MembersView Pastel Aesthetic)       */}
      {/* ======================================================== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Card 1: Tổng thu */}
        <div className="h-full p-3 sm:p-5 rounded-2xl bg-[#F0F9FF] dark:bg-sky-950/35 flex items-center justify-between gap-2 border border-slate-200/70 dark:border-slate-800 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.1)] hover:-translate-y-0.5 transition-all duration-200">
          <div className="space-y-1 min-w-0 flex-1">
            <span className="text-[11px] sm:text-[13px] font-medium text-slate-600 dark:text-slate-300 block leading-tight">
              Tổng thu
            </span>
            <div className="text-[15px] min-[380px]:text-base sm:text-2xl lg:text-[26px] font-black text-[#0284C7] dark:text-sky-400 tracking-tight leading-tight py-0.5 break-words">
              {stats.totalIncome.toLocaleString('vi-VN')}đ
            </div>
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-sky-300/70 dark:border-sky-700/70 bg-white/70 dark:bg-slate-800 flex items-center justify-center text-[#0284C7] dark:text-sky-400 shrink-0">
            <ArrowUpRight className="w-4 h-4 sm:w-4.5 sm:h-4.5 stroke-[1.75]" />
          </div>
        </div>

        {/* Card 2: Tổng chi */}
        <div className="h-full p-3 sm:p-5 rounded-2xl bg-[#FFFBEB] dark:bg-amber-950/35 flex items-center justify-between gap-2 border border-slate-200/70 dark:border-slate-800 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.1)] hover:-translate-y-0.5 transition-all duration-200">
          <div className="space-y-1 min-w-0 flex-1">
            <span className="text-[11px] sm:text-[13px] font-medium text-slate-600 dark:text-slate-300 block leading-tight">
              Tổng chi
            </span>
            <div className="text-[15px] min-[380px]:text-base sm:text-2xl lg:text-[26px] font-black text-[#D97706] dark:text-amber-400 tracking-tight leading-tight py-0.5 break-words">
              {stats.totalExpense.toLocaleString('vi-VN')}đ
            </div>
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-amber-300/70 dark:border-amber-700/70 bg-white/70 dark:bg-slate-800 flex items-center justify-center text-[#D97706] dark:text-amber-400 shrink-0">
            <ArrowDownRight className="w-4 h-4 sm:w-4.5 sm:h-4.5 stroke-[1.75]" />
          </div>
        </div>

        {/* Card 3: Số dư ghi sổ */}
        <div className="h-full p-3 sm:p-5 rounded-2xl bg-[#F0FDF4] dark:bg-emerald-950/35 flex items-center justify-between gap-2 border border-slate-200/70 dark:border-slate-800 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.1)] hover:-translate-y-0.5 transition-all duration-200">
          <div className="space-y-1 min-w-0 flex-1">
            <span className="text-[11px] sm:text-[13px] font-medium text-slate-600 dark:text-slate-300 block leading-tight">
              Số dư ghi sổ
            </span>
            <div className="text-[15px] min-[380px]:text-base sm:text-2xl lg:text-[26px] font-black text-[#16A34A] dark:text-emerald-400 tracking-tight leading-tight py-0.5 break-words">
              {stats.balance.toLocaleString('vi-VN')}đ
            </div>
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-emerald-300/70 dark:border-emerald-700/70 bg-white/70 dark:bg-slate-800 flex items-center justify-center text-[#16A34A] dark:text-emerald-400 shrink-0">
            <Wallet className="w-4 h-4 sm:w-4.5 sm:h-4.5 stroke-[1.75]" />
          </div>
        </div>

        {/* Card 4: Chờ đối soát */}
        <a
          href="#finance-reconcile-section"
          className="h-full p-3 sm:p-5 rounded-2xl bg-[#FAF5FF] dark:bg-purple-950/35 flex items-center justify-between gap-2 border border-slate-200/70 dark:border-slate-800 hover:border-purple-300 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.1)] hover:-translate-y-0.5 transition-all duration-200"
        >
          <div className="space-y-1 min-w-0 flex-1">
            <span className="text-[11px] sm:text-[13px] font-medium text-slate-600 dark:text-slate-300 block leading-tight">
              Chờ đối soát
            </span>
            <div className="text-lg sm:text-2xl lg:text-[26px] font-black text-[#9333EA] dark:text-purple-400 tracking-tight leading-none py-0.5">
              {stats.pendingReconciliationCount}
            </div>
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-purple-300/70 dark:border-purple-700/70 bg-white/70 dark:bg-slate-800 flex items-center justify-center text-[#9333EA] dark:text-purple-400 shrink-0">
            <Hourglass className="w-4 h-4 sm:w-4.5 sm:h-4.5 stroke-[1.75]" />
          </div>
        </a>
      </div>

      {/* ======================================================== */}
      {/* 3. SUBTABS BAR (MembersView Pill Bar Aesthetic)          */}
      {/* ======================================================== */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-[0_2px_12px_rgba(0,0,0,0.04)] px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar max-w-full pb-1 sm:pb-0">
          {[
            { id: 'fund' as const, label: 'Quỹ CLB', icon: Coins, count: paidMemberRecords.length },
            {
              id: 'events' as const,
              label: 'Thanh toán sự kiện',
              icon: Calendar,
              count: campaigns.filter(isEventCampaign).length,
            },
            {
              id: 'ledger' as const,
              label: 'Sổ cái giao dịch',
              icon: BookOpen,
              count: ledgerEntries.length,
              targetId: 'finance-ledger-section',
            },
            {
              id: 'permissions' as const,
              label: 'Phân quyền',
              icon: Users,
              targetId: 'finance-permissions-section',
            },
            { id: 'audit' as const, label: 'Kiểm toán', icon: ShieldCheck },
          ].map((tab) => {
            const isSelected = activeTab === tab.id
            const TabIcon = tab.icon
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id)
                  if (tab.id === 'fund' || tab.id === 'events') {
                    setTrackingPage(1)
                  }
                  if (tab.id === 'audit') {
                    void handleVerifyLedger()
                  } else if (tab.targetId) {
                    document.getElementById(tab.targetId)?.scrollIntoView({ behavior: 'smooth' })
                  }
                }}
                className={`px-3 sm:px-3.5 py-1.5 rounded-full text-xs transition-all whitespace-nowrap flex items-center gap-1.5 flex-shrink-0 cursor-pointer ${
                  isSelected
                    ? 'bg-[#0284C7] text-white font-bold shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 font-medium'
                }`}
              >
                <TabIcon className="w-3.5 h-3.5 flex-shrink-0" />
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      isSelected ? 'bg-white/20 text-white' : 'bg-slate-200/90 text-slate-700'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <div className="text-xs text-slate-500 font-medium flex flex-wrap items-center gap-1.5 self-start sm:self-auto px-1">
          <span>Hiển thị:</span>
          <strong className="text-[#061651] dark:text-white font-bold">{filteredPaidRows.length}</strong>
          <span>đã đóng</span>
          <span className="text-slate-300 select-none">|</span>
          <strong className="text-[#D97706] font-bold">{filteredUnpaidRows.length}</strong>
          <span>chưa đóng</span>
          <span className="text-slate-300 select-none">|</span>
          <strong className="text-[#061651] dark:text-white font-bold">{filteredEntries.length}</strong>
          <span>bút toán</span>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 3B. RECONCILIATION & PENDING ADJUSTMENT BANNER (FULL W)  */}
      {/* ======================================================== */}
      {(disputedIntents.length > 0 || pendingIntents.length > 0 || unmatchedTransactions.length > 0) && (
        <div
          id="finance-reconcile-section"
          className="bg-white rounded-2xl p-4 sm:p-5 border border-purple-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.04)] space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-full border border-purple-200 bg-purple-50 text-purple-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold text-[#061651]">
                  Giao dịch SePay chờ đối soát &amp; điều chỉnh cộng sổ cái
                </h3>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Các giao dịch SePay chuyển khoản trực tiếp chưa khớp mã, lệch tiền hoặc đang chờ xác nhận: bấm nút xác nhận để ghi nhận vào Sổ quỹ &amp; Danh sách đóng quỹ ngay.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
              {unmatchedTransactions.length > 0 && (
                <span className="px-2.5 py-1 rounded-full bg-sky-100 text-[#0284C7] font-bold whitespace-nowrap">
                  {unmatchedTransactions.length} GD SePay chưa khớp mã
                </span>
              )}
              {disputedIntents.length > 0 && (
                <span className="px-2.5 py-1 rounded-full bg-purple-100 text-purple-700 font-bold whitespace-nowrap">
                  {disputedIntents.length} lệch tiền cần đối soát
                </span>
              )}
              {pendingIntents.length > 0 && (
                <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-700 font-bold whitespace-nowrap">
                  {pendingIntents.length} mã đang chờ CK
                </span>
              )}
            </div>
          </div>

          {campaigns.length === 0 && unmatchedTransactions.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs leading-relaxed">
              <strong>Lưu ý:</strong> Hiện chưa có chiến dịch thu quỹ nào đang lưu trong hệ thống nên không thể khớp giao dịch. Nếu trước đó chiến dịch hoặc dữ liệu Sổ quỹ bị trống, vui lòng tạo lại chiến dịch hoặc liên hệ quản trị viên khôi phục dữ liệu.
            </div>
          )}

          <div className="space-y-2.5 max-h-[440px] overflow-y-auto pr-1">
            {(showAllUnmatched ? unmatchedTransactions : unmatchedTransactions.slice(0, 5)).map((tx) => {
              const suggestedMember = findSuggestedMemberForTransfer(tx.content || '')
              return (
                <div
                  key={tx.id}
                  className="p-3.5 sm:p-4 rounded-xl border bg-sky-50/50 border-sky-200/90 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-[#16A34A]">
                        +{tx.amount.toLocaleString('vi-VN')}đ
                      </span>
                      <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-slate-200 text-[#061651] font-bold whitespace-nowrap">
                        {tx.sepayTransactionId}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-[#0284C7] whitespace-nowrap">
                        Chờ gắn thành viên / chiến dịch
                      </span>
                      {suggestedMember && (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-700 whitespace-nowrap">
                          Gợi ý: {suggestedMember.full_name} ({suggestedMember.student_id || suggestedMember.member_code})
                        </span>
                      )}
                    </div>
                    <div className="text-slate-700 break-words">
                      Nội dung CK: <strong className="font-semibold">{tx.content || 'Không có nội dung'}</strong>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Thời gian: <span className="font-mono">{formatVietnamDateTimeWithSeconds(tx.transactionDate)}</span> • {tx.reason}
                    </div>
                  </div>

                  {canManageFinance && (
                    <div className="flex flex-wrap items-center gap-2 flex-shrink-0 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() => handleOpenReconcileUnmatched(tx)}
                        disabled={campaigns.length === 0}
                        className="flex-1 sm:flex-initial px-3.5 py-2.5 sm:py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>Khớp &amp; Ghi Sổ quỹ</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDismissUnmatched(tx)}
                        disabled={dismissingSepayId === tx.sepayId}
                        className="px-3 py-2.5 sm:py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-200 font-bold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50 whitespace-nowrap cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{dismissingSepayId === tx.sepayId ? 'Đang ẩn...' : 'Không phải quỹ'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            {unmatchedTransactions.length > 5 && (
              <div className="pt-1 flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowAllUnmatched((prev) => !prev)}
                  className="px-3.5 py-1.5 rounded-full bg-sky-50 hover:bg-sky-100 text-[#0284C7] border border-sky-200 text-xs font-bold cursor-pointer"
                >
                  {showAllUnmatched
                    ? 'Thu gọn danh sách giao dịch SePay'
                    : `Xem thêm ${unmatchedTransactions.length - 5} giao dịch SePay chưa khớp khác`}
                </button>
              </div>
            )}
            {[...disputedIntents, ...pendingIntents].map((intent) => {
              const isDisputed = intent.status === 'disputed'
              const remainingSecs = intent.expiresAt
                ? Math.max(0, Math.floor((new Date(intent.expiresAt).getTime() - nowMs) / 1000))
                : 0
              const remMin = String(Math.floor(remainingSecs / 60)).padStart(2, '0')
              const remSec = String(remainingSecs % 60).padStart(2, '0')
              return (
                <div
                  key={intent.id}
                  className={`p-3.5 sm:p-4 rounded-xl border flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs ${
                    isDisputed
                      ? 'bg-purple-50/50 border-purple-200'
                      : 'bg-amber-50/40 border-amber-200/80'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#061651] break-words">
                        {intent.fullName} ({intent.studentId})
                      </span>
                      <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white border border-slate-200 text-[#061651] font-bold whitespace-nowrap">
                        {intent.paymentCode}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${
                          isDisputed
                            ? 'bg-purple-100 text-purple-700'
                            : 'bg-amber-100 text-amber-700'
                        }`}
                      >
                        {isDisputed ? 'Lệch số tiền' : 'Đang chờ chuyển khoản'}
                      </span>
                      {!isDisputed && intent.expiresAt && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-white border border-amber-200 text-rose-600 whitespace-nowrap">
                          <Clock className="w-3 h-3" />
                          <span>Còn {remMin}:{remSec}</span>
                        </span>
                      )}
                    </div>
                    <div className="text-slate-600">
                      Chiến dịch: <strong>{intent.campaignTitle}</strong> • Dự kiến:{' '}
                      <strong>{intent.amount.toLocaleString('vi-VN')}đ</strong>
                      {isDisputed && intent.paidAmount !== undefined && (
                        <>
                          {' '}
                          • Thực nhận SePay:{' '}
                          <strong className="text-emerald-700">
                            {intent.paidAmount.toLocaleString('vi-VN')}đ
                          </strong>
                        </>
                      )}
                    </div>
                    {intent.disputeReason && (
                      <div className="text-[11px] text-purple-700 font-medium">
                        {intent.disputeReason}
                      </div>
                    )}
                  </div>

                  {canManageFinance && (
                    <div className="flex flex-wrap items-center gap-2 flex-shrink-0 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() => handleOpenReconcile(intent)}
                        className="flex-1 sm:flex-initial px-3.5 py-2.5 sm:py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>Điều chỉnh &amp; Cộng vào sổ cái</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePendingIntent(intent)}
                        disabled={deletingIntentId === intent.id}
                        title="Hủy và xóa mã giao dịch chưa thanh toán này"
                        className="px-3 py-2.5 sm:py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 font-bold text-xs flex items-center justify-center gap-1.5 transition disabled:opacity-50 whitespace-nowrap cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{deletingIntentId === intent.id ? 'Đang xóa...' : 'Xóa'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 4. PAID & UNPAID MEMBERS TRACKING CARD (STYLE 3 MATCH)   */}
      {/* ======================================================== */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
        {/* Header & Primary Filters */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base sm:text-[17px] font-extrabold text-[#061651] leading-tight">
              Theo dõi thành viên đóng quỹ &amp; sự kiện
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              {selectedTrackingCampaign
                ? `Chiến dịch "${selectedTrackingCampaign.title}" mức thu ${selectedTrackingCampaign.defaultAmount.toLocaleString('vi-VN')}đ`
                : `Cập nhật real-time khi SePay xác nhận tiền vào và tự động đối chiếu ${trackingSummary.totalRosterCount} thành viên CLB chưa hoàn thành.`}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
            <div className="relative">
              <select
                value={paidCampaignFilter}
                onChange={(e) => {
                  setPaidCampaignFilter(e.target.value)
                  setTrackingPage(1)
                }}
                className="appearance-none w-full pl-4 pr-9 py-2.5 sm:py-2 rounded-full border border-slate-200 hover:border-slate-300 text-base sm:text-xs font-bold text-[#061651] bg-white focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 focus:outline-none truncate shadow-2xs transition cursor-pointer min-h-[42px]"
              >
                <option value="all">Tất cả chiến dịch</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <div className="relative">
              <select
                value={paidDeptFilter}
                onChange={(e) => {
                  setPaidDeptFilter(e.target.value)
                  setTrackingPage(1)
                }}
                className="appearance-none w-full pl-4 pr-9 py-2.5 sm:py-2 rounded-full border border-slate-200 hover:border-slate-300 text-base sm:text-xs font-bold text-[#061651] bg-white focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 focus:outline-none whitespace-nowrap shadow-2xs transition cursor-pointer min-h-[42px]"
              >
                <option value="all">Tất cả ban</option>
                <option value="bcn">Ban Chủ nhiệm</option>
                <option value="truyen-thong">Ban Truyền thông</option>
                <option value="tu-van">Ban Tư vấn</option>
                <option value="nhan-su">Ban Nhân sự</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={paidSearchTerm}
                onChange={(e) => {
                  setPaidSearchTerm(e.target.value)
                  setTrackingPage(1)
                }}
                placeholder="Tìm tên, MSSV, mã..."
                className="w-full pl-9 pr-8 py-2.5 sm:py-2 bg-white border border-slate-200 rounded-full text-base sm:text-xs font-medium text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#0284C7] focus:ring-1 focus:ring-[#0284C7]/20 transition shadow-2xs min-h-[42px]"
              />
              {paidSearchTerm && (
                <button
                  type="button"
                  onClick={() => {
                    setPaidSearchTerm('')
                    setTrackingPage(1)
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Campaign Completion Progress Strip */}
        {selectedTrackingCampaign && trackingSummary.totalRosterCount > 0 && (
          <div className="px-4 py-2.5 rounded-xl bg-slate-50/90 border border-slate-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-600">
              <span>Tiến độ hoàn thành</span>
              <strong className="text-[#061651]">"{selectedTrackingCampaign.title}":</strong>
              <span className="font-bold text-[#16A34A] whitespace-nowrap">
                {trackingSummary.rosterPaidCount} / {trackingSummary.totalRosterCount} thành viên ({trackingProgressPercent}%)
              </span>
              <span className="text-slate-300 select-none">|</span>
              <span className="font-semibold text-rose-600 whitespace-nowrap">
                Còn {trackingSummary.unpaidMembers.length} chưa đóng
              </span>
            </div>
            <div className="w-full sm:w-64 h-2 rounded-full bg-slate-200 overflow-hidden shrink-0">
              <div
                className="h-full bg-[#16A34A] rounded-full transition-all duration-300"
                style={{ width: `${trackingProgressPercent}%` }}
              />
            </div>
          </div>
        )}

        {/* Status Subtabs Strip & Quick Copy Action (MembersView Style 3) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-0.5">
          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar max-w-full pb-1 sm:pb-0">
            {[
              {
                id: 'all' as const,
                label: 'Tất cả',
                count: filteredPaidRows.length + filteredUnpaidRows.length,
                activeClass: 'bg-[#0284C7] text-white font-bold shadow-xs',
              },
              {
                id: 'paid' as const,
                label: 'Đã đóng',
                count: filteredPaidRows.length,
                activeClass: 'bg-[#16A34A] text-white font-bold shadow-xs',
              },
              {
                id: 'unpaid' as const,
                label: 'Chưa đóng',
                count: filteredUnpaidRows.length,
                activeClass: 'bg-rose-600 text-white font-bold shadow-xs',
              },
            ].map((statusTab) => {
              const isSelected = paidStatusFilter === statusTab.id
              return (
                <button
                  key={statusTab.id}
                  type="button"
                  onClick={() => {
                    setPaidStatusFilter(statusTab.id)
                    setTrackingPage(1)
                  }}
                  className={`px-3 sm:px-3.5 py-1.5 rounded-full text-xs transition-all whitespace-nowrap flex items-center gap-1.5 flex-shrink-0 cursor-pointer ${
                    isSelected
                      ? statusTab.activeClass
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 font-medium'
                  }`}
                >
                  <span>{statusTab.label}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      isSelected ? 'bg-white/20 text-white' : 'bg-slate-200/90 text-slate-700'
                    }`}
                  >
                    {statusTab.count}
                  </span>
                </button>
              )
            })}
          </div>

          {filteredUnpaidRows.length > 0 && (
            <button
              type="button"
              onClick={handleCopyUnpaidList}
              className="px-3.5 py-1.5 rounded-full bg-[#FFFBEB] hover:bg-amber-100/80 text-[#B45309] border border-amber-300/80 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition shadow-2xs self-end sm:self-auto cursor-pointer"
              title="Sao chép danh sách thành viên chưa đóng để gửi nhắc trên nhóm CLB"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              <span>Copy DS chưa đóng ({filteredUnpaidRows.length})</span>
            </button>
          )}
        </div>

        {/* Table */}
        {displayedTrackingRows.length === 0 ? (
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 py-12 text-center text-xs text-slate-400">
            Không có thành viên nào khớp bộ lọc hiện tại.
          </div>
        ) : (
          <div className="rounded-xl overflow-hidden border border-slate-200/90 shadow-2xs">
            {/* Mobile Card List (< md) */}
            <div className="md:hidden divide-y divide-slate-100 bg-white">
              {paginatedTrackingRows.map((row, index) => {
                const rowNumber = trackingStartIdx + index + 1
                if (row.kind === 'paid') {
                  const item = row.item
                  const hasStudent = Boolean(item.studentId && item.studentId !== '-')
                  const hasMember = Boolean(item.memberCode && item.memberCode !== '-')
                  const idPart =
                    hasStudent && hasMember && item.studentId !== item.memberCode
                      ? `MSSV: ${item.studentId} - ${item.memberCode}`
                      : hasStudent
                      ? `MSSV: ${item.studentId}`
                      : item.memberCode
                  const subLine = item.departmentName ? `${idPart} - ${item.departmentName}` : idPart

                  return (
                    <div key={item.key} className="p-3.5 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="w-9 h-9 rounded-full bg-[#F0F9FF] text-[#0284C7] border border-sky-200/80 font-bold flex items-center justify-center text-xs shrink-0 overflow-hidden">
                            {item.avatarUrl ? (
                              <img src={item.avatarUrl} alt={item.fullName} className="w-full h-full object-cover" />
                            ) : (
                              <span>{item.fullName.charAt(0).toUpperCase()}</span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-[#061651] text-sm truncate">
                              <span className="text-slate-400 font-mono text-xs mr-1">#{rowNumber}</span>
                              {item.fullName}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono truncate">{subLine}</div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-sm font-black text-[#16A34A]">
                            +{item.amount.toLocaleString('vi-VN')}đ
                          </div>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F0FDF4] text-[#16A34A] border border-emerald-200 mt-0.5">
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            <span>{item.sourceLabel}</span>
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                        <span className="font-medium text-slate-700">{item.campaignTitle}</span>
                        <span className="font-mono text-slate-400">
                          {item.paymentCode} • {item.paidAt}
                        </span>
                      </div>
                    </div>
                  )
                }

                const unpaid = row.item
                const hasStudent = Boolean(unpaid.studentId && unpaid.studentId !== '-')
                const idPart = hasStudent ? `MSSV: ${unpaid.studentId}` : unpaid.memberCode
                const subLine = `${idPart} - ${unpaid.departmentName}`
                const remainingSecs = unpaid.pendingExpiresAt
                  ? Math.max(0, Math.floor((new Date(unpaid.pendingExpiresAt).getTime() - nowMs) / 1000))
                  : 0
                const remMin = String(Math.floor(remainingSecs / 60)).padStart(2, '0')
                const remSec = String(remainingSecs % 60).padStart(2, '0')

                return (
                  <div key={unpaid.key} className="p-3.5 space-y-2 text-xs bg-slate-50/40">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-bold flex items-center justify-center text-xs shrink-0 overflow-hidden">
                          {unpaid.avatarUrl ? (
                            <img src={unpaid.avatarUrl} alt={unpaid.fullName} className="w-full h-full object-cover" />
                          ) : (
                            <span>{unpaid.fullName.charAt(0).toUpperCase()}</span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-[#061651] text-sm truncate">
                            <span className="text-slate-400 font-mono text-xs mr-1">#{rowNumber}</span>
                            {unpaid.fullName}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono truncate">{subLine}</div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm font-black text-[#D97706]">
                          {unpaid.amountDue > 0 ? `${unpaid.amountDue.toLocaleString('vi-VN')}đ` : '—'}
                        </div>
                        {unpaid.statusType === 'disputed' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200 mt-0.5">
                            Lệch số tiền
                          </span>
                        ) : unpaid.statusType === 'pending' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFFBEB] text-[#D97706] border border-amber-200 mt-0.5">
                            Đang chờ CK
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-600 border border-rose-200 mt-0.5">
                            Chưa đóng
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                      <span className="font-medium text-slate-700">{unpaid.campaignTitle}</span>
                      {unpaid.pendingExpiresAt ? (
                        <span className="inline-flex items-center gap-1 font-mono font-bold text-rose-600">
                          <Clock className="w-3 h-3" />
                          <span>Còn {remMin}:{remSec}</span>
                        </span>
                      ) : unpaid.phone ? (
                        <span className="font-mono text-slate-500">SĐT: {unpaid.phone}</span>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Desktop Table (md+) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-[13px] text-slate-700 border-collapse">
                <thead className="bg-[#0284C7] text-xs font-bold text-white uppercase tracking-wider select-none shadow-xs">
                  <tr className="divide-x divide-white/15">
                    <th className="py-3 px-3 w-[56px] text-center font-bold text-sky-100 whitespace-nowrap">
                      #
                    </th>
                    <th className="py-3 px-4 min-w-[250px] font-bold text-white whitespace-nowrap">
                      Thành viên
                    </th>
                    <th className="py-3 px-4 min-w-[180px] font-bold text-white whitespace-nowrap">
                      Chiến dịch / Khoản thu
                    </th>
                    <th className="py-3 px-4 text-right w-[135px] font-bold text-white whitespace-nowrap">
                      Số tiền
                    </th>
                    <th className="py-3 px-4 min-w-[175px] font-bold text-white whitespace-nowrap">
                      Mã giao dịch / Liên hệ
                    </th>
                    <th className="py-3 px-4 min-w-[170px] font-bold text-sky-100 whitespace-nowrap">
                      Thời gian
                    </th>
                    <th className="py-3 px-4 text-center w-[190px] font-bold text-sky-100 whitespace-nowrap">
                      Trạng thái
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {paginatedTrackingRows.map((row, index) => {
                    const rowNumber = trackingStartIdx + index + 1
                    if (row.kind === 'paid') {
                      const item = row.item
                      const hasStudent = Boolean(item.studentId && item.studentId !== '-')
                      const hasMember = Boolean(item.memberCode && item.memberCode !== '-')
                      const idPart =
                        hasStudent && hasMember && item.studentId !== item.memberCode
                          ? `MSSV: ${item.studentId} - ${item.memberCode}`
                          : hasStudent
                          ? `MSSV: ${item.studentId}`
                          : item.memberCode
                      const subLine = item.departmentName ? `${idPart} - ${item.departmentName}` : idPart
                      return (
                        <tr
                          key={item.key}
                          className="hover:bg-blue-50/20 transition-colors divide-x divide-slate-100"
                        >
                          <td className="py-3 px-3 text-center font-mono text-xs font-medium text-slate-400 align-middle whitespace-nowrap">
                            {rowNumber}
                          </td>
                          <td className="py-3 px-4 align-middle whitespace-nowrap">
                            <div className="flex items-center gap-3 whitespace-nowrap">
                              <div className="w-8 h-8 rounded-full bg-[#F0F9FF] text-[#0284C7] border border-sky-200/80 font-bold flex items-center justify-center text-xs shrink-0 shadow-2xs overflow-hidden">
                                {item.avatarUrl ? (
                                  <img
                                    src={item.avatarUrl}
                                    alt={item.fullName}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <span>{item.fullName.charAt(0).toUpperCase()}</span>
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="font-bold text-[#061651] text-xs sm:text-[13.5px] leading-tight whitespace-nowrap">
                                  {item.fullName}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono mt-0.5 whitespace-nowrap">
                                  {subLine}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 font-medium text-slate-700 align-middle whitespace-nowrap">
                            {item.campaignTitle}
                          </td>
                          <td className="py-3 px-4 text-right font-extrabold text-[#16A34A] align-middle whitespace-nowrap">
                            +{item.amount.toLocaleString('vi-VN')}đ
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] align-middle whitespace-nowrap">
                            <div className="font-semibold text-[#061651]">{item.paymentCode}</div>
                            <div className="text-slate-400">{item.sepayTransactionId}</div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 align-middle whitespace-nowrap">
                            {item.paidAt}
                          </td>
                          <td className="py-3 px-4 text-center align-middle whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#F0FDF4] text-[#16A34A] border border-emerald-200 whitespace-nowrap">
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                              <span>{item.sourceLabel}</span>
                            </span>
                          </td>
                        </tr>
                      )
                    }

                    const unpaid = row.item
                    const hasStudent = Boolean(unpaid.studentId && unpaid.studentId !== '-')
                    const idPart = hasStudent
                      ? `MSSV: ${unpaid.studentId}`
                      : unpaid.memberCode
                    const subLine = `${idPart} - ${unpaid.departmentName}`
                    const remainingSecs = unpaid.pendingExpiresAt
                      ? Math.max(
                          0,
                          Math.floor((new Date(unpaid.pendingExpiresAt).getTime() - nowMs) / 1000)
                        )
                      : 0
                    const remMin = String(Math.floor(remainingSecs / 60)).padStart(2, '0')
                    const remSec = String(remainingSecs % 60).padStart(2, '0')
                    const isSingleCampaignTitle = unpaid.allMissingTitles.length <= 1

                    return (
                      <tr
                        key={unpaid.key}
                        className="hover:bg-amber-50/25 transition-colors divide-x divide-slate-100 bg-slate-50/30"
                      >
                        <td className="py-3 px-3 text-center font-mono text-xs font-medium text-slate-400 align-middle whitespace-nowrap">
                          {rowNumber}
                        </td>
                        <td className="py-3 px-4 align-middle whitespace-nowrap">
                          <div className="flex items-center gap-3 whitespace-nowrap">
                            <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-bold flex items-center justify-center text-xs shrink-0 shadow-2xs overflow-hidden">
                              {unpaid.avatarUrl ? (
                                <img
                                  src={unpaid.avatarUrl}
                                  alt={unpaid.fullName}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span>{unpaid.fullName.charAt(0).toUpperCase()}</span>
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="font-bold text-[#061651] text-xs sm:text-[13.5px] leading-tight whitespace-nowrap">
                                {unpaid.fullName}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono mt-0.5 whitespace-nowrap">
                                {subLine}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td
                          className={`py-3 px-4 font-medium text-slate-600 align-middle ${
                            isSingleCampaignTitle ? 'whitespace-nowrap' : 'max-w-[260px] truncate'
                          }`}
                          title={unpaid.allMissingTitles.join(', ')}
                        >
                          {unpaid.campaignTitle}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-[#D97706] align-middle whitespace-nowrap">
                          {unpaid.amountDue > 0
                            ? `${unpaid.amountDue.toLocaleString('vi-VN')}đ`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 text-[11px] align-middle whitespace-nowrap">
                          {unpaid.pendingPaymentCode ? (
                            <div className="font-mono">
                              <div className="font-semibold text-[#061651]">
                                {unpaid.pendingPaymentCode}
                              </div>
                              <div className="text-amber-600">Đang chờ chuyển khoản</div>
                            </div>
                          ) : unpaid.phone ? (
                            <div>
                              <div className="font-mono font-semibold text-slate-700">
                                SĐT: {unpaid.phone}
                              </div>
                              <div className="text-slate-400">{unpaid.position}</div>
                            </div>
                          ) : (
                            <span className="text-slate-400">{unpaid.position || '—'}</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs align-middle whitespace-nowrap">
                          {unpaid.pendingExpiresAt ? (
                            <span className="inline-flex items-center gap-1 font-mono font-bold text-rose-600">
                              <Clock className="w-3 h-3" />
                              <span>Còn {remMin}:{remSec}</span>
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Chưa ghi nhận</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center align-middle whitespace-nowrap">
                          {unpaid.statusType === 'disputed' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-purple-50 text-purple-700 border border-purple-200 whitespace-nowrap">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>Lệch số tiền</span>
                            </span>
                          ) : unpaid.statusType === 'pending' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#FFFBEB] text-[#D97706] border border-amber-200 whitespace-nowrap">
                              <Clock className="w-3 h-3 shrink-0" />
                              <span>Đang chờ CK</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-600 border border-rose-200 whitespace-nowrap">
                              <Hourglass className="w-3 h-3 shrink-0" />
                              <span>Chưa đóng</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer matching MembersView Style 3 */}
            <div className="p-3.5 px-4 sm:px-5 bg-[#F8FAFC]/80 border-t border-slate-200/90 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-slate-600 flex-wrap justify-center sm:justify-start">
                <span>Hiển thị</span>
                <select
                  value={trackingPageSize}
                  onChange={(e) => {
                    setTrackingPageSize(Number(e.target.value))
                    setTrackingPage(1)
                  }}
                  className="py-1.5 sm:py-1 px-2 bg-white border border-slate-200 rounded-md text-base sm:text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#0284C7]"
                >
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                  <option value={0}>Tất cả</option>
                </select>
                <span>dòng / trang</span>
                <span className="text-slate-300 mx-1">|</span>
                <span>
                  Tổng cộng <strong>{displayedTrackingRows.length}</strong> mục
                </span>
              </div>

              {trackingPageSize > 0 && trackingTotalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeTrackingPage <= 1}
                    onClick={() => setTrackingPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium shadow-2xs inline-flex items-center gap-1 transition cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Trước</span>
                  </button>

                  <span className="px-3 py-1 text-xs font-bold text-slate-800 bg-white border border-slate-200 rounded-lg shadow-2xs">
                    Trang {safeTrackingPage} / {trackingTotalPages}
                  </span>

                  <button
                    type="button"
                    disabled={safeTrackingPage >= trackingTotalPages}
                    onClick={() => setTrackingPage((p) => Math.min(trackingTotalPages, p + 1))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium shadow-2xs inline-flex items-center gap-1 transition cursor-pointer"
                  >
                    <span>Sau</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ======================================================== */}
      {/* 5. IMMUTABLE SHA-256 LEDGER CARD (FULL WIDTH - STYLE 3)  */}
      {/* ======================================================== */}
      <div
        id="finance-ledger-section"
        className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base sm:text-[17px] font-extrabold text-[#061651] leading-tight">
              Sổ quỹ CLB
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Minh bạch, rõ ràng
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full w-full xl:w-auto">
            <div className="relative w-full sm:w-52">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm mã, nội dung..."
                className="w-full pl-8 pr-7 py-2.5 sm:py-2 rounded-full border border-slate-200 text-base sm:text-xs font-medium text-slate-900 placeholder-slate-400 bg-white focus:border-[#0284C7] focus:ring-1 focus:ring-[#0284C7]/20 focus:outline-none shadow-2xs min-h-[42px]"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="relative flex-1 sm:flex-initial">
              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
                className="appearance-none w-full pl-4 pr-9 py-2.5 sm:py-2 rounded-full border border-slate-200 hover:border-slate-300 text-base sm:text-xs font-bold text-[#061651] bg-white focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 focus:outline-none whitespace-nowrap shadow-2xs transition cursor-pointer min-h-[42px]"
              >
                <option value="all">Tất cả (Thu &amp; Chi)</option>
                <option value="income">Chỉ ghi Thu (+)</option>
                <option value="expense">Chỉ ghi Chi (-)</option>
                <option value="adjusted">Chỉ bút toán Điều chỉnh</option>
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <button
              type="button"
              onClick={() => {
                setAdjustForm({
                  direction: 'increase',
                  amount: 100000,
                  reason: '',
                  referenceEntryId: '',
                  memberCode: '',
                  memberName: '',
                })
                setShowAdjustModal(true)
              }}
              className="px-3.5 py-2.5 sm:py-2 min-h-[40px] rounded-xl bg-white hover:bg-slate-50 text-[#061651] border border-slate-200/90 hover:border-slate-300 text-xs font-bold flex items-center gap-1.5 transition shadow-2xs whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
              <span>Ghi điều chỉnh</span>
            </button>

            <button
              type="button"
              onClick={() => alert('Đã xuất báo cáo sổ quỹ định dạng Excel/PDF.')}
              className="px-3.5 py-2.5 sm:py-2 min-h-[40px] rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Xuất báo cáo</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl overflow-hidden border border-slate-200/90 shadow-2xs">
          {/* Mobile View: Ledger Cards (< md) */}
          <div className="md:hidden divide-y divide-slate-100 bg-white">
            {filteredEntries.length === 0 ? (
              <div className="py-10 px-4 text-center">
                {ledgerEntries.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-3">
                    <p className="text-xs sm:text-[13px] font-medium text-slate-500">
                      Chưa có bút toán nào trong Sổ quỹ CLB (đang khởi tạo ở 0đ).
                    </p>
                    {canManageFinance && (
                      <button
                        type="button"
                        onClick={() => {
                          setAdjustForm({
                            direction: 'increase',
                            amount: 1000000,
                            reason: 'Số dư quỹ CLB đầu kỳ',
                            referenceEntryId: '',
                            memberCode: '',
                            memberName: '',
                          })
                          setShowAdjustModal(true)
                        }}
                        className="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>Nhập số dư quỹ CLB hiện tại</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <span className="text-xs text-slate-400">
                    Không có bút toán nào khớp với bộ lọc hiện tại.
                  </span>
                )}
              </div>
            ) : (
              filteredEntries.map((entry, idx) => {
                const isIncome =
                  entry.type === 'INCOME' ||
                  (entry.type === 'ADJUSTMENT' && entry.adjustmentDirection === 'increase')

                return (
                  <div key={entry.id} className="p-3.5 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        <span className="font-mono text-slate-400">#{idx + 1}</span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            isIncome
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                              : 'bg-rose-50 text-rose-700 border border-rose-200/70'
                          }`}
                        >
                          {isIncome ? '↑ Thu' : '↓ Chi'}
                        </span>
                        <span className="font-mono font-bold text-[#061651]">{entry.id}</span>
                        <span className="font-semibold text-slate-500">{entry.memberCode || 'TV-0**'}</span>
                      </div>
                      <span
                        className={`text-sm font-black shrink-0 ${
                          isIncome ? 'text-[#16A34A]' : 'text-rose-600'
                        }`}
                      >
                        {isIncome ? '+' : '-'}
                        {entry.amount.toLocaleString('vi-VN')}đ
                      </span>
                    </div>

                    <p className="text-xs font-medium text-slate-800 leading-relaxed">{entry.description}</p>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500 pt-1 border-t border-slate-100">
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        <span>{formatVietnamDateTimeWithSeconds(entry.timestamp)}</span>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                          <Lock className="w-2.5 h-2.5 text-emerald-600" />
                          #{entry.entryNumber} • {entry.currentHash.slice(0, 8)}…
                        </span>
                      </div>
                      <div className="shrink-0">
                        {entry.status === 'confirmed' && (
                          <span className="px-2 py-0.5 rounded-full font-bold bg-[#F0FDF4] text-[#16A34A] border border-emerald-200">
                            ✓ Xác nhận
                          </span>
                        )}
                        {entry.status === 'approved' && (
                          <span className="px-2 py-0.5 rounded-full font-bold bg-[#F0F9FF] text-[#0284C7] border border-sky-200">
                            ✓ Đã duyệt
                          </span>
                        )}
                        {entry.status === 'adjusted' && (
                          <span className="px-2 py-0.5 rounded-full font-bold bg-sky-100 text-sky-700 border border-sky-200">
                            ✓ Đã điều chỉnh
                          </span>
                        )}
                        {entry.status === 'reconciled' && (
                          <span className="px-2 py-0.5 rounded-full font-bold bg-amber-100 text-amber-700 border border-amber-200">
                            Đối soát
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>

          {/* Desktop View: Ledger Table (md+) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-[13px] text-slate-700 border-collapse">
              <thead className="bg-[#0284C7] text-xs font-bold text-white uppercase tracking-wider select-none shadow-xs">
                <tr className="divide-x divide-white/15">
                  <th className="py-3 px-3 w-[52px] text-center font-bold text-sky-100 whitespace-nowrap">
                    #
                  </th>
                  <th className="py-3 px-3.5 font-bold text-white whitespace-nowrap">
                    Thời gian
                  </th>
                  <th className="py-3 px-3.5 font-bold text-white whitespace-nowrap">
                    Mã thành viên
                  </th>
                  <th className="py-3 px-3.5 font-bold text-white whitespace-nowrap">
                    Mã bút toán
                  </th>
                  <th className="py-3 px-3.5 text-center font-bold text-white whitespace-nowrap">
                    Phân loại
                  </th>
                  <th className="py-3 px-3.5 min-w-[220px] font-bold text-white whitespace-nowrap">
                    Nội dung giao dịch
                  </th>
                  <th className="py-3 px-3.5 text-right font-bold text-white whitespace-nowrap">
                    Thu / Chi
                  </th>
                  <th className="py-3 px-3.5 font-bold text-sky-100 whitespace-nowrap">
                    SePay ID
                  </th>
                  <th className="py-3 px-3.5 font-bold text-sky-100 whitespace-nowrap">
                    Khối SHA-256
                  </th>
                  <th className="py-3 px-3.5 text-center font-bold text-sky-100 whitespace-nowrap">
                    Trạng thái
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-10 px-4 text-center">
                      {ledgerEntries.length === 0 ? (
                        <div className="flex flex-col items-center justify-center gap-3">
                          <p className="text-xs sm:text-[13px] font-medium text-slate-500">
                            Chưa có bút toán nào trong Sổ quỹ CLB (đang khởi tạo ở 0đ).
                          </p>
                          {canManageFinance && (
                            <button
                              type="button"
                              onClick={() => {
                                setAdjustForm({
                                  direction: 'increase',
                                  amount: 1000000,
                                  reason: 'Số dư quỹ CLB đầu kỳ',
                                  referenceEntryId: '',
                                  memberCode: '',
                                  memberName: '',
                                })
                                setShowAdjustModal(true)
                              }}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                              <span>Nhập số dư quỹ CLB hiện tại</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">
                          Không có bút toán nào khớp với bộ lọc hiện tại.
                        </span>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map((entry, idx) => {
                  const isIncome =
                    entry.type === 'INCOME' ||
                    (entry.type === 'ADJUSTMENT' && entry.adjustmentDirection === 'increase')
                  return (
                    <tr
                      key={entry.id}
                      className="hover:bg-blue-50/20 transition-colors divide-x divide-slate-100"
                    >
                      <td className="py-3 px-3 text-center font-mono text-xs font-medium text-slate-400 align-middle whitespace-nowrap">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-3.5 text-xs text-slate-600 align-middle whitespace-nowrap">
                        {formatVietnamDateTimeWithSeconds(entry.timestamp)}
                      </td>
                      <td className="py-3 px-3.5 text-xs font-semibold text-slate-700 align-middle whitespace-nowrap">
                        {entry.memberCode || 'TV-0**'}
                      </td>
                      <td className="py-3 px-3.5 text-xs font-mono font-bold text-[#061651] align-middle whitespace-nowrap">
                        {entry.id}
                      </td>
                      <td className="py-3 px-3.5 text-center align-middle whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${
                            isIncome
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                              : 'bg-rose-50 text-rose-700 border border-rose-200/70'
                          }`}
                        >
                          {isIncome ? '↑ Thu' : '↓ Chi'}
                        </span>
                      </td>
                      <td className="py-3 px-3.5 text-xs font-medium text-slate-800 max-w-sm truncate align-middle">
                        {entry.description}
                      </td>
                      <td
                        className={`py-3 px-3.5 text-xs text-right font-extrabold align-middle whitespace-nowrap ${
                          isIncome ? 'text-[#16A34A]' : 'text-rose-600'
                        }`}
                      >
                        {isIncome ? '+' : '-'}
                        {entry.amount.toLocaleString('vi-VN')}đ
                      </td>
                      <td className="py-3 px-3.5 text-xs font-mono text-slate-500 align-middle whitespace-nowrap">
                        {entry.sepayTransactionId || 'SP-****582'}
                      </td>
                      <td className="py-3 px-3.5 font-mono text-[11px] text-slate-500 align-middle whitespace-nowrap">
                        <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold whitespace-nowrap">
                          <Lock className="w-2.5 h-2.5 text-emerald-600 shrink-0" />
                          <span>#{entry.entryNumber}</span>
                          <span className="text-slate-400">•</span>
                          <span>{entry.currentHash.slice(0, 8)}…</span>
                        </div>
                      </td>
                      <td className="py-3 px-3.5 text-center align-middle whitespace-nowrap">
                        {entry.status === 'confirmed' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#F0FDF4] text-[#16A34A] border border-emerald-200 whitespace-nowrap">
                            <Check className="w-3 h-3" />
                            <span>Xác nhận</span>
                          </span>
                        )}
                        {entry.status === 'approved' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#F0F9FF] text-[#0284C7] border border-sky-200 whitespace-nowrap">
                            <Check className="w-3 h-3" />
                            <span>Đã duyệt</span>
                          </span>
                        )}
                        {entry.status === 'adjusted' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-700 border border-sky-200 whitespace-nowrap">
                            <Check className="w-3 h-3" />
                            <span>Đã điều chỉnh</span>
                          </span>
                        )}
                        {entry.status === 'reconciled' && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-700 border border-amber-200 whitespace-nowrap">
                            <Hourglass className="w-3 h-3" />
                            <span>Đối soát</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                }))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Hash & Immutable Principle Footer */}
        <div className="bg-slate-50 px-4 py-3 rounded-xl border border-slate-200/70 flex flex-col lg:flex-row lg:items-center justify-between text-[11px] text-slate-500 gap-2">
          <div className="flex flex-wrap items-center gap-2 font-mono">
            <Database className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            {lastEntry ? (
              <>
                <span>Bản ghi #{lastEntry.entryNumber}</span>
                <span className="text-slate-300 select-none">|</span>
                <span>
                  SHA-256: {lastEntry.currentHash.slice(0, 10)}...
                  {lastEntry.currentHash.slice(-4)}
                </span>
                <span className="text-slate-300 select-none">|</span>
                <span>previous_hash: {lastEntry.previousHash.slice(0, 8)}...</span>
              </>
            ) : (
              <span>Chưa có bản ghi nào • Sổ quỹ sẵn sàng ghi nhận số dư đầu kỳ</span>
            )}
            <button
              type="button"
              onClick={handleVerifyLedger}
              className="text-[#0284C7] hover:underline font-bold cursor-pointer whitespace-nowrap"
            >
              [Kiểm toán hash]
            </button>
          </div>

          <div className="text-slate-400 italic">
            (i) Sai sót được điều chỉnh bằng bút toán mới, tuyệt đối không ghi đè dữ liệu cũ.
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 6. CAMPAIGNS CARD (FULL WIDTH - BALANCED 3-COL GRID)     */}
      {/* ======================================================== */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full border border-sky-300/70 bg-[#F0F9FF] text-[#0284C7] flex items-center justify-center shrink-0">
              <Calendar className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-base sm:text-[17px] font-extrabold text-[#061651] leading-tight">
                {activeTab === 'events'
                  ? 'Chiến dịch thanh toán sự kiện CLB'
                  : 'Chiến dịch thu quỹ & sự kiện đang mở'}
              </h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                Cổng thu trực tuyến đồng bộ mã QR VietQR &amp; đối soát SePay độc lập theo từng chiến dịch.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap shrink-0 self-end sm:self-auto">
            {activeTab === 'events' && canCreateCampaign && (
              <button
                type="button"
                onClick={() => {
                  setCampaignForm({
                    title: '',
                    slug: '',
                    defaultAmount: 100000,
                    description: '',
                    campaignType: 'event',
                    eventId: '',
                    slugEdited: false,
                  })
                  setShowCreateCampaignModal(true)
                }}
                className="text-xs font-bold text-[#0284C7] hover:underline whitespace-nowrap cursor-pointer"
              >
                + Tạo thu phí sự kiện
              </button>
            )}
            {visibleCampaigns.some((c) => c.approvalStatus === 'pending_bcn') && (
              <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-200/80 text-xs font-bold whitespace-nowrap">
                {visibleCampaigns.filter((c) => c.approvalStatus === 'pending_bcn').length} chờ BCN duyệt cuối
              </span>
            )}
            <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold whitespace-nowrap">
              {visibleCampaigns.filter((c) => c.status === 'active' && (c.approvalStatus || 'approved') === 'approved').length} chiến dịch hoạt động
            </span>
          </div>
        </div>

        {visibleCampaigns.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
            {activeTab === 'events' ? (
              <>
                Chưa có chiến dịch thu phí sự kiện nào. Bấm <strong>+ Tạo chiến dịch</strong> và chọn{' '}
                <strong>Phí sự kiện CLB</strong> để tạo mới.
              </>
            ) : (
              <>
                Chưa có chiến dịch thu quỹ nào. Bấm <strong>+ Tạo chiến dịch</strong> ở góc trên để tạo chiến dịch mới và mở cổng VietQR real-time.
              </>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleCampaigns.map((camp) => {
              const paidForCamp = paidMemberRecords.filter((r) =>
                doesRecordBelongToCampaign(r, camp)
              ).length
              const campIsEvent = isEventCampaign(camp)
              const portalPath = getCampaignPortalUrl(camp)
              const approval = camp.approvalStatus || 'approved'
              const isPendingBcn = approval === 'pending_bcn'
              const isRejected = approval === 'rejected'
              return (
                <div
                  key={camp.id}
                  className={`p-4 rounded-xl border transition-all flex flex-col justify-between ${
                    isPendingBcn
                      ? 'bg-amber-50/40 border-amber-200/90 hover:border-amber-300'
                      : isRejected
                      ? 'bg-rose-50/30 border-rose-200/80 opacity-85'
                      : 'bg-slate-50/70 border-slate-200/80 hover:border-[#0284C7] hover:bg-white'
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full whitespace-nowrap ${
                            campIsEvent
                              ? 'bg-[#FAF5FF] text-[#9333EA] border border-purple-200/70'
                              : 'bg-[#F0F9FF] text-[#0284C7] border border-sky-200/70'
                          }`}
                        >
                          {campIsEvent ? 'Sự kiện' : 'Quỹ CLB'}
                        </span>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#0284C7] bg-[#F0F9FF] px-2.5 py-0.5 rounded-full border border-sky-200/70 whitespace-nowrap">
                          {camp.defaultAmount.toLocaleString('vi-VN')}đ
                        </span>
                      </div>
                      {isPendingBcn ? (
                        <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2.5 py-0.5 rounded-full border border-amber-200/80 whitespace-nowrap">
                          Chờ BCN duyệt cuối
                        </span>
                      ) : isRejected ? (
                        <span className="text-[10px] font-bold text-rose-700 bg-rose-100 px-2.5 py-0.5 rounded-full border border-rose-200/80 whitespace-nowrap">
                          Đã từ chối
                        </span>
                      ) : (
                        <span className="text-[10px] font-bold text-[#16A34A] bg-[#F0FDF4] px-2.5 py-0.5 rounded-full border border-emerald-200/70 whitespace-nowrap">
                          Đã đóng: {paidForCamp} / {camp.targetCount}
                        </span>
                      )}
                    </div>
                    <h4 className="font-bold text-[#061651] text-sm mt-2.5">{camp.title}</h4>
                    <p className="text-xs text-[#64748B] mt-1 line-clamp-2">{camp.description}</p>
                    <div className="mt-1.5 text-[11px] text-slate-500">
                      Người tạo: <strong className="text-slate-700">{camp.createdBy}</strong>
                      {camp.approvedBy && !isPendingBcn && !isRejected && (
                        <span> • Duyệt bởi: {camp.approvedBy}</span>
                      )}
                    </div>
                    {isRejected && camp.rejectionReason && (
                      <div className="mt-1 text-[11px] text-rose-600 font-medium">
                        Lý do: {camp.rejectionReason}
                      </div>
                    )}
                    <div className="mt-1 text-[11px] font-mono text-slate-400 truncate">
                      {portalPath}
                    </div>
                  </div>

                  {isPendingBcn ? (
                    <div className="mt-4 pt-3 border-t border-amber-200/70 flex items-center justify-between gap-2 text-xs">
                      {canApproveCampaign ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleRejectCampaign(camp)}
                            disabled={isSubmittingAction}
                            className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Từ chối</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleApproveCampaign(camp)}
                            disabled={isSubmittingAction}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1 shadow-2xs whitespace-nowrap cursor-pointer disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Duyệt mở cổng</span>
                          </button>
                        </>
                      ) : (
                        <span className="text-[11px] font-semibold text-amber-700 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>Đang chờ Ban Chủ nhiệm phê duyệt cuối để mở cổng thu</span>
                        </span>
                      )}
                    </div>
                  ) : isRejected ? (
                    <div className="mt-4 pt-3 border-t border-rose-200/70 text-[11px] text-rose-600 font-semibold">
                      Chiến dịch không được phê duyệt mở thu.
                    </div>
                  ) : (
                    <div className="mt-4 pt-3 border-t border-slate-200/60 flex items-center justify-between gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          const fullUrl =
                            typeof window !== 'undefined'
                              ? `${window.location.origin}${portalPath}`
                              : portalPath
                          void navigator.clipboard?.writeText(fullUrl)
                          setActionMessage(`Đã sao chép link thanh toán "${camp.title}": ${fullUrl}`)
                        }}
                        className="text-slate-600 hover:text-[#0284C7] font-bold flex items-center gap-1 whitespace-nowrap cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy link</span>
                      </button>
                      <a
                        href={portalPath}
                        target="_blank"
                        rel="noreferrer"
                        className="font-bold text-[#0284C7] hover:underline flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>Mở cổng đóng quỹ</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* ======================================================== */}
      {/* 7. 3-COLUMN BALANCED OPERATIONAL ROW (STYLE 3 CARDS)     */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
        {/* Card 1: Xác thực SePay */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.04)] flex flex-col justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-full border border-sky-200 bg-[#F0F9FF] text-[#0284C7] flex items-center justify-center shrink-0">
                  <Zap className="w-4 h-4" />
                </div>
                <h4 className="text-sm font-extrabold text-[#061651]">
                  Xác thực SePay
                </h4>
              </div>
              <span className="text-[11px] font-bold text-[#16A34A] bg-[#F0FDF4] px-2.5 py-0.5 rounded-full border border-emerald-200 whitespace-nowrap shrink-0">
                Nhận một lần
              </span>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center gap-2.5 text-xs text-slate-700">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] flex-shrink-0" />
                <span>Webhook real-time từ SePay</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-slate-700">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] flex-shrink-0" />
                <span>Xác thực chữ ký bảo mật HMAC</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-slate-700">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] flex-shrink-0" />
                <span>Kiểm tra mã giao dịch &amp; số tiền</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-slate-700">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] flex-shrink-0" />
                <span>Chống ghi trùng (idempotency)</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-slate-700">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] flex-shrink-0" />
                <span>Lưu sổ quỹ bất biến (append-only)</span>
              </div>
            </div>

            {sepayStatus && (
              <div className="mt-4 pt-3 border-t border-slate-100 space-y-2 text-[11px]">
                <div className="flex items-center justify-between gap-2 text-slate-600">
                  <span className="whitespace-nowrap">TK nhận SePay:</span>
                  <span className="font-mono font-bold text-[#061651] whitespace-nowrap">
                    {sepayStatus.bankCode} • {sepayStatus.bankAccount}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-slate-600">
                  <span className="whitespace-nowrap">Đồng bộ Cloud:</span>
                  <span className="font-bold text-[#16A34A] whitespace-nowrap">
                    {sepayStatus.storageMode === 'supabase' ? 'Supabase Real-time' : 'Memory'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
                  <span className="whitespace-nowrap">SePay API Sync:</span>
                  <span
                    className={`font-semibold break-words text-right ${
                      sepayStatus.apiSyncStatus?.error
                        ? 'text-rose-600'
                        : sepayStatus.apiSyncStatus?.httpStatus === 200
                        ? 'text-[#16A34A]'
                        : 'text-slate-500'
                    }`}
                  >
                    {sepayStatus.apiSyncStatus?.error
                      ? `Lỗi: ${sepayStatus.apiSyncStatus.error}`
                      : sepayStatus.apiSyncStatus?.httpStatus === 200
                      ? unmatchedTransactions.length > 0
                        ? `OK • ${sepayStatus.apiSyncStatus.transactionsFetched} GD (${unmatchedTransactions.length} chưa khớp mã)`
                        : `OK • ${sepayStatus.apiSyncStatus.transactionsFetched} GD`
                      : 'Sẵn sàng kéo giao dịch'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleSyncSePayNow}
                  disabled={isSyncingSePay}
                  className="w-full mt-1 py-2 px-3 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold flex items-center justify-center gap-1.5 transition shadow-xs disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingSePay ? 'animate-spin' : ''}`} />
                  <span>{isSyncingSePay ? 'Đang quét SePay API...' : 'Đồng bộ SePay real-time ngay'}</span>
                </button>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100">
            <div className="text-[11px] font-bold text-slate-700 mb-2 flex items-center justify-between">
              <span>Nhật ký Webhook SePay gần nhất</span>
              <span className="text-slate-400 font-normal whitespace-nowrap">{webhookLogs.length} lượt</span>
            </div>
            {webhookLogs.length === 0 ? (
              <div className="text-[11px] text-slate-400 italic">
                Chưa có request Webhook mới gửi về cổng /api/webhooks/sepay.
              </div>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {webhookLogs.slice(0, 5).map((log, idx) => (
                  <div
                    key={`${log.receivedAt}-${idx}`}
                    className="p-2 rounded-lg bg-slate-50 border border-slate-200/70 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span
                        className={`truncate ${
                          log.outcome === 'confirmed'
                            ? 'text-emerald-700'
                            : log.outcome === 'disputed'
                            ? 'text-purple-700'
                            : log.outcome === 'unauthorized' || log.outcome === 'error'
                            ? 'text-rose-600'
                            : 'text-slate-600'
                        }`}
                      >
                        {log.outcome === 'confirmed'
                          ? '✓ Đã nhận'
                          : log.outcome === 'disputed'
                          ? '⚠ Lệch tiền'
                          : log.outcome}
                        {log.paymentCode ? ` • ${log.paymentCode}` : ''}
                      </span>
                      <span className="text-slate-400 font-mono whitespace-nowrap shrink-0">
                        {log.transferAmount ? `${log.transferAmount.toLocaleString('vi-VN')}đ` : `HTTP ${log.httpStatus}`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5 text-[10px] text-slate-500">
                      <span className="truncate">{log.message}</span>
                      <span className="text-slate-400 font-mono shrink-0 whitespace-nowrap">
                        {formatVietnamDateTimeWithSeconds(log.receivedAt)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Card 2: Phân quyền truy cập */}
        <div
          id="finance-permissions-section"
          className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.04)] flex flex-col gap-4"
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-full border border-sky-200 bg-[#F0F9FF] text-[#0284C7] flex items-center justify-center shrink-0">
                <Shield className="w-4 h-4" />
              </div>
              <h4 className="text-sm font-extrabold text-[#061651] whitespace-nowrap">
                Phân quyền truy cập
              </h4>
            </div>
            <span className="text-[11px] font-bold text-[#0284C7] bg-[#F0F9FF] px-2.5 py-0.5 rounded-full border border-sky-200/70 whitespace-nowrap shrink-0">
              RBAC iSSAC
            </span>
          </div>

          <div className="space-y-2.5 text-xs flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 p-3 rounded-xl bg-slate-50/90 border border-slate-100">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-amber-500 shrink-0">👑</span>
                <span className="font-semibold text-slate-800 sm:whitespace-nowrap">Ban Chủ nhiệm</span>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-[#F0F9FF] text-[#0284C7] border border-sky-200/70 font-bold text-[11px] sm:whitespace-nowrap shrink-0">
                Xem &amp; Duyệt cuối
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 p-3 rounded-xl bg-slate-50/90 border border-slate-100">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-blue-500 shrink-0">👥</span>
                <span className="font-semibold text-slate-800 sm:whitespace-nowrap">Core Ban Nhân sự</span>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-[#F0F9FF] text-[#0284C7] border border-sky-200/70 font-bold text-[11px] sm:whitespace-nowrap shrink-0">
                Xem &amp; Tạo sự kiện thu quỹ
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 p-3 rounded-xl bg-slate-50/90 border border-slate-100">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-purple-500 shrink-0">📋</span>
                <span className="font-semibold text-slate-800 sm:whitespace-nowrap">Thành viên Ban Nhân sự</span>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200/70 font-semibold text-[11px] sm:whitespace-nowrap shrink-0">
                Không xem sổ quỹ
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 p-3 rounded-xl bg-slate-50/90 border border-slate-100">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-slate-400 shrink-0">👤</span>
                <span className="font-semibold text-slate-800 sm:whitespace-nowrap">Các ban khác &amp; TV</span>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200/70 font-semibold text-[11px] sm:whitespace-nowrap shrink-0">
                Không có quyền xem
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Đề xuất chi chờ duyệt */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.04)] flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-full border border-amber-200 bg-[#FFFBEB] text-[#D97706] flex items-center justify-center shrink-0">
                <FileCheck className="w-4 h-4" />
              </div>
              <h4 className="text-sm font-extrabold text-[#061651]">
                Đề xuất chi chờ duyệt
              </h4>
            </div>
            <span className="text-[11px] font-bold bg-[#FFFBEB] text-[#D97706] border border-amber-200/70 px-2.5 py-0.5 rounded-full whitespace-nowrap shrink-0">
              {expenses.filter((e) => e.status === 'pending').length} chờ
            </span>
          </div>

          <div className="space-y-3 flex-1 flex flex-col">
            {expenses.filter((e) => e.status === 'pending').length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-6 text-center text-xs text-slate-400 bg-slate-50/60 rounded-xl border border-dashed border-slate-200/80">
                <FileCheck className="w-6 h-6 text-slate-300 mb-1.5" />
                <span>Không có đề xuất chi nào đang chờ duyệt.</span>
              </div>
            ) : (
              expenses
                .filter((e) => e.status === 'pending')
                .map((exp) => (
                  <div
                    key={exp.id}
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#061651]">{exp.reason}</span>
                      <span className="font-mono font-bold text-rose-600 whitespace-nowrap shrink-0">
                        -{exp.amount.toLocaleString('vi-VN')}đ
                      </span>
                    </div>
                    <div className="text-slate-500 text-[11px]">
                      Người tạo: {exp.creatorName} • Chi cho: {exp.recipient}
                    </div>
                    {canManageFinance ? (
                      <div className="pt-1 flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => handleApproveExpense(exp)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Duyệt chi</span>
                        </button>
                      </div>
                    ) : (
                      <div className="pt-1 text-[11px] font-semibold text-amber-700">
                        Chờ Ban Chủ nhiệm phê duyệt cuối
                      </div>
                    )}
                  </div>
                ))
            )}
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* MODAL: CREATE CAMPAIGN                                   */}
      {/* ======================================================== */}
      {showCreateCampaignModal && canCreateCampaign && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-[#0B1B55] mb-1">
              Tạo chiến dịch đóng quỹ / thu phí sự kiện
            </h3>
            <p className="text-xs text-slate-500 mb-3">
              Hệ thống tự tạo đường dẫn thanh toán riêng và đối soát SePay độc lập theo từng chiến dịch/sự kiện.
            </p>
            {!canApproveCampaign && (
              <div className="mb-3 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
                Lưu ý: Chiến dịch / sự kiện thu quỹ do Core Ban Nhân sự tạo sẽ gửi về <strong>Ban Chủ nhiệm duyệt cuối</strong> trước khi mở cổng VietQR thanh toán.
              </div>
            )}
            <form onSubmit={handleCreateCampaign} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Loại khoản thu</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setCampaignForm((prev) => ({
                        ...prev,
                        campaignType: 'fund',
                        eventId: '',
                      }))
                    }
                    className={`py-2 px-3 rounded-xl font-bold border transition-all ${
                      campaignForm.campaignType === 'fund'
                        ? 'bg-[#078FE0] text-white border-[#078FE0]'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    Quỹ CLB định kỳ
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCampaignForm((prev) => ({
                        ...prev,
                        campaignType: 'event',
                      }))
                    }
                    className={`py-2 px-3 rounded-xl font-bold border transition-all ${
                      campaignForm.campaignType === 'event'
                        ? 'bg-purple-600 text-white border-purple-600'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    Phí sự kiện CLB
                  </button>
                </div>
              </div>

              {campaignForm.campaignType === 'event' && clubEvents.length > 0 && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Chọn đúng Sự kiện CLB (tùy chọn)
                  </label>
                  <select
                    value={campaignForm.eventId}
                    onChange={(e) => {
                      const evId = e.target.value
                      const ev = clubEvents.find((item) => item.id === evId)
                      if (ev) {
                        const autoTitle = ev.title.toLowerCase().includes('sự kiện')
                          ? ev.title
                          : `Phí sự kiện: ${ev.title}`
                        setCampaignForm((prev) => ({
                          ...prev,
                          eventId: ev.id,
                          title: autoTitle,
                          slug: toCampaignSlug(`su-kien-${ev.title}`),
                          slugEdited: false,
                          description:
                            prev.description ||
                            ev.description ||
                            `Thu phí tham gia sự kiện "${ev.title}" của CLB Đại sứ sinh viên iSSAC`,
                        }))
                      } else {
                        setCampaignForm((prev) => ({ ...prev, eventId: '' }))
                      }
                    }}
                    className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs bg-white font-medium"
                  >
                    <option value="">-- Nhập thủ công hoặc chọn từ Lịch sự kiện --</option>
                    {clubEvents.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.title} ({ev.date})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Tên chiến dịch / sự kiện
                </label>
                <input
                  type="text"
                  required
                  value={campaignForm.title}
                  onChange={(e) => {
                    const nextTitle = e.target.value
                    setCampaignForm((prev) => ({
                      ...prev,
                      title: nextTitle,
                      slug: prev.slugEdited
                        ? prev.slug
                        : toCampaignSlug(
                            prev.campaignType === 'event' &&
                              !nextTitle.toLowerCase().includes('sự kiện')
                              ? `su-kien-${nextTitle}`
                              : nextTitle
                          ),
                    }))
                  }}
                  placeholder={
                    campaignForm.campaignType === 'event'
                      ? 'Phí sự kiện: Workshop AI 2026'
                      : 'Quỹ sinh hoạt tháng 12/2026'
                  }
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Mã URL (Slug)</label>
                <input
                  type="text"
                  required
                  value={campaignForm.slug}
                  onChange={(e) =>
                    setCampaignForm((prev) => ({
                      ...prev,
                      slug: e.target.value,
                      slugEdited: true,
                    }))
                  }
                  placeholder="quy-thang-12-2026"
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs font-mono"
                />
                <div className="text-[11px] text-slate-400 mt-1 font-mono break-all">
                  Cổng mở: /dong-quy/{toCampaignSlug(campaignForm.slug || campaignForm.title) || '...'}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Mức thu (VNĐ)</label>
                <input
                  type="number"
                  required
                  min={1000}
                  value={campaignForm.defaultAmount}
                  onChange={(e) =>
                    setCampaignForm((prev) => ({
                      ...prev,
                      defaultAmount: Number(e.target.value),
                    }))
                  }
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs font-bold"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Mô tả mục đích thu</label>
                <textarea
                  rows={3}
                  value={campaignForm.description}
                  onChange={(e) =>
                    setCampaignForm((prev) => ({ ...prev, description: e.target.value }))
                  }
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs"
                  placeholder="Chi phí duy trì hoạt động CLB..."
                />
              </div>

              <div className="pt-3 flex flex-col-reverse sm:flex-row items-stretch sm:items-center sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateCampaignModal(false)}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 text-slate-600 font-bold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAction}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl bg-[#078FE0] hover:bg-blue-600 text-white font-bold disabled:opacity-50"
                >
                  {isSubmittingAction
                    ? 'Đang tạo...'
                    : canApproveCampaign
                    ? 'Tạo chiến dịch'
                    : 'Gửi BCN duyệt cuối'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: CREATE EXPENSE REQUEST                            */}
      {/* ======================================================== */}
      {showExpenseModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-[#0B1B55] mb-2">Đề xuất chi quỹ CLB</h3>
            <p className="text-xs text-slate-500 mb-4">
              Khoản chi sau khi được phê duyệt sẽ tự động ghi một bút toán EXPENSE vào Sổ cái bất biến.
            </p>
            <form onSubmit={handleCreateExpense} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Lý do chi</label>
                <input
                  type="text"
                  required
                  value={expenseForm.reason}
                  onChange={(e) =>
                    setExpenseForm({ ...expenseForm, reason: e.target.value })
                  }
                  placeholder="In ấn backdrop và thẻ đeo thành viên"
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Số tiền (VNĐ)</label>
                <input
                  type="number"
                  required
                  value={expenseForm.amount}
                  onChange={(e) =>
                    setExpenseForm({ ...expenseForm, amount: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs font-bold"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Người nhận tiền / Nhà cung cấp</label>
                <input
                  type="text"
                  required
                  value={expenseForm.recipient}
                  onChange={(e) =>
                    setExpenseForm({ ...expenseForm, recipient: e.target.value })
                  }
                  placeholder="Công ty In Nhanh Hà Nội"
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs"
                />
              </div>

              <div className="pt-3 flex flex-col-reverse sm:flex-row items-stretch sm:items-center sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowExpenseModal(false)}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 text-slate-600 font-bold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold"
                >
                  Gửi đề xuất
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: VERIFY HASH CHAIN AUDIT                           */}
      {/* ======================================================== */}
      {showAuditModal && auditResult && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-xl border border-slate-200">
            <div className="flex items-center space-x-3 mb-4">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-[#0B1B55]">
                  Báo cáo kiểm toán Sổ cái mật mã
                </h3>
                <p className="text-xs text-slate-500">
                  Thuật toán SHA-256 Hash Chaining liên kết khối giao dịch
                </p>
              </div>
            </div>

            <div className="space-y-3 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div className="flex justify-between">
                <span className="text-slate-500">Trạng thái toàn vẹn:</span>
                <span className="font-bold text-emerald-600">
                  {auditResult.valid ? '✓ HỢP LỆ (Không bị can thiệp)' : '✗ KHÔNG HỢP LỆ'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Tổng số bút toán:</span>
                <span className="font-bold text-slate-800">{auditResult.totalEntries}</span>
              </div>
              <div className="flex flex-col space-y-1">
                <span className="text-slate-500">First Hash (Genesis):</span>
                <span className="font-mono text-[11px] text-slate-700 break-all bg-white p-1 rounded border">
                  {auditResult.firstHash}
                </span>
              </div>
              <div className="flex flex-col space-y-1">
                <span className="text-slate-500">Latest Hash (Head):</span>
                <span className="font-mono text-[11px] text-slate-700 break-all bg-white p-1 rounded border">
                  {auditResult.lastHash}
                </span>
              </div>
            </div>

            <div className="pt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setShowAuditModal(false)}
                className="px-4 py-2 rounded-xl bg-[#0B1B55] text-white font-bold text-xs"
              >
                Đóng báo cáo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: ADJUST LEDGER ENTRY (+ / -)                       */}
      {/* ======================================================== */}
      {showAdjustModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-[#0B1B55] mb-1">
              Ghi bút toán điều chỉnh Sổ cái
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Bút toán điều chỉnh sẽ được nối trực tiếp vào Sổ cái bất biến và tự động nhảy Tổng thu / Số dư quỹ tương ứng.
            </p>
            <form onSubmit={handleAdjustLedger} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Loại điều chỉnh</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAdjustForm({ ...adjustForm, direction: 'increase' })}
                    className={`py-2 px-3 rounded-xl font-bold border transition-all ${
                      adjustForm.direction === 'increase'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    + Cộng bổ sung quỹ
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdjustForm({ ...adjustForm, direction: 'decrease' })}
                    className={`py-2 px-3 rounded-xl font-bold border transition-all ${
                      adjustForm.direction === 'decrease'
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    - Điều chỉnh giảm quỹ
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Số tiền điều chỉnh (VNĐ)</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={adjustForm.amount}
                  onChange={(e) =>
                    setAdjustForm({ ...adjustForm, amount: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 font-bold text-base sm:text-xs"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Lý do điều chỉnh</label>
                <input
                  type="text"
                  required
                  value={adjustForm.reason}
                  onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })}
                  placeholder="VD: Bổ sung khoản thu quỹ thành viên / Chênh lệch SePay"
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Mã thành viên (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={adjustForm.memberCode}
                    onChange={(e) => setAdjustForm({ ...adjustForm, memberCode: e.target.value })}
                    placeholder="TV-002"
                    className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 font-mono text-base sm:text-xs"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Mã bút toán gốc (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={adjustForm.referenceEntryId}
                    onChange={(e) =>
                      setAdjustForm({ ...adjustForm, referenceEntryId: e.target.value })
                    }
                    placeholder="BT-00001"
                    className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 font-mono text-base sm:text-xs"
                  />
                </div>
              </div>

              <div className="pt-3 flex flex-col-reverse sm:flex-row items-stretch sm:items-center sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAdjustModal(false)}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 text-slate-600 font-bold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAction}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50"
                >
                  {isSubmittingAction ? 'Đang lưu...' : 'Xác nhận & Cộng vào sổ cái'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: RECONCILE UNMATCHED SEPAY BANK TRANSFER            */}
      {/* ======================================================== */}
      {reconcilingUnmatched && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-[#0B1B55] mb-1">
              Khớp giao dịch SePay vào Sổ quỹ &amp; Chiến dịch
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Giao dịch <span className="font-mono font-bold text-[#0B1B55]">{reconcilingUnmatched.sepayTransactionId}</span> • Thực nhận{' '}
              <strong className="text-[#16A34A]">+{reconcilingUnmatched.amount.toLocaleString('vi-VN')}đ</strong>
              <br />
              Nội dung CK: <span className="font-medium text-slate-700">{reconcilingUnmatched.content || 'Không có'}</span>
            </p>
            <form onSubmit={handleReconcileUnmatchedSubmit} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Chiến dịch / Sự kiện thu quỹ
                </label>
                <select
                  required
                  value={unmatchedForm.campaignId}
                  onChange={(e) => setUnmatchedForm({ ...unmatchedForm, campaignId: e.target.value })}
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 font-semibold text-base sm:text-xs bg-white"
                >
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({c.defaultAmount.toLocaleString('vi-VN')}đ)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Thành viên đóng quỹ (tự cập nhật Danh sách đóng quỹ)
                </label>
                <select
                  value={unmatchedForm.memberCode}
                  onChange={(e) => setUnmatchedForm({ ...unmatchedForm, memberCode: e.target.value })}
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 font-semibold text-base sm:text-xs bg-white"
                >
                  <option value="">-- Khoản thu chung (không gắn thành viên cụ thể) --</option>
                  {clubMembers.map((m) => (
                    <option key={m.member_code} value={m.member_code}>
                      {m.full_name} ({m.student_id || m.member_code}) - {m.department_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Số tiền ghi sổ (VNĐ)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={unmatchedForm.adjustedAmount}
                  onChange={(e) =>
                    setUnmatchedForm({ ...unmatchedForm, adjustedAmount: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 font-bold text-base sm:text-xs"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Ghi chú đối soát</label>
                <input
                  type="text"
                  required
                  value={unmatchedForm.reason}
                  onChange={(e) => setUnmatchedForm({ ...unmatchedForm, reason: e.target.value })}
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs"
                />
              </div>

              <div className="pt-3 flex flex-col-reverse sm:flex-row items-stretch sm:items-center sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReconcilingUnmatched(null)}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 text-slate-600 font-bold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAction}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50 cursor-pointer"
                >
                  {isSubmittingAction ? 'Đang lưu...' : 'Xác nhận & Ghi Sổ quỹ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: RECONCILE & ADJUST PAYMENT INTENT                 */}
      {/* ======================================================== */}
      {reconcilingIntent && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 shadow-xl border border-slate-200">
            <h3 className="text-lg font-bold text-[#0B1B55] mb-1">
              Đối soát &amp; Điều chỉnh vào Sổ cái
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Thành viên <strong>{reconcilingIntent.fullName}</strong> ({reconcilingIntent.studentId}) • Mã{' '}
              <span className="font-mono font-bold text-[#0B1B55]">
                {reconcilingIntent.paymentCode}
              </span>
            </p>
            <form onSubmit={handleReconcileSubmit} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Số tiền xác nhận cộng vào sổ quỹ (VNĐ)
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={reconcileForm.adjustedAmount}
                  onChange={(e) =>
                    setReconcileForm({ ...reconcileForm, adjustedAmount: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 font-bold text-base sm:text-xs"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Mức thu chiến dịch: {reconcilingIntent.amount.toLocaleString('vi-VN')}đ
                  {reconcilingIntent.paidAmount !== undefined
                    ? ` • SePay thực nhận: ${reconcilingIntent.paidAmount.toLocaleString('vi-VN')}đ`
                    : ''}
                </p>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Ghi chú đối soát</label>
                <input
                  type="text"
                  required
                  value={reconcileForm.reason}
                  onChange={(e) => setReconcileForm({ ...reconcileForm, reason: e.target.value })}
                  className="w-full px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-base sm:text-xs"
                />
              </div>

              <div className="pt-3 flex flex-col-reverse sm:flex-row items-stretch sm:items-center sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReconcilingIntent(null)}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 text-slate-600 font-bold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAction}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50"
                >
                  {isSubmittingAction ? 'Đang xử lý...' : 'Xác nhận & Cộng vào sổ cái'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* MODAL: RESET ALL FINANCE DATA TO 0đ                      */}
      {/* ======================================================== */}
      {showResetModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 shadow-xl border border-rose-200">
            <div className="flex items-start gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[#0B1B55] leading-snug">
                  Reset toàn bộ dữ liệu tài chính về 0đ?
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Thao tác này sẽ xóa toàn bộ chiến dịch thu quỹ, mã QR chờ thanh toán, bút toán sổ cái, khoản chi và nhật ký SePay cũ để bạn bắt đầu vận hành quỹ CLB thực tế từ đầu.
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-[11px] text-amber-800 leading-relaxed mb-4">
              Sau khi reset về <strong>0đ</strong>, bạn chỉ cần bấm <strong>Điều chỉnh sổ cái</strong> để nhập số tiền quỹ CLB đang có, sau đó bấm <strong>+ Tạo chiến dịch</strong> để chạy đối soát SePay real-time mới (các giao dịch SePay cũ trước đó sẽ không tự động cộng lại).
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowResetModal(false)}
                disabled={isSubmittingAction}
                className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 text-slate-600 font-bold text-xs cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleResetFinanceData}
                disabled={isSubmittingAction}
                className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isSubmittingAction ? 'Đang reset...' : 'Xác nhận Reset về 0đ'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
