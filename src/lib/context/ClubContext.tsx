'use client'

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react'
import {
  emitRealtimeSyncSignal,
  fetchSharedCloudSyncSnapshot,
  getRealtimeClientId,
  getSyncActorHeaders,
  invalidateSharedCloudSyncCache,
  isRealtimeChannelHealthy,
  parseFlexibleTimestampMs,
  reconcileTombstonesWithCloud,
  subscribeClubRealtime,
} from '@/lib/supabase/realtimeBus'
import { INITIAL_MEMBERS, type RosterMember, getRankedMembers, getActiveRosterMembers, getMemberAvatarUrl } from '@/lib/clubData'
import type { DepartmentCode, DepartmentSlug, RuleCode } from '@/types/database'
import { CRITERIA_RULES } from '@/lib/scoring/constants'
import { calculateScoreDelta } from '@/lib/scoring/engine'
import {
  AVAILABLE_PERIODS,
  type PeriodItem,
  createMonthlyPeriodItem,
  getEventPeriodId,
  sortPeriodsChronologically,
} from '@/lib/periodData'
import {
  getVietnamNowFormatted,
  getVietnamNowDateFormatted,
  getVietnamNowTimeFormatted,
  normalizeHistoryTimestamp,
} from '@/lib/vietnamTime'
import {
  getEventRegistrationStatus,
  getEventTicketAndCheckinStatus,
  isEventLiveSession,
  isEventPastDate,
} from '@/lib/eventUtils'
import { sanitizeMemberAvatar } from '@/lib/utils/imageCompress'
import { applyCloudSurveyData, flushPendingSurveyFeedbacks } from '@/lib/surveyData'
import { mergeRemainingQueueOps, shouldEnqueueFailedSyncOp } from '@/lib/sync/syncQueueUtils'
import {
  mergeMediaNotifications,
  mergeMediaPlans,
  type MediaApprovalNotification,
  type MediaPlanItem,
  type MediaPlanType,
} from '@/lib/mediaPlanData'

export interface CustomRuleItem {
  code: string
  name: string
  description: string
  type: 'add' | 'deduct' | 'principle'
  points: number | string
  category: string
  condition?: string
  coreMultiplierApplies?: boolean
  monthlyCapGroup?: string | null
  createdAt?: string
}

export interface ProposalItem {
  id: string
  memberCode: string
  memberName: string
  memberDept: string
  isCore: boolean
  criterionCode: string
  criterionName: string
  points: number
  reason: string
  evidenceUrl?: string
  proposedBy: string
  proposedByRole: string
  status: 'pending_bcn' | 'approved' | 'rejected' | 'deleted'
  createdAt: string
  reviewedAt?: string
  updatedAt?: number
  periodId?: string
  periodName?: string
}

export type CheckinStatus = 'present_on_time' | 'late' | 'excused' | 'unexcused'

export interface CheckinRecord {
  memberCode: string
  status: CheckinStatus
  checkinTime?: string
  note?: string
}

export interface MeetingEvent {
  id: string
  title: string
  description: string
  date: string
  startTime: string
  endTime: string
  location: string
  pinCode: string
  isRequired: boolean
  isFinalized: boolean
  finalizedAt?: string
  finalizedBy?: string
  records: Record<string, CheckinRecord>
  allowRegistration?: boolean
  registeredMemberCodes?: string[]
  maxAttendees?: number
  pointBonus?: number
  category?: 'meeting' | 'workshop' | 'teambuilding' | 'external'
  targetDept?: string
  periodId?: string
  periodName?: string
  updatedAt?: number
}

export interface DisputeItem {
  id: string
  memberCode: string
  memberName: string
  memberDept: string
  criterionCode: string
  pointsContested: number
  reason: string
  evidenceUrl?: string
  createdAt: string
  status: 'pending_hr_review' | 'pending_bcn' | 'approved_resolved' | 'rejected'
  hrNote?: string
  hrReviewedAt?: string
  bcnVerdict?: string
  resolvedAt?: string
  updatedAt?: number
}

interface ClubContextType {
  members: RosterMember[]
  proposals: ProposalItem[]
  events: MeetingEvent[]
  activeEvent: MeetingEvent | null
  disputes: DisputeItem[]
  addMember: (data: {
    fullName: string
    departmentCode: DepartmentCode
    position: string
    studentId?: string
    phone?: string
    email: string
    isCore: boolean
    className?: string
    avatarUrl?: string
  }) => { success: boolean; message: string; member?: RosterMember }
  updateMember: (
    memberCode: string,
    updates: Partial<RosterMember>
  ) => { success: boolean; message: string }
  deleteMember: (
    memberCode: string
  ) => { success: boolean; message: string }
  createProposal: (data: {
    memberCode: string
    criterionCode: string
    customPoints?: number
    reason: string
    evidenceUrl?: string
    proposerName: string
    proposerRole: string
    proposerDepartmentCode?: string
    directApply?: boolean
    periodId?: string
  }) => {
    success: boolean
    message: string
    syncPromise?: Promise<{ success: boolean; message: string; pendingSync?: boolean }>
  }
  approveProposal: (
    proposalId: string
  ) => Promise<{ success: boolean; message: string; pendingSync?: boolean }>
  rejectProposal: (
    proposalId: string
  ) => Promise<{ success: boolean; message: string; pendingSync?: boolean }>
  updateProposal: (
    proposalId: string,
    updatedData: { points?: number; reason?: string; criterionCode?: string },
    actorName: string
  ) => {
    success: boolean
    message: string
    syncPromise?: Promise<{ success: boolean; message: string; pendingSync?: boolean }>
  }
  deleteProposal: (
    proposalId: string,
    actorName: string
  ) => {
    success: boolean
    message: string
    syncPromise?: Promise<{ success: boolean; message: string; pendingSync?: boolean }>
  }
  updateCheckinRecord: (
    eventId: string,
    memberCode: string,
    status: CheckinStatus,
    note?: string
  ) => void
  memberSelfCheckin: (
    eventId: string,
    memberCode: string,
    pinCode: string,
    phoneLastDigits?: string,
    mode?: 'personal' | 'kiosk'
  ) => { success: boolean; message: string; status?: CheckinStatus }
  finalizeEvent: (
    eventId: string,
    finalizedByName: string
  ) => {
    success: boolean
    message: string
    summary?: {
      present: number
      late: number
      excused: number
      unexcused: number
      totalApplied: number
    }
  }
  createDispute: (data: {
    memberCode: string
    criterionCode: string
    pointsContested: number
    reason: string
    evidenceUrl?: string
  }) => { success: boolean; message: string }
  reviewDisputeByHR: (
    disputeId: string,
    hrNote: string
  ) => Promise<{ success: boolean; message: string; pendingSync?: boolean }>
  resolveDisputeByBCN: (
    disputeId: string,
    approved: boolean,
    verdict: string
  ) => {
    success: boolean
    message: string
    syncPromise?: Promise<{ success: boolean; message: string; pendingSync?: boolean }>
  }
  currentActiveMonth: string
  resetMonthlyScores: (newMonthLabel: string, actorName: string) => { success: boolean; message: string }
  // Hệ thống chu kỳ tháng & khóa sổ thi đua
  periods: PeriodItem[]
  customPeriodScores: Record<string, Record<string, number>>
  currentActivePeriodId: string
  setCurrentActivePeriodId: (id: string) => void
  createMonthPeriod: (data: {
    month: number
    year: number
    name?: string
    description?: string
    actorName: string
    lockPreviousActive?: boolean
  }) => { success: boolean; message: string; period?: PeriodItem; syncPromise?: Promise<boolean> }
  updateMonthPeriod: (
    periodId: string,
    data: {
      name?: string
      shortLabel?: string
      description?: string
      timeRange?: string
    },
    actorName: string
  ) => { success: boolean; message: string; period?: PeriodItem }
  deleteMonthPeriod: (periodId: string, actorName: string) => { success: boolean; message: string }
  lockMonthPeriod: (
    periodId: string,
    actorName: string
  ) => { success: boolean; message: string; syncPromise?: Promise<boolean> }
  unlockMonthPeriod: (
    periodId: string,
    actorName: string
  ) => { success: boolean; message: string; syncPromise?: Promise<boolean> }
  // Quản lý quy định & tiêu chí mở rộng
  customRules: CustomRuleItem[]
  addCustomRule: (rule: CustomRuleItem) => { success: boolean; message: string }
  deleteCustomRule: (code: string) => { success: boolean; message: string }
  // Quản lý sự kiện sắp tới & cổng đăng ký
  activeEventId: string
  setActiveEventId: (id: string) => void
  createUpcomingEvent: (data: {
    title: string
    description: string
    date: string
    startTime: string
    endTime: string
    location: string
    pinCode?: string
    isRequired: boolean
    allowRegistration?: boolean
    maxAttendees?: number
    pointBonus?: number
    category?: 'meeting' | 'workshop' | 'teambuilding' | 'external'
    periodId?: string
    periodName?: string
  }) => { success: boolean; message: string; event?: MeetingEvent }
  updateEvent: (eventId: string, updates: Partial<MeetingEvent>) => { success: boolean; message: string }
  updateEventAttendees: (eventId: string, memberCodes: string[]) => { success: boolean; message: string }
  registerForEvent: (eventId: string, memberCode: string) => { success: boolean; message: string }
  unregisterFromEvent: (eventId: string, memberCode: string) => { success: boolean; message: string }
  deleteEvent: (eventId: string) => { success: boolean; message: string }
  // Duyệt kế hoạch / ấn phẩm Truyền thông (Core TT gửi, BCN duyệt)
  mediaPlans: MediaPlanItem[]
  mediaNotifications: MediaApprovalNotification[]
  submitMediaPlan: (data: {
    title: string
    type: MediaPlanType
    linkUrl: string
    deadlineAt: string
  }) => Promise<{ success: boolean; message: string; item?: MediaPlanItem }>
  updateMediaPlan: (
    mediaPlanId: string,
    updates: {
      title: string
      type: MediaPlanType
      linkUrl: string
      deadlineAt: string
    }
  ) => Promise<{ success: boolean; message: string }>
  deleteMediaPlan: (mediaPlanId: string) => Promise<{ success: boolean; message: string }>
  approveMediaPlan: (
    mediaPlanId: string,
    bcnFeedback?: string
  ) => Promise<{ success: boolean; message: string }>
  requestMediaRevision: (
    mediaPlanId: string,
    bcnFeedback: string
  ) => Promise<{ success: boolean; message: string }>
  unapproveMediaPlan: (mediaPlanId: string) => Promise<{ success: boolean; message: string }>
  markMediaNotificationsRead: (notificationIds?: string[]) => Promise<boolean>
  refreshCloudSync: () => Promise<void>
  cloudSyncError: string | null
  isCloudSyncing: boolean
  lastCloudSyncAt: number | null
}

const ClubContext = createContext<ClubContextType | undefined>(undefined)

// Sẵn sàng vận hành thật: Danh sách đề xuất điểm rỗng
const INITIAL_PROPOSALS: ProposalItem[] = []

// Sẵn sàng vận hành thật: Danh sách sự kiện và khiếu nại rỗng, khởi tạo theo thực tế CLB
const INITIAL_EVENTS: MeetingEvent[] = []

const INITIAL_DISPUTES: DisputeItem[] = []


const INITIAL_CUSTOM_RULES: CustomRuleItem[] = [
  {
    code: 'C10',
    name: 'Đại diện CLB tham gia Hội thảo / Diễn đàn ĐHQG',
    description: 'Đại diện CLB tham dự và phát biểu hoặc hỗ trợ công tác tổ chức tại diễn đàn, hội thảo cấp ĐHQGHN',
    type: 'add',
    points: 4,
    category: 'Đối ngoại & Sự kiện',
    condition: 'Có quyết định cử đi từ Ban Chủ nhiệm & ảnh check-in thực tế',
    coreMultiplierApplies: false,
    createdAt: '15/10/2025',
  },
  {
    code: 'T14',
    name: 'Không tham gia sự kiện bắt buộc CLB (Teambuilding/Gen Fest)',
    description: 'Vắng mặt không phép tại sự kiện trọng điểm toàn CLB được BCN ấn định bắt buộc',
    type: 'deduct',
    points: -5,
    category: 'Kỷ luật & Sự kiện',
    condition: 'Không xin phép BCN trước 48h. Nhân sự Core Team chịu chế tài x2 (-10 điểm).',
    coreMultiplierApplies: true,
    createdAt: '15/10/2025',
  },
]

function getEntityTimestampMs(val: unknown): number {
  return parseFlexibleTimestampMs(val)
}

function getProposalStatusWeight(status?: string): number {
  if (status === 'approved' || status === 'rejected') return 2
  if (status === 'pending_bcn') return 1
  return 0
}

// Thuật toán hợp nhất Proposals 2 chiều thông minh theo timestamp & trạng thái
export function mergeProposals(
  localList: ProposalItem[],
  incomingList: ProposalItem[],
  deletedIds: Set<string> = new Set()
): ProposalItem[] {
  const map = new Map<string, ProposalItem>()

  // 1. Nạp từ incoming (server hoặc cloud)
  for (const item of incomingList) {
    if (item?.id && !deletedIds.has(item.id) && item.status !== 'deleted') {
      map.set(item.id, {
        ...item,
        createdAt: normalizeHistoryTimestamp(item.createdAt),
      })
    }
  }

  // 2. Hợp nhất từ local (so sánh updatedAt / reviewedAt / trạng thái duyệt)
  for (const item of localList) {
    if (item?.id && !deletedIds.has(item.id) && item.status !== 'deleted') {
      const normalizedLocal = {
        ...item,
        createdAt: normalizeHistoryTimestamp(item.createdAt),
      }
      const existing = map.get(item.id)
      if (!existing) {
        map.set(item.id, normalizedLocal)
      } else {
        const localTs = getEntityTimestampMs(item.updatedAt || item.reviewedAt)
        const incomingTs = getEntityTimestampMs(existing.updatedAt || existing.reviewedAt)
        if (localTs > incomingTs) {
          map.set(item.id, { ...existing, ...normalizedLocal })
        } else if (localTs === incomingTs) {
          const localWeight = getProposalStatusWeight(item.status)
          const incomingWeight = getProposalStatusWeight(existing.status)
          if (localWeight > incomingWeight || (item.reviewedAt && !existing.reviewedAt)) {
            map.set(item.id, { ...existing, ...normalizedLocal })
          }
        }
      }
    }
  }

  return Array.from(map.values())
}

// Thuật toán hợp nhất Events 2 chiều theo timestamp, bảo toàn check-in không hồi sinh người đã hủy đăng ký
export function mergeEvents(
  localList: MeetingEvent[],
  incomingList: MeetingEvent[],
  deletedEventIds?: Set<string>
): MeetingEvent[] {
  const map = new Map<string, MeetingEvent>()

  for (const evt of incomingList) {
    if (evt?.id && (!deletedEventIds || !deletedEventIds.has(evt.id))) {
      map.set(evt.id, evt)
    }
  }

  for (const evt of localList) {
    if (evt?.id && (!deletedEventIds || !deletedEventIds.has(evt.id))) {
      const existing = map.get(evt.id)
      if (!existing) {
        map.set(evt.id, evt)
      } else {
        const localTs = getEntityTimestampMs(evt.updatedAt)
        const incomingTs = getEntityTimestampMs(existing.updatedAt)
        const localIsNewer = localTs > incomingTs
        const newer = localIsNewer ? evt : existing
        const older = localIsNewer ? existing : evt
        map.set(evt.id, {
          ...older,
          ...newer,
          isFinalized: Boolean(existing.isFinalized || evt.isFinalized),
          finalizedAt: newer.finalizedAt || older.finalizedAt,
          finalizedBy: newer.finalizedBy || older.finalizedBy,
          registeredMemberCodes: Array.isArray(newer.registeredMemberCodes)
            ? newer.registeredMemberCodes
            : older.registeredMemberCodes || [],
          records: {
            ...(older.records || {}),
            ...(newer.records || {}),
          },
          updatedAt: Math.max(localTs, incomingTs) || newer.updatedAt,
        })
      }
    }
  }

  return Array.from(map.values())
}

/**
 * Tự động đồng bộ và chuẩn hóa điểm số thực tế của tất cả thành viên trong chu kỳ hiện tại
 * dựa trên sổ cái các bản ghi điểm đã được phê duyệt (Single Source of Truth).
 * Mốc bắt đầu chuẩn là 60 điểm (Quy chế P01).
 */
export function reconcileMemberScores(
  membersList: RosterMember[],
  proposalsList: ProposalItem[],
  activePeriodId: string = 'month-2026-11'
): RosterMember[] {
  const deltaMap = new Map<string, number>()
  const t02CountMap = new Map<string, number>()

  for (const p of proposalsList) {
    const pPeriod = p.periodId || 'month-2026-10'
    if (p.status === 'approved' && pPeriod === activePeriodId) {
      deltaMap.set(p.memberCode, (deltaMap.get(p.memberCode) || 0) + p.points)
      if (p.criterionCode === 'T02') {
        t02CountMap.set(p.memberCode, (t02CountMap.get(p.memberCode) || 0) + 1)
      }
    }
  }

  const updated = membersList.map((m) => {
    const delta = deltaMap.get(m.member_code) || 0
    // Mốc bắt đầu chuẩn là 60 điểm cho tất cả thành viên trong chu kỳ thi đua mới (Quy chế P01)
    const baseScore = 60
    const calculatedScore = Math.max(0, Math.min(100, baseScore + delta))
    const t02Count = t02CountMap.get(m.member_code) || 0
    return {
      ...m,
      avatar_url: m.avatar_url || getMemberAvatarUrl(m) || undefined,
      current_score: calculatedScore,
      absent_count_t02: t02Count,
    }
  })

  return getRankedMembers(updated)
}

function areProposalsEqualFast(a: ProposalItem[], b: ProposalItem[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      x.id !== y.id ||
      x.status !== y.status ||
      x.updatedAt !== y.updatedAt ||
      x.points !== y.points ||
      x.reviewedAt !== y.reviewedAt ||
      x.reason !== y.reason ||
      x.criterionCode !== y.criterionCode ||
      x.periodId !== y.periodId ||
      x.createdAt !== y.createdAt
    ) {
      return false
    }
  }
  return true
}

function areMembersEqualFast(a: RosterMember[], b: RosterMember[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (
      x.member_code !== y.member_code ||
      x.current_score !== y.current_score ||
      x.rank_in_club !== y.rank_in_club ||
      x.rank_in_department !== y.rank_in_department ||
      x.full_name !== y.full_name ||
      x.department_code !== y.department_code ||
      x.is_core !== y.is_core ||
      x.updated_at !== y.updated_at ||
      x.avatar_url !== y.avatar_url
    ) {
      return false
    }
  }
  return true
}

export function ClubProvider({ children }: { children: React.ReactNode }) {
  const [members, setMembers] = useState<RosterMember[]>(() => getActiveRosterMembers(INITIAL_MEMBERS))
  const [proposals, setProposals] = useState<ProposalItem[]>(INITIAL_PROPOSALS)
  const [events, setEvents] = useState<MeetingEvent[]>(INITIAL_EVENTS)
  const [activeEventId, _setActiveEventId] = useState<string>('')
  const setActiveEventId = (id: string) => {
    if (id) {
      const currentEvents = eventsRef.current.length > 0 ? eventsRef.current : events
      const target = currentEvents.find((e) => e.id === id)
      if (target && !isEventLiveSession(target)) {
        return
      }
    }
    _setActiveEventId(id)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_active_event_id', id)
      } catch (e) {}
    }
    syncToCloud({ activeEventId: id })
  }
  const initialCurrentPeriod = AVAILABLE_PERIODS.find((p) => p.isCurrent) || AVAILABLE_PERIODS[0]
  const [disputes, setDisputes] = useState<DisputeItem[]>(INITIAL_DISPUTES)
  const [currentActiveMonth, setCurrentActiveMonth] = useState<string>(initialCurrentPeriod?.name || 'Tháng 11/2026')
  const [periods, setPeriods] = useState<PeriodItem[]>(AVAILABLE_PERIODS)
  const [customPeriodScores, setCustomPeriodScores] = useState<Record<string, Record<string, number>>>({})
  const [currentActivePeriodId, _setCurrentActivePeriodId] = useState<string>(initialCurrentPeriod?.id || 'month-2026-11')
  const [customRules, setCustomRules] = useState<CustomRuleItem[]>(INITIAL_CUSTOM_RULES)
  const [mediaPlans, setMediaPlans] = useState<MediaPlanItem[]>([])
  const [mediaNotifications, setMediaNotifications] = useState<MediaApprovalNotification[]>([])

  const isHydratedRef = useRef(false)
  const deletedProposalIdsRef = useRef<Set<string>>(new Set())
  const deletedEventIdsRef = useRef<Set<string>>(new Set())
  const deletedPeriodIdsRef = useRef<Set<string>>(new Set())
  const deletedMemberCodesRef = useRef<Set<string>>(new Set())
  const deletedMediaPlanIdsRef = useRef<Set<string>>(new Set())

  // Các Refs chống stale closure và đảm bảo Single Source of Truth
  const proposalsRef = useRef<ProposalItem[]>(proposals)
  proposalsRef.current = proposals

  const membersRef = useRef<RosterMember[]>(members)
  membersRef.current = members

  const eventsRef = useRef<MeetingEvent[]>(events)
  eventsRef.current = events

  const periodsRef = useRef<PeriodItem[]>(periods)
  periodsRef.current = periods

  const currentActivePeriodIdRef = useRef<string>(currentActivePeriodId)
  currentActivePeriodIdRef.current = currentActivePeriodId

  const customRulesRef = useRef<CustomRuleItem[]>(customRules)
  customRulesRef.current = customRules

  const mediaPlansRef = useRef<MediaPlanItem[]>(mediaPlans)
  mediaPlansRef.current = mediaPlans

  const mediaNotificationsRef = useRef<MediaApprovalNotification[]>(mediaNotifications)
  mediaNotificationsRef.current = mediaNotifications

  const customPeriodScoresRef = useRef<Record<string, Record<string, number>>>(customPeriodScores)
  customPeriodScoresRef.current = customPeriodScores

  const disputesRef = useRef<DisputeItem[]>(disputes)
  disputesRef.current = disputes

  const lastSyncFailedRef = useRef(false)
  const pendingClubSyncRef = useRef<Promise<void> | null>(null)
  const syncWriteQueueRef = useRef<Promise<void>>(Promise.resolve())
  const lastClubMutationAtRef = useRef<number>(0)
  const lastPeriodMutationAtRef = useRef<number>(0)
  const lastDirectPostAppliedAtRef = useRef<number>(0)
  const hasHydratedCloudRef = useRef<boolean>(false)
  const unsyncedOpsRef = useRef<Array<{ id: string; payload: Record<string, any>; queuedAt: number }>>([])
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null)
  const cloudSyncErrorRef = useRef<string | null>(null)
  cloudSyncErrorRef.current = cloudSyncError
  const [isCloudSyncing, setIsCloudSyncing] = useState(false)
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<number | null>(null)
  const lastCloudSyncAtRef = useRef<number | null>(null)

  const pendingStorageWritesRef = useRef<Map<string, () => string>>(new Map())
  const storageFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flushPendingStorageWrites = () => {
    if (storageFlushTimerRef.current) {
      clearTimeout(storageFlushTimerRef.current)
      storageFlushTimerRef.current = null
    }
    if (typeof window === 'undefined' || pendingStorageWritesRef.current.size === 0) return
    const entries = Array.from(pendingStorageWritesRef.current.entries())
    pendingStorageWritesRef.current.clear()
    for (const [key, serialize] of entries) {
      try {
        localStorage.setItem(key, serialize())
      } catch {}
    }
  }

  const scheduleStoragePersist = (key: string, value: any) => {
    if (typeof window === 'undefined') return
    pendingStorageWritesRef.current.set(key, () =>
      typeof value === 'string' ? value : JSON.stringify(value)
    )
    if (!storageFlushTimerRef.current) {
      storageFlushTimerRef.current = setTimeout(() => {
        flushPendingStorageWrites()
      }, 0)
    }
  }

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleUnload = () => flushPendingStorageWrites()
    window.addEventListener('pagehide', handleUnload)
    window.addEventListener('beforeunload', handleUnload)
    return () => {
      flushPendingStorageWrites()
      window.removeEventListener('pagehide', handleUnload)
      window.removeEventListener('beforeunload', handleUnload)
    }
  }, [])

  const persistUnsyncedOps = (ops: Array<{ id: string; payload: Record<string, any>; queuedAt: number }>) => {
    unsyncedOpsRef.current = ops
    if (typeof window === 'undefined') return
    try {
      if (ops.length === 0) {
        localStorage.removeItem('issac_unsynced_club_ops_v1')
      } else {
        localStorage.setItem('issac_unsynced_club_ops_v1', JSON.stringify(ops.slice(-20)))
      }
    } catch {}
  }

  const computeUpdatedPeriodScores = (
    periodId: string,
    proposalsList: ProposalItem[],
    currentScores: Record<string, Record<string, number>>
  ): Record<string, Record<string, number>> => {
    const periodMap: Record<string, number> = {}
    for (const p of proposalsList) {
      const pPeriod = p.periodId || 'month-2026-10'
      if (p.status === 'approved' && pPeriod === periodId && p.memberCode && p.memberCode !== 'ALL-CLUB') {
        periodMap[p.memberCode] = (periodMap[p.memberCode] || 0) + Number(p.points || 0)
      }
    }
    return {
      ...currentScores,
      [periodId]: periodMap,
    }
  }

  // Đổi chu kỳ hoạt động và đồng bộ lập tức đa nền tảng
  const setCurrentActivePeriodId = (newId: string) => {
    _setCurrentActivePeriodId(newId)
    currentActivePeriodIdRef.current = newId
    const currentPeriods = periodsRef.current.length > 0 ? periodsRef.current : periods
    const target = currentPeriods.find((p) => p.id === newId)
    if (target?.name) {
      setCurrentActiveMonth(target.name)
    }
    const targetScope = target?.scope || 'month'
    const updated = sortPeriodsChronologically(
      currentPeriods.map((p) =>
        p.scope === targetScope ? { ...p, isCurrent: p.id === newId } : p
      )
    )
    periodsRef.current = updated
    setPeriods(updated)

    const recalculated = reconcileMemberScores(membersRef.current, proposalsRef.current, newId)
    membersRef.current = recalculated
    setMembers(recalculated)

    try {
      localStorage.setItem('issac_active_period_id', newId)
      localStorage.setItem('issac_periods_clean_v1', JSON.stringify(updated))
      localStorage.setItem('issac_members_clean_v1', JSON.stringify(recalculated))
    } catch (e) {}
    lastPeriodMutationAtRef.current = Date.now()
    void syncToCloud({ activePeriodId: newId, periods: updated })
  }

  // Safe client-side hydration from localStorage to prevent SSR mismatch
  useEffect(() => {
    // Dọn sạch triệt để toàn bộ dữ liệu demo cũ trong localStorage của trình duyệt
    const oldDemoKeys = [
      'issac_events_v4',
      'issac_events_v3',
      'issac_events_v2',
      'issac_events_v1',
      'issac_proposals_v1',
      'issac_members_v1',
      'issac_disputes_v1',
    ]
    oldDemoKeys.forEach((k) => {
      try {
        localStorage.removeItem(k)
      } catch (e) {}
    })

    try {
      const savedEvents = localStorage.getItem('issac_events_clean_v1')
      if (savedEvents) {
        setEvents(JSON.parse(savedEvents))
      }
    } catch (e) {
      console.error('Error reading events from localStorage:', e)
    }

    try {
      const savedActiveEventId = localStorage.getItem('issac_active_event_id')
      if (savedActiveEventId) {
        _setActiveEventId(savedActiveEventId)
      }
    } catch (e) {}

    try {
      const savedRules = localStorage.getItem('issac_custom_rules_v1')
      if (savedRules) {
        setCustomRules(JSON.parse(savedRules))
      }
    } catch (e) {
      console.error('Error reading custom rules from localStorage:', e)
    }

    try {
      const savedDeletedMemberCodes = localStorage.getItem('issac_deleted_member_codes_v2')
      if (savedDeletedMemberCodes) {
        const parsed = JSON.parse(savedDeletedMemberCodes)
        if (Array.isArray(parsed)) {
          parsed.forEach((code: string) => {
            if (code) deletedMemberCodesRef.current.add(code)
          })
        }
      }
    } catch (e) {}

    try {
      const savedMembers = localStorage.getItem('issac_members_clean_v1')
      const savedProposals = localStorage.getItem('issac_proposals_clean_v1')
      let initialMemberList: RosterMember[] = getActiveRosterMembers(INITIAL_MEMBERS)
      if (savedMembers) {
        try {
          const parsed = JSON.parse(savedMembers)
          if (Array.isArray(parsed) && parsed.length > 0) {
            initialMemberList = parsed.filter((m: any) => Boolean(m?.member_code))
          }
        } catch (e) {}
      }

      // Loại bỏ các thành viên đã xóa và nén/làm sạch avatar quá lớn
      initialMemberList = initialMemberList
        .filter((m) => !deletedMemberCodesRef.current.has(m.member_code))
        .map((m) => {
          let avt = sanitizeMemberAvatar(m.avatar_url) || getMemberAvatarUrl(m) || undefined
          return {
            ...m,
            avatar_url: avt,
          }
        })

      // Tự động bổ sung thành viên mặc định nếu chưa có trong danh sách và chưa bị xóa trong v2
      const existingCodes = new Set(initialMemberList.map((m) => m.member_code))
      const missingInitial = INITIAL_MEMBERS.filter(
        (m) => !existingCodes.has(m.member_code) && !deletedMemberCodesRef.current.has(m.member_code)
      )
      if (missingInitial.length > 0) {
        initialMemberList = [...initialMemberList, ...missingInitial]
      }
      let initialProposalList: ProposalItem[] = []
      if (savedProposals) {
        const parsed = JSON.parse(savedProposals)
        if (Array.isArray(parsed)) {
          initialProposalList = parsed.map((p: ProposalItem) => ({
            ...p,
            createdAt: normalizeHistoryTimestamp(p.createdAt),
          }))
          setProposals(initialProposalList)
          proposalsRef.current = initialProposalList
        }
      }
      const savedActivePeriod = localStorage.getItem('issac_active_period_id') || 'month-2026-11'
      _setCurrentActivePeriodId(savedActivePeriod)
      currentActivePeriodIdRef.current = savedActivePeriod

      const reconciled = reconcileMemberScores(initialMemberList, initialProposalList, savedActivePeriod)
      membersRef.current = reconciled
      setMembers(reconciled)
    } catch (e) {
      console.error('Error reading members/proposals from localStorage:', e)
    }

    try {
      const savedDeleted = localStorage.getItem('issac_deleted_proposal_ids')
      if (savedDeleted) {
        const parsed = JSON.parse(savedDeleted)
        if (Array.isArray(parsed)) {
          parsed.forEach((id: string) => deletedProposalIdsRef.current.add(id))
        }
      }
    } catch (e) {}

    try {
      const savedDeletedEvents = localStorage.getItem('issac_deleted_event_ids')
      if (savedDeletedEvents) {
        const parsed = JSON.parse(savedDeletedEvents)
        if (Array.isArray(parsed)) {
          parsed.forEach((id: string) => deletedEventIdsRef.current.add(id))
        }
      }
    } catch (e) {}

    try {
      const savedDeletedPeriods = localStorage.getItem('issac_deleted_period_ids')
      if (savedDeletedPeriods) {
        const parsed = JSON.parse(savedDeletedPeriods)
        if (Array.isArray(parsed)) {
          parsed.forEach((id: string) => deletedPeriodIdsRef.current.add(id))
        }
      }
    } catch (e) {}

    try {
      const savedPeriods = localStorage.getItem('issac_periods_clean_v1')
      let resolvedPeriods = sortPeriodsChronologically(
        AVAILABLE_PERIODS.filter((p) => !deletedPeriodIdsRef.current.has(p.id))
      )
      if (savedPeriods) {
        const parsed = JSON.parse(savedPeriods)
        if (Array.isArray(parsed) && parsed.length > 0) {
          const clean = sortPeriodsChronologically(
            parsed.filter((p: any) => p?.id && !deletedPeriodIdsRef.current.has(p.id))
          )
          if (clean.length > 0) {
            resolvedPeriods = clean
          }
        }
      }
      if (resolvedPeriods.length > 0) {
        periodsRef.current = resolvedPeriods
        setPeriods(resolvedPeriods)
      }

      const savedActivePeriod = localStorage.getItem('issac_active_period_id')
      if (savedActivePeriod) {
        _setCurrentActivePeriodId(savedActivePeriod)
        currentActivePeriodIdRef.current = savedActivePeriod
        const target = resolvedPeriods.find((p: any) => p.id === savedActivePeriod)
        if (target?.name) {
          setCurrentActiveMonth(target.name)
        }
      }
    } catch (e) {
      console.error('Error reading periods from localStorage:', e)
    }

    try {
      const savedPeriodScores = localStorage.getItem('issac_custom_period_scores')
      if (savedPeriodScores) {
        const parsedScores = JSON.parse(savedPeriodScores)
        if (parsedScores && typeof parsedScores === 'object') {
          customPeriodScoresRef.current = parsedScores
          setCustomPeriodScores(parsedScores)
        }
      }
    } catch (e) {}

    try {
      const savedDisputes = localStorage.getItem('issac_disputes_clean_v1')
      if (savedDisputes) {
        const parsed = JSON.parse(savedDisputes)
        if (Array.isArray(parsed) && parsed.length > 0) {
          disputesRef.current = parsed
          setDisputes(parsed)
        }
      }
    } catch (e) {}

    try {
      const savedOps = localStorage.getItem('issac_unsynced_club_ops_v1')
      if (savedOps) {
        const parsed = JSON.parse(savedOps)
        if (Array.isArray(parsed)) {
          const cutoff = Date.now() - 6 * 60 * 60 * 1000
          const cleaned = parsed.filter(
            (o: any) =>
              o?.id &&
              o?.payload &&
              (!o.queuedAt || Number(o.queuedAt) >= cutoff) &&
              o.payload.action !== 'approve_proposal' &&
              o.payload.action !== 'reject_proposal'
          )
          unsyncedOpsRef.current = cleaned
          if (cleaned.length !== parsed.length) {
            persistUnsyncedOps(cleaned)
          }
        }
      }
    } catch {}

    isHydratedRef.current = true
    // Đồng bộ tức thì từ Supabase Cloud khi vừa tải trang
    fetchCloudSync()
  }, [])

  interface PostSyncOutcome {
    ok: boolean
    retryable: boolean
    rejected?: boolean
    errorMsg: string | null
    serverData?: Record<string, any> | null
  }

  const opOutcomeMapRef = useRef<Map<string, PostSyncOutcome>>(new Map())

  const applyAuthoritativeCloudData = (
    data: Record<string, any>,
    options?: {
      skipRecentLocalOverwrite?: boolean
      isDirectPostResponse?: boolean
    }
  ) => {
    const isDirectPost = Boolean(options?.isDirectPostResponse)
    const skipRecentLocalOverwrite = isDirectPost
      ? false
      : Boolean(options?.skipRecentLocalOverwrite)

    const canTrustCloudTruth =
      isDirectPost ||
      (data.source === 'supabase_cloud' &&
        unsyncedOpsRef.current.length === 0 &&
        !pendingClubSyncRef.current)

    const pendingAddCodes = new Set<string>()
    const pendingDeleteCodes = new Set<string>()
    for (const op of unsyncedOpsRef.current) {
      const p = op?.payload
      if (!p) continue
      if (p.action === 'add_member' && p.member?.member_code) {
        pendingAddCodes.add(String(p.member.member_code))
      }
      if (p.action === 'delete_member' && p.memberCode) {
        pendingDeleteCodes.add(String(p.memberCode))
      }
    }

    // 1. Đồng bộ danh sách ID đề xuất đã xóa
    if (data.deletedProposalIds && Array.isArray(data.deletedProposalIds)) {
      deletedProposalIdsRef.current = reconcileTombstonesWithCloud({
        cloudDeletedCodes: data.deletedProposalIds,
        localDeletedCodes: deletedProposalIdsRef.current,
        canTrustCloudTruth,
      })
      try {
        localStorage.setItem(
          'issac_deleted_proposal_ids',
          JSON.stringify(Array.from(deletedProposalIdsRef.current))
        )
      } catch (e) {}
    }

    // 1.1 Đồng bộ danh sách ID sự kiện đã xóa
    if (data.deletedEventIds && Array.isArray(data.deletedEventIds)) {
      deletedEventIdsRef.current = reconcileTombstonesWithCloud({
        cloudDeletedCodes: data.deletedEventIds,
        localDeletedCodes: deletedEventIdsRef.current,
        canTrustCloudTruth,
      })
      try {
        localStorage.setItem(
          'issac_deleted_event_ids',
          JSON.stringify(Array.from(deletedEventIdsRef.current))
        )
      } catch (e) {}
    }

    // 1.3 Đồng bộ danh sách ID chu kỳ đã xóa (cho phép khôi phục nếu cloud đã tạo lại)
    if (!skipRecentLocalOverwrite && data.deletedPeriodIds && Array.isArray(data.deletedPeriodIds)) {
      const activeCloudIds = new Set(
        Array.isArray(data.periods) ? data.periods.map((p: any) => p?.id).filter(Boolean) : []
      )
      deletedPeriodIdsRef.current = new Set(
        data.deletedPeriodIds.filter((id: string) => id && !activeCloudIds.has(id))
      )
      try {
        localStorage.setItem(
          'issac_deleted_period_ids',
          JSON.stringify(Array.from(deletedPeriodIdsRef.current))
        )
      } catch (e) {}
    }

    // 1.2 Đồng bộ activeEventId từ cloud để máy tính và điện thoại chọn cùng 1 sự kiện
    if (data.activeEventId !== undefined) {
      _setActiveEventId((prev) => {
        if (prev !== data.activeEventId) {
          try {
            if (data.activeEventId) {
              localStorage.setItem('issac_active_event_id', data.activeEventId)
            } else {
              localStorage.removeItem('issac_active_event_id')
            }
          } catch (e) {}
          return data.activeEventId
        }
        return prev
      })
    }

    // 2. Hợp nhất Sự kiện (Events) 2 chiều (hoặc hội tụ chuẩn Cloud khi không còn hàng đợi cục bộ)
    if (data.events && Array.isArray(data.events)) {
      const currentEvents = eventsRef.current
      const merged = canTrustCloudTruth
        ? data.events.filter(
            (evt: MeetingEvent) => evt?.id && !deletedEventIdsRef.current.has(evt.id)
          )
        : mergeEvents(currentEvents, data.events, deletedEventIdsRef.current)
      if (JSON.stringify(merged) !== JSON.stringify(currentEvents)) {
        eventsRef.current = merged
        setEvents(merged)
      }
    }

    // 3. Hợp nhất Proposals 2 chiều (hoặc hội tụ chuẩn Cloud khi không còn hàng đợi cục bộ)
    const currentLocalProps = proposalsRef.current
    let latestMergedProposals: ProposalItem[] = currentLocalProps
    let isPropsChanged = false
    if (data.proposals && Array.isArray(data.proposals)) {
      latestMergedProposals = canTrustCloudTruth
        ? data.proposals
            .filter(
              (p: ProposalItem) =>
                p?.id && !deletedProposalIdsRef.current.has(p.id) && p.status !== 'deleted'
            )
            .map((p: ProposalItem) => {
              const norm = normalizeHistoryTimestamp(p.createdAt)
              return norm === p.createdAt ? p : { ...p, createdAt: norm }
            })
        : mergeProposals(currentLocalProps, data.proposals, deletedProposalIdsRef.current)

      isPropsChanged = !areProposalsEqualFast(latestMergedProposals, currentLocalProps)
      if (isPropsChanged) {
        proposalsRef.current = latestMergedProposals
        setProposals(latestMergedProposals)
      }
    }

    // 4. Đồng bộ periods, customPeriodScores & activePeriodId TRƯỚC khi chuẩn hóa điểm số thành viên
    if (!skipRecentLocalOverwrite && data.periods !== undefined && Array.isArray(data.periods)) {
      const filteredPeriods = sortPeriodsChronologically(
        data.periods.filter(
          (p: PeriodItem) => p?.id && !deletedPeriodIdsRef.current.has(p.id)
        )
      )
      if (JSON.stringify(filteredPeriods) !== JSON.stringify(periodsRef.current)) {
        periodsRef.current = filteredPeriods
        setPeriods(filteredPeriods)
      }
    }

    if (!skipRecentLocalOverwrite && data.customPeriodScores) {
      if (JSON.stringify(data.customPeriodScores) !== JSON.stringify(customPeriodScoresRef.current)) {
        customPeriodScoresRef.current = data.customPeriodScores
        setCustomPeriodScores(data.customPeriodScores)
      }
    }

    const activePeriodToUse = skipRecentLocalOverwrite
      ? (currentActivePeriodIdRef.current || 'month-2026-11')
      : (data.activePeriodId || currentActivePeriodIdRef.current || 'month-2026-11')
    const activePeriodChanged = Boolean(
      !skipRecentLocalOverwrite &&
      data.activePeriodId &&
      data.activePeriodId !== currentActivePeriodIdRef.current
    )
    if (activePeriodChanged && data.activePeriodId) {
      currentActivePeriodIdRef.current = data.activePeriodId
      _setCurrentActivePeriodId(data.activePeriodId)
      try {
        localStorage.setItem('issac_active_period_id', data.activePeriodId)
      } catch (e) {}
    }
    const matchedActivePeriod = periodsRef.current.find((p: any) => p.id === activePeriodToUse)
    if (matchedActivePeriod?.name) {
      setCurrentActiveMonth((prev) => (prev !== matchedActivePeriod.name ? matchedActivePeriod.name : prev))
    }

    // Hợp nhất Danh sách Thành viên & Điểm số (Khớp 100% giữa Mobile và Desktop)
    if (data.deletedMemberCodes && Array.isArray(data.deletedMemberCodes)) {
      deletedMemberCodesRef.current = reconcileTombstonesWithCloud({
        cloudDeletedCodes: data.deletedMemberCodes,
        localDeletedCodes: deletedMemberCodesRef.current,
        canTrustCloudTruth,
        pendingAddCodes,
        pendingDeleteCodes,
      })
      try {
        localStorage.setItem(
          'issac_deleted_member_codes_v2',
          JSON.stringify(Array.from(deletedMemberCodesRef.current))
        )
      } catch (e) {}
    }

    if (data.members && Array.isArray(data.members) && data.members.length > 0) {
      const deletedCodes = deletedMemberCodesRef.current
      const safeCloudMembers = data.members.filter((m: any) => m?.member_code && !deletedCodes.has(m.member_code))

      const currentMembers = membersRef.current.filter((m) => !deletedCodes.has(m.member_code))
      const curMap = new Map(currentMembers.map((m) => [m.member_code, m]))

      const merged: RosterMember[] = safeCloudMembers.map((rawCloudM: RosterMember): RosterMember => {
        const { _avatarOmitted, ...cloudM } = rawCloudM as RosterMember & { _avatarOmitted?: boolean }
        const cleanCloudM: RosterMember = {
          ...cloudM,
          avatar_url: sanitizeMemberAvatar(cloudM.avatar_url),
        }
        const localM = curMap.get(cleanCloudM.member_code)
        if (!localM) {
          return {
            ...cleanCloudM,
            avatar_url: cleanCloudM.avatar_url || getMemberAvatarUrl(cleanCloudM) || undefined,
          }
        }

        const localTime = localM.updated_at ? new Date(localM.updated_at).getTime() : 0
        const cloudTime = cleanCloudM.updated_at ? new Date(cleanCloudM.updated_at).getTime() : 0

        if (!canTrustCloudTruth && localTime > cloudTime) {
          return {
            ...cleanCloudM,
            ...localM,
            avatar_url: sanitizeMemberAvatar(localM.avatar_url) || cleanCloudM.avatar_url || getMemberAvatarUrl(localM) || undefined,
            current_score: cleanCloudM.current_score !== undefined ? cleanCloudM.current_score : (localM?.current_score ?? 60),
            absent_count_t02: cleanCloudM.absent_count_t02 !== undefined ? cleanCloudM.absent_count_t02 : (localM?.absent_count_t02 ?? 0),
          }
        } else {
          return {
            ...localM,
            ...cleanCloudM,
            avatar_url: cleanCloudM.avatar_url || sanitizeMemberAvatar(localM.avatar_url) || getMemberAvatarUrl(cleanCloudM) || getMemberAvatarUrl(localM) || undefined,
            current_score: cleanCloudM.current_score !== undefined ? cleanCloudM.current_score : (localM?.current_score ?? 60),
            absent_count_t02: cleanCloudM.absent_count_t02 !== undefined ? cleanCloudM.absent_count_t02 : (localM?.absent_count_t02 ?? 0),
          }
        }
      })

      if (!canTrustCloudTruth) {
        const cloudCodes = new Set(safeCloudMembers.map((m: any) => m.member_code))
        const localOnlyMembers = currentMembers.filter((m) => !cloudCodes.has(m.member_code) && !deletedCodes.has(m.member_code))
        if (localOnlyMembers.length > 0) {
          merged.push(...localOnlyMembers.map((m) => ({
            ...m,
            avatar_url: sanitizeMemberAvatar(m.avatar_url),
          })))
        }

        const mergedCodes = new Set(merged.map((m: any) => m.member_code))
        const missingCore = INITIAL_MEMBERS.filter((m) => !mergedCodes.has(m.member_code) && !deletedCodes.has(m.member_code))
        if (missingCore.length > 0) {
          merged.push(...missingCore)
        }
      }

      const reconciled = reconcileMemberScores(merged, latestMergedProposals, activePeriodToUse)
      const isMembersChanged = !areMembersEqualFast(reconciled, membersRef.current)
      if (isMembersChanged) {
        membersRef.current = reconciled
        setMembers(reconciled)
      }
    } else if ((activePeriodChanged || isPropsChanged) && membersRef.current.length > 0) {
      const reconciled = reconcileMemberScores(membersRef.current, latestMergedProposals, activePeriodToUse)
      if (!areMembersEqualFast(reconciled, membersRef.current)) {
        membersRef.current = reconciled
        setMembers(reconciled)
      }
    }

    if (data.disputes && Array.isArray(data.disputes)) {
      const cloudDisputes = data.disputes
      const localDisputes = disputesRef.current
      let mergedDisputes: DisputeItem[]

      if (canTrustCloudTruth) {
        mergedDisputes = cloudDisputes
      } else {
        const dispMap = new Map<string, DisputeItem>()
        localDisputes.forEach((d) => {
          if (d?.id) dispMap.set(d.id, d)
        })

        const getStatusWeight = (s?: string) => {
          if (s === 'approved_resolved' || s === 'rejected') return 3
          if (s === 'pending_bcn') return 2
          return 1
        }

        cloudDisputes.forEach((cloudD: DisputeItem) => {
          if (!cloudD?.id) return
          const localD = dispMap.get(cloudD.id)
          if (!localD) {
            dispMap.set(cloudD.id, cloudD)
          } else {
            const localTime = getEntityTimestampMs(localD.updatedAt || localD.resolvedAt || localD.hrReviewedAt)
            const cloudTime = getEntityTimestampMs(cloudD.updatedAt || cloudD.resolvedAt || cloudD.hrReviewedAt)
            const localWeight = getStatusWeight(localD.status)
            const cloudWeight = getStatusWeight(cloudD.status)

            if (cloudTime > localTime || (cloudTime === localTime && cloudWeight >= localWeight)) {
              dispMap.set(cloudD.id, {
                ...localD,
                ...cloudD,
                hrReviewedAt: cloudD.hrReviewedAt || localD.hrReviewedAt,
                resolvedAt: cloudD.resolvedAt || localD.resolvedAt,
                hrNote: cloudD.hrNote || localD.hrNote,
                bcnVerdict: cloudD.bcnVerdict || localD.bcnVerdict,
              })
            }
          }
        })

        mergedDisputes = Array.from(dispMap.values())
      }

      if (JSON.stringify(mergedDisputes) !== JSON.stringify(localDisputes)) {
        disputesRef.current = mergedDisputes
        setDisputes(mergedDisputes)
        try {
          localStorage.setItem('issac_disputes_clean_v1', JSON.stringify(mergedDisputes))
        } catch (e) {}
      }
    }

    if (!skipRecentLocalOverwrite && data.customRules && Array.isArray(data.customRules)) {
      if (JSON.stringify(data.customRules) !== JSON.stringify(customRulesRef.current)) {
        customRulesRef.current = data.customRules
        setCustomRules(data.customRules)
        try {
          localStorage.setItem('issac_custom_rules_v1', JSON.stringify(data.customRules))
        } catch (e) {}
      }
    }

    if (
      data.surveyEvents !== undefined ||
      data.surveyFeedbacks !== undefined ||
      data.deletedSurveyEventIds !== undefined ||
      data.surveyCustomQuestions !== undefined
    ) {
      applyCloudSurveyData({
        surveyEvents: data.surveyEvents,
        surveyFeedbacks: data.surveyFeedbacks,
        deletedSurveyEventIds: data.deletedSurveyEventIds,
        surveyCustomQuestions: data.surveyCustomQuestions,
      })
    }
      if (data.bcnSurveyNotes && typeof data.bcnSurveyNotes === 'object') {
        try {
          const currentNotesRaw = localStorage.getItem('issac_bcn_survey_notes_v1')
          const currentNotes = currentNotesRaw ? JSON.parse(currentNotesRaw) : {}
          const mergedNotes = { ...currentNotes, ...data.bcnSurveyNotes }
          if (JSON.stringify(mergedNotes) !== JSON.stringify(currentNotes)) {
            localStorage.setItem('issac_bcn_survey_notes_v1', JSON.stringify(mergedNotes))
            window.dispatchEvent(new Event('storage'))
          }
        } catch {}
      }

      if (Array.isArray(data.deletedMediaPlanIds)) {
        deletedMediaPlanIdsRef.current = reconcileTombstonesWithCloud({
          cloudDeletedCodes: data.deletedMediaPlanIds,
          localDeletedCodes: deletedMediaPlanIdsRef.current,
          canTrustCloudTruth,
        })
      }

      if (Array.isArray(data.mediaPlans)) {
        const nextMediaPlans = canTrustCloudTruth
          ? data.mediaPlans.filter(
              (mp: MediaPlanItem) => mp?.id && !deletedMediaPlanIdsRef.current.has(mp.id)
            )
          : mergeMediaPlans(mediaPlansRef.current, data.mediaPlans, deletedMediaPlanIdsRef.current)
        if (JSON.stringify(nextMediaPlans) !== JSON.stringify(mediaPlansRef.current)) {
          mediaPlansRef.current = nextMediaPlans
          setMediaPlans(nextMediaPlans)
        }
      }

      if (Array.isArray(data.mediaNotifications)) {
        const activeIds = new Set(
          (mediaPlansRef.current || []).map((m) => m.id).filter(Boolean)
        )
        const nextNotifs = canTrustCloudTruth
          ? data.mediaNotifications.filter(
              (n: MediaApprovalNotification) =>
                n?.id && (!n.mediaPlanId || activeIds.has(n.mediaPlanId))
            )
          : mergeMediaNotifications(mediaNotificationsRef.current, data.mediaNotifications, activeIds)
        if (JSON.stringify(nextNotifs) !== JSON.stringify(mediaNotificationsRef.current)) {
          mediaNotificationsRef.current = nextNotifs
          setMediaNotifications(nextNotifs)
        }
      }
  }

  const lastSyncFlushErrRef = useRef<string | null>(null)

  const postSyncPayload = async (payload: Record<string, any>): Promise<PostSyncOutcome> => {
    const bodyStr = JSON.stringify(payload)
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timeoutId = controller ? setTimeout(() => controller.abort(), 15000) : null
    const fetchInit: RequestInit = {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'x-issac-client-id': getRealtimeClientId(),
        ...getSyncActorHeaders(),
      },
      body: bodyStr,
      ...(controller ? { signal: controller.signal } : {}),
    }

    let res: Response
    try {
      res = await fetch('/api/db/sync', fetchInit)
    } catch (err: any) {
      if (timeoutId) clearTimeout(timeoutId)
      const isAbort = err?.name === 'AbortError'
      return {
        ok: false,
        retryable: true,
        errorMsg: isAbort
          ? 'Kết nối máy chủ quá chậm (timeout 15s). Vui lòng thử lại.'
          : 'Mất kết nối mạng khi đồng bộ dữ liệu lên Cloud. Hệ thống sẽ tự động thử lại.',
      }
    }
    if (timeoutId) clearTimeout(timeoutId)

    const json = await res.json().catch(() => null)

    const isClientRejection =
      res.status === 400 ||
      res.status === 401 ||
      res.status === 403 ||
      res.status === 404 ||
      res.status === 409 ||
      res.status === 422 ||
      Boolean(json?.rejected)

    if (isClientRejection) {
      lastDirectPostAppliedAtRef.current = Date.now()
      invalidateSharedCloudSyncCache(json?.cloudVersion)
      if (json && (json.proposals || json.disputes || json.periods || json.members)) {
        applyAuthoritativeCloudData(json, { isDirectPostResponse: true, skipRecentLocalOverwrite: false })
      }
      return {
        ok: false,
        retryable: false,
        rejected: true,
        errorMsg:
          json?.error ||
          json?.message ||
          `Máy chủ từ chối thao tác (HTTP ${res.status}).`,
        serverData: json,
      }
    }

    if (!res.ok) {
      return {
        ok: false,
        retryable: true,
        errorMsg: json?.error || json?.cloudError || `Máy chủ đồng bộ lỗi (HTTP ${res.status})`,
        serverData: json,
      }
    }

    if (json && json.cloudSynced === false) {
      return {
        ok: false,
        retryable: true,
        errorMsg: json.cloudError || json.cloudNote || 'Chưa lưu được dữ liệu lên Supabase Cloud.',
        serverData: json,
      }
    }

    if (json) {
      lastDirectPostAppliedAtRef.current = Date.now()
      invalidateSharedCloudSyncCache(json?.cloudVersion)
      applyAuthoritativeCloudData(json, { isDirectPostResponse: true, skipRecentLocalOverwrite: false })
    }

    return { ok: true, retryable: false, errorMsg: null, serverData: json }
  }

  const isAuthProtectedPayload = (payload: Record<string, any>): boolean => {
    const act = String(payload?.action || '')
    const protectedActions = new Set([
      'approve_proposal',
      'reject_proposal',
      'create_proposal',
      'update_proposal',
      'delete_proposal',
      'review_dispute',
      'resolve_dispute',
      'create_period',
      'update_period',
      'delete_period',
      'toggle_lock_period',
      'lock_period',
      'unlock_period',
      'reset_period_scores',
      'add_member',
      'delete_member',
      'update_members',
      'save_members',
      'create_event',
      'update_event',
      'delete_event',
      'update_event_attendees',
      'submit_media_plan',
      'update_media_plan',
      'delete_media_plan',
      'approve_media_plan',
      'request_media_revision',
      'unapprove_media_plan',
      'mark_media_notification_read',
    ])
    if (protectedActions.has(act)) return true
    return Boolean(
      payload?.proposals !== undefined ||
        payload?.members !== undefined ||
        payload?.periods !== undefined ||
        payload?.activePeriodId !== undefined ||
        payload?.customRules !== undefined ||
        payload?.customPeriodScores !== undefined
    )
  }

  const flushPendingClubOps = async (targetOpId?: string): Promise<boolean> => {
    if (typeof window === 'undefined' || unsyncedOpsRef.current.length === 0) return true
    const pendingList = [...unsyncedOpsRef.current]
    const remaining: typeof pendingList = []
    let allTransientOk = true
    let latestErr: string | null = null
    let succeededCount = 0
    let lastSucceededAction: string | undefined
    const hasActor = Object.keys(getSyncActorHeaders()).length > 0

    for (let i = 0; i < pendingList.length; i++) {
      const op = pendingList[i]
      // Không gửi trước thao tác yêu cầu đăng nhập khi headers auth chưa sẵn sàng trong background poll
      if (!targetOpId && !hasActor && isAuthProtectedPayload(op.payload)) {
        remaining.push(op)
        continue
      }
      try {
        const outcome = await postSyncPayload(op.payload)
        opOutcomeMapRef.current.set(op.id, outcome)
        if (!outcome.ok) {
          latestErr = outcome.errorMsg
          lastSyncFlushErrRef.current = outcome.errorMsg
          if (outcome.rejected || !outcome.retryable) {
            // Bị server từ chối vĩnh viễn (401/403/404/409/400) -> hủy khỏi hàng đợi retry
            continue
          }
          // Với duyệt/từ chối điểm DB-first, không lưu treo vào hàng đợi ngầm gây kẹt về sau
          const opAction = String(op.payload?.action || '')
          if (opAction === 'approve_proposal' || opAction === 'reject_proposal') {
            allTransientOk = false
            continue
          }
          allTransientOk = false
          remaining.push(op)
          // Nếu đang có 1 thao tác trực tiếp mới hơn (`targetOpId`) cần thử lưu ngay, không để op cũ làm tắc nó
          if (targetOpId && op.id !== targetOpId && !outcome.errorMsg?.includes('Mất kết nối mạng')) {
            continue
          }
          remaining.push(...pendingList.slice(i + 1))
          break
        }
        succeededCount += 1
        if (op.payload?.action) {
          lastSucceededAction = String(op.payload.action)
        }
      } catch {
        const netOutcome: PostSyncOutcome = {
          ok: false,
          retryable: true,
          errorMsg: 'Mất kết nối mạng khi đồng bộ dữ liệu lên Cloud. Hệ thống sẽ tự động thử lại.',
        }
        opOutcomeMapRef.current.set(op.id, netOutcome)
        allTransientOk = false
        latestErr = netOutcome.errorMsg
        lastSyncFlushErrRef.current = netOutcome.errorMsg
        remaining.push(...pendingList.slice(i))
        break
      }
    }

    const mergedRemaining = mergeRemainingQueueOps(
      remaining,
      unsyncedOpsRef.current,
      new Set(pendingList.map((op) => op.id))
    )
    persistUnsyncedOps(mergedRemaining)
    if (allTransientOk && mergedRemaining.length === 0) {
      setCloudSyncError(latestErr)
      if (succeededCount > 0) {
        setLastCloudSyncAt(Date.now())
        emitRealtimeSyncSignal(lastSucceededAction)
      }
    } else if (succeededCount > 0) {
      setLastCloudSyncAt(Date.now())
      emitRealtimeSyncSignal(lastSucceededAction)
      if (latestErr) setCloudSyncError(latestErr)
    } else if (latestErr) {
      setCloudSyncError(latestErr)
    }
    return allTransientOk && !latestErr
  }

  // Hàng đợi đồng bộ hóa tuần tự mọi flush/write (tránh race giữa polling GET và thao tác ghi POST)
  const enqueueFlushPendingClubOps = (targetOpId?: string): Promise<boolean> => {
    const run = syncWriteQueueRef.current.then(async () => {
      return flushPendingClubOps(targetOpId)
    })
    const tail = run.then(
      () => undefined,
      () => undefined
    )
    syncWriteQueueRef.current = tail
    pendingClubSyncRef.current = tail
    void tail.finally(() => {
      if (pendingClubSyncRef.current === tail) {
        pendingClubSyncRef.current = null
      }
    })
    return run
  }

  // Helper đồng bộ dữ liệu đa thiết bị qua Supabase Cloud API (gọi trực tiếp trong hàng đợi tuần tự để luôn nhận đúng outcome từ DB)
  const syncToCloudVerified = (payload: Record<string, any>): Promise<PostSyncOutcome> => {
    if (typeof window === 'undefined') {
      return Promise.resolve({
        ok: false,
        retryable: true,
        errorMsg: 'Môi trường trình duyệt chưa sẵn sàng.',
      })
    }
    lastClubMutationAtRef.current = Date.now()
    const opId = `op-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

    const queuedWrite = syncWriteQueueRef.current.then(async (): Promise<PostSyncOutcome> => {
      if (cloudSyncErrorRef.current !== null) {
        setIsCloudSyncing(true)
      }
      lastSyncFlushErrRef.current = null
      try {
        lastClubMutationAtRef.current = Date.now()
        if (unsyncedOpsRef.current.length > 0) {
          try {
            await flushPendingClubOps()
          } catch {
            // Tiếp tục gửi trực tiếp thao tác hiện tại ngay cả khi backlog gặp lỗi tạm thời
          }
        }
        let outcome: PostSyncOutcome
        try {
          outcome = await postSyncPayload(payload)
        } catch {
          outcome = {
            ok: false,
            retryable: true,
            errorMsg: 'Mất kết nối mạng khi đồng bộ dữ liệu lên Cloud. Hệ thống sẽ tự động thử lại.',
          }
        }
        lastClubMutationAtRef.current = Date.now()
        if (outcome.ok) {
          if (unsyncedOpsRef.current.length === 0 && cloudSyncErrorRef.current !== null) {
            setCloudSyncError(null)
          }
          const nowTs = Date.now()
          if (lastCloudSyncAtRef.current === null) {
            setLastCloudSyncAt(nowTs)
          }
          lastCloudSyncAtRef.current = nowTs
          emitRealtimeSyncSignal(payload.action ? String(payload.action) : undefined)
          return outcome
        }
        lastSyncFlushErrRef.current = outcome.errorMsg
        setCloudSyncError(outcome.errorMsg)
        if (shouldEnqueueFailedSyncOp(payload.action, outcome)) {
          persistUnsyncedOps([
            ...unsyncedOpsRef.current,
            { id: opId, payload, queuedAt: Date.now() },
          ])
        }
        return outcome
      } catch (e) {
        opOutcomeMapRef.current.delete(opId)
        console.error('Cloud sync notice:', e)
        const errMsg = 'Không thể kết nối Cloud để lưu thay đổi. Đang chờ tự động đồng bộ lại.'
        setCloudSyncError(errMsg)
        return { ok: false, retryable: true, errorMsg: errMsg }
      } finally {
        setIsCloudSyncing((prev) => (prev ? false : prev))
      }
    })

    const tail = queuedWrite.then(
      () => undefined,
      () => undefined
    )
    syncWriteQueueRef.current = tail
    pendingClubSyncRef.current = tail
    void tail.finally(() => {
      if (pendingClubSyncRef.current === tail) {
        pendingClubSyncRef.current = null
      }
    })

    return queuedWrite
  }

  const syncToCloud = (payload: {
    events?: MeetingEvent[]
    activeEventId?: string
    proposals?: ProposalItem[]
    members?: RosterMember[]
    disputes?: DisputeItem[]
    periods?: PeriodItem[]
    activePeriodId?: string
    customPeriodScores?: Record<string, Record<string, number>>
    customRules?: CustomRuleItem[]
    deletedProposalIds?: string[]
    deletedEventIds?: string[]
    deletedPeriodIds?: string[]
    deletedMemberCodes?: string[]
    member?: RosterMember
    memberCode?: string
    action?: string
    [key: string]: any
  }): Promise<boolean> => {
    return syncToCloudVerified(payload).then((outcome) => outcome.ok)
  }

  // Đồng bộ đám mây Supabase (PC <-> Điện thoại) - Coalesced + Conditional (?v=) để loại bỏ lag
  const fetchCloudSync = async (options?: { force?: boolean }): Promise<void> => {
    try {
      if (pendingClubSyncRef.current) {
        await pendingClubSyncRef.current
      }
      if (unsyncedOpsRef.current.length > 0) {
        await enqueueFlushPendingClubOps()
      }
      void flushPendingSurveyFeedbacks()
      const fetchStartedAt = Date.now()
      const shouldForce = Boolean(options?.force) || !hasHydratedCloudRef.current
      const syncRes = await fetchSharedCloudSyncSnapshot({
        force: shouldForce,
        includeActorHeaders: true,
      })
      if (!syncRes.ok || !syncRes.data) {
        lastSyncFailedRef.current = true
        return
      }
      if (lastClubMutationAtRef.current > fetchStartedAt || pendingClubSyncRef.current) {
        return
      }
      lastSyncFailedRef.current = false
      if (unsyncedOpsRef.current.length === 0 && cloudSyncErrorRef.current !== null) {
        setCloudSyncError(null)
      }
      const data = syncRes.data
      if (data.unchanged) {
        hasHydratedCloudRef.current = true
        lastCloudSyncAtRef.current = Date.now()
        return
      }
      hasHydratedCloudRef.current = true
      const nowTs = Date.now()
      if (lastCloudSyncAtRef.current === null) {
        setLastCloudSyncAt(nowTs)
      }
      lastCloudSyncAtRef.current = nowTs
      const skipRecentLocalOverwrite = Date.now() - lastPeriodMutationAtRef.current < 3500
      applyAuthoritativeCloudData(data, {
        skipRecentLocalOverwrite,
        isDirectPostResponse: false,
      })
    } catch (err) {
      lastSyncFailedRef.current = true
    }
  }
  const fetchCloudSyncRef = useRef(fetchCloudSync)
  fetchCloudSyncRef.current = fetchCloudSync

  // Helper phát tín hiệu đồng bộ tức thời 0ms giữa các tabs qua BroadcastChannel
  const broadcastSync = (type: string, data?: Record<string, any>) => {
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        const bc = new BroadcastChannel('issac_realtime_bus')
        bc.postMessage({ type, ...data })
        bc.close()
      } catch (e) {}
    }
  }

  // Polling định kỳ + Supabase Realtime + Tự động đồng bộ tức thì khi quay lại app / chuyển tài khoản
  useEffect(() => {
    let isFetching = false
    let queuedForceRefresh = false
    let backoffUntil = 0
    let lastBackgroundPollAt = 0
    const pollSync = async (forceResume = false) => {
      if (isFetching) {
        if (forceResume) {
          queuedForceRefresh = true
        }
        return
      }
      if (!forceResume && typeof document !== 'undefined' && document.hidden) return
      if (!forceResume && isRealtimeChannelHealthy() && Date.now() - lastBackgroundPollAt < 15000) {
        return
      }
      if (forceResume) {
        backoffUntil = 0
      } else if (Date.now() < backoffUntil) {
        return
      }
      isFetching = true
      lastBackgroundPollAt = Date.now()
      try {
        await fetchCloudSync({ force: forceResume })
        if (lastSyncFailedRef.current) {
          backoffUntil = Date.now() + 15000
        } else {
          backoffUntil = 0
        }
      } finally {
        isFetching = false
        if (queuedForceRefresh) {
          queuedForceRefresh = false
          void pollSync(true)
        }
      }
    }

    // Tần suất polling định kỳ 5 giây khi tab đang mở để đồng bộ gần như tức thời đa thiết bị
    const timer = setInterval(() => void pollSync(false), 5000)

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        void pollSync(true)
      }
    }
    const handleWindowFocus = () => {
      void pollSync(true)
    }
    const handleOnline = () => {
      void Promise.allSettled([enqueueFlushPendingClubOps(), flushPendingSurveyFeedbacks()]).then(() => pollSync(true))
    }
    const handlePageShow = () => {
      void pollSync(true)
    }
    const handleUserSwitched = () => {
      lastPeriodMutationAtRef.current = 0
      deletedMediaPlanIdsRef.current = new Set()
      mediaPlansRef.current = []
      mediaNotificationsRef.current = []
      setMediaPlans([])
      setMediaNotifications([])
      void pollSync(true)
    }
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key && e.key.startsWith('issac_')) {
        void pollSync(true)
      }
    }

    // Lắng nghe tín hiệu đồng bộ tức thời từ các tab khác (BroadcastChannel 0ms)
    let broadcastChannel: BroadcastChannel | null = null
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        broadcastChannel = new BroadcastChannel('issac_realtime_bus')
        broadcastChannel.onmessage = (event) => {
          if (event.data?.senderId && event.data.senderId === getRealtimeClientId()) {
            return
          }
          if (event.data?.type === 'SYNC_DISPUTES' && Array.isArray(event.data.disputes)) {
            disputesRef.current = event.data.disputes
            setDisputes(event.data.disputes)
            scheduleStoragePersist('issac_disputes_clean_v1', event.data.disputes)
          }
          if (event.data?.type === 'SYNC_TRIGGER') {
            void pollSync(true)
          }
        }
      } catch (e) {}
    }

    // Lắng nghe Supabase Realtime push dùng chung kênh; bỏ qua self-echo postgres ngay sau khi tab này vừa POST xong
    const unsubscribeRealtime = subscribeClubRealtime((info) => {
      if (info?.source === 'postgres' && Date.now() - lastDirectPostAppliedAtRef.current < 1800) {
        return
      }
      void pollSync(true)
    })

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleWindowFocus)
      window.addEventListener('online', handleOnline)
      window.addEventListener('pageshow', handlePageShow)
      window.addEventListener('issac_user_switched', handleUserSwitched)
      window.addEventListener('storage', handleStorageChange)
    }

    return () => {
      clearInterval(timer)
      unsubscribeRealtime()
      if (broadcastChannel) {
        try {
          broadcastChannel.close()
        } catch (e) {}
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleWindowFocus)
        window.removeEventListener('online', handleOnline)
        window.removeEventListener('pageshow', handlePageShow)
        window.removeEventListener('issac_user_switched', handleUserSwitched)
        window.removeEventListener('storage', handleStorageChange)
      }
    }
  }, [])

  // Auto-sync state changes to localStorage (trì hoãn sang task sau frame paint để click/render 60fps không bị giật)
  useEffect(() => {
    if (!isHydratedRef.current || typeof window === 'undefined') return
    scheduleStoragePersist('issac_members_clean_v1', members)
  }, [members])

  useEffect(() => {
    if (!isHydratedRef.current || typeof window === 'undefined') return
    scheduleStoragePersist('issac_disputes_clean_v1', disputes)
  }, [disputes])

  useEffect(() => {
    if (!isHydratedRef.current || typeof window === 'undefined') return
    scheduleStoragePersist('issac_events_clean_v1', events)
  }, [events])

  useEffect(() => {
    if (!isHydratedRef.current || typeof window === 'undefined') return
    scheduleStoragePersist('issac_proposals_clean_v1', proposals)
  }, [proposals])

  useEffect(() => {
    if (!isHydratedRef.current || typeof window === 'undefined') return
    scheduleStoragePersist('issac_periods_clean_v1', periods)
  }, [periods])

  useEffect(() => {
    if (!isHydratedRef.current || typeof window === 'undefined') return
    scheduleStoragePersist('issac_active_period_id', currentActivePeriodId)
  }, [currentActivePeriodId])

  useEffect(() => {
    if (!isHydratedRef.current || typeof window === 'undefined') return
    scheduleStoragePersist('issac_custom_period_scores', customPeriodScores)
  }, [customPeriodScores])

  const addCustomRule = (rule: CustomRuleItem) => {
    const trimmedCode = rule.code.trim().toUpperCase()
    const currentRules = customRulesRef.current
    if (!trimmedCode) {
      return { success: false, message: 'Mã quy định không được để trống!' }
    }
    if (CRITERIA_RULES[trimmedCode as RuleCode]) {
      return { success: false, message: `Mã "${trimmedCode}" đã trùng với quy chế chuẩn của hệ thống!` }
    }
    if (currentRules.some((r) => r.code.toUpperCase() === trimmedCode)) {
      return { success: false, message: `Mã "${trimmedCode}" đã tồn tại trong danh mục quy định bổ sung!` }
    }

    // Chuẩn hóa điểm số: Trừ luôn âm (-), Cộng luôn dương (+)
    let normalizedPoints: number | string = rule.points
    if (rule.type === 'deduct') {
      const num = typeof rule.points === 'number' ? rule.points : parseFloat(String(rule.points)) || 2
      normalizedPoints = -Math.abs(num)
    } else if (rule.type === 'add') {
      const num = typeof rule.points === 'number' ? rule.points : parseFloat(String(rule.points)) || 2
      normalizedPoints = Math.abs(num)
    }

    const newRule: CustomRuleItem = {
      ...rule,
      code: trimmedCode,
      points: normalizedPoints,
      createdAt: getVietnamNowDateFormatted(),
    }

    const updated = [...currentRules, newRule]
    customRulesRef.current = updated
    setCustomRules(updated)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_custom_rules_v1', JSON.stringify(updated))
      } catch (e) {
        console.error('Error writing custom rules to localStorage:', e)
      }
    }

    syncToCloud({ customRules: updated })

    return {
      success: true,
      message: `Đã thêm thành công quy định "${newRule.code} - ${newRule.name}" vào hệ thống CLB!`,
    }
  }

  const deleteCustomRule = (code: string) => {
    const currentRules = customRulesRef.current
    const target = currentRules.find((r) => r.code === code)
    if (!target) return { success: false, message: 'Không tìm thấy quy định cần xóa!' }

    const updated = currentRules.filter((r) => r.code !== code)
    customRulesRef.current = updated
    setCustomRules(updated)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_custom_rules_v1', JSON.stringify(updated))
      } catch (e) {
        console.error('Error updating custom rules in localStorage:', e)
      }
    }

    syncToCloud({ customRules: updated })

    return {
      success: true,
      message: `Đã xóa quy định "${code}" khỏi danh mục CLB.`,
    }
  }

  // Lọc các sự kiện sinh hoạt thuộc chu kỳ thi đua hiện tại (currentActivePeriodId)
  const currentPeriodEvents = events.filter(
    (e) => getEventPeriodId(e) === currentActivePeriodId
  )

  const activeEvent =
    currentPeriodEvents.find((e) => e.id === activeEventId) ||
    currentPeriodEvents.find((e) => isEventLiveSession(e)) ||
    currentPeriodEvents.find((e) => !e.isFinalized) ||
    currentPeriodEvents[0] ||
    null

  // Ban Chủ nhiệm thêm thành viên mới (kiểm tra trùng MSSV / Email)
  const addMember = (data: {
    fullName: string
    departmentCode: DepartmentCode
    position: string
    studentId?: string
    phone?: string
    email: string
    isCore: boolean
    className?: string
    avatarUrl?: string
  }): { success: boolean; message: string; member?: RosterMember } => {
    const cleanName = data.fullName.trim()
    const cleanEmail = data.email.trim().toLowerCase()
    const cleanStudentId = data.studentId?.trim()

    if (!cleanName || !cleanEmail) {
      return { success: false, message: 'Vui lòng nhập đầy đủ Họ tên và Email liên hệ.' }
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { success: false, message: 'Định dạng Email chưa hợp lệ.' }
    }

    const baseList = membersRef.current.length > 0 ? membersRef.current : members
    const dupEmail = baseList.find((m) => m.email && m.email.trim().toLowerCase() === cleanEmail)
    if (dupEmail) {
      return {
        success: false,
        message: `Email "${cleanEmail}" đã thuộc về thành viên "${dupEmail.full_name}" (${dupEmail.member_code}).`,
      }
    }

    if (cleanStudentId) {
      const cleanStuLower = cleanStudentId.toLowerCase()
      const dupCode = baseList.find(
        (m) =>
          m.member_code.trim().toLowerCase() === cleanStuLower ||
          (m.student_id && m.student_id.trim().toLowerCase() === cleanStuLower)
      )
      if (dupCode) {
        return {
          success: false,
          message: `Mã sinh viên "${cleanStudentId}" đã tồn tại trong danh sách CLB (${dupCode.full_name}).`,
        }
      }
    }

    const deptSlugMap: Record<DepartmentCode, { name: string; slug: DepartmentSlug }> = {
      B04: { name: 'Ban Chủ nhiệm', slug: 'bcn' },
      B01: { name: 'Ban Truyền thông', slug: 'truyen-thong' },
      B02: { name: 'Ban Tư vấn', slug: 'tu-van' },
      B03: { name: 'Ban Nhân sự', slug: 'nhan-su' },
    }

    const deptInfo = deptSlugMap[data.departmentCode]
    const maxStt = baseList.reduce((max, m) => Math.max(max, m.source_stt || 0), 0)
    const nextStt = Math.max(maxStt + 1, baseList.length + 1)

    let generatedCode = cleanStudentId ? cleanStudentId : `STAFF-${String(nextStt).padStart(3, '0')}`
    if (!cleanStudentId) {
      let candidateNum = nextStt
      while (baseList.some((m) => m.member_code === generatedCode)) {
        candidateNum++
        generatedCode = `STAFF-${String(candidateNum).padStart(3, '0')}`
      }
    }
    const nowIso = new Date().toISOString()

    const cleanAvatar = sanitizeMemberAvatar(data.avatarUrl?.trim())
    const newMember: RosterMember = {
      source_stt: nextStt,
      member_code: generatedCode,
      full_name: cleanName,
      department_name: deptInfo.name,
      department_code: data.departmentCode,
      department_slug: deptInfo.slug,
      position: data.position.trim(),
      is_core: data.isCore,
      student_id: cleanStudentId || undefined,
      class_name: data.className?.trim() || undefined,
      phone: data.phone?.trim() || undefined,
      email: cleanEmail,
      current_score: 60,
      absent_count_t02: 0,
      avatar_url: cleanAvatar || undefined,
      updated_at: nowIso,
    }

    // Gỡ khỏi deletedMemberCodes nếu trước đó từng bị đánh dấu xóa
    deletedMemberCodesRef.current.delete(generatedCode)
    try {
      localStorage.setItem('issac_deleted_member_codes_v2', JSON.stringify(Array.from(deletedMemberCodesRef.current)))
    } catch {}

    const currentList = baseList.filter(
      (m) => m.member_code !== generatedCode && !deletedMemberCodesRef.current.has(m.member_code)
    )
    const updated = getRankedMembers([...currentList, newMember])
    membersRef.current = updated
    setMembers(updated)
    try {
      localStorage.setItem('issac_members_clean_v1', JSON.stringify(updated))
    } catch (e) {
      console.error('Error saving members to localStorage:', e)
    }
    syncToCloud({
      action: 'add_member',
      member: newMember,
      members: updated,
      deletedMemberCodes: Array.from(deletedMemberCodesRef.current),
    })

    return {
      success: true,
      message: `Đã thêm thành công thành viên: ${cleanName} (Điểm khởi đầu: 60)`,
      member: newMember,
    }
  }

  // Cập nhật thông tin thành viên & ảnh đại diện Avatar
  const updateMember = (
    memberCode: string,
    updates: Partial<RosterMember>
  ): { success: boolean; message: string } => {
    const deptSlugMap: Record<DepartmentCode, { name: string; slug: DepartmentSlug }> = {
      B04: { name: 'Ban Chủ nhiệm', slug: 'bcn' },
      B01: { name: 'Ban Truyền thông', slug: 'truyen-thong' },
      B02: { name: 'Ban Tư vấn', slug: 'tu-van' },
      B03: { name: 'Ban Nhân sự', slug: 'nhan-su' },
    }

    const currentList = membersRef.current.length > 0 ? membersRef.current : members
    const targetMember = currentList.find((m) => m.member_code === memberCode)
    if (!targetMember) {
      return { success: false, message: `Không tìm thấy thành viên: ${memberCode}` }
    }

    if (updates.email !== undefined) {
      const cleanEmail = updates.email.trim().toLowerCase()
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return { success: false, message: 'Định dạng Email cập nhật chưa hợp lệ.' }
      }
      const dupEmail = currentList.find(
        (m) => m.member_code !== memberCode && m.email && m.email.trim().toLowerCase() === cleanEmail
      )
      if (dupEmail) {
        return {
          success: false,
          message: `Email "${cleanEmail}" đã thuộc về thành viên "${dupEmail.full_name}".`,
        }
      }
    }

    const nowIso = new Date().toISOString()
    const targetPeriodId = currentActivePeriodIdRef.current || 'month-2026-11'
    let updatedProps = [...proposalsRef.current]
    let proposalsChanged = false

    // Xử lý điều chỉnh điểm thi đua trực tiếp từ hồ sơ thành viên (Quyền Ban Chủ nhiệm)
    if (updates.current_score !== undefined) {
      const currentPeriodDelta = updatedProps
        .filter((p) => p.status === 'approved' && p.memberCode === memberCode && (p.periodId || 'month-2026-10') === targetPeriodId)
        .reduce((sum, p) => sum + p.points, 0)
      const currentScoreInPeriod = Math.min(100, Math.max(0, 60 + currentPeriodDelta))
      const targetScore = Math.min(100, Math.max(0, Number(updates.current_score) || 60))
      const diff = targetScore - currentScoreInPeriod

      if (diff !== 0) {
        const adjustProp: ProposalItem = {
          id: `adjust-${memberCode}-${Date.now()}`,
          memberCode: memberCode,
          memberName: updates.full_name || targetMember.full_name,
          memberDept: targetMember.department_name,
          isCore: Boolean(updates.is_core !== undefined ? updates.is_core : targetMember.is_core),
          criterionCode: diff > 0 ? 'K01' : 'P01',
          criterionName: diff > 0 ? 'BCN điều chỉnh điểm hồ sơ (+)' : 'BCN điều chỉnh điểm hồ sơ (-)',
          points: diff,
          reason: `Ban Chủ nhiệm điều chỉnh trực tiếp điểm thi đua trong hồ sơ thành viên (${currentScoreInPeriod}đ -> ${targetScore}đ)`,
          proposedBy: 'Ban Chủ nhiệm',
          proposedByRole: 'bcn',
          status: 'approved',
          createdAt: nowIso,
          reviewedAt: nowIso,
          updatedAt: Date.now(),
          periodId: targetPeriodId,
        }
        updatedProps = [adjustProp, ...updatedProps]
        proposalsChanged = true
      }
    }

    let updatedCustomPeriodScores = customPeriodScoresRef.current
    if (proposalsChanged) {
      proposalsRef.current = updatedProps
      setProposals(updatedProps)
      updatedCustomPeriodScores = computeUpdatedPeriodScores(targetPeriodId, updatedProps, customPeriodScoresRef.current)
      customPeriodScoresRef.current = updatedCustomPeriodScores
      setCustomPeriodScores(updatedCustomPeriodScores)
      try {
        localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(updatedProps))
        localStorage.setItem('issac_custom_period_scores', JSON.stringify(updatedCustomPeriodScores))
      } catch (e) {}
    }

    const updatedList = currentList.map((m) => {
      if (m.member_code === memberCode) {
        let deptName = m.department_name
        let deptSlug = m.department_slug

        if (updates.department_code && deptSlugMap[updates.department_code]) {
          deptName = deptSlugMap[updates.department_code].name
          deptSlug = deptSlugMap[updates.department_code].slug
        }

        const cleanAvatar = updates.avatar_url !== undefined ? sanitizeMemberAvatar(updates.avatar_url) : m.avatar_url

        return {
          ...m,
          ...updates,
          avatar_url: cleanAvatar,
          department_name: deptName,
          department_slug: deptSlug,
          updated_at: nowIso,
        }
      }
      return m
    })

    const reconciled = reconcileMemberScores(updatedList, updatedProps, targetPeriodId)
    const reRanked = getRankedMembers(reconciled)
    membersRef.current = reRanked
    setMembers(reRanked)
    try {
      localStorage.setItem('issac_members_clean_v1', JSON.stringify(reRanked))
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('issac_member_updated', {
            detail: { memberCode, updates },
          })
        )
      }
    } catch (e) {
      console.error('Error saving updated members to localStorage:', e)
    }
    syncToCloud({
      members: reRanked,
      proposals: proposalsChanged ? updatedProps : undefined,
      customPeriodScores: proposalsChanged ? updatedCustomPeriodScores : undefined,
      deletedMemberCodes: Array.from(deletedMemberCodesRef.current),
    })

    return { success: true, message: 'Đã cập nhật thông tin thành viên thành công!' }
  }

  // Xóa thành viên
  const deleteMember = (
    memberCode: string
  ): { success: boolean; message: string } => {
    const currentList = membersRef.current.length > 0 ? membersRef.current : members
    const target = currentList.find((m) => m.member_code === memberCode)
    if (!target) return { success: false, message: 'Không tìm thấy thành viên để xóa' }

    deletedMemberCodesRef.current.add(memberCode)
    try {
      localStorage.setItem('issac_deleted_member_codes_v2', JSON.stringify(Array.from(deletedMemberCodesRef.current)))
    } catch (e) {}

    const updated = currentList.filter((m) => m.member_code !== memberCode)
    const reRanked = getRankedMembers(updated)
    membersRef.current = reRanked
    setMembers(reRanked)
    try {
      localStorage.setItem('issac_members_clean_v1', JSON.stringify(reRanked))
    } catch (e) {
      console.error('Error saving members after deletion:', e)
    }
    syncToCloud({
      action: 'delete_member',
      memberCode,
      members: reRanked,
      deletedMemberCodes: Array.from(deletedMemberCodesRef.current),
    })
    return { success: true, message: `Đã xóa thành viên ${target.full_name} khỏi hệ thống.` }
  }

  // Tạo đề xuất (hoặc BCN áp dụng trực tiếp) cho chu kỳ tháng được chọn
  const createProposal = (data: {
    memberCode: string
    criterionCode: string
    customPoints?: number
    reason: string
    evidenceUrl?: string
    proposerName: string
    proposerRole: string
    proposerDepartmentCode?: string
    directApply?: boolean
    periodId?: string
  }) => {
    const activeMembers = membersRef.current.length > 0 ? membersRef.current : members
    const target = activeMembers.find((m) => m.member_code === data.memberCode)
    if (!target) return { success: false, message: 'Không tìm thấy thành viên' }

    // KIỂM TRA PHÂN QUYỀN CHO ĐIỂM THEO BAN (Đồng bộ với permissions.ts):
    // Chỉ Ban Chủ nhiệm (bcn/admin hoặc B04 khác member) và Ban Nhân sự (hr hoặc B03) mới có quyền cho/đề xuất điểm.
    const isProposerBCN =
      data.proposerRole === 'bcn' ||
      data.proposerRole === 'admin' ||
      (data.proposerDepartmentCode === 'B04' && data.proposerRole !== 'member')
    const isProposerBanNhanSu =
      data.proposerRole === 'hr' || data.proposerDepartmentCode === 'B03'
    if (!isProposerBCN && !isProposerBanNhanSu) {
      return {
        success: false,
        message: 'Cán bộ Ban Truyền thông và Ban Tư vấn không có quyền cho điểm theo quy chế, chỉ có thể gửi khiếu nại Q06!',
      }
    }

    // Xác định chu kỳ mục tiêu
    const activePeriods = periodsRef.current.length > 0 ? periodsRef.current : periods
    const targetPeriodId = data.periodId || currentActivePeriodIdRef.current || currentActivePeriodId
    const targetPeriod = activePeriods.find((p) => p.id === targetPeriodId) || activePeriods[0]

    // KIỂM TRA KHÓA SỔ: Nếu chu kỳ đã được BCN khóa sổ thì KHÔNG cho phép chấm điểm!
    if (targetPeriod.status === 'locked') {
      return {
        success: false,
        message: `Chu kỳ "${targetPeriod.name}" đã được Ban Chủ nhiệm KHÓA SỔ ĐIỂM (${targetPeriod.lockedBy || 'BCN'}). Mọi hoạt động chấm điểm đã đóng băng để bảo đảm tính công bằng tuyệt đối!`,
      }
    }

    const activeCustomRules = customRulesRef.current.length > 0 ? customRulesRef.current : customRules
    const builtinRule = CRITERIA_RULES[data.criterionCode as RuleCode]
    const customRule = activeCustomRules.find((r) => r.code === data.criterionCode)

    const isCurrentActivePeriod =
      targetPeriodId === currentActivePeriodIdRef.current || Boolean(targetPeriod?.isCurrent)
    const targetPeriodDelta = proposalsRef.current
      .filter(
        (p) =>
          p.status === 'approved' &&
          p.memberCode === target.member_code &&
          (p.periodId || 'month-2026-10') === targetPeriodId
      )
      .reduce((sum, p) => sum + Number(p.points || 0), 0)
    const targetScoreInPeriod = isCurrentActivePeriod
      ? target.current_score
      : Math.max(0, Math.min(100, 60 + targetPeriodDelta))

    let ruleName = data.criterionCode
    let actualDelta = 0
    let scoreAfter = targetScoreInPeriod

    // ĐIỂM TỰ CHO (Tùy chỉnh số điểm không bắt buộc theo mặc định)
    if (typeof data.customPoints === 'number' && !isNaN(data.customPoints)) {
      actualDelta = data.customPoints
      scoreAfter = Math.max(0, Math.min(100, targetScoreInPeriod + actualDelta))
      if (builtinRule) {
        ruleName = `${builtinRule.name} (Tự cho: ${actualDelta > 0 ? `+${actualDelta}` : actualDelta}đ)`
      } else if (customRule) {
        ruleName = `${customRule.name} (Tự cho: ${actualDelta > 0 ? `+${actualDelta}` : actualDelta}đ)`
      } else {
        ruleName = `Điểm tự cho (${actualDelta > 0 ? `+${actualDelta}` : actualDelta}đ)`
      }
    } else if (builtinRule) {
      ruleName = builtinRule.name
      const calc = calculateScoreDelta({
        ruleCode: data.criterionCode as RuleCode,
        basePoints: builtinRule.base_points,
        isCoreAtEvent: target.is_core,
        currentScore: targetScoreInPeriod,
      })
      actualDelta = calc.actualDelta
      scoreAfter = calc.scoreAfter
    } else if (customRule) {
      ruleName = customRule.name
      const basePts =
        typeof customRule.points === 'number'
          ? customRule.points
          : parseFloat(String(customRule.points)) || 0
      const isCoreMultiplier = !!customRule.coreMultiplierApplies && basePts < 0
      const multiplier = target.is_core && isCoreMultiplier ? 2 : 1
      const nominal = basePts * multiplier
      scoreAfter = Math.max(0, Math.min(100, targetScoreInPeriod + nominal))
      actualDelta = scoreAfter - targetScoreInPeriod
    }

    // Nếu Ban Chủ nhiệm chọn áp dụng trực tiếp:
    if (data.directApply) {
      const prevProps = proposalsRef.current
      const prevMembers = membersRef.current
      const prevScores = customPeriodScoresRef.current

      // Thêm bản ghi với trạng thái approved
      const record: ProposalItem = {
        id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        memberCode: target.member_code,
        memberName: target.full_name,
        memberDept: target.department_name,
        isCore: target.is_core,
        criterionCode: data.criterionCode,
        criterionName: ruleName,
        points: actualDelta,
        reason: data.reason,
        evidenceUrl: data.evidenceUrl,
        proposedBy: `${data.proposerName} (Duyệt trực tiếp)`,
        proposedByRole: data.proposerRole,
        status: 'approved',
        createdAt: getVietnamNowFormatted(),
        updatedAt: Date.now(),
        periodId: targetPeriod.id,
        periodName: targetPeriod.name,
      }
      const updatedProps = [record, ...prevProps]
      proposalsRef.current = updatedProps
      setProposals(updatedProps)

      let updatedMembers = prevMembers
      const isCurrentActive =
        targetPeriodId === currentActivePeriodIdRef.current ||
        Boolean(periodsRef.current.find((p) => p.id === targetPeriodId)?.isCurrent)
      if (isCurrentActive) {
        updatedMembers = reconcileMemberScores(prevMembers, updatedProps, targetPeriod.id)
        membersRef.current = updatedMembers
        setMembers(updatedMembers)
      }

      const updatedScores = computeUpdatedPeriodScores(targetPeriodId, updatedProps, prevScores)
      customPeriodScoresRef.current = updatedScores
      setCustomPeriodScores(updatedScores)

      const successMsg = `Đã cập nhật trực tiếp điểm cho ${target.full_name} (${targetPeriod.name}): ${actualDelta > 0 ? `+${actualDelta}` : actualDelta} điểm.`
      const syncPromise = syncToCloudVerified({
        action: 'create_proposal',
        proposal: record,
      }).then((outcome) => {
        if (outcome.ok) {
          return { success: true, message: successMsg }
        }
        if (outcome.rejected) {
          if (!outcome.serverData?.proposals) {
            proposalsRef.current = prevProps
            setProposals(prevProps)
            membersRef.current = prevMembers
            setMembers(prevMembers)
            customPeriodScoresRef.current = prevScores
            setCustomPeriodScores(prevScores)
            try {
              localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(prevProps))
              localStorage.setItem('issac_custom_period_scores', JSON.stringify(prevScores))
              localStorage.setItem('issac_members_clean_v1', JSON.stringify(prevMembers))
            } catch {}
          }
          return {
            success: false,
            message: outcome.errorMsg || 'Máy chủ từ chối lưu điểm.',
          }
        }
        return {
          success: false,
          pendingSync: true,
          message:
            outcome.errorMsg ||
            'Chưa thể lưu lên Cơ sở dữ liệu (mất kết nối mạng tạm thời). Hệ thống đã đưa vào hàng đợi tự đồng bộ lại.',
        }
      })

      return {
        success: true,
        message: successMsg,
        syncPromise,
      }
    }

    // Ban Nhân sự hoặc Trưởng ban đề xuất -> chờ BCN duyệt
    const prevPropsPending = proposalsRef.current
    const newProp: ProposalItem = {
      id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      memberCode: target.member_code,
      memberName: target.full_name,
      memberDept: target.department_name,
      isCore: target.is_core,
      criterionCode: data.criterionCode,
      criterionName: ruleName,
      points: actualDelta,
      reason: data.reason,
      evidenceUrl: data.evidenceUrl,
      proposedBy: data.proposerName,
      proposedByRole: data.proposerRole,
      status: 'pending_bcn',
      createdAt: getVietnamNowFormatted(),
      updatedAt: Date.now(),
      periodId: targetPeriod.id,
      periodName: targetPeriod.name,
    }
    const updatedPropsPending = [newProp, ...prevPropsPending]
    proposalsRef.current = updatedPropsPending
    setProposals(updatedPropsPending)

    const pendingMsg = `Đã gửi đề xuất điểm cho ${target.full_name} trong ${targetPeriod.name} (${actualDelta > 0 ? `+${actualDelta}` : actualDelta} đ). Đang chờ Ban Chủ nhiệm phê duyệt.`
    const syncPromisePending = syncToCloudVerified({
      action: 'create_proposal',
      proposal: newProp,
    }).then((outcome) => {
      if (outcome.ok) {
        return { success: true, message: pendingMsg }
      }
      if (outcome.rejected) {
        if (!outcome.serverData?.proposals) {
          proposalsRef.current = prevPropsPending
          setProposals(prevPropsPending)
          try {
            localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(prevPropsPending))
          } catch {}
        }
        return {
          success: false,
          message: outcome.errorMsg || 'Máy chủ từ chối đề xuất điểm.',
        }
      }
      return {
        success: false,
        pendingSync: true,
        message:
          outcome.errorMsg ||
          'Chưa thể gửi đề xuất lên Cơ sở dữ liệu (mất kết nối mạng tạm thời). Hệ thống đang chờ tự đồng bộ lại.',
      }
    })

    return {
      success: true,
      message: pendingMsg,
      syncPromise: syncPromisePending,
    }
  }

  // Ban Chủ nhiệm duyệt đề xuất (DB-First: chờ xác nhận DB & roll back nếu xung đột/lỗi quyền)
  const approveProposal = async (
    proposalId: string
  ): Promise<{ success: boolean; message: string; pendingSync?: boolean }> => {
    const prevProps = proposalsRef.current
    const prevMembers = membersRef.current
    const prevScores = customPeriodScoresRef.current
    const prop = prevProps.find((p) => p.id === proposalId)
    if (!prop || prop.status !== 'pending_bcn') {
      return {
        success: false,
        message: 'Đề xuất không còn ở trạng thái chờ duyệt (có thể đã được xử lý trên thiết bị khác).',
      }
    }

    const targetPeriodId = prop.periodId || currentActivePeriodIdRef.current || 'month-2026-10'
    const targetPeriod = periodsRef.current.find((p) => p.id === targetPeriodId)
    if (targetPeriod?.status === 'locked') {
      const lockMsg = `Chu kỳ "${targetPeriod.name}" đã được Ban Chủ nhiệm KHÓA SỔ. Không thể duyệt điểm!`
      alert(lockMsg)
      return { success: false, message: lockMsg }
    }

    const nowTs = Date.now()
    const approvedItem: ProposalItem = {
      ...prop,
      status: 'approved',
      reviewedAt: getVietnamNowFormatted(),
      updatedAt: nowTs,
      createdAt: normalizeHistoryTimestamp(prop.createdAt),
    }

    const updatedProps = prevProps.map((p) => (p.id === proposalId ? approvedItem : p))
    proposalsRef.current = updatedProps
    setProposals(updatedProps)

    let updatedMembers = prevMembers
    const isCurrentActive =
      targetPeriodId === currentActivePeriodIdRef.current ||
      Boolean(periodsRef.current.find((p) => p.id === targetPeriodId)?.isCurrent)
    if (isCurrentActive) {
      updatedMembers = reconcileMemberScores(prevMembers, updatedProps, targetPeriodId)
      membersRef.current = updatedMembers
      setMembers(updatedMembers)
    }

    const updatedScores = computeUpdatedPeriodScores(targetPeriodId, updatedProps, prevScores)
    customPeriodScoresRef.current = updatedScores
    setCustomPeriodScores(updatedScores)

    const outcome = await syncToCloudVerified({
      action: 'approve_proposal',
      proposalId,
      expectedPrevStatus: prop.status,
    })
    if (outcome.ok) {
      return { success: true, message: 'Đã duyệt điểm và đồng bộ lên Cơ sở dữ liệu.' }
    }
    // DB-First: Mọi thất bại (từ chối quyền/xung đột HOẶC lỗi mạng chưa ghi nhận DB) phải rollback giao diện về đúng DB
    if (!outcome.serverData?.proposals) {
      proposalsRef.current = prevProps
      setProposals(prevProps)
      membersRef.current = prevMembers
      setMembers(prevMembers)
      customPeriodScoresRef.current = prevScores
      setCustomPeriodScores(prevScores)
      try {
        localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(prevProps))
        localStorage.setItem('issac_custom_period_scores', JSON.stringify(prevScores))
        localStorage.setItem('issac_members_clean_v1', JSON.stringify(prevMembers))
      } catch {}
    }
    if (outcome.rejected) {
      return {
        success: false,
        message: outcome.errorMsg || 'Không thể duyệt điểm do từ chối từ máy chủ.',
      }
    }
    return {
      success: false,
      message:
        outcome.errorMsg ||
        'Chưa thể ghi xác nhận duyệt lên Cơ sở dữ liệu. Vui lòng kiểm tra kết nối mạng và thử lại.',
    }
  }

  // Ban Chủ nhiệm từ chối đề xuất
  const rejectProposal = async (
    proposalId: string
  ): Promise<{ success: boolean; message: string; pendingSync?: boolean }> => {
    const prevProps = proposalsRef.current
    const target = prevProps.find((p) => p.id === proposalId)
    if (!target || target.status !== 'pending_bcn') {
      return {
        success: false,
        message: 'Đề xuất không còn ở trạng thái chờ duyệt.',
      }
    }
    const targetPeriodId = target.periodId || currentActivePeriodIdRef.current || 'month-2026-10'
    const targetPeriod = periodsRef.current.find((p) => p.id === targetPeriodId)
    if (targetPeriod?.status === 'locked') {
      return {
        success: false,
        message: `Chu kỳ "${targetPeriod.name}" đã được Ban Chủ nhiệm KHÓA SỔ. Không thể từ chối!`,
      }
    }

    const nowTs = Date.now()
    const rejectedItem: ProposalItem = {
      ...target,
      status: 'rejected',
      reviewedAt: getVietnamNowFormatted(),
      updatedAt: nowTs,
    }
    const updatedProps = prevProps.map((p) => (p.id === proposalId ? rejectedItem : p))
    proposalsRef.current = updatedProps
    setProposals(updatedProps)

    const outcome = await syncToCloudVerified({
      action: 'reject_proposal',
      proposalId,
      expectedPrevStatus: target.status,
    })
    if (outcome.ok) {
      return { success: true, message: 'Đã từ chối đề xuất và cập nhật Cơ sở dữ liệu.' }
    }
    if (!outcome.serverData?.proposals) {
      proposalsRef.current = prevProps
      setProposals(prevProps)
      try {
        localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(prevProps))
      } catch {}
    }
    if (outcome.rejected) {
      return {
        success: false,
        message: outcome.errorMsg || 'Máy chủ từ chối thao tác.',
      }
    }
    return {
      success: false,
      message:
        outcome.errorMsg ||
        'Chưa thể lưu trạng thái từ chối lên Cơ sở dữ liệu. Vui lòng kiểm tra mạng và thử lại.',
    }
  }

  // Ban Chủ nhiệm chỉnh sửa trực tiếp 1 bản ghi điểm (nếu phát hiện cộng/trừ điểm nhầm)
  const updateProposal = (
    proposalId: string,
    updatedData: { points?: number; reason?: string; criterionCode?: string },
    actorName: string
  ) => {
    const prevProps = proposalsRef.current
    const prevMembers = membersRef.current
    const prevScores = customPeriodScoresRef.current
    const prop = prevProps.find((p) => p.id === proposalId)
    if (!prop) return { success: false, message: 'Bản ghi điểm không tồn tại' }

    const oldPoints = prop.points
    const newPoints = updatedData.points !== undefined ? updatedData.points : oldPoints
    const delta = newPoints - oldPoints

    const targetPeriodId = prop.periodId || currentActivePeriodIdRef.current || 'month-2026-10'
    const targetPeriod = periodsRef.current.find((p) => p.id === targetPeriodId)
    if (targetPeriod?.status === 'locked') {
      return { success: false, message: `Chu kỳ "${targetPeriod.name}" đã khóa sổ, không thể điều chỉnh điểm!` }
    }

    const nowTs = Date.now()
    let updatedItem: ProposalItem | undefined
    const updatedProps = prevProps.map((p) => {
      if (p.id !== proposalId) return p

      let newCriterionName = p.criterionName
      if (updatedData.criterionCode && CRITERIA_RULES[updatedData.criterionCode as RuleCode]) {
        newCriterionName = CRITERIA_RULES[updatedData.criterionCode as RuleCode].name
      }

      updatedItem = {
        ...p,
        points: newPoints,
        reason: updatedData.reason !== undefined ? updatedData.reason : p.reason,
        criterionCode: updatedData.criterionCode || p.criterionCode,
        criterionName: newCriterionName,
        updatedAt: nowTs,
        proposedBy: p.proposedBy.includes('(Đã chỉnh sửa')
          ? p.proposedBy
          : `${p.proposedBy} (BCN ${actorName} sửa)`,
      }
      return updatedItem
    })

    proposalsRef.current = updatedProps
    setProposals(updatedProps)

    let updatedMembers = prevMembers
    const isCurrentActive =
      targetPeriodId === currentActivePeriodIdRef.current ||
      Boolean(periodsRef.current.find((p) => p.id === targetPeriodId)?.isCurrent)

    if (isCurrentActive) {
      updatedMembers = reconcileMemberScores(prevMembers, updatedProps, targetPeriodId)
      membersRef.current = updatedMembers
      setMembers(updatedMembers)
    }

    let updatedScores = prevScores
    if (prop.status === 'approved') {
      updatedScores = computeUpdatedPeriodScores(targetPeriodId, updatedProps, prevScores)
      customPeriodScoresRef.current = updatedScores
      setCustomPeriodScores(updatedScores)
    }
    try {
      localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(updatedProps))
      if (prop.status === 'approved') {
        localStorage.setItem('issac_custom_period_scores', JSON.stringify(updatedScores))
      }
      if (isCurrentActive) {
        localStorage.setItem('issac_members_clean_v1', JSON.stringify(updatedMembers))
      }
    } catch (e) {}

    const successMsg = `Đã cập nhật bản ghi thành công! Điểm của ${prop.memberName} được điều chỉnh ${delta >= 0 ? `+${delta}` : delta}đ (từ ${oldPoints}đ thành ${newPoints}đ).`
    const syncPromise = syncToCloudVerified({
      action: 'update_proposal',
      proposalId,
      updatedData: {
        points: updatedItem?.points ?? newPoints,
        reason: updatedItem?.reason ?? updatedData.reason,
        criterionCode: updatedItem?.criterionCode ?? updatedData.criterionCode,
        criterionName: updatedItem?.criterionName ?? prop.criterionName,
        proposedBy: updatedItem?.proposedBy ?? prop.proposedBy,
      },
      expectedUpdatedAt: prop.updatedAt,
    }).then((outcome) => {
      if (outcome.ok) return { success: true, message: successMsg }
      if (outcome.rejected) {
        if (!outcome.serverData?.proposals) {
          proposalsRef.current = prevProps
          setProposals(prevProps)
          membersRef.current = prevMembers
          setMembers(prevMembers)
          customPeriodScoresRef.current = prevScores
          setCustomPeriodScores(prevScores)
          try {
            localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(prevProps))
            localStorage.setItem('issac_custom_period_scores', JSON.stringify(prevScores))
            localStorage.setItem('issac_members_clean_v1', JSON.stringify(prevMembers))
          } catch {}
        }
        return {
          success: false,
          message: outcome.errorMsg || 'Máy chủ từ chối cập nhật bản ghi điểm.',
        }
      }
      return {
        success: false,
        pendingSync: true,
        message:
          outcome.errorMsg ||
          'Chưa thể lưu thay đổi lên Cơ sở dữ liệu (lỗi kết nối mạng). Hệ thống sẽ tự đồng bộ lại.',
      }
    })

    return {
      success: true,
      message: successMsg,
      syncPromise,
    }
  }

  // Ban Chủ nhiệm xóa / hoàn tác 1 bản ghi điểm nhầm
  const deleteProposal = (proposalId: string, actorName: string) => {
    const prevProps = proposalsRef.current
    const prevMembers = membersRef.current
    const prevScores = customPeriodScoresRef.current
    const prevDeletedIds = new Set(deletedProposalIdsRef.current)
    const prop = prevProps.find((p) => p.id === proposalId)
    if (!prop) return { success: false, message: 'Bản ghi điểm không tồn tại' }

    const targetPeriodId = prop.periodId || currentActivePeriodIdRef.current || 'month-2026-10'
    const targetPeriod = periodsRef.current.find((p) => p.id === targetPeriodId)
    if (targetPeriod?.status === 'locked') {
      return { success: false, message: `Chu kỳ "${targetPeriod.name}" đã khóa sổ, không thể xóa bản ghi!` }
    }

    const updatedProps = prevProps.filter((p) => p.id !== proposalId)
    proposalsRef.current = updatedProps
    setProposals(updatedProps)

    let updatedMembers = prevMembers
    const isCurrentActive =
      targetPeriodId === currentActivePeriodIdRef.current ||
      Boolean(periodsRef.current.find((p) => p.id === targetPeriodId)?.isCurrent)

    if (isCurrentActive) {
      updatedMembers = reconcileMemberScores(prevMembers, updatedProps, targetPeriodId)
      membersRef.current = updatedMembers
      setMembers(updatedMembers)
    }

    let updatedScores = prevScores
    if (prop.status === 'approved') {
      updatedScores = computeUpdatedPeriodScores(targetPeriodId, updatedProps, prevScores)
      customPeriodScoresRef.current = updatedScores
      setCustomPeriodScores(updatedScores)
    }

    deletedProposalIdsRef.current.add(proposalId)
    try {
      localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(updatedProps))
      if (prop.status === 'approved') {
        localStorage.setItem('issac_custom_period_scores', JSON.stringify(updatedScores))
      }
      localStorage.setItem(
        'issac_deleted_proposal_ids',
        JSON.stringify(Array.from(deletedProposalIdsRef.current))
      )
      if (isCurrentActive) {
        localStorage.setItem('issac_members_clean_v1', JSON.stringify(updatedMembers))
      }
    } catch (e) {}

    const successMsg = `Đã xóa bản ghi điểm khỏi sổ cái! Điểm của ${prop.memberName} đã được hoàn tác ${prop.points > 0 ? `-${prop.points}` : `+${Math.abs(prop.points)}`} điểm thành công.`
    const syncPromise = syncToCloudVerified({
      action: 'delete_proposal',
      proposalId,
    }).then((outcome) => {
      if (outcome.ok) return { success: true, message: successMsg }
      if (outcome.rejected) {
        if (!outcome.serverData?.proposals) {
          deletedProposalIdsRef.current = prevDeletedIds
          proposalsRef.current = prevProps
          setProposals(prevProps)
          membersRef.current = prevMembers
          setMembers(prevMembers)
          customPeriodScoresRef.current = prevScores
          setCustomPeriodScores(prevScores)
          try {
            localStorage.setItem('issac_deleted_proposal_ids', JSON.stringify(Array.from(prevDeletedIds)))
            localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(prevProps))
            localStorage.setItem('issac_custom_period_scores', JSON.stringify(prevScores))
            localStorage.setItem('issac_members_clean_v1', JSON.stringify(prevMembers))
          } catch {}
        }
        return {
          success: false,
          message: outcome.errorMsg || 'Máy chủ từ chối xóa bản ghi điểm.',
        }
      }
      return {
        success: false,
        pendingSync: true,
        message:
          outcome.errorMsg ||
          'Chưa thể xác nhận xóa trên Cơ sở dữ liệu (lỗi mạng). Hệ thống sẽ tự động đồng bộ lại.',
      }
    })

    return {
      success: true,
      message: successMsg,
      syncPromise,
    }
  }

  // Cập nhật trạng thái check-in của 1 thành viên trong buổi họp
  const updateCheckinRecord = (
    eventId: string,
    memberCode: string,
    status: CheckinStatus,
    note?: string
  ) => {
    const nowTime = new Date().toLocaleTimeString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
    })
    const baseEvents = eventsRef.current.length > 0 ? eventsRef.current : events
    const nextEvents = baseEvents.map((evt) => {
      if (evt.id !== eventId) return evt

      const existing = evt.records[memberCode] || { memberCode, status: 'unexcused' }
      const updatedRecord: CheckinRecord = {
        ...existing,
        status,
        note: note !== undefined ? note : existing.note,
        checkinTime:
          status === 'present_on_time' || status === 'late'
            ? existing.checkinTime || nowTime
            : undefined,
      }

      return {
        ...evt,
        records: {
          ...evt.records,
          [memberCode]: updatedRecord,
        },
      }
    })

    eventsRef.current = nextEvents
    setEvents(nextEvents)
    try {
      localStorage.setItem('issac_events_clean_v1', JSON.stringify(nextEvents))
    } catch (e) {}

    syncToCloud({ action: 'checkin', eventId, memberCode, status, note })
  }

  // Thành viên tự check-in qua cổng Kiosk hoặc Mobile (Tích hợp cơ chế Chống Điểm Danh Hộ)
  const memberSelfCheckin = (
    eventId: string,
    memberCode: string,
    pinCode: string,
    phoneLastDigits?: string,
    mode?: 'personal' | 'kiosk'
  ): { success: boolean; message: string; status?: CheckinStatus } => {
    const currentEvents = eventsRef.current.length > 0 ? eventsRef.current : events
    const currentMembers = membersRef.current.length > 0 ? membersRef.current : members
    const evt = currentEvents.find((e) => e.id === eventId)
    if (!evt) return { success: false, message: 'Buổi họp không tồn tại!' }
    const ticketStatus = getEventTicketAndCheckinStatus(evt)
    if (ticketStatus.closed) {
      return { success: false, message: ticketStatus.message }
    }
    const member = currentMembers.find((m) => m.member_code === memberCode)
    if (!member) {
      return { success: false, message: 'Mã thành viên không tồn tại trong danh sách CLB!' }
    }

    // Xác thực danh tính: nếu ở chế độ Kiosk hoặc có phoneLastDigits -> kiểm tra 4 số cuối SĐT cá nhân
    const cleanPhoneInput = (phoneLastDigits || '').trim()
    const memberPhone = (member.phone || '').replace(/\D/g, '')
    const expectedPhoneDigits = memberPhone.slice(-4)

    if (mode === 'kiosk' || cleanPhoneInput) {
      if (expectedPhoneDigits && cleanPhoneInput !== expectedPhoneDigits && cleanPhoneInput !== evt.pinCode) {
        return {
          success: false,
          message: `Xác thực thất bại! 4 số cuối SĐT (${cleanPhoneInput}) không khớp với hồ sơ CLB của thành viên "${member.full_name}". Vui lòng kiểm tra lại!`,
        }
      }
    } else {
      if (evt.pinCode !== pinCode.trim()) {
        return { success: false, message: 'Mã PIN điểm danh không chính xác! Vui lòng kiểm tra trên máy chiếu.' }
      }
    }

    // Kiểm tra đã điểm danh trước đó chưa (Chống ghi đè / bấm lặp)
    const existing = evt.records[memberCode]
    if (existing && (existing.status === 'present_on_time' || existing.status === 'late')) {
      const statusLabel = existing.status === 'present_on_time' ? 'Đúng giờ' : 'Đến muộn'
      return {
        success: false,
        message: `Thành viên "${member.full_name}" đã được ghi nhận có mặt trong sự kiện này rồi (Trạng thái: ${statusLabel}). Không cần điểm danh lại!`,
      }
    }

    // Thời gian hiện tại giả lập: nếu quá 19:45 -> late, ngược lại -> on_time
    const currentStatus: CheckinStatus = 'present_on_time'
    const isRegistered = evt.registeredMemberCodes?.includes(memberCode)
    const bonus = evt.pointBonus !== undefined ? evt.pointBonus : 1
    const requiresRegistration = evt.allowRegistration !== false
    const canReceivePoints = !requiresRegistration || isRegistered

    const regBadge = isRegistered
      ? ' [🎟️ Đã đăng ký trước]'
      : ' [⚠️ Chưa ĐK trước - Không tính điểm]'
    const modeBadge = mode === 'kiosk' ? ' [Kiosk Lễ tân]' : ' [Thiết bị cá nhân]'

    updateCheckinRecord(
      eventId,
      memberCode,
      currentStatus,
      `Tự điểm danh${modeBadge}${regBadge}`
    )

    return {
      success: true,
      status: currentStatus,
      message: canReceivePoints
        ? `Điểm danh thành công cho ${member.full_name}! Trạng thái: Đã đăng ký trước. Ghi nhận: ĐÚNG GIỜ (+${bonus} điểm sau khi chốt buổi).`
        : `Điểm danh thành công cho ${member.full_name}! Lưu ý quy chế: Do bạn KHÔNG ĐĂNG KÝ TRƯỚC nên hệ thống chỉ ghi nhận có mặt, KHÔNG ĐƯỢC CỘNG ĐIỂM THI ĐUA.`,
    }
  }

  // Ban Chủ nhiệm bấm chốt buổi họp & tự động áp dụng điểm C07/T04/T01/T02
  const finalizeEvent = (
    eventId: string,
    finalizedByName: string
  ) => {
    const currentEvents = eventsRef.current.length > 0 ? eventsRef.current : events
    const currentMembers = membersRef.current.length > 0 ? membersRef.current : members
    const currentPeriods = periodsRef.current.length > 0 ? periodsRef.current : periods
    const evt = currentEvents.find((e) => e.id === eventId)
    if (!evt) return { success: false, message: 'Buổi họp không tồn tại' }
    if (evt.isFinalized) return { success: false, message: 'Buổi họp này đã được chốt trước đó!' }

    const targetPeriodId = evt.periodId || getEventPeriodId(evt) || currentActivePeriodIdRef.current || 'month-2026-11'
    const targetPeriodObj = currentPeriods.find((p) => p.id === targetPeriodId)
    if (targetPeriodObj?.status === 'locked') {
      return {
        success: false,
        message: `Chu kỳ "${targetPeriodObj.name}" đã bị Ban Chủ nhiệm KHÓA SỔ ĐIỂM, không thể chốt điểm danh vào tháng đã khóa!`,
      }
    }
    const targetPeriodName =
      evt.periodName ||
      targetPeriodObj?.name ||
      currentActiveMonth ||
      'Tháng 11/2026'

    let present = 0
    let late = 0
    let excused = 0
    let unexcused = 0
    let totalApplied = 0

    const newLedgerRecords: ProposalItem[] = []
    const nowStr = getVietnamNowFormatted()

    // Duyệt qua từng thành viên để tính điểm chuẩn quy chế iSSAC
    const updatedMembers = currentMembers.map((m) => {
      const rec = evt.records[m.member_code] || {
        memberCode: m.member_code,
        status: 'unexcused',
      }

      // Nếu là sự kiện không bắt buộc (isRequired === false), người không tham gia (unexcused hoặc không có record) thì không bị phạt điểm
      if (!evt.isRequired && (rec.status === 'unexcused' || !evt.records[m.member_code])) {
        return m
      }

      let criterion: RuleCode
      let reason: string
      let change = 0

      // Quy chế: Chỉ thành viên ĐÃ ĐĂNG KÝ TRƯỚC mới được cộng điểm khi check-in đúng giờ.
      // Dù check-in đúng giờ nhưng không đăng ký trước thì KHÔNG tính điểm (0 điểm).
      const isRegistered = evt.registeredMemberCodes?.includes(m.member_code)
      const requiresRegistration = evt.allowRegistration !== false
      const canReceivePoints = !requiresRegistration || isRegistered

      switch (rec.status) {
        case 'present_on_time':
          criterion = 'C07'
          reason = canReceivePoints
            ? `Tham gia họp/sự kiện CLB đúng giờ (${evt.title}) [Đã ĐK trước]`
            : `Tham gia sự kiện đúng giờ nhưng KHÔNG ĐĂNG KÝ TRƯỚC (${evt.title}) - Không tính điểm theo quy chế`
          present++
          break
        case 'late':
          criterion = 'T04'
          reason = `Đi muộn >15 phút buổi họp CLB (${evt.title})`
          late++
          break
        case 'excused':
          criterion = 'T01'
          reason = `Vắng họp CLB có phép hợp lệ (${evt.title}): ${rec.note || 'Có đơn xin phép'}`
          excused++
          break
        case 'unexcused':
        default:
          criterion = 'T02'
          reason = `Vắng họp CLB không phép (${evt.title})`
          unexcused++
          break
      }

      const rule = CRITERIA_RULES[criterion]
      let calc = { actualDelta: 0, scoreAfter: m.current_score }

      // Nếu check-in đúng giờ nhưng không đăng ký trước: Không tính điểm (change = 0)
      if (rec.status === 'present_on_time' && !canReceivePoints) {
        change = 0
        calc = { actualDelta: 0, scoreAfter: m.current_score }
      } else {
        const basePts =
          rec.status === 'present_on_time' && evt.pointBonus !== undefined && evt.pointBonus > 0
            ? evt.pointBonus
            : rule.base_points

        calc = calculateScoreDelta({
          ruleCode: criterion,
          basePoints: basePts,
          isCoreAtEvent: m.is_core,
          currentScore: m.current_score,
        })

        change = calc.actualDelta
      }

      totalApplied++

      // Lưu lại bản ghi điểm đã duyệt
      newLedgerRecords.push({
        id: `checkin-${evt.id}-${m.member_code}`,
        memberCode: m.member_code,
        memberName: m.full_name,
        memberDept: m.department_name,
        isCore: m.is_core,
        criterionCode: criterion,
        criterionName: rec.status === 'present_on_time' && !canReceivePoints ? `${rule.name} (Chưa ĐK trước: 0đ)` : rule.name,
        points: change,
        reason,
        proposedBy: `${finalizedByName} (Chốt điểm danh)`,
        proposedByRole: 'bcn',
        status: 'approved',
        createdAt: nowStr,
        updatedAt: Date.now(),
        periodId: targetPeriodId,
        periodName: targetPeriodName,
      })

      const newT02Count = criterion === 'T02' ? m.absent_count_t02 + 1 : m.absent_count_t02

      return {
        ...m,
        current_score: calc.scoreAfter,
        absent_count_t02: newT02Count,
      }
    })

    // Thêm các bản ghi mới vào sổ cái và deduplicate theo id
    const currentProps = proposalsRef.current
    const combinedProposals = [
      ...newLedgerRecords,
      ...currentProps.filter((p) => !newLedgerRecords.some((r) => r.id === p.id)),
    ]
    proposalsRef.current = combinedProposals
    setProposals(combinedProposals)

    // Cập nhật lại điểm xếp hạng dựa trên sổ cái đã chốt nếu là chu kỳ hiện tại
    const isCurrentActivePeriod =
      targetPeriodId === currentActivePeriodIdRef.current ||
      Boolean(currentPeriods.find((p) => p.id === targetPeriodId)?.isCurrent)
    const rankedMembers = isCurrentActivePeriod
      ? reconcileMemberScores(updatedMembers, combinedProposals, targetPeriodId)
      : getRankedMembers(updatedMembers)
    membersRef.current = rankedMembers
    setMembers(rankedMembers)

    const updatedScores = computeUpdatedPeriodScores(
      targetPeriodId,
      combinedProposals,
      customPeriodScoresRef.current
    )
    customPeriodScoresRef.current = updatedScores
    setCustomPeriodScores(updatedScores)

    // Đánh dấu buổi họp đã chốt
    const nextEvents = currentEvents.map((e) =>
      e.id === eventId
        ? {
            ...e,
            isFinalized: true,
            finalizedAt: getVietnamNowFormatted(),
            finalizedBy: finalizedByName,
            updatedAt: Date.now(),
          }
        : e
    )
    eventsRef.current = nextEvents
    setEvents(nextEvents)

    try {
      localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(combinedProposals))
      localStorage.setItem('issac_members_clean_v1', JSON.stringify(rankedMembers))
      localStorage.setItem('issac_custom_period_scores', JSON.stringify(updatedScores))
      localStorage.setItem('issac_events_clean_v1', JSON.stringify(nextEvents))
    } catch (e) {}

    const result = {
      success: true,
      message: `Đã chốt sổ điểm danh và tự động cập nhật điểm cho ${totalApplied} thành viên Câu Lạc bộ Đại sứ sinh viên Trường Quốc tế!`,
      summary: {
        present,
        late,
        excused,
        unexcused,
        totalApplied,
      },
    }

    syncToCloud({
      action: 'finalize',
      eventId,
      finalizedBy: finalizedByName,
      events: nextEvents,
      proposals: combinedProposals,
      customPeriodScores: updatedScores,
    })

    return result
  }

  // Thành viên nộp đơn khiếu nại điểm (Q06)
  const createDispute = (data: {
    memberCode: string
    criterionCode: string
    pointsContested: number
    reason: string
    evidenceUrl?: string
  }) => {
    const member = members.find((m) => m.member_code === data.memberCode)
    if (!member) return { success: false, message: 'Thành viên không tồn tại' }

    const receptionTime = getVietnamNowFormatted()
    const newDisp: DisputeItem = {
      id: `disp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      memberCode: data.memberCode,
      memberName: member.full_name,
      memberDept: member.department_name,
      criterionCode: data.criterionCode,
      pointsContested: data.pointsContested,
      reason: data.reason,
      evidenceUrl: data.evidenceUrl || '',
      createdAt: receptionTime,
      updatedAt: Date.now(),
      status: 'pending_hr_review',
    }

    const currentDisputesList = disputesRef.current.length > 0 ? disputesRef.current : disputes
    const updatedDisputes = [newDisp, ...currentDisputesList.filter((d) => d.id !== newDisp.id)]
    disputesRef.current = updatedDisputes
    setDisputes(updatedDisputes)
    try {
      localStorage.setItem('issac_disputes_clean_v1', JSON.stringify(updatedDisputes))
    } catch (e) {}

    broadcastSync('SYNC_DISPUTES', { disputes: updatedDisputes })
    syncToCloud({
      action: 'create_dispute',
      dispute: newDisp,
    })

    return {
      success: true,
      message: `Đã gửi khiếu nại thành công! Thời gian tiếp nhận: ${receptionTime}. Ban Nhân sự sẽ tiến hành xác minh sơ bộ.`,
    }
  }

  // Ban Nhân sự thẩm định khiếu nại và chuyển BCN
  const reviewDisputeByHR = async (
    disputeId: string,
    hrNote: string
  ): Promise<{ success: boolean; message: string; pendingSync?: boolean }> => {
    const prevDisputes = disputesRef.current.length > 0 ? disputesRef.current : disputes
    const hrReviewTime = getVietnamNowFormatted()
    const nowTs = Date.now()
    const updatedDisputes = prevDisputes.map((d) =>
      d.id === disputeId
        ? {
            ...d,
            hrNote,
            hrReviewedAt: hrReviewTime,
            updatedAt: nowTs,
            status: 'pending_bcn' as const,
          }
        : d
    )
    disputesRef.current = updatedDisputes
    setDisputes(updatedDisputes)
    try {
      localStorage.setItem('issac_disputes_clean_v1', JSON.stringify(updatedDisputes))
    } catch (e) {}

    broadcastSync('SYNC_DISPUTES', { disputes: updatedDisputes })
    const outcome = await syncToCloudVerified({
      action: 'review_dispute',
      disputeId,
      hrNote,
    })
    if (outcome.ok) {
      return {
        success: true,
        message: 'Đã hoàn tất thẩm định sơ bộ và chuyển Ban Chủ nhiệm xem xét phê duyệt!',
      }
    }
    if (outcome.rejected) {
      if (!outcome.serverData?.disputes) {
        disputesRef.current = prevDisputes
        setDisputes(prevDisputes)
        try {
          localStorage.setItem('issac_disputes_clean_v1', JSON.stringify(prevDisputes))
        } catch {}
      }
      return {
        success: false,
        message: outcome.errorMsg || 'Máy chủ từ chối cập nhật thẩm định khiếu nại.',
      }
    }
    return {
      success: false,
      pendingSync: true,
      message:
        outcome.errorMsg ||
        'Chưa thể lưu kết quả thẩm định lên Cơ sở dữ liệu (lỗi mạng tạm thời). Hệ thống sẽ tự đồng bộ lại.',
    }
  }

  // Ban Chủ nhiệm ra quyết định khiếu nại cuối cùng
  const resolveDisputeByBCN = (
    disputeId: string,
    approved: boolean,
    verdict: string
  ) => {
    const prevDisputes = disputesRef.current.length > 0 ? disputesRef.current : disputes
    const prevMembers = membersRef.current.length > 0 ? membersRef.current : members
    const prevProps = proposalsRef.current.length > 0 ? proposalsRef.current : proposals
    const prevScores = customPeriodScoresRef.current
    const disp = prevDisputes.find((d) => d.id === disputeId)
    if (!disp) return { success: false, message: 'Khiếu nại không tồn tại' }

    let updatedMembers = prevMembers
    let updatedProposals = prevProps
    let updatedScores = prevScores
    const verdictTime = getVietnamNowFormatted()

    if (approved) {
      const refundPoints = Math.abs(disp.pointsContested)
      const targetPeriodId = currentActivePeriodIdRef.current || currentActivePeriodId || 'month-2026-11'
      const targetPeriodObj = periodsRef.current.find((p) => p.id === targetPeriodId)
      const periodLabel = targetPeriodObj?.name || currentActiveMonth || 'Tháng 11/2026'

      const refundId = `refund-${disp.id}`
      if (!prevProps.some((p) => p.id === refundId)) {
        const refundRecord: ProposalItem = {
          id: refundId,
          periodId: targetPeriodId,
          periodName: periodLabel,
          memberCode: disp.memberCode,
          memberName: disp.memberName,
          memberDept: disp.memberDept,
          isCore: false,
          criterionCode: 'C09' as RuleCode,
          criterionName: 'Hoàn điểm khiếu nại Q06 thành công',
          points: refundPoints,
          reason: `Ban Chủ nhiệm chấp thuận khiếu nại: ${verdict}`,
          proposedBy: 'Ban Chủ nhiệm CLB',
          proposedByRole: 'bcn',
          status: 'approved',
          createdAt: verdictTime,
          updatedAt: Date.now(),
        }
        updatedProposals = [refundRecord, ...prevProps]
        proposalsRef.current = updatedProposals
        setProposals(updatedProposals)
        updatedScores = computeUpdatedPeriodScores(targetPeriodId, updatedProposals, prevScores)
        customPeriodScoresRef.current = updatedScores
        setCustomPeriodScores(updatedScores)
        try {
          localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(updatedProposals))
          localStorage.setItem('issac_custom_period_scores', JSON.stringify(updatedScores))
        } catch (e) {}

        updatedMembers = reconcileMemberScores(prevMembers, updatedProposals, targetPeriodId)
        membersRef.current = updatedMembers
        setMembers(updatedMembers)
        try {
          localStorage.setItem('issac_members_clean_v1', JSON.stringify(updatedMembers))
        } catch (e) {}
      }
    }

    const finalStatus: DisputeItem['status'] = approved ? 'approved_resolved' : 'rejected'
    const nowTs = Date.now()
    const updatedDisputes = prevDisputes.map((d) =>
      d.id === disputeId
        ? {
            ...d,
            status: finalStatus,
            bcnVerdict: verdict,
            resolvedAt: verdictTime,
            updatedAt: nowTs,
          }
        : d
    )
    disputesRef.current = updatedDisputes
    setDisputes(updatedDisputes)
    try {
      localStorage.setItem('issac_disputes_clean_v1', JSON.stringify(updatedDisputes))
    } catch (e) {}

    broadcastSync('SYNC_DISPUTES', {
      disputes: updatedDisputes,
      ...(approved ? { members: updatedMembers, proposals: updatedProposals } : {}),
    })

    const successMsg = approved
      ? `Đã chấp thuận khiếu nại và tự động hoàn trả +${Math.abs(disp.pointsContested)} điểm cho ${disp.memberName}! (Thời gian: ${verdictTime})`
      : `Đã bác khiếu nại của ${disp.memberName}. (Thời gian: ${verdictTime})`

    const syncPromise = syncToCloudVerified({
      action: 'resolve_dispute',
      disputeId,
      approved,
      verdict,
    }).then((outcome) => {
      if (outcome.ok) return { success: true, message: successMsg }
      if (outcome.rejected) {
        if (!outcome.serverData?.disputes) {
          disputesRef.current = prevDisputes
          setDisputes(prevDisputes)
          proposalsRef.current = prevProps
          setProposals(prevProps)
          membersRef.current = prevMembers
          setMembers(prevMembers)
          customPeriodScoresRef.current = prevScores
          setCustomPeriodScores(prevScores)
          try {
            localStorage.setItem('issac_disputes_clean_v1', JSON.stringify(prevDisputes))
            localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(prevProps))
            localStorage.setItem('issac_custom_period_scores', JSON.stringify(prevScores))
            localStorage.setItem('issac_members_clean_v1', JSON.stringify(prevMembers))
          } catch {}
        }
        return {
          success: false,
          message: outcome.errorMsg || 'Máy chủ từ chối phán quyết khiếu nại.',
        }
      }
      return {
        success: false,
        pendingSync: true,
        message:
          outcome.errorMsg ||
          'Chưa thể lưu phán quyết lên Cơ sở dữ liệu (lỗi kết nối mạng). Hệ thống sẽ tự động đồng bộ lại.',
      }
    })

    return {
      success: true,
      message: successMsg,
      syncPromise,
    }
  }

  // Ban Chủ nhiệm chốt kỳ & reset điểm tháng mới về mốc 60 điểm
  const resetMonthlyScores = (newMonthLabel: string, actorName: string) => {
    const currentMembers = membersRef.current.length > 0 ? membersRef.current : members
    const currentProps = proposalsRef.current
    const resetMembers = getRankedMembers(
      currentMembers.map((m) => ({
        ...m,
        current_score: 60, // Reset chuẩn 60 điểm
        absent_count_t02: 0,
        delta_rank: 0,
      }))
    )
    membersRef.current = resetMembers
    setMembers(resetMembers)

    setCurrentActiveMonth(newMonthLabel)

    // Thêm bản ghi thông báo hệ thống vào danh sách duyệt
    const logItem: ProposalItem = {
      id: `sys-reset-${Date.now()}`,
      memberCode: 'ALL-CLUB',
      memberName: 'Toàn bộ Thành viên',
      memberDept: 'Toàn Câu Lạc bộ',
      isCore: false,
      criterionCode: 'C01',
      criterionName: `Reset điểm tháng mới (${newMonthLabel})`,
      points: 0,
      reason: `Ban Chủ nhiệm (${actorName}) đã thực hiện chốt điểm tháng trước và thiết lập mốc xuất phát 60 điểm cho toàn bộ thành viên để thi đua công bằng cho ${newMonthLabel}.`,
      proposedBy: actorName,
      proposedByRole: 'Ban Chủ nhiệm',
      status: 'approved',
      createdAt: getVietnamNowFormatted(),
      updatedAt: Date.now(),
    }
    const updatedProps = [logItem, ...currentProps]
    proposalsRef.current = updatedProps
    setProposals(updatedProps)
    try {
      localStorage.setItem('issac_members_clean_v1', JSON.stringify(resetMembers))
      localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(updatedProps))
    } catch {}
    syncToCloud({ members: resetMembers, proposals: updatedProps })

    return {
      success: true,
      message: `Đã chốt kết quả và reset điểm toàn bộ thành viên về mốc chuẩn 60 điểm cho ${newMonthLabel}!`,
    }
  }

  // Tạo chu kỳ tháng thi đua mới theo thời gian thực (Quyền Ban Chủ nhiệm)
  const createMonthPeriod = (data: {
    month: number
    year: number
    name?: string
    description?: string
    actorName: string
    lockPreviousActive?: boolean
  }) => {
    const monthStr = String(data.month).padStart(2, '0')
    const targetId = `month-${data.year}-${monthStr}`
    const periodName = data.name?.trim() || `Tháng ${monthStr}/${data.year}`

    const currentMembers = membersRef.current.length > 0 ? membersRef.current : members
    const currentPeriods = periodsRef.current.length > 0 ? periodsRef.current : periods
    const currentProps = proposalsRef.current
    const currentScores = customPeriodScoresRef.current

    const existingIndex = currentPeriods.findIndex((p) => p.id === targetId)
    if (existingIndex >= 0 && currentPeriods[existingIndex].status === 'locked') {
      return {
        success: false,
        message: `Chu kỳ "${currentPeriods[existingIndex].name}" đang ở trạng thái ĐÃ KHÓA SỔ. Vui lòng bấm "Mở khóa lại" trước nếu bạn muốn mở lại, hoặc chọn tháng khác để khởi tạo!`,
      }
    }

    // Gỡ targetId ra khỏi danh sách đã xóa nếu từng bị xóa
    if (deletedPeriodIdsRef.current.has(targetId)) {
      deletedPeriodIdsRef.current.delete(targetId)
      try {
        localStorage.setItem(
          'issac_deleted_period_ids',
          JSON.stringify(Array.from(deletedPeriodIdsRef.current))
        )
      } catch (e) {}
    }

    // Bảo toàn & chụp lại bảng điểm các tháng trước đang mở (và khóa nếu được chọn)
    let workingScores: Record<string, Record<string, number>> = { ...currentScores }
    const nowLockedAt = getVietnamNowFormatted()
    const lockedNames: string[] = []

    const basePeriods = currentPeriods.map((p) => {
      if (p.scope !== 'month' || p.id === targetId) return p
      if (p.status !== 'locked') {
        workingScores = computeUpdatedPeriodScores(p.id, currentProps, workingScores)
        if (data.lockPreviousActive) {
          lockedNames.push(p.name)
          return {
            ...p,
            status: 'locked' as const,
            isFinalized: true,
            isCurrent: false,
            lockedAt: nowLockedAt,
            lockedBy: data.actorName,
          }
        }
      }
      return { ...p, isCurrent: false }
    })

    // 1. Cập nhật danh sách chu kỳ (mới nhất lên đầu)
    let activeItem: PeriodItem
    let updatedPeriods: PeriodItem[]

    if (existingIndex >= 0) {
      const existing = basePeriods[existingIndex]
      const { lockedAt: _la, lockedBy: _lb, ...rest } = existing
      activeItem = {
        ...rest,
        name: periodName,
        status: 'active',
        isCurrent: true,
        isFinalized: false,
        description: data.description?.trim() || existing.description,
      }
      updatedPeriods = sortPeriodsChronologically(
        basePeriods.map((p, idx) => (idx === existingIndex ? activeItem : p))
      )
    } else {
      activeItem = createMonthlyPeriodItem(
        data.month,
        data.year,
        data.name,
        data.description,
        data.actorName
      )
      activeItem.isCurrent = true
      updatedPeriods = sortPeriodsChronologically([activeItem, ...basePeriods])
    }

    periodsRef.current = updatedPeriods
    setPeriods(updatedPeriods)
    currentActivePeriodIdRef.current = activeItem.id
    _setCurrentActivePeriodId(activeItem.id)
    setCurrentActiveMonth(activeItem.name)

    // 2. Thêm bản ghi thông báo hệ thống
    const lockNote =
      lockedNames.length > 0 ? ` Đồng thời khóa sổ chu kỳ cũ: ${lockedNames.join(', ')}.` : ''
    const logItem: ProposalItem = {
      id: `sys-period-${Date.now()}`,
      memberCode: 'ALL-CLUB',
      memberName: 'Toàn bộ Thành viên',
      memberDept: 'Toàn Câu Lạc bộ',
      isCore: false,
      criterionCode: 'C01',
      criterionName: `Khởi tạo chu kỳ: ${activeItem.name}`,
      points: 0,
      periodId: activeItem.id,
      periodName: activeItem.name,
      reason: `Ban Chủ nhiệm (${data.actorName}) đã khởi tạo chu kỳ thi đua ${activeItem.name} theo thời gian thực (${activeItem.timeRange}). Tất cả thành viên được thiết lập mốc 60 điểm chuẩn thi đua.${lockNote}`,
      proposedBy: data.actorName,
      proposedByRole: 'Ban Chủ nhiệm',
      status: 'approved',
      createdAt: getVietnamNowFormatted(),
      updatedAt: Date.now(),
    }
    const updatedProps = [logItem, ...currentProps]
    proposalsRef.current = updatedProps
    setProposals(updatedProps)

    // 3. Chuẩn hóa điểm thành viên và customPeriodScores cho chu kỳ mới
    const resetMembers = reconcileMemberScores(
      currentMembers.map((m) => ({
        ...m,
        absent_count_t02: 0,
        delta_rank: 0,
      })),
      updatedProps,
      activeItem.id
    )
    membersRef.current = resetMembers
    setMembers(resetMembers)

    const updatedPeriodScores = computeUpdatedPeriodScores(activeItem.id, updatedProps, workingScores)
    customPeriodScoresRef.current = updatedPeriodScores
    setCustomPeriodScores(updatedPeriodScores)

    // 4. Lưu tức thì vào localStorage
    try {
      localStorage.setItem('issac_periods_clean_v1', JSON.stringify(updatedPeriods))
      localStorage.setItem('issac_active_period_id', activeItem.id)
      localStorage.setItem('issac_members_clean_v1', JSON.stringify(resetMembers))
      localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(updatedProps))
      localStorage.setItem('issac_custom_period_scores', JSON.stringify(updatedPeriodScores))
    } catch (e) {
      console.error('Error saving period to localStorage:', e)
    }

    // 5. Lưu lên Supabase Cloud (theo hàng đợi tuần tự & không bị giới hạn 64KB keepalive)
    lastPeriodMutationAtRef.current = Date.now()
    const syncPromise = syncToCloud({
      periods: updatedPeriods,
      activePeriodId: activeItem.id,
      members: resetMembers,
      proposals: updatedProps,
      customPeriodScores: updatedPeriodScores,
      deletedPeriodIds: Array.from(deletedPeriodIdsRef.current),
    })

    return {
      success: true,
      message:
        lockedNames.length > 0
          ? `Đã khởi tạo "${activeItem.name}" (mốc 60đ) và khóa sổ ${lockedNames.join(', ')}!`
          : `Đã khởi tạo thành công chu kỳ thi đua "${activeItem.name}" theo thời gian thực (mốc chuẩn 60 điểm)!`,
      period: activeItem,
      syncPromise,
    }
  }

  // Khóa sổ điểm chu kỳ (Ban Chủ nhiệm chốt tháng)
  const lockMonthPeriod = (periodId: string, actorName: string) => {
    const currentPeriods = periodsRef.current.length > 0 ? periodsRef.current : periods
    const currentProps = proposalsRef.current
    const currentMembers = membersRef.current.length > 0 ? membersRef.current : members
    const activePeriodIdNow = currentActivePeriodIdRef.current || currentActivePeriodId
    const target = currentPeriods.find((p) => p.id === periodId)
    if (!target) return { success: false, message: 'Không tìm thấy chu kỳ!' }
    if (target.status === 'locked') {
      return { success: true, message: `Chu kỳ "${target.name}" đã được khóa sổ trước đó.` }
    }

    const lockedAt = getVietnamNowFormatted()
    const snapshotScores = computeUpdatedPeriodScores(
      periodId,
      currentProps,
      customPeriodScoresRef.current
    )
    customPeriodScoresRef.current = snapshotScores
    setCustomPeriodScores(snapshotScores)

    let updatedPeriods = currentPeriods.map((p) =>
      p.id === periodId
        ? {
            ...p,
            status: 'locked' as const,
            isFinalized: true,
            isCurrent: false,
            lockedAt,
            lockedBy: actorName,
          }
        : p
    )

    // Nếu vừa khóa chính chu kỳ đang kích hoạt, tự động chuyển sang chu kỳ đang mở khác nếu có
    let switchedToPeriod: PeriodItem | undefined
    let recalculatedMembers: RosterMember[] | undefined
    if (periodId === activePeriodIdNow) {
      switchedToPeriod = updatedPeriods.find(
        (p) => p.scope === 'month' && p.id !== periodId && p.status !== 'locked'
      )
      if (switchedToPeriod) {
        const nextId = switchedToPeriod.id
        updatedPeriods = updatedPeriods.map((p) =>
          p.scope === 'month' ? { ...p, isCurrent: p.id === nextId } : p
        )
        currentActivePeriodIdRef.current = nextId
        _setCurrentActivePeriodId(nextId)
        setCurrentActiveMonth(switchedToPeriod.name)
        recalculatedMembers = reconcileMemberScores(currentMembers, currentProps, nextId)
        membersRef.current = recalculatedMembers
        setMembers(recalculatedMembers)
      }
    }

    updatedPeriods = sortPeriodsChronologically(updatedPeriods)
    periodsRef.current = updatedPeriods
    setPeriods(updatedPeriods)

    const logItem: ProposalItem = {
      id: `sys-lock-${Date.now()}`,
      memberCode: 'ALL-CLUB',
      memberName: 'Toàn bộ Thành viên',
      memberDept: 'Toàn Câu Lạc bộ',
      isCore: false,
      criterionCode: 'T01',
      criterionName: `Khóa sổ điểm: ${target.name}`,
      points: 0,
      periodId: target.id,
      periodName: target.name,
      reason: `Ban Chủ nhiệm (${actorName}) đã chính thức KHÓA SỔ ĐIỂM cho ${target.name}. Kết quả thi đua được đóng băng để bảo đảm tính minh bạch và công bằng tuyệt đối.`,
      proposedBy: actorName,
      proposedByRole: 'Ban Chủ nhiệm',
      status: 'approved',
      createdAt: getVietnamNowFormatted(),
      updatedAt: Date.now(),
    }
    const updatedProps = [logItem, ...currentProps]
    proposalsRef.current = updatedProps
    setProposals(updatedProps)

    try {
      localStorage.setItem('issac_periods_clean_v1', JSON.stringify(updatedPeriods))
      localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(updatedProps))
      localStorage.setItem('issac_custom_period_scores', JSON.stringify(snapshotScores))
      if (switchedToPeriod) {
        localStorage.setItem('issac_active_period_id', switchedToPeriod.id)
      }
      if (recalculatedMembers) {
        localStorage.setItem('issac_members_clean_v1', JSON.stringify(recalculatedMembers))
      }
    } catch (e) {}

    lastPeriodMutationAtRef.current = Date.now()
    const syncPromise = syncToCloud({
      periods: updatedPeriods,
      proposals: updatedProps,
      customPeriodScores: snapshotScores,
      ...(switchedToPeriod ? { activePeriodId: switchedToPeriod.id } : {}),
      ...(recalculatedMembers ? { members: recalculatedMembers } : {}),
    })

    return {
      success: true,
      message: switchedToPeriod
        ? `Đã khóa sổ "${target.name}" và tự động chuyển chu kỳ đang hoạt động sang "${switchedToPeriod.name}".`
        : `Đã khóa sổ điểm chu kỳ "${target.name}"! Toàn bộ điểm số được đóng băng công bằng.`,
      syncPromise,
    }
  }

  // Mở khóa lại chu kỳ (Trường hợp BCN cần điều chỉnh)
  const unlockMonthPeriod = (periodId: string, actorName: string) => {
    const currentPeriods = periodsRef.current.length > 0 ? periodsRef.current : periods
    const currentProps = proposalsRef.current
    const currentMembers = membersRef.current.length > 0 ? membersRef.current : members
    const target = currentPeriods.find((p) => p.id === periodId)
    if (!target) return { success: false, message: 'Không tìm thấy chu kỳ!' }

    const hasOtherActiveCurrent = currentPeriods.some(
      (p) => p.scope === 'month' && p.id !== periodId && p.isCurrent && p.status !== 'locked'
    )

    const updatedPeriods = sortPeriodsChronologically(
      currentPeriods.map((p) => {
        if (p.id !== periodId) return p
        const { lockedAt: _la, lockedBy: _lb, ...rest } = p
        return {
          ...rest,
          status: 'active' as const,
          isFinalized: false,
          isCurrent: hasOtherActiveCurrent ? p.isCurrent : true,
        }
      })
    )
    periodsRef.current = updatedPeriods
    setPeriods(updatedPeriods)

    let activatedNow = false
    let recalculatedMembers: RosterMember[] | undefined
    if (!hasOtherActiveCurrent) {
      activatedNow = true
      currentActivePeriodIdRef.current = target.id
      _setCurrentActivePeriodId(target.id)
      setCurrentActiveMonth(target.name)
      recalculatedMembers = reconcileMemberScores(currentMembers, currentProps, target.id)
      membersRef.current = recalculatedMembers
      setMembers(recalculatedMembers)
    }

    const logItem: ProposalItem = {
      id: `sys-unlock-${Date.now()}`,
      memberCode: 'ALL-CLUB',
      memberName: 'Toàn bộ Thành viên',
      memberDept: 'Toàn Câu Lạc bộ',
      isCore: false,
      criterionCode: 'T02',
      criterionName: `Mở khóa chu kỳ: ${target.name}`,
      points: 0,
      periodId: target.id,
      periodName: target.name,
      reason: `Ban Chủ nhiệm (${actorName}) đã mở khóa lại chu kỳ ${target.name} để tiếp tục cập nhật điểm.`,
      proposedBy: actorName,
      proposedByRole: 'Ban Chủ nhiệm',
      status: 'approved',
      createdAt: getVietnamNowFormatted(),
      updatedAt: Date.now(),
    }
    const updatedProps = [logItem, ...currentProps]
    proposalsRef.current = updatedProps
    setProposals(updatedProps)

    try {
      localStorage.setItem('issac_periods_clean_v1', JSON.stringify(updatedPeriods))
      localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(updatedProps))
      if (activatedNow) {
        localStorage.setItem('issac_active_period_id', target.id)
      }
      if (recalculatedMembers) {
        localStorage.setItem('issac_members_clean_v1', JSON.stringify(recalculatedMembers))
      }
    } catch (e) {}

    lastPeriodMutationAtRef.current = Date.now()
    const syncPromise = syncToCloud({
      periods: updatedPeriods,
      proposals: updatedProps,
      ...(activatedNow ? { activePeriodId: target.id } : {}),
      ...(recalculatedMembers ? { members: recalculatedMembers } : {}),
    })

    return {
      success: true,
      message: `Đã mở khóa lại chu kỳ "${target.name}". Cổng chấm điểm tiếp tục mở cho Ban Nhân sự và BCN.`,
      syncPromise,
    }
  }

  // Cập nhật thông tin chu kỳ (Ban Chủ nhiệm chỉnh sửa tên, mô tả, thời gian)
  const updateMonthPeriod = (
    periodId: string,
    data: {
      name?: string
      shortLabel?: string
      description?: string
      timeRange?: string
    },
    actorName: string
  ): { success: boolean; message: string; period?: PeriodItem } => {
    const currentPeriods = periodsRef.current.length > 0 ? periodsRef.current : periods
    const currentProps = proposalsRef.current
    const activePeriodIdNow = currentActivePeriodIdRef.current || currentActivePeriodId
    const target = currentPeriods.find((p) => p.id === periodId)
    if (!target) return { success: false, message: 'Không tìm thấy chu kỳ cần chỉnh sửa!' }

    const trimmedName =
      data.name !== undefined && data.name.trim() !== '' ? data.name.trim() : target.name
    const trimmedShortLabel =
      data.shortLabel !== undefined && data.shortLabel.trim() !== ''
        ? data.shortLabel.trim()
        : target.shortLabel
    const trimmedDescription =
      data.description !== undefined ? data.description.trim() : target.description
    const trimmedTimeRange =
      data.timeRange !== undefined && data.timeRange.trim() !== ''
        ? data.timeRange.trim()
        : target.timeRange

    const updatedPeriods = currentPeriods.map((p) =>
      p.id === periodId
        ? {
            ...p,
            name: trimmedName,
            shortLabel: trimmedShortLabel,
            description: trimmedDescription,
            timeRange: trimmedTimeRange,
          }
        : p
    )
    periodsRef.current = updatedPeriods
    setPeriods(updatedPeriods)

    if (periodId === activePeriodIdNow) {
      setCurrentActiveMonth(trimmedName)
    }

    const logItem: ProposalItem = {
      id: `sys-edit-period-${Date.now()}`,
      memberCode: 'ALL-CLUB',
      memberName: 'Toàn bộ Thành viên',
      memberDept: 'Toàn Câu Lạc bộ',
      isCore: false,
      criterionCode: 'T02',
      criterionName: `Cập nhật chu kỳ: ${trimmedName}`,
      points: 0,
      periodId: target.id,
      periodName: trimmedName,
      reason: `Ban Chủ nhiệm (${actorName}) đã cập nhật thông tin chu kỳ thi đua "${trimmedName}" (${trimmedTimeRange}).`,
      proposedBy: actorName,
      proposedByRole: 'Ban Chủ nhiệm',
      status: 'approved',
      createdAt: getVietnamNowFormatted(),
      updatedAt: Date.now(),
    }
    const updatedProps = [
      logItem,
      ...currentProps.map((prop) =>
        prop.periodId === periodId ? { ...prop, periodName: trimmedName } : prop
      ),
    ]
    proposalsRef.current = updatedProps
    setProposals(updatedProps)

    try {
      localStorage.setItem('issac_periods_clean_v1', JSON.stringify(updatedPeriods))
      localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(updatedProps))
    } catch (e) {
      console.error('Error saving updated period to localStorage:', e)
    }

    lastPeriodMutationAtRef.current = Date.now()
    syncToCloud({
      periods: updatedPeriods,
      proposals: updatedProps,
    })

    const updatedTarget = updatedPeriods.find((p) => p.id === periodId)
    return {
      success: true,
      message: `Đã cập nhật thông tin chu kỳ thi đua "${trimmedName}" thành công!`,
      period: updatedTarget,
    }
  }

  // Xóa chu kỳ tháng (Ban Chủ nhiệm xóa bỏ chu kỳ đã tạo hoặc không còn dùng)
  const deleteMonthPeriod = (
    periodId: string,
    actorName: string
  ): { success: boolean; message: string } => {
    const currentPeriods = periodsRef.current.length > 0 ? periodsRef.current : periods
    const currentProps = proposalsRef.current
    const currentScores = customPeriodScoresRef.current
    const activePeriodIdNow = currentActivePeriodIdRef.current || currentActivePeriodId
    const target = currentPeriods.find((p) => p.id === periodId)
    if (!target) return { success: false, message: 'Không tìm thấy chu kỳ cần xóa!' }

    if (currentPeriods.length <= 1) {
      return { success: false, message: 'Không thể xóa chu kỳ duy nhất còn lại của Câu Lạc Bộ!' }
    }

    const remainingPeriods = currentPeriods.filter((p) => p.id !== periodId)

    let nextActiveId = activePeriodIdNow
    let nextActiveName = currentActiveMonth
    let updatedPeriods = sortPeriodsChronologically(remainingPeriods)
    let reconciledMembers: RosterMember[] | undefined

    // Nếu chu kỳ bị xóa đang là chu kỳ kích hoạt hiện tại
    if (periodId === activePeriodIdNow) {
      const fallbackPeriod =
        updatedPeriods.find((p) => p.scope === 'month' && p.status === 'active') ||
        updatedPeriods.find((p) => p.scope === 'month') ||
        updatedPeriods[0]

      nextActiveId = fallbackPeriod.id
      nextActiveName = fallbackPeriod.name

      updatedPeriods = sortPeriodsChronologically(
        updatedPeriods.map((p) =>
          p.scope === fallbackPeriod.scope ? { ...p, isCurrent: p.id === nextActiveId } : p
        )
      )

      currentActivePeriodIdRef.current = nextActiveId
      _setCurrentActivePeriodId(nextActiveId)
      setCurrentActiveMonth(nextActiveName)

      reconciledMembers = reconcileMemberScores(membersRef.current, currentProps, nextActiveId)
      membersRef.current = reconciledMembers
      setMembers(reconciledMembers)
    }

    periodsRef.current = updatedPeriods
    setPeriods(updatedPeriods)

    // Xóa điểm tự tính riêng của chu kỳ này (nếu có)
    const updatedCustomScores = { ...currentScores }
    delete updatedCustomScores[periodId]
    customPeriodScoresRef.current = updatedCustomScores
    setCustomPeriodScores(updatedCustomScores)

    const logItem: ProposalItem = {
      id: `sys-del-period-${Date.now()}`,
      memberCode: 'ALL-CLUB',
      memberName: 'Toàn bộ Thành viên',
      memberDept: 'Toàn Câu Lạc bộ',
      isCore: false,
      criterionCode: 'T03',
      criterionName: `Xóa chu kỳ: ${target.name}`,
      points: 0,
      periodId: target.id,
      periodName: target.name,
      reason: `Ban Chủ nhiệm (${actorName}) đã xóa chu kỳ thi đua "${target.name}". Dữ liệu chu kỳ đã được làm sạch và chuyển đổi an toàn.`,
      proposedBy: actorName,
      proposedByRole: 'Ban Chủ nhiệm',
      status: 'approved',
      createdAt: getVietnamNowFormatted(),
      updatedAt: Date.now(),
    }
    const updatedProps = [logItem, ...currentProps]
    proposalsRef.current = updatedProps
    setProposals(updatedProps)

    deletedPeriodIdsRef.current.add(periodId)

    try {
      localStorage.setItem('issac_periods_clean_v1', JSON.stringify(updatedPeriods))
      if (periodId === activePeriodIdNow) {
        localStorage.setItem('issac_active_period_id', nextActiveId)
      }
      if (reconciledMembers) {
        localStorage.setItem('issac_members_clean_v1', JSON.stringify(reconciledMembers))
      }
      localStorage.setItem('issac_custom_period_scores', JSON.stringify(updatedCustomScores))
      localStorage.setItem('issac_proposals_clean_v1', JSON.stringify(updatedProps))
      localStorage.setItem(
        'issac_deleted_period_ids',
        JSON.stringify(Array.from(deletedPeriodIdsRef.current))
      )
    } catch (e) {
      console.error('Error deleting period from localStorage:', e)
    }

    lastPeriodMutationAtRef.current = Date.now()
    syncToCloud({
      action: 'delete_period',
      periodId,
      deletedPeriodIds: Array.from(deletedPeriodIdsRef.current),
      periods: updatedPeriods,
      activePeriodId: nextActiveId,
      customPeriodScores: updatedCustomScores,
      proposals: updatedProps,
      ...(reconciledMembers ? { members: reconciledMembers } : {}),
    })

    return {
      success: true,
      message: `Đã xóa chu kỳ thi đua "${target.name}" thành công!`,
    }
  }

  // Quản lý sự kiện sắp tới & cổng đăng ký
  const createUpcomingEvent = (data: {
    title: string
    description: string
    date: string
    startTime: string
    endTime: string
    location: string
    pinCode?: string
    isRequired: boolean
    allowRegistration?: boolean
    maxAttendees?: number
    pointBonus?: number
    category?: 'meeting' | 'workshop' | 'teambuilding' | 'external'
    periodId?: string
    periodName?: string
  }) => {
    const id = `evt-${Date.now()}`
    const generatedPin = data.pinCode?.trim() || String(Math.floor(1000 + Math.random() * 9000))
    const activePeriods = periodsRef.current.length > 0 ? periodsRef.current : periods
    const currentEvents = eventsRef.current.length > 0 ? eventsRef.current : events
    const targetPeriodId =
      data.periodId ||
      getEventPeriodId({ date: data.date }) ||
      currentActivePeriodIdRef.current ||
      'month-2026-11'
    const targetPeriod = activePeriods.find((p) => p.id === targetPeriodId)

    const newEvt: MeetingEvent = {
      id,
      title: data.title.trim(),
      description: data.description.trim(),
      date: data.date.trim(),
      startTime: data.startTime.trim(),
      endTime: data.endTime.trim(),
      location: data.location.trim(),
      pinCode: generatedPin,
      isRequired: data.isRequired,
      isFinalized: false,
      allowRegistration: data.allowRegistration ?? true,
      maxAttendees: data.maxAttendees || 50,
      pointBonus: data.pointBonus || (data.isRequired ? 0 : 2),
      category: data.category || 'meeting',
      registeredMemberCodes: [],
      records: {},
      periodId: targetPeriodId,
      periodName: targetPeriod?.name || currentActiveMonth || 'Tháng 11/2026',
      updatedAt: Date.now(),
    }

    const updated = [newEvt, ...currentEvents]
    eventsRef.current = updated
    setEvents(updated)
    const shouldActivateNewEvt = isEventLiveSession(newEvt)
    if (shouldActivateNewEvt) {
      _setActiveEventId(newEvt.id)
    }

    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_events_clean_v1', JSON.stringify(updated))
        if (shouldActivateNewEvt) {
          localStorage.setItem('issac_active_event_id', newEvt.id)
        }
      } catch (e) {
        console.error('Error saving events:', e)
      }

      syncToCloud({
        action: 'create_event',
        event: newEvt,
        events: updated,
        ...(shouldActivateNewEvt ? { activeEventId: newEvt.id } : {}),
      })
    }

    return {
      success: true,
      message: `Đã thiết lập thành công sự kiện "${newEvt.title}" (Mã PIN: ${newEvt.pinCode})! Cổng đăng ký và điểm danh Check-in đã sẵn sàng.`,
      event: newEvt,
    }
  }

  // Thành viên đăng ký tham gia sự kiện
  const registerForEvent = (eventId: string, memberCode: string) => {
    const currentEvents = eventsRef.current.length > 0 ? eventsRef.current : events
    const currentMembers = membersRef.current.length > 0 ? membersRef.current : members
    const target = currentEvents.find((e) => e.id === eventId)
    if (!target) return { success: false, message: 'Không tìm thấy sự kiện!' }

    const regStatus = getEventRegistrationStatus(target, { checkCapacity: false })
    if (regStatus.closed) {
      return { success: false, message: regStatus.message }
    }

    const registered = target.registeredMemberCodes || []
    if (registered.includes(memberCode)) {
      return { success: false, message: 'Bạn đã đăng ký tham gia sự kiện này rồi!' }
    }

    if (target.maxAttendees && registered.length >= target.maxAttendees) {
      return { success: false, message: 'Sự kiện đã đạt số lượng đăng ký tối đa!' }
    }

    const nowTs = Date.now()
    const updated = currentEvents.map((e) => {
      if (e.id === eventId) {
        return {
          ...e,
          registeredMemberCodes: [...(e.registeredMemberCodes || []), memberCode],
          updatedAt: nowTs,
        }
      }
      return e
    })

    eventsRef.current = updated
    setEvents(updated)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_events_clean_v1', JSON.stringify(updated))
      } catch (err) {
        console.error(err)
      }
      syncToCloud({ action: 'register', eventId, memberCode, updatedAt: nowTs, events: updated })
    }

    const memberName = currentMembers.find((m) => m.member_code === memberCode)?.full_name || memberCode
    return {
      success: true,
      message: `Đăng ký thành công cho ${memberName}! Hãy chuẩn bị mã PIN ${target.pinCode} để điểm danh check-in.`,
    }
  }

  // Hủy đăng ký tham gia sự kiện
  const unregisterFromEvent = (eventId: string, memberCode: string) => {
    const currentEvents = eventsRef.current.length > 0 ? eventsRef.current : events
    const target = currentEvents.find((e) => e.id === eventId)
    if (!target) return { success: false, message: 'Không tìm thấy sự kiện!' }

    const ticketStatus = getEventTicketAndCheckinStatus(target)
    if (ticketStatus.closed) {
      return { success: false, message: `Không thể hủy đăng ký: ${ticketStatus.message}` }
    }

    const nowTs = Date.now()
    const updated = currentEvents.map((e) => {
      if (e.id === eventId) {
        return {
          ...e,
          registeredMemberCodes: (e.registeredMemberCodes || []).filter((c) => c !== memberCode),
          updatedAt: nowTs,
        }
      }
      return e
    })

    eventsRef.current = updated
    setEvents(updated)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_events_clean_v1', JSON.stringify(updated))
      } catch (err) {
        console.error(err)
      }
      syncToCloud({ action: 'unregister', eventId, memberCode, updatedAt: nowTs, events: updated })
    }

    return {
      success: true,
      message: 'Đã hủy đăng ký sự kiện thành công.',
    }
  }

  // Cập nhật thông tin chi tiết sự kiện
  const updateEvent = (eventId: string, updates: Partial<MeetingEvent>) => {
    const currentEvents = eventsRef.current.length > 0 ? eventsRef.current : events
    const target = currentEvents.find((e) => e.id === eventId)
    if (!target) return { success: false, message: 'Không tìm thấy sự kiện cần chỉnh sửa!' }

    const nowTs = Date.now()
    const updated = currentEvents.map((e) => (e.id === eventId ? { ...e, ...updates, updatedAt: nowTs } : e))
    eventsRef.current = updated
    setEvents(updated)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_events_clean_v1', JSON.stringify(updated))
      } catch (err) {
        console.error(err)
      }
      syncToCloud({
        action: 'update_event',
        eventId,
        event: { ...updates, updatedAt: nowTs },
        events: updated,
      })
    }
    return { success: true, message: 'Đã cập nhật thông tin sự kiện và đồng bộ tới toàn hệ thống.' }
  }

  // Cập nhật danh sách thành viên đăng ký theo danh sách CLB
  const updateEventAttendees = (eventId: string, memberCodes: string[]) => {
    const currentEvents = eventsRef.current.length > 0 ? eventsRef.current : events
    const target = currentEvents.find((e) => e.id === eventId)
    if (!target) return { success: false, message: 'Không tìm thấy sự kiện!' }

    const uniqueCodes = Array.from(new Set(memberCodes))
    const nowTs = Date.now()
    const updated = currentEvents.map((e) =>
      e.id === eventId ? { ...e, registeredMemberCodes: uniqueCodes, updatedAt: nowTs } : e
    )
    eventsRef.current = updated
    setEvents(updated)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_events_clean_v1', JSON.stringify(updated))
      } catch (err) {
        console.error(err)
      }
      syncToCloud({
        action: 'update_event_attendees',
        eventId,
        registeredMemberCodes: uniqueCodes,
        updatedAt: nowTs,
        events: updated,
      })
    }
    return {
      success: true,
      message: `Đã lưu danh sách ${uniqueCodes.length} thành viên tham gia theo danh sách CLB!`,
    }
  }

  // Xóa sự kiện
  const deleteEvent = (eventId: string) => {
    deletedEventIdsRef.current.add(eventId)
    const currentEvents = eventsRef.current.length > 0 ? eventsRef.current : events
    const updated = currentEvents.filter((e) => e.id !== eventId)
    eventsRef.current = updated
    setEvents(updated)
    const nextActiveId =
      activeEventId === eventId
        ? updated.find((e) => isEventLiveSession(e))?.id || ''
        : activeEventId
    if (activeEventId === eventId) {
      _setActiveEventId(nextActiveId)
    }
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_events_clean_v1', JSON.stringify(updated))
        if (activeEventId === eventId) {
          if (nextActiveId) localStorage.setItem('issac_active_event_id', nextActiveId)
          else localStorage.removeItem('issac_active_event_id')
        }
        localStorage.setItem(
          'issac_deleted_event_ids',
          JSON.stringify(Array.from(deletedEventIdsRef.current))
        )
      } catch (err) {
        console.error(err)
      }
      syncToCloud({
        action: 'delete_event',
        eventId,
        activeEventId: nextActiveId,
        deletedEventIds: Array.from(deletedEventIdsRef.current),
      })
    }
    return { success: true, message: 'Đã xóa sự kiện khỏi hệ thống và đồng bộ tới tất cả thiết bị.' }
  }

  const refreshCloudSync = useCallback(() => {
    return fetchCloudSyncRef.current({ force: true })
  }, [])

  // ------------------------------------------------------------
  // Duyệt kế hoạch / ấn phẩm Truyền thông (DB-First CAS)
  // ------------------------------------------------------------
  const submitMediaPlan = async (data: {
    title: string
    type: MediaPlanType
    linkUrl: string
    deadlineAt: string
  }): Promise<{ success: boolean; message: string; item?: MediaPlanItem }> => {
    const newId = `mp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const outcome = await syncToCloudVerified({
      action: 'submit_media_plan',
      mediaPlan: {
        id: newId,
        title: data.title,
        type: data.type,
        linkUrl: data.linkUrl,
        deadlineAt: data.deadlineAt,
      },
    })
    if (!outcome.ok) {
      return {
        success: false,
        message: outcome.errorMsg || 'Chưa thể gửi ấn phẩm lên Cơ sở dữ liệu. Vui lòng thử lại.',
      }
    }
    const createdItem = Array.isArray(outcome.serverData?.mediaPlans)
      ? (outcome.serverData!.mediaPlans as MediaPlanItem[]).find((m) => m.id === newId)
      : undefined
    return {
      success: true,
      message: `Đã gửi ấn phẩm "${data.title.trim()}" chờ Ban Chủ nhiệm phê duyệt!`,
      item: createdItem,
    }
  }

  const updateMediaPlan = async (
    mediaPlanId: string,
    updates: {
      title: string
      type: MediaPlanType
      linkUrl: string
      deadlineAt: string
    }
  ): Promise<{ success: boolean; message: string }> => {
    const outcome = await syncToCloudVerified({
      action: 'update_media_plan',
      mediaPlanId,
      mediaPlan: {
        id: mediaPlanId,
        ...updates,
      },
    })
    if (!outcome.ok) {
      return {
        success: false,
        message: outcome.errorMsg || 'Không thể cập nhật ấn phẩm lên Cơ sở dữ liệu.',
      }
    }
    return {
      success: true,
      message: `Đã lưu cập nhật ấn phẩm "${updates.title.trim()}"!`,
    }
  }

  const deleteMediaPlan = async (
    mediaPlanId: string
  ): Promise<{ success: boolean; message: string }> => {
    deletedMediaPlanIdsRef.current.add(mediaPlanId)
    const outcome = await syncToCloudVerified({
      action: 'delete_media_plan',
      mediaPlanId,
    })
    if (!outcome.ok) {
      deletedMediaPlanIdsRef.current.delete(mediaPlanId)
      return {
        success: false,
        message: outcome.errorMsg || 'Không thể xóa ấn phẩm trên Cơ sở dữ liệu.',
      }
    }
    return {
      success: true,
      message: 'Đã xóa ấn phẩm khỏi danh sách duyệt!',
    }
  }

  const approveMediaPlan = async (
    mediaPlanId: string,
    bcnFeedback?: string
  ): Promise<{ success: boolean; message: string }> => {
    const target = mediaPlansRef.current.find((m) => m.id === mediaPlanId)
    const outcome = await syncToCloudVerified({
      action: 'approve_media_plan',
      mediaPlanId,
      ...(bcnFeedback?.trim() ? { bcnFeedback: bcnFeedback.trim() } : {}),
      expectedUpdatedAt: target?.updatedAt,
    })
    if (!outcome.ok) {
      return {
        success: false,
        message: outcome.errorMsg || 'Không thể phê duyệt ấn phẩm trên Cơ sở dữ liệu.',
      }
    }
    return {
      success: true,
      message: `Đã duyệt ấn phẩm "${target?.title || ''}" và gửi thông báo về Core Ban Truyền thông!`,
    }
  }

  const requestMediaRevision = async (
    mediaPlanId: string,
    bcnFeedback: string
  ): Promise<{ success: boolean; message: string }> => {
    const target = mediaPlansRef.current.find((m) => m.id === mediaPlanId)
    const outcome = await syncToCloudVerified({
      action: 'request_media_revision',
      mediaPlanId,
      bcnFeedback: bcnFeedback.trim(),
      expectedUpdatedAt: target?.updatedAt,
    })
    if (!outcome.ok) {
      return {
        success: false,
        message: outcome.errorMsg || 'Không thể gửi feedback yêu cầu chỉnh sửa lên Cơ sở dữ liệu.',
      }
    }
    return {
      success: true,
      message: `Đã chuyển ấn phẩm "${target?.title || ''}" sang trạng thái Cần chỉnh sửa và gửi feedback về Core Truyền thông!`,
    }
  }

  const unapproveMediaPlan = async (
    mediaPlanId: string
  ): Promise<{ success: boolean; message: string }> => {
    const target = mediaPlansRef.current.find((m) => m.id === mediaPlanId)
    const outcome = await syncToCloudVerified({
      action: 'unapprove_media_plan',
      mediaPlanId,
    })
    if (!outcome.ok) {
      return {
        success: false,
        message: outcome.errorMsg || 'Không thể chuyển trạng thái hoàn duyệt trên Cơ sở dữ liệu.',
      }
    }
    return {
      success: true,
      message: `Đã chuyển ấn phẩm "${target?.title || ''}" về trạng thái Chờ duyệt.`,
    }
  }

  const markMediaNotificationsRead = async (notificationIds?: string[]): Promise<boolean> => {
    const outcome = await syncToCloudVerified({
      action: 'mark_media_notification_read',
      ...(Array.isArray(notificationIds) && notificationIds.length > 0 ? { notificationIds } : {}),
    })
    return outcome.ok
  }

  return (
    <ClubContext.Provider
      value={{
        members,
        proposals,
        events,
        activeEvent,
        disputes,
        addMember,
        updateMember,
        deleteMember,
        createProposal,
        approveProposal,
        rejectProposal,
        updateProposal,
        deleteProposal,
        updateCheckinRecord,
        memberSelfCheckin,
        finalizeEvent,
        createDispute,
        reviewDisputeByHR,
        resolveDisputeByBCN,
        currentActiveMonth,
        resetMonthlyScores,
        periods,
        customPeriodScores,
        currentActivePeriodId,
        setCurrentActivePeriodId,
        createMonthPeriod,
        updateMonthPeriod,
        deleteMonthPeriod,
        lockMonthPeriod,
        unlockMonthPeriod,
        customRules,
        addCustomRule,
        deleteCustomRule,
        activeEventId,
        setActiveEventId,
        createUpcomingEvent,
        updateEvent,
        updateEventAttendees,
        registerForEvent,
        unregisterFromEvent,
        deleteEvent,
        mediaPlans,
        mediaNotifications,
        submitMediaPlan,
        updateMediaPlan,
        deleteMediaPlan,
        approveMediaPlan,
        requestMediaRevision,
        unapproveMediaPlan,
        markMediaNotificationsRead,
        refreshCloudSync,
        cloudSyncError,
        isCloudSyncing,
        lastCloudSyncAt,
      }}
    >
      {children}
    </ClubContext.Provider>
  )
}

export function useClub() {
  const context = useContext(ClubContext)
  if (!context) {
    throw new Error('useClub must be used within a ClubProvider')
  }
  return context
}
