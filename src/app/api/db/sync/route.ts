import { after, connection, NextResponse } from 'next/server'
import { createAdminClient, hasSupabaseConfig } from '@/lib/supabase/admin'
import { parseFlexibleTimestampMs } from '@/lib/supabase/realtimeBus'
import { formatVietnamDateTime, formatVietnamTime } from '@/lib/vietnamTime'
import {
  getEventRegistrationStatus,
  getEventTicketAndCheckinStatus,
  isEventFinalizedOrExpired,
  isEventPastDate,
} from '@/lib/eventUtils'
import {
  AVAILABLE_PERIODS,
  mergePeriodsWithTombstones,
  sortPeriodsChronologically,
} from '@/lib/periodData'
import { getRankedMembers, INITIAL_MEMBERS } from '@/lib/clubData'
import { INITIAL_ISSUED_ACCOUNTS } from '@/lib/auth/accountData'
import { INITIAL_ACTIVITIES } from '@/lib/scheduleData'
import {
  isAccountDeletedBySet,
  dedupeAccounts,
  healDeletedAccountIds,
  mergeIssuedAccountsList,
  normalizeAccountIdentity,
  reconcileAccountsAndTombstones,
  sanitizeAccountsForViewer,
} from '@/lib/auth/accountSync'
import {
  buildServerProposalEntry,
  checkSyncActionPermission,
  computeAuthoritativePeriodScoresMap,
  loadSettingsBatchWithVersions,
  resolveVerifiedSyncActor,
  updateSettingWithCAS,
  type CasConflictInfo,
  type SettingRowVersion,
} from '@/lib/sync/serverSyncHelpers'
import {
  getMediaNotificationReaderIds,
  normalizeMediaLinkUrl,
  normalizeMediaPlanType,
  toVietnamDateTimeLocalValue,
  type MediaApprovalNotification,
  type MediaPlanItem,
} from '@/lib/mediaPlanData'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
  Pragma: 'no-cache',
  Expires: '0',
} as const

// Bộ nhớ đệm tạm thời phía server để phản hồi tức thì
let cachedEvents: any[] | null = null
let cachedActiveEventId: string | null = null
let cachedProposals: any[] | null = null
let cachedMembers: any[] | null = null
let cachedDisputes: any[] | null = null
let cachedPeriods: any[] | null = null
let cachedActivePeriodId: string | null = null
let cachedPeriodScores: Record<string, any> | null = null
let cachedDeletedProposalIds: string[] | null = null
let cachedDeletedEventIds: string[] | null = null
let cachedDeletedPeriodIds: string[] | null = null
let cachedCustomRules: any[] | null = null
let cachedAccounts: any[] | null = null
let cachedDeletedAccountIds: string[] | null = null
let cachedDeletedMemberCodes: string[] | null = null
let cachedActivities: any[] | null = null
let cachedDeletedActivityIds: string[] | null = null
let cachedSchedulePendingRequests: any[] | null = null
let cachedSurveyEvents: any[] | null = null
let cachedSurveyFeedbacks: any[] | null = null
let cachedDeletedSurveyEventIds: string[] | null = null
let cachedSurveyCustomQuestions: Record<string, any> | null = null
let cachedBcnSurveyNotes: Record<string, string> | null = null
let cachedMediaPlans: MediaPlanItem[] | null = null
let cachedDeletedMediaPlanIds: string[] | null = null
let cachedMediaNotifications: MediaApprovalNotification[] | null = null

function getTimestampMs(val: unknown): number {
  return parseFlexibleTimestampMs(val)
}

function getProposalStatusWeight(status?: string): number {
  if (status === 'approved' || status === 'rejected') return 2
  if (status === 'pending_bcn' || status === 'pending') return 1
  return 0
}

function getDisputeStatusWeight(status?: string): number {
  if (status === 'approved_resolved' || status === 'resolved' || status === 'rejected') return 3
  if (status === 'pending_bcn' || status === 'hr_reviewed') return 2
  if (status === 'pending_hr_review' || status === 'pending') return 1
  return 0
}

function isNextRequestConnectionSafe(): boolean {
  return typeof process === 'undefined' || (!process.env.VITEST && process.env.NODE_ENV !== 'test')
}

async function broadcastClubRealtimeEvent(action?: string, senderId?: string): Promise<void> {
  if (!hasSupabaseConfig()) return
  const supabase = createAdminClient()
  const channel = supabase.channel('issac-club-realtime')
  try {
    await channel.httpSend(
      'club_sync',
      {
        action: action || 'sync',
        ...(senderId ? { senderId } : {}),
        timestamp: new Date().toISOString(),
      },
      { timeout: 1200 }
    )
  } catch {
    // Non-fatal fallback: client WebSocket + polling guarantee delivery
  } finally {
    try {
      await supabase.removeChannel(channel)
    } catch {}
  }
}

function scheduleBroadcastClubRealtimeEvent(action?: string, senderId?: string): Promise<void> | void {
  if (isNextRequestConnectionSafe()) {
    try {
      after(() => broadcastClubRealtimeEvent(action, senderId))
      return
    } catch {
      void broadcastClubRealtimeEvent(action, senderId)
      return
    }
  }
  return broadcastClubRealtimeEvent(action, senderId)
}

function arePeriodScoresEqual(
  a: Record<string, Record<string, number>> | null | undefined,
  b: Record<string, Record<string, number>> | null | undefined
): boolean {
  if (!a || !b) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const pid of keysA) {
    const mapA = a[pid]
    const mapB = b[pid]
    if (!mapA || !mapB) return false
    const membersA = Object.keys(mapA)
    const membersB = Object.keys(mapB)
    if (membersA.length !== membersB.length) return false
    for (const mc of membersA) {
      if (Number(mapA[mc]) !== Number(mapB[mc])) return false
    }
  }
  return true
}

function compactMembersForNarrowPost(membersList: any[]): any[] {
  if (!Array.isArray(membersList)) return membersList
  return membersList.map((m: any) => {
    if (m && typeof m.avatar_url === 'string' && m.avatar_url.startsWith('data:')) {
      const { avatar_url: _omitted, ...rest } = m
      return { ...rest, _avatarOmitted: true }
    }
    return m
  })
}

function reconcileCloudMembersFromProposals(
  membersList: any[],
  proposalsList: any[] | null | undefined,
  activePeriodId: string
): any[] {
  if (!Array.isArray(membersList)) return membersList
  const deltaMap = new Map<string, number>()
  const t02CountMap = new Map<string, number>()

  if (Array.isArray(proposalsList)) {
    for (const p of proposalsList) {
      const pPeriod = p?.periodId || 'month-2026-10'
      if (p?.status === 'approved' && pPeriod === activePeriodId && p?.memberCode && p.memberCode !== 'ALL-CLUB') {
        deltaMap.set(p.memberCode, (deltaMap.get(p.memberCode) || 0) + Number(p.points || 0))
        if (p.criterionCode === 'T02') {
          t02CountMap.set(p.memberCode, (t02CountMap.get(p.memberCode) || 0) + 1)
        }
      }
    }
  }

  const updated = membersList.map((m: any) => {
    const delta = deltaMap.get(m.member_code) || 0
    const nextScore = Math.max(0, Math.min(100, 60 + delta))
    const nextT02 = t02CountMap.get(m.member_code) || 0
    return {
      ...m,
      current_score: Array.isArray(proposalsList) ? nextScore : (m.current_score ?? 60),
      absent_count_t02: Array.isArray(proposalsList) ? nextT02 : (m.absent_count_t02 ?? 0),
    }
  })

  return getRankedMembers(updated)
}

const RAW_TEXT_SETTING_KEYS = new Set(['issac_active_period_id', 'issac_active_event_id'])

async function loadSettingsBatch(
  supabase: ReturnType<typeof createAdminClient>,
  keys: string[]
): Promise<Record<string, any> | null> {
  if (!hasSupabaseConfig() || keys.length === 0) return null
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('key, value')
      .in('key', keys)
    if (error || !Array.isArray(data)) return null
    const parsed: Record<string, any> = {}
    for (const row of data) {
      if (!row?.key || row.value === undefined) continue
      if (RAW_TEXT_SETTING_KEYS.has(row.key)) {
        parsed[row.key] = row.value
      } else if (row.value) {
        try {
          parsed[row.key] = JSON.parse(row.value)
        } catch (e) {
          console.warn(`Supabase loadSettingsBatch parse(${row.key}) notice:`, e)
        }
      }
    }
    return parsed
  } catch (e) {
    console.warn('Supabase loadSettingsBatch notice:', e)
    return null
  }
}

async function loadSettingJson<T>(supabase: ReturnType<typeof createAdminClient>, key: string): Promise<T | null> {
  try {
    const { data, error } = await supabase
      .from('settings')
      .select('value')
      .eq('key', key)
      .maybeSingle()
    if (!error && data?.value) {
      return JSON.parse(data.value) as T
    }
  } catch (e) {
    console.warn(`Supabase loadSettingJson(${key}) notice:`, e)
  }
  return null
}

const SYNC_SETTING_KEYS = [
  'issac_events_cloud',
  'issac_active_event_id',
  'issac_proposals_cloud',
  'issac_members_cloud',
  'issac_disputes_cloud',
  'issac_periods_cloud',
  'issac_active_period_id',
  'issac_custom_period_scores',
  'issac_deleted_proposal_ids',
  'issac_deleted_event_ids',
  'issac_deleted_period_ids',
  'issac_custom_rules_cloud',
  'issac_issued_accounts_cloud',
  'issac_deleted_account_ids',
  'issac_deleted_member_codes_v2',
  'issac_activities_cloud',
  'issac_deleted_activity_ids',
  'issac_schedule_pending_requests',
  'issac_survey_events_cloud',
  'issac_survey_feedbacks_cloud',
  'issac_deleted_survey_event_ids',
  'issac_survey_custom_questions_cloud',
  'issac_bcn_survey_notes_cloud',
  'issac_media_plans_cloud',
  'issac_deleted_media_plan_ids',
  'issac_media_notifications_cloud',
]

function computeCloudVersionFromRows(
  rows: Array<{ key?: string; updated_at?: string | null }>
): string | null {
  if (!Array.isArray(rows) || rows.length === 0) return null
  const entries: string[] = []
  let hasTimestamp = false
  for (const r of rows) {
    if (!r?.key) continue
    const ts = r.updated_at ? String(r.updated_at) : ''
    if (ts) hasTimestamp = true
    entries.push(`${r.key}:${ts}`)
  }
  if (!hasTimestamp || entries.length === 0) return null
  entries.sort()
  let h1 = 2166136261
  let h2 = 33554467
  for (const entry of entries) {
    for (let i = 0; i < entry.length; i++) {
      const ch = entry.charCodeAt(i)
      h1 ^= ch
      h1 = Math.imul(h1, 16777619)
      h2 ^= ch
      h2 = Math.imul(h2, 1099511)
    }
  }
  return `v1-${entries.length}-${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`
}

// GET /api/db/sync — Lấy dữ liệu sự kiện & điểm danh mới nhất từ Supabase (hỗ trợ conditional ?v=)
export async function GET(request: Request) {
  if (isNextRequestConnectionSafe()) {
    try {
      await connection()
    } catch {}
  }
  try {
    const supabase = createAdminClient()
    let requestedVersion = ''
    let forceFull = false
    try {
      const url = new URL(request.url)
      requestedVersion = url.searchParams.get('v')?.trim() || ''
      forceFull = url.searchParams.get('force') === '1'
    } catch {}

    // Polling có điều kiện (?v=<cloudVersion>): chỉ đọc 2 cột nhẹ (~1.5KB) để tránh tải 200KB khi DB chưa đổi
    if (requestedVersion && !forceFull) {
      const { data: versionRows, error: versionErr } = await supabase
        .from('settings')
        .select('key, updated_at')
        .in('key', SYNC_SETTING_KEYS)

      if (!versionErr && Array.isArray(versionRows)) {
        const currentVersion = computeCloudVersionFromRows(versionRows)
        if (currentVersion && currentVersion === requestedVersion) {
          return NextResponse.json(
            {
              success: true,
              unchanged: true,
              cloudVersion: currentVersion,
              serverTimestamp: Date.now(),
              source: 'supabase_cloud',
            },
            { headers: NO_STORE_HEADERS }
          )
        }
      }
    }

    // 1. Đọc toàn bộ từ bảng settings trong Supabase
    const { data, error } = await supabase
      .from('settings')
      .select('key, value, updated_at')
      .in('key', SYNC_SETTING_KEYS)

    if (!error && Array.isArray(data)) {
      const eventsRow = data.find((r) => r.key === 'issac_events_cloud')
      const proposalsRow = data.find((r) => r.key === 'issac_proposals_cloud')
      const membersRow = data.find((r) => r.key === 'issac_members_cloud')
      const disputesRow = data.find((r) => r.key === 'issac_disputes_cloud')
      const periodsRow = data.find((r) => r.key === 'issac_periods_cloud')
      const activePeriodRow = data.find((r) => r.key === 'issac_active_period_id')
      const scoresRow = data.find((r) => r.key === 'issac_custom_period_scores')
      const deletedIdsRow = data.find((r) => r.key === 'issac_deleted_proposal_ids')
      const deletedEventIdsRow = data.find((r) => r.key === 'issac_deleted_event_ids')
      const deletedPeriodIdsRow = data.find((r) => r.key === 'issac_deleted_period_ids')
      const activeEventRow = data.find((r) => r.key === 'issac_active_event_id')
      const customRulesRow = data.find((r) => r.key === 'issac_custom_rules_cloud')
      const accountsRow = data.find((r) => r.key === 'issac_issued_accounts_cloud')
      const deletedAccountsRow = data.find((r) => r.key === 'issac_deleted_account_ids')
      const deletedMemberCodesRow = data.find((r) => r.key === 'issac_deleted_member_codes_v2')
      const activitiesRow = data.find((r) => r.key === 'issac_activities_cloud')
      const deletedActivityIdsRow = data.find((r) => r.key === 'issac_deleted_activity_ids')
      const schedulePendingRequestsRow = data.find((r) => r.key === 'issac_schedule_pending_requests')
      const surveyEventsRow = data.find((r) => r.key === 'issac_survey_events_cloud')
      const surveyFeedbacksRow = data.find((r) => r.key === 'issac_survey_feedbacks_cloud')
      const deletedSurveyEventIdsRow = data.find((r) => r.key === 'issac_deleted_survey_event_ids')
      const surveyCustomQuestionsRow = data.find((r) => r.key === 'issac_survey_custom_questions_cloud')
      const bcnSurveyNotesRow = data.find((r) => r.key === 'issac_bcn_survey_notes_cloud')
      const mediaPlansRow = data.find((r) => r.key === 'issac_media_plans_cloud')
      const deletedMediaPlanIdsRow = data.find((r) => r.key === 'issac_deleted_media_plan_ids')
      const mediaNotificationsRow = data.find((r) => r.key === 'issac_media_notifications_cloud')

      let eventsFromDb = null
      let proposalsFromDb = null
      let membersFromDb = null
      let disputesFromDb = null
      let periodsFromDb = null
      let activePeriodFromDb = null
      let scoresFromDb = null
      let deletedIdsFromDb = null
      let deletedEventIdsFromDb = null
      let deletedPeriodIdsFromDb = null
      let activeEventIdFromDb = null
      let customRulesFromDb = null
      let accountsFromDb = null
      let deletedAccountIdsFromDb = null
      let deletedMemberCodesFromDb = null
      let activitiesFromDb = null
      let deletedActivityIdsFromDb = null
      let schedulePendingRequestsFromDb = null
      let surveyEventsFromDb = null
      let surveyFeedbacksFromDb = null
      let deletedSurveyEventIdsFromDb = null
      let surveyCustomQuestionsFromDb = null
      let bcnSurveyNotesFromDb = null
      let mediaPlansFromDb: MediaPlanItem[] | null = null
      let deletedMediaPlanIdsFromDb: string[] | null = null
      let mediaNotificationsFromDb: MediaApprovalNotification[] | null = null

      if (eventsRow?.value) {
        try {
          eventsFromDb = JSON.parse(eventsRow.value)
          cachedEvents = eventsFromDb
        } catch (e) {
          console.error('Error parsing events JSON:', e)
        }
      }

      if (activeEventRow) {
        activeEventIdFromDb = activeEventRow.value !== undefined ? (activeEventRow.value || '') : null
        if (activeEventIdFromDb !== null) {
          cachedActiveEventId = activeEventIdFromDb
        }
      }

      if (customRulesRow?.value) {
        try {
          customRulesFromDb = JSON.parse(customRulesRow.value)
          cachedCustomRules = customRulesFromDb
        } catch (e) {
          console.error('Error parsing custom rules JSON:', e)
        }
      }

      if (proposalsRow?.value) {
        try {
          proposalsFromDb = JSON.parse(proposalsRow.value)
          cachedProposals = proposalsFromDb
        } catch (e) {
          console.error('Error parsing proposals JSON:', e)
        }
      }

      if (membersRow?.value) {
        try {
          membersFromDb = JSON.parse(membersRow.value)
          cachedMembers = membersFromDb
        } catch (e) {
          console.error('Error parsing members JSON:', e)
        }
      }

      if (disputesRow?.value) {
        try {
          disputesFromDb = JSON.parse(disputesRow.value)
          cachedDisputes = disputesFromDb
        } catch (e) {
          console.error('Error parsing disputes JSON:', e)
        }
      }

      if (periodsRow?.value) {
        try {
          periodsFromDb = JSON.parse(periodsRow.value)
          cachedPeriods = periodsFromDb
        } catch (e) {
          console.error('Error parsing periods JSON:', e)
        }
      }

      if (activePeriodRow?.value) {
        activePeriodFromDb = activePeriodRow.value
        cachedActivePeriodId = activePeriodFromDb
      }

      if (scoresRow?.value) {
        try {
          scoresFromDb = JSON.parse(scoresRow.value)
          cachedPeriodScores = scoresFromDb
        } catch (e) {
          console.error('Error parsing period scores JSON:', e)
        }
      }

      if (deletedIdsRow?.value) {
        try {
          deletedIdsFromDb = JSON.parse(deletedIdsRow.value)
          cachedDeletedProposalIds = deletedIdsFromDb
        } catch (e) {
          console.error('Error parsing deleted IDs JSON:', e)
        }
      }

      if (deletedEventIdsRow?.value) {
        try {
          deletedEventIdsFromDb = JSON.parse(deletedEventIdsRow.value)
          cachedDeletedEventIds = deletedEventIdsFromDb
        } catch (e) {
          console.error('Error parsing deleted event IDs JSON:', e)
        }
      }

      if (deletedPeriodIdsRow?.value) {
        try {
          deletedPeriodIdsFromDb = JSON.parse(deletedPeriodIdsRow.value)
          cachedDeletedPeriodIds = deletedPeriodIdsFromDb
        } catch (e) {
          console.error('Error parsing deleted period IDs JSON:', e)
        }
      }

      if (deletedAccountsRow?.value) {
        try {
          deletedAccountIdsFromDb = JSON.parse(deletedAccountsRow.value)
          cachedDeletedAccountIds = deletedAccountIdsFromDb
        } catch (e) {
          console.error('Error parsing deleted accounts JSON:', e)
        }
      }

      if (deletedMemberCodesRow?.value) {
        try {
          deletedMemberCodesFromDb = JSON.parse(deletedMemberCodesRow.value)
          cachedDeletedMemberCodes = deletedMemberCodesFromDb
        } catch (e) {
          console.error('Error parsing deleted member codes JSON:', e)
        }
      }

      if (accountsRow?.value) {
        try {
          accountsFromDb = JSON.parse(accountsRow.value)
          cachedAccounts = accountsFromDb
        } catch (e) {
          console.error('Error parsing accounts JSON:', e)
        }
      }

      if (activitiesRow?.value) {
        try {
          activitiesFromDb = JSON.parse(activitiesRow.value)
          cachedActivities = activitiesFromDb
        } catch (e) {
          console.error('Error parsing activities JSON:', e)
        }
      }

      if (deletedActivityIdsRow?.value) {
        try {
          deletedActivityIdsFromDb = JSON.parse(deletedActivityIdsRow.value)
          cachedDeletedActivityIds = deletedActivityIdsFromDb
        } catch (e) {
          console.error('Error parsing deleted activity IDs JSON:', e)
        }
      }

      if (bcnSurveyNotesRow?.value) {
        try {
          bcnSurveyNotesFromDb = JSON.parse(bcnSurveyNotesRow.value)
          cachedBcnSurveyNotes = bcnSurveyNotesFromDb
        } catch (e) {
          console.error('Error parsing BCN survey notes JSON:', e)
        }
      }

      if (schedulePendingRequestsRow?.value) {
        try {
          schedulePendingRequestsFromDb = JSON.parse(schedulePendingRequestsRow.value)
          cachedSchedulePendingRequests = schedulePendingRequestsFromDb
        } catch (e) {
          console.error('Error parsing schedule pending requests JSON:', e)
        }
      }

      if (surveyEventsRow?.value) {
        try {
          surveyEventsFromDb = JSON.parse(surveyEventsRow.value)
          cachedSurveyEvents = surveyEventsFromDb
        } catch (e) {
          console.error('Error parsing survey events JSON:', e)
        }
      }

      if (surveyFeedbacksRow?.value) {
        try {
          surveyFeedbacksFromDb = JSON.parse(surveyFeedbacksRow.value)
          cachedSurveyFeedbacks = surveyFeedbacksFromDb
        } catch (e) {
          console.error('Error parsing survey feedbacks JSON:', e)
        }
      }

      if (deletedSurveyEventIdsRow?.value) {
        try {
          deletedSurveyEventIdsFromDb = JSON.parse(deletedSurveyEventIdsRow.value)
          cachedDeletedSurveyEventIds = deletedSurveyEventIdsFromDb
        } catch (e) {
          console.error('Error parsing deleted survey event IDs JSON:', e)
        }
      }

      if (surveyCustomQuestionsRow?.value) {
        try {
          surveyCustomQuestionsFromDb = JSON.parse(surveyCustomQuestionsRow.value)
          cachedSurveyCustomQuestions = surveyCustomQuestionsFromDb
        } catch (e) {
          console.error('Error parsing survey custom questions JSON:', e)
        }
      }

      if (mediaPlansRow?.value) {
        try {
          const parsedMp = JSON.parse(mediaPlansRow.value)
          if (Array.isArray(parsedMp)) {
            mediaPlansFromDb = parsedMp
            cachedMediaPlans = parsedMp
          }
        } catch (e) {
          console.error('Error parsing media plans JSON:', e)
        }
      }

      if (deletedMediaPlanIdsRow?.value) {
        try {
          const parsedDelMp = JSON.parse(deletedMediaPlanIdsRow.value)
          if (Array.isArray(parsedDelMp)) {
            deletedMediaPlanIdsFromDb = parsedDelMp
            cachedDeletedMediaPlanIds = parsedDelMp
          }
        } catch (e) {
          console.error('Error parsing deleted media plan IDs JSON:', e)
        }
      }

      if (mediaNotificationsRow?.value) {
        try {
          const parsedNotif = JSON.parse(mediaNotificationsRow.value)
          if (Array.isArray(parsedNotif)) {
            mediaNotificationsFromDb = parsedNotif
            cachedMediaNotifications = parsedNotif
          }
        } catch (e) {
          console.error('Error parsing media notifications JSON:', e)
        }
      }

      const activeDeletedMediaPlanIds = new Set(deletedMediaPlanIdsFromDb || cachedDeletedMediaPlanIds || [])
      const rawMediaPlans = mediaPlansFromDb !== null ? mediaPlansFromDb : (cachedMediaPlans || [])
      const finalMediaPlans = Array.isArray(rawMediaPlans)
        ? rawMediaPlans.filter((mp: any) => mp?.id && !activeDeletedMediaPlanIds.has(mp.id))
        : []
      const activeMediaPlanIdSet = new Set(finalMediaPlans.map((mp: any) => mp.id))
      const rawMediaNotifs = mediaNotificationsFromDb !== null ? mediaNotificationsFromDb : (cachedMediaNotifications || [])
      const finalMediaNotifications = Array.isArray(rawMediaNotifs)
        ? rawMediaNotifs.filter((n: any) => n?.id && (!n.mediaPlanId || activeMediaPlanIdSet.has(n.mediaPlanId)))
        : []

      const activeDeletedSurveyEventIds = new Set(deletedSurveyEventIdsFromDb || cachedDeletedSurveyEventIds || [])
      let finalSurveyEvents = surveyEventsFromDb || cachedSurveyEvents
      if (Array.isArray(finalSurveyEvents)) {
        if (activeDeletedSurveyEventIds.size > 0) {
          finalSurveyEvents = finalSurveyEvents.filter((e: any) => e?.id && !activeDeletedSurveyEventIds.has(e.id))
        }
      }

      const activeDeletedEventIds = new Set(deletedEventIdsFromDb || cachedDeletedEventIds || [])
      let finalEvents = eventsFromDb || cachedEvents || []
      if (activeDeletedEventIds.size > 0 && Array.isArray(finalEvents)) {
        finalEvents = finalEvents.filter((e: any) => !activeDeletedEventIds.has(e.id))
      }

      const activeDeletedPeriodIds = new Set(deletedPeriodIdsFromDb || cachedDeletedPeriodIds || [])
      const periodMap = new Map<string, any>()
      
      const savedPeriodsList = periodsFromDb !== null ? periodsFromDb : cachedPeriods
      if (Array.isArray(savedPeriodsList)) {
        for (const p of savedPeriodsList) {
          if (p?.id && !activeDeletedPeriodIds.has(p.id)) {
            periodMap.set(p.id, p)
          }
        }
      } else {
        // Chỉ dùng AVAILABLE_PERIODS mặc định nếu hệ thống chưa từng lưu chu kỳ nào
        for (const p of AVAILABLE_PERIODS) {
          if (!activeDeletedPeriodIds.has(p.id)) {
            periodMap.set(p.id, p)
          }
        }
      }
      const safePeriods = sortPeriodsChronologically(Array.from(periodMap.values()))

      const activeDeletedMemberCodes = new Set<string>((deletedMemberCodesFromDb || cachedDeletedMemberCodes || []) as string[])
      const activeDeletedActivityIds = new Set<string>((deletedActivityIdsFromDb || cachedDeletedActivityIds || []) as string[])

      const reconciledAccounts = reconcileAccountsAndTombstones({
        rawAccounts: accountsFromDb !== null ? accountsFromDb : cachedAccounts,
        defaultAccounts: INITIAL_ISSUED_ACCOUNTS,
        rawDeletedAccountIds: (deletedAccountIdsFromDb || cachedDeletedAccountIds || []) as string[],
        rawDeletedMemberCodes: activeDeletedMemberCodes,
      })
      const finalAccounts = reconciledAccounts.accounts
      const activeDeletedAccountIds = new Set<string>(reconciledAccounts.deletedAccountIds)
      cachedAccounts = finalAccounts
      cachedDeletedAccountIds = reconciledAccounts.deletedAccountIds

      let finalActivities = activitiesFromDb !== null ? activitiesFromDb : cachedActivities
      if (Array.isArray(finalActivities) && activeDeletedActivityIds.size > 0) {
        finalActivities = finalActivities.filter((a: any) => a?.id && !activeDeletedActivityIds.has(a.id))
      }

      let finalSurveyFeedbacks = surveyFeedbacksFromDb || cachedSurveyFeedbacks || []
      if (Array.isArray(finalSurveyFeedbacks) && activeDeletedSurveyEventIds.size > 0) {
        const deletedEventNames = new Set(
          ((surveyEventsFromDb || cachedSurveyEvents || []) as any[])
            .filter((e: any) => e?.id && activeDeletedSurveyEventIds.has(e.id))
            .map((e: any) => e.name)
        )
        if (deletedEventNames.size > 0) {
          finalSurveyFeedbacks = finalSurveyFeedbacks.filter((f: any) => !deletedEventNames.has(f.event))
        }
      }

      // Giữ toàn bộ thành viên hiện có (bao gồm thành viên thêm mới) và loại bỏ thành viên đã xóa
      let finalMembers = membersFromDb || cachedMembers || INITIAL_MEMBERS
      if (Array.isArray(finalMembers)) {
        finalMembers = finalMembers.filter(
          (m: any) => m?.member_code && !activeDeletedMemberCodes.has(m.member_code)
        )
        // Chỉ bổ sung thành viên mặc định nếu chưa bị xóa trong issac_deleted_member_codes_v2 và chưa có trong danh sách
        const existingCodes = new Set(finalMembers.map((m: any) => m.member_code))
        const missingInitial = INITIAL_MEMBERS.filter(
          (m) => !existingCodes.has(m.member_code) && !activeDeletedMemberCodes.has(m.member_code)
        )
        if (missingInitial.length > 0) {
          finalMembers = [...finalMembers, ...missingInitial]
        }
        finalMembers = finalMembers.map((m: any) => ({
          ...m,
          avatar_url: m.avatar_url && m.avatar_url.length > 40000 ? undefined : m.avatar_url,
        }))
        cachedMembers = finalMembers
      }

      const resolvedActivePeriodId =
        activePeriodFromDb ||
        cachedActivePeriodId ||
        safePeriods.find((p: any) => p.scope === 'month' && p.isCurrent)?.id ||
        safePeriods.find((p: any) => p.scope === 'month' && p.status !== 'locked')?.id ||
        safePeriods[0]?.id ||
        'month-2026-11'
      const resolvedProposals = proposalsFromDb !== null ? proposalsFromDb : (cachedProposals || [])
      if (Array.isArray(finalMembers)) {
        finalMembers = reconcileCloudMembersFromProposals(finalMembers, resolvedProposals, resolvedActivePeriodId)
        cachedMembers = finalMembers
      }

      const cloudVersion = computeCloudVersionFromRows(data)
      const viewerAuth = resolveVerifiedSyncActor({
        headers: request.headers,
        issuedAccounts: finalAccounts,
        members: finalMembers,
        deletedAccountIds: Array.from(activeDeletedAccountIds),
        deletedMemberCodes: Array.from(activeDeletedMemberCodes),
      })
      const viewerIsBCN = Boolean(viewerAuth.authenticated && viewerAuth.isBCN)
      const viewerCanViewMedia = Boolean(
        viewerAuth.authenticated && (viewerAuth.isBCN || viewerAuth.isCoreTruyenThong)
      )
      return NextResponse.json(
        {
          success: true,
          ...(cloudVersion ? { cloudVersion } : {}),
          events: finalEvents,
          activeEventId: activeEventIdFromDb !== null ? activeEventIdFromDb : (cachedActiveEventId || ''),
          proposals: resolvedProposals,
          members: finalMembers,
          disputes: disputesFromDb !== null ? disputesFromDb : (cachedDisputes || []),
          periods: safePeriods,
          activePeriodId: resolvedActivePeriodId,
          customPeriodScores: scoresFromDb || cachedPeriodScores,
          customRules: customRulesFromDb || cachedCustomRules || [],
          deletedProposalIds: deletedIdsFromDb || cachedDeletedProposalIds || [],
          deletedEventIds: deletedEventIdsFromDb || cachedDeletedEventIds || [],
          deletedPeriodIds: deletedPeriodIdsFromDb || cachedDeletedPeriodIds || [],
          accounts: sanitizeAccountsForViewer(finalAccounts, viewerIsBCN),
          deletedAccountIds: Array.from(activeDeletedAccountIds),
          deletedMemberCodes: Array.from(activeDeletedMemberCodes),
          activities: finalActivities,
          deletedActivityIds: Array.from(activeDeletedActivityIds),
          schedulePendingRequests: schedulePendingRequestsFromDb !== null ? schedulePendingRequestsFromDb : (cachedSchedulePendingRequests || []),
          surveyEvents: finalSurveyEvents,
          surveyFeedbacks: finalSurveyFeedbacks,
          deletedSurveyEventIds: Array.from(activeDeletedSurveyEventIds),
          surveyCustomQuestions: surveyCustomQuestionsFromDb || cachedSurveyCustomQuestions || {},
          bcnSurveyNotes: bcnSurveyNotesFromDb || cachedBcnSurveyNotes || {},
          mediaPlans: viewerCanViewMedia ? finalMediaPlans : [],
          deletedMediaPlanIds: viewerCanViewMedia ? Array.from(activeDeletedMediaPlanIds) : [],
          mediaNotifications: viewerCanViewMedia ? finalMediaNotifications : [],
          serverTimestamp: Date.now(),
          source: 'supabase_cloud',
        },
        { headers: NO_STORE_HEADERS }
      )
    }

    const fallbackDeletedSurveyEventIds = new Set(cachedDeletedSurveyEventIds || [])
    let fallbackSurveyEvents = cachedSurveyEvents
    if (fallbackDeletedSurveyEventIds.size > 0 && Array.isArray(fallbackSurveyEvents)) {
      fallbackSurveyEvents = fallbackSurveyEvents.filter((e: any) => !fallbackDeletedSurveyEventIds.has(e.id))
    }

    const fallbackDeletedEventIds = new Set(cachedDeletedEventIds || [])
    let fallbackEvents = cachedEvents || []
    if (fallbackDeletedEventIds.size > 0 && Array.isArray(fallbackEvents)) {
      fallbackEvents = fallbackEvents.filter((e: any) => !fallbackDeletedEventIds.has(e.id))
    }

    const fallbackDeletedPeriodIds = new Set(cachedDeletedPeriodIds || [])
    const fallbackPeriodMap = new Map<string, any>()
    if (Array.isArray(cachedPeriods)) {
      for (const p of cachedPeriods) {
        if (p?.id && !fallbackDeletedPeriodIds.has(p.id)) {
          fallbackPeriodMap.set(p.id, p)
        }
      }
    } else {
      for (const p of AVAILABLE_PERIODS) {
        if (!fallbackDeletedPeriodIds.has(p.id)) {
          fallbackPeriodMap.set(p.id, p)
        }
      }
    }
    const safeFallbackPeriods = sortPeriodsChronologically(Array.from(fallbackPeriodMap.values()))

    const reconciledFallback = reconcileAccountsAndTombstones({
      rawAccounts: cachedAccounts,
      defaultAccounts: INITIAL_ISSUED_ACCOUNTS,
      rawDeletedAccountIds: cachedDeletedAccountIds || [],
      rawDeletedMemberCodes: cachedDeletedMemberCodes || [],
    })
    const fallbackAccounts = reconciledFallback.accounts
    const fallbackDeletedAccountIds = new Set(reconciledFallback.deletedAccountIds)

    const fallbackDelMemberSet = new Set(cachedDeletedMemberCodes || [])
    let fallbackMembers = cachedMembers || INITIAL_MEMBERS
    if (Array.isArray(fallbackMembers)) {
      fallbackMembers = fallbackMembers.filter(
        (m: any) => m?.member_code && !fallbackDelMemberSet.has(m.member_code)
      )
      const existingCodes = new Set(fallbackMembers.map((m: any) => m.member_code))
      const missingInitial = INITIAL_MEMBERS.filter(
        (m) => !existingCodes.has(m.member_code) && !fallbackDelMemberSet.has(m.member_code)
      )
      if (missingInitial.length > 0) {
        fallbackMembers = [...fallbackMembers, ...missingInitial]
      }
    }

    const fallbackDelActivitySet = new Set(cachedDeletedActivityIds || [])
    let fallbackActivities = cachedActivities !== null ? cachedActivities : INITIAL_ACTIVITIES
    if (Array.isArray(fallbackActivities) && fallbackDelActivitySet.size > 0) {
      fallbackActivities = fallbackActivities.filter((a: any) => a?.id && !fallbackDelActivitySet.has(a.id))
    }

    const fallbackViewerAuth = resolveVerifiedSyncActor({
      headers: request.headers,
      issuedAccounts: fallbackAccounts,
      members: fallbackMembers,
      deletedAccountIds: Array.from(fallbackDeletedAccountIds),
      deletedMemberCodes: Array.from(fallbackDelMemberSet),
    })
    const fallbackViewerIsBCN = Boolean(fallbackViewerAuth.authenticated && fallbackViewerAuth.isBCN)
    const fallbackCanViewMedia = Boolean(
      fallbackViewerAuth.authenticated && (fallbackViewerAuth.isBCN || fallbackViewerAuth.isCoreTruyenThong)
    )
    const fbDelMediaSet = new Set(cachedDeletedMediaPlanIds || [])
    const fbMediaPlans = Array.isArray(cachedMediaPlans)
      ? cachedMediaPlans.filter((mp: any) => mp?.id && !fbDelMediaSet.has(mp.id))
      : []

    return NextResponse.json(
      {
        success: true,
        events: fallbackEvents,
        activeEventId: cachedActiveEventId || '',
        proposals: cachedProposals,
        members: fallbackMembers,
        disputes: cachedDisputes,
        periods: safeFallbackPeriods,
        activePeriodId: cachedActivePeriodId || (safeFallbackPeriods[0]?.id || 'month-2026-11'),
        customPeriodScores: cachedPeriodScores,
        customRules: cachedCustomRules || [],
        deletedProposalIds: cachedDeletedProposalIds || [],
        deletedEventIds: cachedDeletedEventIds || [],
        deletedPeriodIds: cachedDeletedPeriodIds || [],
        accounts: sanitizeAccountsForViewer(fallbackAccounts, fallbackViewerIsBCN),
        deletedAccountIds: Array.from(fallbackDeletedAccountIds),
        deletedMemberCodes: Array.from(fallbackDelMemberSet),
        activities: fallbackActivities,
        deletedActivityIds: Array.from(fallbackDelActivitySet),
        schedulePendingRequests: cachedSchedulePendingRequests || [],
        surveyEvents: fallbackSurveyEvents,
        surveyFeedbacks: cachedSurveyFeedbacks || [],
        deletedSurveyEventIds: Array.from(fallbackDeletedSurveyEventIds),
        surveyCustomQuestions: cachedSurveyCustomQuestions || {},
        bcnSurveyNotes: cachedBcnSurveyNotes || {},
        mediaPlans: fallbackCanViewMedia ? fbMediaPlans : [],
        deletedMediaPlanIds: fallbackCanViewMedia ? Array.from(fbDelMediaSet) : [],
        mediaNotifications: fallbackCanViewMedia ? (cachedMediaNotifications || []) : [],
        source: 'cache_memory',
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Sync error'
    const errorFallbackDeletedEventIds = new Set(cachedDeletedEventIds || [])
    let errorFallbackEvents = cachedEvents || []
    if (errorFallbackDeletedEventIds.size > 0 && Array.isArray(errorFallbackEvents)) {
      errorFallbackEvents = errorFallbackEvents.filter((e: any) => !errorFallbackDeletedEventIds.has(e.id))
    }

    const errorDelMemberSet = new Set(cachedDeletedMemberCodes || [])
    let errorFallbackMembers = cachedMembers || INITIAL_MEMBERS
    if (Array.isArray(errorFallbackMembers)) {
      errorFallbackMembers = errorFallbackMembers.filter(
        (m: any) => m?.member_code && !errorDelMemberSet.has(m.member_code)
      )
      const existingCodes = new Set(errorFallbackMembers.map((m: any) => m.member_code))
      const missingInitial = INITIAL_MEMBERS.filter(
        (m) => !existingCodes.has(m.member_code) && !errorDelMemberSet.has(m.member_code)
      )
      if (missingInitial.length > 0) {
        errorFallbackMembers = [...errorFallbackMembers, ...missingInitial]
      }
    }

    const reconciledErr = reconcileAccountsAndTombstones({
      rawAccounts: cachedAccounts,
      defaultAccounts: INITIAL_ISSUED_ACCOUNTS,
      rawDeletedAccountIds: cachedDeletedAccountIds || [],
      rawDeletedMemberCodes: cachedDeletedMemberCodes || [],
    })
    const errorFallbackAccounts = reconciledErr.accounts
    const errorDelAccSet = new Set(reconciledErr.deletedAccountIds)

    const errViewerAuth = resolveVerifiedSyncActor({
      headers: request.headers,
      issuedAccounts: errorFallbackAccounts,
      members: errorFallbackMembers,
      deletedAccountIds: Array.from(errorDelAccSet),
      deletedMemberCodes: Array.from(errorDelMemberSet),
    })
    const errViewerIsBCN = Boolean(errViewerAuth.authenticated && errViewerAuth.isBCN)
    const errCanViewMedia = Boolean(
      errViewerAuth.authenticated && (errViewerAuth.isBCN || errViewerAuth.isCoreTruyenThong)
    )

    return NextResponse.json(
      {
        success: true,
        events: errorFallbackEvents,
        proposals: cachedProposals,
        members: errorFallbackMembers,
        disputes: cachedDisputes,
        periods: cachedPeriods || AVAILABLE_PERIODS,
        activePeriodId: cachedActivePeriodId || 'month-2026-11',
        customPeriodScores: cachedPeriodScores,
        deletedProposalIds: cachedDeletedProposalIds || [],
        deletedEventIds: cachedDeletedEventIds || [],
        deletedPeriodIds: cachedDeletedPeriodIds || [],
        deletedMemberCodes: Array.from(errorDelMemberSet),
        accounts: sanitizeAccountsForViewer(errorFallbackAccounts, errViewerIsBCN),
        deletedAccountIds: Array.from(errorDelAccSet),
        activities: cachedActivities !== null ? cachedActivities : INITIAL_ACTIVITIES,
        deletedActivityIds: cachedDeletedActivityIds || [],
        surveyEvents: cachedSurveyEvents,
        surveyFeedbacks: cachedSurveyFeedbacks || [],
        deletedSurveyEventIds: cachedDeletedSurveyEventIds || [],
        surveyCustomQuestions: cachedSurveyCustomQuestions || {},
        bcnSurveyNotes: cachedBcnSurveyNotes || {},
        mediaPlans: errCanViewMedia ? (cachedMediaPlans || []) : [],
        deletedMediaPlanIds: errCanViewMedia ? (cachedDeletedMediaPlanIds || []) : [],
        mediaNotifications: errCanViewMedia ? (cachedMediaNotifications || []) : [],
        error: msg,
        source: 'fallback',
      },
      { headers: NO_STORE_HEADERS }
    )
  }
}

// POST /api/db/sync — Ghi nhận sự kiện hoặc điểm danh mới lên Supabase để PC và ĐT cùng thấy
export async function POST(request: Request) {
  try {
    const serverNowMs = Date.now()
    const serverFormattedTime = formatVietnamDateTime(new Date(serverNowMs))
    const serverTimeOnly = formatVietnamTime(new Date(serverNowMs))
    const clientSenderId = request.headers.get('x-issac-client-id')?.trim() || undefined
    const body = await request.json()
    const {
      action,
      event,
      events,
      eventId,
      memberCode,
      status,
      note,
      proposals,
      proposal,
      proposalId,
      updatedData,
      expectedPrevStatus,
      expectedUpdatedAt,
      disputeId,
      hrNote,
      approved,
      verdict,
      deletedProposalIds,
      deletedEventIds,
      deletedPeriodIds,
      periodId,
      activeEventId,
      members,
      disputes,
      periods,
      activePeriodId,
      customPeriodScores,
      customRules,
      accounts,
      account,
      deletedAccountIds,
      accountId,
      unblockAccountIdentities,
      deletedMemberCodes,
      member,
      activities,
      deletedActivityIds,
      activityId,
      schedulePendingRequests,
      surveyEvent,
      surveyEvents,
      surveyFeedback,
      surveyFeedbacks,
      deletedSurveyEventIds,
      surveyEventId,
      surveyEventName,
      previousEventName,
      surveyCustomQuestions,
      bcnSurveyNotes,
      mediaPlan,
      mediaPlanId,
      bcnFeedback,
      notificationIds,
    } = body
    const supabase = createAdminClient()

    // Luôn hydrate các bảng định danh, phân quyền, chu kỳ và khóa dữ liệu liên quan để kiểm tra quyền + CAS an toàn
    const neededKeysSet = new Set<string>([
      'issac_issued_accounts_cloud',
      'issac_deleted_account_ids',
      'issac_members_cloud',
      'issac_deleted_member_codes_v2',
      'issac_periods_cloud',
      'issac_active_period_id',
      'issac_deleted_period_ids',
    ])
    if (deletedProposalIds !== undefined || action === 'delete_proposal') neededKeysSet.add('issac_deleted_proposal_ids')
    if (deletedEventIds !== undefined || action === 'delete_event') neededKeysSet.add('issac_deleted_event_ids')
    if (
      events !== undefined ||
      event !== undefined ||
      Boolean(activeEventId) ||
      ['delete_event', 'create_event', 'update_event', 'update_event_attendees', 'register', 'unregister', 'checkin', 'finalize'].includes(
        String(action || '')
      )
    ) {
      neededKeysSet.add('issac_events_cloud')
      neededKeysSet.add('issac_deleted_event_ids')
    }
    if (
      proposals !== undefined ||
      proposal !== undefined ||
      ['create_proposal', 'update_proposal', 'approve_proposal', 'reject_proposal', 'delete_proposal', 'resolve_dispute'].includes(
        String(action || '')
      )
    ) {
      neededKeysSet.add('issac_proposals_cloud')
      neededKeysSet.add('issac_deleted_proposal_ids')
      neededKeysSet.add('issac_custom_period_scores')
    }
    if (disputes !== undefined || action === 'create_dispute' || action === 'review_dispute' || action === 'resolve_dispute') {
      neededKeysSet.add('issac_disputes_cloud')
    }
    if (customPeriodScores !== undefined || action === 'delete_period' || action === 'reset_period_scores') {
      neededKeysSet.add('issac_custom_period_scores')
      neededKeysSet.add('issac_proposals_cloud')
    }
    if (deletedActivityIds !== undefined || action === 'delete_activity' || activities !== undefined) {
      neededKeysSet.add('issac_deleted_activity_ids')
      neededKeysSet.add('issac_activities_cloud')
    }
    if (
      deletedSurveyEventIds !== undefined ||
      action === 'delete_survey_event' ||
      action === 'update_survey_event' ||
      action === 'save_survey_event' ||
      surveyEvent !== undefined ||
      surveyEvents !== undefined ||
      surveyFeedbacks !== undefined ||
      surveyFeedback !== undefined
    ) {
      neededKeysSet.add('issac_deleted_survey_event_ids')
      neededKeysSet.add('issac_survey_events_cloud')
      neededKeysSet.add('issac_survey_feedbacks_cloud')
    }
    if (surveyCustomQuestions !== undefined || previousEventName !== undefined) {
      neededKeysSet.add('issac_survey_custom_questions_cloud')
    }
    if (bcnSurveyNotes !== undefined) neededKeysSet.add('issac_bcn_survey_notes_cloud')
    if (
      [
        'submit_media_plan',
        'update_media_plan',
        'delete_media_plan',
        'approve_media_plan',
        'request_media_revision',
        'unapprove_media_plan',
        'mark_media_notification_read',
      ].includes(String(action || ''))
    ) {
      neededKeysSet.add('issac_media_plans_cloud')
      neededKeysSet.add('issac_deleted_media_plan_ids')
      neededKeysSet.add('issac_media_notifications_cloud')
    }

    const batchVersions: Record<string, SettingRowVersion> =
      (await loadSettingsBatchWithVersions(supabase, Array.from(neededKeysSet), RAW_TEXT_SETTING_KEYS)) || {}

    const syncFromBatch = <T,>(key: string): T | null | undefined => {
      if (!(key in batchVersions)) return undefined
      return batchVersions[key].parsedValue as T | null
    }

    if (syncFromBatch('issac_events_cloud') !== undefined) cachedEvents = syncFromBatch('issac_events_cloud') ?? null
    if (syncFromBatch('issac_proposals_cloud') !== undefined) cachedProposals = syncFromBatch('issac_proposals_cloud') ?? null
    if (syncFromBatch('issac_members_cloud') !== undefined) cachedMembers = syncFromBatch('issac_members_cloud') ?? null
    if (syncFromBatch('issac_disputes_cloud') !== undefined) cachedDisputes = syncFromBatch('issac_disputes_cloud') ?? null
    if (syncFromBatch('issac_periods_cloud') !== undefined) cachedPeriods = syncFromBatch('issac_periods_cloud') ?? null
    if (syncFromBatch('issac_active_period_id') !== undefined) cachedActivePeriodId = syncFromBatch<string>('issac_active_period_id') ?? null
    if (syncFromBatch('issac_custom_period_scores') !== undefined) cachedPeriodScores = syncFromBatch('issac_custom_period_scores') ?? null
    if (syncFromBatch('issac_deleted_proposal_ids') !== undefined) cachedDeletedProposalIds = syncFromBatch('issac_deleted_proposal_ids') ?? null
    if (syncFromBatch('issac_deleted_event_ids') !== undefined) cachedDeletedEventIds = syncFromBatch('issac_deleted_event_ids') ?? null
    if (syncFromBatch('issac_deleted_period_ids') !== undefined) cachedDeletedPeriodIds = syncFromBatch('issac_deleted_period_ids') ?? null
    if (syncFromBatch('issac_issued_accounts_cloud') !== undefined) cachedAccounts = syncFromBatch('issac_issued_accounts_cloud') ?? null
    if (syncFromBatch('issac_deleted_account_ids') !== undefined) cachedDeletedAccountIds = syncFromBatch('issac_deleted_account_ids') ?? null
    if (syncFromBatch('issac_deleted_member_codes_v2') !== undefined) cachedDeletedMemberCodes = syncFromBatch('issac_deleted_member_codes_v2') ?? null
    if (syncFromBatch('issac_activities_cloud') !== undefined) cachedActivities = syncFromBatch('issac_activities_cloud') ?? null
    if (syncFromBatch('issac_deleted_activity_ids') !== undefined) cachedDeletedActivityIds = syncFromBatch('issac_deleted_activity_ids') ?? null
    if (syncFromBatch('issac_survey_events_cloud') !== undefined) cachedSurveyEvents = syncFromBatch('issac_survey_events_cloud') ?? null
    if (syncFromBatch('issac_survey_feedbacks_cloud') !== undefined) cachedSurveyFeedbacks = syncFromBatch('issac_survey_feedbacks_cloud') ?? null
    if (syncFromBatch('issac_deleted_survey_event_ids') !== undefined) cachedDeletedSurveyEventIds = syncFromBatch('issac_deleted_survey_event_ids') ?? null
    if (syncFromBatch('issac_survey_custom_questions_cloud') !== undefined) cachedSurveyCustomQuestions = syncFromBatch('issac_survey_custom_questions_cloud') ?? null
    if (syncFromBatch('issac_bcn_survey_notes_cloud') !== undefined) cachedBcnSurveyNotes = syncFromBatch('issac_bcn_survey_notes_cloud') ?? null
    if (syncFromBatch('issac_media_plans_cloud') !== undefined) cachedMediaPlans = syncFromBatch('issac_media_plans_cloud') ?? null
    if (syncFromBatch('issac_deleted_media_plan_ids') !== undefined) cachedDeletedMediaPlanIds = syncFromBatch('issac_deleted_media_plan_ids') ?? null
    if (syncFromBatch('issac_media_notifications_cloud') !== undefined) cachedMediaNotifications = syncFromBatch('issac_media_notifications_cloud') ?? null

    // Xác thực danh tính & kiểm tra phân quyền RBAC trên máy chủ trước mọi thao tác ghi DB
    const verifiedActor = resolveVerifiedSyncActor({
      headers: request.headers,
      issuedAccounts: cachedAccounts,
      members: cachedMembers,
      deletedAccountIds: cachedDeletedAccountIds,
      deletedMemberCodes: cachedDeletedMemberCodes,
    })
    const permCheck = checkSyncActionPermission({
      action,
      body,
      verified: verifiedActor,
    })
    if (!permCheck.allowed) {
      return NextResponse.json(
        {
          success: false,
          rejected: true,
          cloudSynced: false,
          error: permCheck.error,
          message: permCheck.error,
          serverTimestamp: serverNowMs,
        },
        { status: permCheck.status || 403, headers: NO_STORE_HEADERS }
      )
    }

    const effectiveServerPeriods = mergePeriodsWithTombstones(
      Array.isArray(cachedPeriods) && cachedPeriods.length > 0 ? cachedPeriods : AVAILABLE_PERIODS,
      undefined,
      new Set(cachedDeletedPeriodIds || [])
    )
    const resolveEffectiveActivePeriodId = (): string =>
      cachedActivePeriodId ||
      effectiveServerPeriods.find((p: any) => p.scope === 'month' && p.isCurrent)?.id ||
      effectiveServerPeriods.find((p: any) => p.scope === 'month' && p.status !== 'locked')?.id ||
      effectiveServerPeriods[0]?.id ||
      'month-2026-11'

    const findLockedPeriod = (pid?: string | null) => {
      const targetId = pid || resolveEffectiveActivePeriodId()
      const pObj = effectiveServerPeriods.find((p: any) => p.id === targetId)
      return pObj?.status === 'locked' ? pObj : null
    }

    const isLightAction = new Set([
      'create_proposal',
      'update_proposal',
      'approve_proposal',
      'reject_proposal',
      'delete_proposal',
      'create_dispute',
      'review_dispute',
      'resolve_dispute',
      'submit_media_plan',
      'update_media_plan',
      'delete_media_plan',
      'approve_media_plan',
      'request_media_revision',
      'unapprove_media_plan',
      'mark_media_notification_read',
    ]).has(String(action || ''))

    const wasLoaded = (key: string) => key in batchVersions

    const buildConflictResponse = (conflict: CasConflictInfo) => {
      const apId = resolveEffectiveActivePeriodId()
      const latestDelMemSet = new Set(cachedDeletedMemberCodes || [])
      const baseMembers =
        cachedMembers && cachedMembers.length > 0 ? cachedMembers : INITIAL_MEMBERS
      const visibleMembers = baseMembers.filter((m: any) => !latestDelMemSet.has(m?.member_code))
      const reconciled = reconcileCloudMembersFromProposals(
        visibleMembers,
        cachedProposals,
        apId
      )
      return NextResponse.json(
        {
          success: false,
          rejected: true,
          conflict: true,
          cloudSynced: false,
          error: conflict.error,
          message: conflict.error,
          ...(wasLoaded('issac_proposals_cloud') ? { proposals: cachedProposals } : {}),
          ...(wasLoaded('issac_disputes_cloud') ? { disputes: cachedDisputes } : {}),
          periods: effectiveServerPeriods,
          activePeriodId: apId,
          ...(wasLoaded('issac_custom_period_scores') ? { customPeriodScores: cachedPeriodScores } : {}),
          members: isLightAction ? compactMembersForNarrowPost(reconciled) : reconciled,
          ...(wasLoaded('issac_events_cloud')
            ? { events: cachedEvents || [] }
            : {}),
          ...(wasLoaded('issac_deleted_proposal_ids')
            ? { deletedProposalIds: cachedDeletedProposalIds || [] }
            : {}),
          ...(wasLoaded('issac_media_plans_cloud')
            ? { mediaPlans: cachedMediaPlans || [] }
            : {}),
          ...(wasLoaded('issac_media_notifications_cloud')
            ? { mediaNotifications: cachedMediaNotifications || [] }
            : {}),
          serverTimestamp: serverNowMs,
        },
        { status: conflict.status || 409, headers: NO_STORE_HEADERS }
      )
    }

    let attemptedSaves = 0
    let succeededSaves = 0
    const failedKeys: string[] = []
    let dbErrorMsg: string | null = null

    const saveSettingWithMergeCAS = async <T,>(params: {
      key: string
      description: string
      isRawText?: boolean
      transform: (currentValue: T | null) => {
        skip?: boolean
        conflict?: CasConflictInfo
        nextValue?: T
      }
    }): Promise<{ ok: boolean; value?: T; conflict?: CasConflictInfo }> => {
      attemptedSaves += 1
      const { key, description, isRawText = false, transform } = params
      const res = await updateSettingWithCAS<T>({
        supabase,
        key,
        description,
        isRawText,
        initialRow: batchVersions[key] as SettingRowVersion<T> | undefined,
        transform,
      })

      if (res.conflict) {
        attemptedSaves = Math.max(0, attemptedSaves - 1)
        return { ok: false, conflict: res.conflict }
      }

      if (!res.ok) {
        dbErrorMsg = res.error || 'Database CAS error'
        failedKeys.push(key)
        console.warn(`Supabase CAS ${key} notice:`, dbErrorMsg)
        return { ok: false }
      }

      if (res.skipped) {
        attemptedSaves = Math.max(0, attemptedSaves - 1)
        return { ok: true, value: res.value }
      }

      succeededSaves += 1
      batchVersions[key] = {
        key,
        exists: true,
        rawValue: isRawText ? String(res.value ?? '') : JSON.stringify(res.value),
        parsedValue: res.value,
        updatedAt: res.updatedAt || null,
      }
      return { ok: true, value: res.value }
    }

    const saveSetting = async (key: string, rawValue: string, description: string) => {
      const isRawText = RAW_TEXT_SETTING_KEYS.has(key)
      let parsedForCas: any = rawValue
      if (!isRawText && rawValue) {
        try {
          parsedForCas = JSON.parse(rawValue)
        } catch {
          parsedForCas = rawValue
        }
      }
      const res = await saveSettingWithMergeCAS({
        key,
        description,
        isRawText,
        transform: () => ({ nextValue: parsedForCas }),
      })
      if (!res.ok && !res.conflict && !dbErrorMsg) {
        dbErrorMsg = 'Database save error'
      }
    }

    // 0. Quản lý danh sách ID bản ghi đã xóa (Tombstones CAS — kiểm tra khóa sổ chu kỳ trước khi xóa)
    if (deletedProposalIds !== undefined || (action === 'delete_proposal' && proposalId)) {
      if (action === 'delete_proposal' && proposalId) {
        const targetToDelete = (cachedProposals || []).find((p: any) => p?.id === proposalId)
        const lockedP = targetToDelete ? findLockedPeriod(targetToDelete.periodId) : null
        if (lockedP) {
          return buildConflictResponse({
            status: 409,
            error: `Chu kỳ "${lockedP.name}" đã được Ban Chủ nhiệm KHÓA SỔ. Không thể xóa bản ghi điểm!`,
          })
        }
      }

      const incomingDel = Array.isArray(deletedProposalIds) ? deletedProposalIds : []
      if (action === 'delete_proposal' && proposalId && !incomingDel.includes(proposalId)) {
        incomingDel.push(proposalId)
      }

      const casDelRes = await saveSettingWithMergeCAS<string[]>({
        key: 'issac_deleted_proposal_ids',
        description: 'Cloud synchronized deleted proposal IDs for iSSAC Web',
        transform: (serverDelIds) => {
          const combinedDelSet = new Set([
            ...(Array.isArray(serverDelIds) ? serverDelIds : []),
            ...incomingDel,
          ])
          return { nextValue: Array.from(combinedDelSet) }
        },
      })
      if (casDelRes.conflict) return buildConflictResponse(casDelRes.conflict)
      if (casDelRes.ok && Array.isArray(casDelRes.value)) {
        cachedDeletedProposalIds = casDelRes.value
      } else {
        cachedDeletedProposalIds = Array.from(
          new Set([...(cachedDeletedProposalIds || []), ...incomingDel])
        )
      }
    }

    // 0.1 Quản lý danh sách ID sự kiện đã xóa (Tombstones để chống hồi sinh khi sync từ máy khác)
    if (deletedEventIds !== undefined || (action === 'delete_event' && eventId)) {
      if (cachedDeletedEventIds === null) {
        cachedDeletedEventIds = await loadSettingJson<string[]>(supabase, 'issac_deleted_event_ids')
      }
      const incomingDelEvt = Array.isArray(deletedEventIds) ? deletedEventIds : []
      if (action === 'delete_event' && eventId && !incomingDelEvt.includes(eventId)) {
        incomingDelEvt.push(eventId)
      }
      const combinedDelEvtSet = new Set([
        ...(cachedDeletedEventIds || []),
        ...incomingDelEvt,
      ])
      cachedDeletedEventIds = Array.from(combinedDelEvtSet)

      await saveSetting(
        'issac_deleted_event_ids',
        JSON.stringify(cachedDeletedEventIds),
        'Cloud synchronized deleted event IDs for iSSAC Web'
      )
    }

    // 0.2 Quản lý danh sách ID chu kỳ thi đua đã xóa (Tombstones để chống hồi sinh chu kỳ đã xóa)
    if (deletedPeriodIds !== undefined || (action === 'delete_period' && periodId)) {
      if (cachedDeletedPeriodIds === null) {
        cachedDeletedPeriodIds = await loadSettingJson<string[]>(supabase, 'issac_deleted_period_ids')
      }
      if (action === 'delete_period' && periodId) {
        const set = new Set([...(cachedDeletedPeriodIds || []), periodId])
        cachedDeletedPeriodIds = Array.from(set)
      } else if (Array.isArray(deletedPeriodIds)) {
        cachedDeletedPeriodIds = Array.from(new Set(deletedPeriodIds))
      }
    }

    // Nếu có danh sách periods được gửi lên (kể cả tạo mới hay cập nhật):
    // Mọi chu kỳ có trong periods đều PHẢI ĐƯỢC GỠ KHỎI cachedDeletedPeriodIds!
    if (periods !== undefined && Array.isArray(periods)) {
      if (cachedDeletedPeriodIds === null) {
        cachedDeletedPeriodIds = await loadSettingJson<string[]>(supabase, 'issac_deleted_period_ids')
      }
      const activePeriodIds = new Set(periods.map((p: any) => p?.id).filter(Boolean))
      if (cachedDeletedPeriodIds && cachedDeletedPeriodIds.length > 0) {
        cachedDeletedPeriodIds = cachedDeletedPeriodIds.filter((id) => !activePeriodIds.has(id))
      }
    }

    if (deletedPeriodIds !== undefined || (action === 'delete_period' && periodId) || (periods !== undefined && Array.isArray(periods))) {
      await saveSetting(
        'issac_deleted_period_ids',
        JSON.stringify(cachedDeletedPeriodIds || []),
        'Cloud synchronized deleted period IDs for iSSAC Web'
      )
    }

    // 0.3 Quản lý danh sách ID tài khoản đã xóa (Tombstones để đồng bộ nhất quán giữa Điện thoại và Máy tính)
    const isCreateOrUpdateAccount = action === 'create_account' || action === 'update_account'
    const targetAccountObj = account && typeof account === 'object' ? account : null
    const hasUnblockIdentities = Array.isArray(unblockAccountIdentities) && unblockAccountIdentities.length > 0
    if (
      deletedAccountIds !== undefined ||
      (action === 'delete_account' && accountId) ||
      hasUnblockIdentities ||
      (isCreateOrUpdateAccount && (targetAccountObj || (Array.isArray(accounts) && accounts.length > 0)))
    ) {
      if (cachedDeletedAccountIds === null) {
        cachedDeletedAccountIds = await loadSettingJson<string[]>(supabase, 'issac_deleted_account_ids')
      }
      if (cachedAccounts === null) {
        cachedAccounts = await loadSettingJson<any[]>(supabase, 'issac_issued_accounts_cloud')
      }
      // Tránh re-poison tombstone từ client snapshot cũ khi đang tạo/cập nhật tài khoản
      const incomingDelAcc = !isCreateOrUpdateAccount && Array.isArray(deletedAccountIds) ? [...deletedAccountIds] : []
      if (action === 'delete_account') {
        if (accountId && !incomingDelAcc.includes(accountId)) incomingDelAcc.push(accountId)
        if (body.studentId && !incomingDelAcc.includes(body.studentId)) incomingDelAcc.push(body.studentId)
        if (body.memberCode && !incomingDelAcc.includes(body.memberCode)) incomingDelAcc.push(body.memberCode)
        if (body.email && !incomingDelAcc.includes(body.email)) incomingDelAcc.push(body.email)
      }

      // Tự động mở rộng bí danh legacy cho Trần Đức Thắng chỉ khi xóa bản ghi 'acc-thang'
      if (action === 'delete_account') {
        for (const item of [...incomingDelAcc]) {
          const clean = String(item).toLowerCase().trim()
          if (clean === 'acc-thang' || clean === 'user-dept-head') {
            if (!incomingDelAcc.includes('acc-thang')) incomingDelAcc.push('acc-thang')
            if (!incomingDelAcc.includes('24310088')) incomingDelAcc.push('24310088')
            if (!incomingDelAcc.includes('tdthang@vnuis.edu.vn')) incomingDelAcc.push('tdthang@vnuis.edu.vn')
            if (!incomingDelAcc.includes('user-dept-head')) incomingDelAcc.push('user-dept-head')
          }
        }
      }

      const combinedDelAccSet = new Set([
        ...(cachedDeletedAccountIds || []),
        ...incomingDelAcc,
      ])

      // Khi BCN cấp lại/cập nhật tài khoản mới (hoặc đồng bộ danh sách tài khoản đang hoạt động):
      // gỡ studentId/email/fullName của những tài khoản đang hoạt động khỏi tombstone (giữ nguyên ID acc-... cũ đã xóa)
      const autoUnblock: string[] = hasUnblockIdentities ? [...unblockAccountIdentities] : []
      const pushAccountIdentitiesToUnblock = (accObj: any) => {
        if (!accObj || typeof accObj !== 'object') return
        if (accObj.id) autoUnblock.push(String(accObj.id))
        if (accObj.email) autoUnblock.push(String(accObj.email))
        if (accObj.studentId && String(accObj.studentId).toUpperCase() !== 'STAFF-001') {
          autoUnblock.push(String(accObj.studentId))
        }
        if (accObj.fullName) autoUnblock.push(String(accObj.fullName))
      }
      if (isCreateOrUpdateAccount) {
        if (targetAccountObj) pushAccountIdentitiesToUnblock(targetAccountObj)
        if (Array.isArray(accounts)) {
          for (const accItem of accounts) {
            pushAccountIdentitiesToUnblock(accItem)
          }
        }
      }

      if (autoUnblock.length > 0) {
        const unblockLower = new Set(
          autoUnblock
            .map((v: any) => String(v || '').toLowerCase().trim())
            .filter(Boolean)
        )
        for (const existingDel of Array.from(combinedDelAccSet)) {
          if (unblockLower.has(String(existingDel).toLowerCase().trim())) {
            combinedDelAccSet.delete(existingDel)
          }
        }
      }

      const candidateAccountsForHeal = [
        ...(isCreateOrUpdateAccount && targetAccountObj ? [targetAccountObj] : []),
        ...(isCreateOrUpdateAccount && Array.isArray(accounts) ? accounts : []),
        ...(Array.isArray(cachedAccounts) ? cachedAccounts : INITIAL_ISSUED_ACCOUNTS),
      ]
      const activeAccountsForHeal = candidateAccountsForHeal.filter(
        (a: any) => a && !isAccountDeletedBySet(a, combinedDelAccSet)
      )

      cachedDeletedAccountIds = healDeletedAccountIds({
        rawDeletedIds: combinedDelAccSet,
        activeAccounts: activeAccountsForHeal,
        deletedMemberCodes: cachedDeletedMemberCodes || [],
      })

      const healedDelSet = new Set(cachedDeletedAccountIds.map((v) => normalizeAccountIdentity(v)))
      if (Array.isArray(cachedAccounts)) {
        const prevLen = cachedAccounts.length
        cachedAccounts = cachedAccounts.filter((a: any) => !isAccountDeletedBySet(a, healedDelSet))
        if (action === 'delete_account' && cachedAccounts.length !== prevLen) {
          await saveSetting(
            'issac_issued_accounts_cloud',
            JSON.stringify(cachedAccounts),
            'Cloud synchronized issued accounts for iSSAC Web'
          )
        }
      }

      await saveSetting(
        'issac_deleted_account_ids',
        JSON.stringify(cachedDeletedAccountIds),
        'Cloud synchronized deleted account IDs for iSSAC Web'
      )
    }

    // 0.4 Quản lý danh sách Member Code đã xóa (Tombstones tách biệt hoàn toàn với tài khoản)
    if (deletedMemberCodes !== undefined || (action === 'delete_member' && memberCode) || (action === 'add_member' && member?.member_code)) {
      if (cachedDeletedMemberCodes === null) {
        cachedDeletedMemberCodes = await loadSettingJson<string[]>(supabase, 'issac_deleted_member_codes_v2')
      }
      const incomingDel = Array.isArray(deletedMemberCodes) ? [...deletedMemberCodes] : []
      if (action === 'delete_member' && memberCode && !incomingDel.includes(memberCode)) {
        incomingDel.push(memberCode)
      }
      const combinedDelSet = new Set([
        ...(cachedDeletedMemberCodes || []),
        ...incomingDel,
      ])
      if (action === 'add_member' && member?.member_code) {
        combinedDelSet.delete(member.member_code)
      }
      cachedDeletedMemberCodes = Array.from(combinedDelSet)

      await saveSetting(
        'issac_deleted_member_codes_v2',
        JSON.stringify(cachedDeletedMemberCodes),
        'Cloud synchronized deleted member codes (v2) for iSSAC Web'
      )
    }

    const EVENT_ACTIONS = new Set([
      'delete_event',
      'create_event',
      'update_event',
      'update_event_attendees',
      'register',
      'unregister',
      'checkin',
      'finalize',
    ])
    const shouldUpdateEvents = events !== undefined || (action !== undefined && EVENT_ACTIONS.has(action))

    if (shouldUpdateEvents) {
      const casEventsRes = await saveSettingWithMergeCAS<any[]>({
        key: 'issac_events_cloud',
        description: 'Cloud synchronized events for iSSAC Web across mobile and desktop',
        transform: (serverEvents) => {
          let updatedEvents = Array.isArray(serverEvents) ? serverEvents : []
          const delSet = new Set(cachedDeletedEventIds || [])

          if (action === 'delete_event' && eventId) {
            updatedEvents = updatedEvents.filter((e: any) => e.id !== eventId)
          } else if (action === 'create_event' && event) {
            const stampedEvt = { ...event, updatedAt: serverNowMs }
            updatedEvents = [stampedEvt, ...updatedEvents.filter((e: any) => e.id !== event.id)]
          } else if (action === 'update_event' && eventId && (event || body.event)) {
            const evUpdates = event || body.event
            const hasEvt = updatedEvents.some((evt: any) => evt.id === eventId)
            if (!hasEvt && Array.isArray(events)) {
              const fallbackEvt = events.find((e: any) => e.id === eventId)
              if (fallbackEvt) updatedEvents = [fallbackEvt, ...updatedEvents]
            }
            updatedEvents = updatedEvents.map((evt: any) => {
              if (evt.id === eventId) {
                return {
                  ...evt,
                  ...evUpdates,
                  records: {
                    ...(evt.records || {}),
                    ...(evUpdates.records || {}),
                  },
                  registeredMemberCodes: Array.isArray(evUpdates.registeredMemberCodes)
                    ? evUpdates.registeredMemberCodes
                    : evt.registeredMemberCodes || [],
                  updatedAt: serverNowMs,
                }
              }
              return evt
            })
          } else if (action === 'update_event_attendees' && eventId && Array.isArray(body.registeredMemberCodes)) {
            const hasEvt = updatedEvents.some((evt: any) => evt.id === eventId)
            if (!hasEvt && Array.isArray(events)) {
              const fallbackEvt = events.find((e: any) => e.id === eventId)
              if (fallbackEvt) updatedEvents = [fallbackEvt, ...updatedEvents]
            }
            updatedEvents = updatedEvents.map((evt: any) => {
              if (evt.id === eventId) {
                return {
                  ...evt,
                  registeredMemberCodes: body.registeredMemberCodes,
                  updatedAt: serverNowMs,
                }
              }
              return evt
            })
          } else if (action === 'register' && eventId && memberCode) {
            const targetEvt = updatedEvents.find((evt: any) => evt.id === eventId)
            if (!targetEvt) {
              cachedEvents = updatedEvents
              return {
                conflict: {
                  status: 404,
                  error: 'Không tìm thấy sự kiện trong cơ sở dữ liệu.',
                },
              }
            }
            const regStatus = getEventRegistrationStatus(targetEvt, { checkCapacity: false })
            if (regStatus.closed) {
              cachedEvents = updatedEvents
              return {
                conflict: {
                  status: 409,
                  error: regStatus.message,
                },
              }
            }
            const cur = Array.isArray(targetEvt.registeredMemberCodes) ? targetEvt.registeredMemberCodes : []
            if (
              !cur.includes(memberCode) &&
              targetEvt.maxAttendees &&
              targetEvt.maxAttendees > 0 &&
              cur.length >= targetEvt.maxAttendees
            ) {
              cachedEvents = updatedEvents
              return {
                conflict: {
                  status: 409,
                  error: 'Sự kiện đã đạt số lượng đăng ký tối đa!',
                },
              }
            }
            updatedEvents = updatedEvents.map((evt: any) => {
              if (evt.id === eventId) {
                return {
                  ...evt,
                  registeredMemberCodes: cur.includes(memberCode) ? cur : [...cur, memberCode],
                  updatedAt: serverNowMs,
                }
              }
              return evt
            })
          } else if (action === 'unregister' && eventId && memberCode) {
            const targetEvt = updatedEvents.find((evt: any) => evt.id === eventId)
            if (!targetEvt) {
              cachedEvents = updatedEvents
              return {
                conflict: {
                  status: 404,
                  error: 'Không tìm thấy sự kiện trong cơ sở dữ liệu.',
                },
              }
            }
            const ticketStatus = getEventTicketAndCheckinStatus(targetEvt)
            if (ticketStatus.closed) {
              cachedEvents = updatedEvents
              return {
                conflict: {
                  status: 409,
                  error: `Không thể hủy đăng ký: ${ticketStatus.message}`,
                },
              }
            }
            updatedEvents = updatedEvents.map((evt: any) => {
              if (evt.id === eventId) {
                return {
                  ...evt,
                  registeredMemberCodes: (evt.registeredMemberCodes || []).filter((c: string) => c !== memberCode),
                  updatedAt: serverNowMs,
                }
              }
              return evt
            })
          } else if (action === 'checkin' && eventId && memberCode) {
            let existingEvt = updatedEvents.find((evt: any) => evt.id === eventId)
            if (!existingEvt && Array.isArray(events)) {
              const fallbackEvt = events.find((e: any) => e.id === eventId)
              if (fallbackEvt) {
                updatedEvents = [fallbackEvt, ...updatedEvents]
                existingEvt = fallbackEvt
              }
            }
            if (!existingEvt) {
              cachedEvents = updatedEvents
              return {
                conflict: {
                  status: 404,
                  error: 'Không tìm thấy sự kiện điểm danh trên hệ thống.',
                },
              }
            }
            if (existingEvt.isFinalized) {
              cachedEvents = updatedEvents
              return {
                conflict: {
                  status: 409,
                  error: `Sự kiện "${existingEvt.title || eventId}" đã kết thúc và chốt sổ điểm danh!`,
                },
              }
            }
            const isAdminManager =
              verifiedActor.authenticated &&
              ['bcn', 'hr'].includes(String(verifiedActor.actor?.role || ''))
            if (!isAdminManager && isEventPastDate(existingEvt)) {
              cachedEvents = updatedEvents
              return {
                conflict: {
                  status: 409,
                  error: `Sự kiện "${existingEvt.title || eventId}" (${existingEvt.date}) đã hết ngày tổ chức, cổng điểm danh tự động đã đóng!`,
                },
              }
            }
            updatedEvents = updatedEvents.map((evt: any) => {
              if (evt.id === eventId) {
                const prevRec = evt.records?.[memberCode]
                const resolvedStatus = status || 'present_on_time'
                const isPresentStatus = resolvedStatus === 'present_on_time' || resolvedStatus === 'late'
                return {
                  ...evt,
                  updatedAt: serverNowMs,
                  records: {
                    ...(evt.records || {}),
                    [memberCode]: {
                      ...(prevRec || {}),
                      memberCode,
                      status: resolvedStatus,
                      note: note !== undefined ? note : (prevRec?.note || ''),
                      checkinTime: isPresentStatus
                        ? (prevRec?.checkinTime || serverTimeOnly)
                        : undefined,
                    },
                  },
                }
              }
              return evt
            })
          } else if (action === 'finalize' && eventId) {
            updatedEvents = updatedEvents.map((evt: any) => {
              if (evt.id === eventId) {
                return {
                  ...evt,
                  isFinalized: true,
                  updatedAt: serverNowMs,
                  finalizedAt: serverFormattedTime,
                  finalizedBy: verifiedActor.actor?.name || body.finalizedBy || 'Ban Chủ nhiệm',
                }
              }
              return evt
            })
          } else if (events && Array.isArray(events)) {
            const evtMap = new Map<string, any>()
            for (const e of updatedEvents) {
              if (e?.id && !delSet.has(e.id)) evtMap.set(e.id, e)
            }
            for (const e of events) {
              if (e?.id && !delSet.has(e.id)) {
                const existing = evtMap.get(e.id)
                if (!existing) {
                  evtMap.set(e.id, e)
                } else {
                  const exTime = getTimestampMs(existing.updatedAt)
                  const inTime = getTimestampMs(e.updatedAt)
                  const incomingWins = inTime >= exTime
                  const newer = incomingWins ? e : existing
                  const older = incomingWins ? existing : e
                  evtMap.set(e.id, {
                    ...older,
                    ...newer,
                    isFinalized: Boolean(existing.isFinalized || e.isFinalized),
                    registeredMemberCodes: Array.isArray(newer.registeredMemberCodes)
                      ? newer.registeredMemberCodes
                      : older.registeredMemberCodes || [],
                    records: {
                      ...(older.records || {}),
                      ...(newer.records || {}),
                    },
                    updatedAt: Math.max(exTime, inTime) || newer.updatedAt,
                  })
                }
              }
            }
            updatedEvents = Array.from(evtMap.values())
          }

          if (delSet.size > 0) {
            updatedEvents = updatedEvents.filter((e: any) => !delSet.has(e.id))
          }
          return { nextValue: updatedEvents }
        },
      })

      if (casEventsRes.conflict) return buildConflictResponse(casEventsRes.conflict)
      if (casEventsRes.ok && Array.isArray(casEventsRes.value)) {
        cachedEvents = casEventsRes.value
      }
    }

    // 2. Đồng bộ & Hợp nhất Proposals 2 chiều qua Compare-And-Swap (CAS) + Server Timestamp
    const isProposalAction = [
      'create_proposal',
      'update_proposal',
      'approve_proposal',
      'reject_proposal',
      'delete_proposal',
    ].includes(String(action || ''))
    const touchedProposalPeriodIds = new Set<string>()
    let proposalsWereMutated = false

    if (proposals !== undefined || proposal !== undefined || isProposalAction) {
      if (isProposalAction && action !== 'delete_proposal') {
        const targetId = String(proposalId || proposal?.id || '')
        const existingTarget = (cachedProposals || []).find((p: any) => p?.id === targetId)
        const targetPid =
          proposal?.periodId ||
          updatedData?.periodId ||
          existingTarget?.periodId ||
          body.periodId ||
          resolveEffectiveActivePeriodId()
        const lockedPeriod = findLockedPeriod(targetPid)
        if (lockedPeriod) {
          return buildConflictResponse({
            status: 409,
            error: `Chu kỳ "${lockedPeriod.name}" đã được Ban Chủ nhiệm KHÓA SỔ. Không thể thao tác điểm trong chu kỳ này!`,
          })
        }
      }

      const casPropRes = await saveSettingWithMergeCAS<any[]>({
        key: 'issac_proposals_cloud',
        description: 'Cloud synchronized proposals for iSSAC Web',
        transform: (serverProps) => {
          const existingProps = Array.isArray(serverProps) ? serverProps : []
          const deletedSet = new Set(cachedDeletedProposalIds || [])
          const propMap = new Map<string, any>()
          for (const p of existingProps) {
            if (p?.id && !deletedSet.has(p.id) && p.status !== 'deleted') {
              propMap.set(p.id, p)
            }
          }

          const targetId = String(proposalId || proposal?.id || '')

          if (action === 'approve_proposal' || action === 'reject_proposal') {
            if (!targetId) {
              return { conflict: { status: 400, error: 'Thiếu mã đề xuất cần xử lý.' } }
            }
            if (deletedSet.has(targetId)) {
              return {
                conflict: { status: 409, error: 'Đề xuất này đã bị xóa trên thiết bị khác.' },
              }
            }
            let existing = propMap.get(targetId)
            if (!existing && proposal && typeof proposal === 'object' && proposal.id === targetId) {
              existing = proposal
            }
            if (!existing) {
              return {
                conflict: { status: 404, error: 'Không tìm thấy đề xuất trong cơ sở dữ liệu.' },
              }
            }

            const targetPid = existing.periodId || resolveEffectiveActivePeriodId()
            const lockedP = findLockedPeriod(targetPid)
            if (lockedP) {
              return {
                conflict: {
                  status: 409,
                  error: `Chu kỳ "${lockedP.name}" đã được Ban Chủ nhiệm KHÓA SỔ!`,
                },
              }
            }

            const desiredStatus = action === 'approve_proposal' ? 'approved' : 'rejected'
            if (expectedPrevStatus && existing.status !== expectedPrevStatus) {
              if (existing.status === desiredStatus) {
                touchedProposalPeriodIds.add(targetPid)
                return { nextValue: Array.from(propMap.values()) }
              }
              return {
                conflict: {
                  status: 409,
                  error: `Xung đột đồng thời: Đề xuất đã chuyển sang "${existing.status === 'approved' ? 'Đã duyệt' : 'Đã từ chối'}" bởi "${existing.reviewedBy || 'Ban Chủ nhiệm'}" trên thiết bị khác.`,
                },
              }
            }

            const nextEntry = {
              ...existing,
              status: desiredStatus,
              reviewedAt: serverFormattedTime,
              reviewedBy: verifiedActor.actor?.name || proposal?.reviewedBy || 'Ban Chủ nhiệm',
              updatedAt: serverNowMs,
              createdAt: existing.createdAt || serverFormattedTime,
            }
            propMap.set(targetId, nextEntry)
            touchedProposalPeriodIds.add(targetPid)
          } else if (action === 'update_proposal') {
            if (!targetId) {
              return { conflict: { status: 400, error: 'Thiếu mã đề xuất cần chỉnh sửa.' } }
            }
            if (deletedSet.has(targetId)) {
              return {
                conflict: { status: 409, error: 'Bản ghi đã bị xóa trên thiết bị khác.' },
              }
            }
            let existing = propMap.get(targetId)
            if (!existing && proposal && typeof proposal === 'object' && proposal.id === targetId) {
              existing = proposal
            }
            if (!existing) {
              return {
                conflict: { status: 404, error: 'Không tìm thấy bản ghi điểm cần chỉnh sửa.' },
              }
            }
            if (
              expectedUpdatedAt !== undefined &&
              Number(existing.updatedAt || 0) > Number(expectedUpdatedAt)
            ) {
              return {
                conflict: {
                  status: 409,
                  error: 'Xung đột cập nhật: Bản ghi điểm này vừa được chỉnh sửa trên thiết bị khác. Đã đồng bộ dữ liệu mới nhất!',
                },
              }
            }

            const patch =
              updatedData && typeof updatedData === 'object'
                ? updatedData
                : proposal && typeof proposal === 'object'
                  ? proposal
                  : {}
            const nextPid = patch.periodId || existing.periodId || resolveEffectiveActivePeriodId()
            const lockedOld = findLockedPeriod(existing.periodId)
            const lockedNew = findLockedPeriod(nextPid)
            if (lockedOld || lockedNew) {
              return {
                conflict: {
                  status: 409,
                  error: `Chu kỳ "${(lockedOld || lockedNew)?.name}" đã khóa sổ, không thể chỉnh sửa bản ghi điểm!`,
                },
              }
            }

            const mergedItem = {
              ...existing,
              ...patch,
              id: existing.id,
              updatedAt: serverNowMs,
              editedAt: serverFormattedTime,
              editedBy: verifiedActor.actor?.name || patch.editedBy || 'Ban Chủ nhiệm',
            }
            propMap.set(targetId, mergedItem)
            touchedProposalPeriodIds.add(existing.periodId || resolveEffectiveActivePeriodId())
            touchedProposalPeriodIds.add(nextPid)
          } else if (action === 'delete_proposal') {
            if (targetId) {
              const existing =
                propMap.get(targetId) ||
                existingProps.find((p: any) => p?.id === targetId)
              if (existing) {
                const existingPid = existing.periodId || resolveEffectiveActivePeriodId()
                const lockedP = findLockedPeriod(existingPid)
                if (lockedP) {
                  return {
                    conflict: {
                      status: 409,
                      error: `Chu kỳ "${lockedP.name}" đã khóa sổ, không thể xóa bản ghi điểm!`,
                    },
                  }
                }
                touchedProposalPeriodIds.add(existingPid)
              } else {
                touchedProposalPeriodIds.add(body.periodId || resolveEffectiveActivePeriodId())
              }
              propMap.delete(targetId)
            }
          } else if (action === 'create_proposal') {
            const incomingCreate: any[] = []
            if (proposal && typeof proposal === 'object') incomingCreate.push(proposal)
            if (Array.isArray(proposals)) incomingCreate.push(...proposals)

            for (const p of incomingCreate) {
              if (!p?.id || deletedSet.has(p.id) || p.status === 'deleted') continue
              const existing = propMap.get(p.id)
              const pPid = p.periodId || existing?.periodId || resolveEffectiveActivePeriodId()
              const lockedP = findLockedPeriod(pPid)
              if (lockedP) {
                return {
                  conflict: {
                    status: 409,
                    error: `Chu kỳ "${lockedP.name}" đã được Ban Chủ nhiệm KHÓA SỔ. Không thể gửi đề xuất điểm!`,
                  },
                }
              }
              if (!existing) {
                const stamped = buildServerProposalEntry({
                  incoming: p,
                  serverNowMs,
                  actor: verifiedActor.actor,
                  isBCN: verifiedActor.isBCN,
                })
                propMap.set(p.id, stamped)
                touchedProposalPeriodIds.add(pPid)
              } else if (verifiedActor.isBCN) {
                const exTime = getTimestampMs(existing.updatedAt || existing.reviewedAt)
                const inTime = getTimestampMs(p.updatedAt || p.reviewedAt)
                if (inTime > exTime) {
                  propMap.set(p.id, { ...existing, ...p, updatedAt: Math.max(inTime, serverNowMs) })
                  touchedProposalPeriodIds.add(pPid)
                }
              }
            }
          } else {
            const incomingProps: any[] = []
            if (proposal && typeof proposal === 'object') incomingProps.push(proposal)
            if (Array.isArray(proposals)) incomingProps.push(...proposals)

            for (const p of incomingProps) {
              if (!p?.id || deletedSet.has(p.id) || p.status === 'deleted') continue
              const existing = propMap.get(p.id)
              const pPid = p.periodId || existing?.periodId || resolveEffectiveActivePeriodId()
              if (!existing) {
                propMap.set(
                  p.id,
                  buildServerProposalEntry({
                    incoming: p,
                    serverNowMs,
                    actor: verifiedActor.actor,
                    isBCN: verifiedActor.isBCN,
                  })
                )
                touchedProposalPeriodIds.add(pPid)
              } else {
                const exTime = getTimestampMs(existing.updatedAt || existing.reviewedAt)
                const inTime = getTimestampMs(p.updatedAt || p.reviewedAt)
                if (inTime > exTime) {
                  propMap.set(p.id, { ...existing, ...p })
                  touchedProposalPeriodIds.add(pPid)
                } else if (inTime === exTime) {
                  const exWeight = getProposalStatusWeight(existing.status)
                  const inWeight = getProposalStatusWeight(p.status)
                  if (inWeight >= exWeight) {
                    propMap.set(p.id, { ...existing, ...p })
                    touchedProposalPeriodIds.add(pPid)
                  }
                }
              }
            }
          }

          return { nextValue: Array.from(propMap.values()) }
        },
      })

      if (casPropRes.conflict) return buildConflictResponse(casPropRes.conflict)
      if (casPropRes.ok && Array.isArray(casPropRes.value)) {
        cachedProposals = casPropRes.value
        proposalsWereMutated = true
      }
    }

    if (members !== undefined || action === 'add_member' || action === 'delete_member') {
      if (cachedMembers === null) {
        cachedMembers = await loadSettingJson<any[]>(supabase, 'issac_members_cloud')
      }
      if (cachedDeletedMemberCodes === null) {
        cachedDeletedMemberCodes = await loadSettingJson<string[]>(supabase, 'issac_deleted_member_codes_v2')
      }
      const activeDelMemSet = new Set(cachedDeletedMemberCodes || [])
      if (action === 'add_member' && member?.member_code) {
        activeDelMemSet.delete(member.member_code)
      }

      const memberMap = new Map<string, any>()
      const serverMembers = Array.isArray(cachedMembers) && cachedMembers.length > 0 ? cachedMembers : INITIAL_MEMBERS
      for (const sm of serverMembers) {
        if (sm?.member_code && !activeDelMemSet.has(sm.member_code)) {
          memberMap.set(sm.member_code, sm)
        }
      }

      if (Array.isArray(members)) {
        for (const incomingM of members) {
          if (!incomingM?.member_code || activeDelMemSet.has(incomingM.member_code)) continue
          const existing = memberMap.get(incomingM.member_code)
          if (!existing) {
            memberMap.set(incomingM.member_code, incomingM)
          } else {
            const existingTime = existing.updated_at ? new Date(existing.updated_at).getTime() : 0
            const incomingTime = incomingM.updated_at ? new Date(incomingM.updated_at).getTime() : 0
            if (incomingTime >= existingTime) {
              memberMap.set(incomingM.member_code, {
                ...existing,
                ...incomingM,
                avatar_url: incomingM.avatar_url || existing.avatar_url,
              })
            }
          }
        }
      }

      if (action === 'add_member' && member?.member_code && !activeDelMemSet.has(member.member_code)) {
        memberMap.set(member.member_code, member)
      }

      if (action === 'delete_member' && memberCode) {
        memberMap.delete(memberCode)
      }

      // Giữ cả thành viên mới thêm, chỉ loại bỏ các thành viên đã xóa và cắt avatar quá lớn
      let cleanMembers = Array.from(memberMap.values())
        .filter((m: any) => m?.member_code && !activeDelMemSet.has(m.member_code))
        .map((m: any) => ({
          ...m,
          avatar_url: m.avatar_url && m.avatar_url.length > 40000 ? undefined : m.avatar_url,
        }))

      // Khôi phục các thành viên mặc định nếu chưa bị xóa trong issac_deleted_member_codes_v2
      const existingCleanCodes = new Set(cleanMembers.map((m: any) => m.member_code))
      const missingInitial = INITIAL_MEMBERS.filter(
        (m) => !existingCleanCodes.has(m.member_code) && !activeDelMemSet.has(m.member_code)
      )
      if (missingInitial.length > 0) {
        cleanMembers = [...cleanMembers, ...missingInitial]
      }

      cachedMembers = cleanMembers
      await saveSetting(
        'issac_members_cloud',
        JSON.stringify(cleanMembers),
        'Cloud synchronized members for iSSAC Web'
      )
    }

    if (disputes !== undefined || action === 'create_dispute' || action === 'review_dispute' || action === 'resolve_dispute') {
      let refundProposalToCreate: any | null = null
      let shouldCreateRefundProposal = false

      const casDispRes = await saveSettingWithMergeCAS<any[]>({
        key: 'issac_disputes_cloud',
        description: 'Cloud synchronized disputes for iSSAC Web',
        transform: (serverDisputes) => {
          const dispMap = new Map<string, any>()
          if (Array.isArray(serverDisputes)) {
            for (const d of serverDisputes) {
              if (d?.id) dispMap.set(d.id, d)
            }
          }

          if (action === 'review_dispute' && (disputeId || body.dispute?.id)) {
            const targetDispId = String(disputeId || body.dispute?.id)
            const existing = dispMap.get(targetDispId)
            if (!existing) {
              return {
                conflict: { status: 404, error: 'Không tìm thấy khiếu nại cần rà soát.' },
              }
            }
            if (existing.status === 'approved_resolved' || existing.status === 'rejected') {
              return {
                conflict: {
                  status: 409,
                  error: 'Khiếu nại này đã được Ban Chủ nhiệm giải quyết xong trên thiết bị khác.',
                },
              }
            }
            dispMap.set(targetDispId, {
              ...existing,
              hrNote: hrNote !== undefined ? hrNote : (body.dispute?.hrNote ?? existing.hrNote),
              hrReviewedAt: serverFormattedTime,
              hrReviewedBy: verifiedActor.actor?.name || 'Ban Nhân sự',
              updatedAt: serverNowMs,
              status: 'pending_bcn',
            })
          } else if (action === 'resolve_dispute' && (disputeId || body.dispute?.id)) {
            const targetDispId = String(disputeId || body.dispute?.id)
            const existing = dispMap.get(targetDispId)
            if (!existing) {
              return {
                conflict: { status: 404, error: 'Không tìm thấy khiếu nại cần xử lý.' },
              }
            }
            const isApproved =
              approved !== undefined
                ? Boolean(approved)
                : body.dispute?.status === 'approved_resolved'
            const desiredStatus = isApproved ? 'approved_resolved' : 'rejected'
            if (existing.status === 'approved_resolved' || existing.status === 'rejected') {
              if (existing.status === desiredStatus) {
                return { nextValue: Array.from(dispMap.values()) }
              }
              return {
                conflict: {
                  status: 409,
                  error: `Khiếu nại này đã được Ban Chủ nhiệm xử lý ("${existing.status}") trên thiết bị khác!`,
                },
              }
            }

            const targetRefundPid = existing.periodId || resolveEffectiveActivePeriodId()
            if (isApproved) {
              const lockedP = findLockedPeriod(targetRefundPid)
              if (lockedP) {
                return {
                  conflict: {
                    status: 409,
                    error: `Chu kỳ "${lockedP.name}" đã khóa sổ, không thể hoàn điểm khiếu nại!`,
                  },
                }
              }
              const targetPeriodObj = effectiveServerPeriods.find((p: any) => p.id === targetRefundPid)
              const verdictText = verdict ?? body.dispute?.bcnVerdict ?? ''
              shouldCreateRefundProposal = true
              refundProposalToCreate = {
                id: `refund-${existing.id}`,
                periodId: targetRefundPid,
                periodName: targetPeriodObj?.name || targetRefundPid,
                memberCode: existing.memberCode,
                memberName: existing.memberName,
                memberDept: existing.memberDept,
                isCore: false,
                criterionCode: 'C09',
                criterionName: 'Hoàn điểm khiếu nại Q06 thành công',
                points: Math.abs(Number(existing.pointsContested || 0)),
                reason: `Ban Chủ nhiệm chấp thuận khiếu nại: ${verdictText}`,
                proposedBy: verifiedActor.actor?.name || 'Ban Chủ nhiệm CLB',
                proposedByRole: 'bcn',
                status: 'approved',
                createdAt: serverFormattedTime,
                reviewedAt: serverFormattedTime,
                reviewedBy: verifiedActor.actor?.name || 'Ban Chủ nhiệm',
                updatedAt: serverNowMs,
              }
            }

            dispMap.set(targetDispId, {
              ...existing,
              status: desiredStatus,
              bcnVerdict: verdict !== undefined ? verdict : (body.dispute?.bcnVerdict ?? existing.bcnVerdict),
              resolvedAt: serverFormattedTime,
              resolvedBy: verifiedActor.actor?.name || 'Ban Chủ nhiệm',
              updatedAt: serverNowMs,
            })
          } else {
            const incomingList = Array.isArray(disputes) ? disputes : (body.dispute ? [body.dispute] : [])
            for (const d of incomingList) {
              if (!d?.id) continue
              const existing = dispMap.get(d.id)
              if (!existing) {
                dispMap.set(d.id, {
                  ...d,
                  createdAt: d.createdAt || serverFormattedTime,
                  updatedAt: serverNowMs,
                  status: d.status || 'pending_hr_review',
                })
              } else {
                const exTime = getTimestampMs(existing.updatedAt || existing.resolvedAt || existing.hrReviewedAt)
                const inTime = getTimestampMs(d.updatedAt || d.resolvedAt || d.hrReviewedAt)
                const exWeight = getDisputeStatusWeight(existing.status)
                const inWeight = getDisputeStatusWeight(d.status)
                if (inTime > exTime || (inTime === exTime && inWeight >= exWeight)) {
                  dispMap.set(d.id, {
                    ...existing,
                    ...d,
                    hrNote: d.hrNote !== undefined ? d.hrNote : existing.hrNote,
                    hrReviewedAt: d.hrReviewedAt !== undefined ? d.hrReviewedAt : existing.hrReviewedAt,
                    bcnVerdict: d.bcnVerdict !== undefined ? d.bcnVerdict : existing.bcnVerdict,
                    resolvedAt: d.resolvedAt !== undefined ? d.resolvedAt : existing.resolvedAt,
                    updatedAt: serverNowMs,
                    status: d.status || existing.status,
                  })
                }
              }
            }
          }

          return { nextValue: Array.from(dispMap.values()) }
        },
      })

      if (casDispRes.conflict) return buildConflictResponse(casDispRes.conflict)
      if (casDispRes.ok && Array.isArray(casDispRes.value)) {
        cachedDisputes = casDispRes.value
      }

      if (shouldCreateRefundProposal && refundProposalToCreate) {
        const casRefundPropRes = await saveSettingWithMergeCAS<any[]>({
          key: 'issac_proposals_cloud',
          description: 'Cloud synchronized proposals for iSSAC Web',
          transform: (serverProps) => {
            const list = Array.isArray(serverProps) ? serverProps : []
            if (list.some((p: any) => p?.id === refundProposalToCreate.id)) {
              return { nextValue: list }
            }
            touchedProposalPeriodIds.add(refundProposalToCreate.periodId || resolveEffectiveActivePeriodId())
            return { nextValue: [refundProposalToCreate, ...list] }
          },
        })
        if (casRefundPropRes.ok && Array.isArray(casRefundPropRes.value)) {
          cachedProposals = casRefundPropRes.value
          proposalsWereMutated = true
        }
      }
    }

    if (periods !== undefined || (action === 'delete_period' && periodId)) {
      const casPeriodsRes = await saveSettingWithMergeCAS<any[]>({
        key: 'issac_periods_cloud',
        description: 'Cloud synchronized periods for iSSAC Web',
        transform: (serverPeriods) => {
          const activeDelPerSet = new Set(cachedDeletedPeriodIds || [])
          if (action === 'delete_period' && periodId) {
            activeDelPerSet.add(periodId)
          }
          const existingPeriods =
            Array.isArray(serverPeriods) && serverPeriods.length > 0 ? serverPeriods : AVAILABLE_PERIODS
          const cleanPeriods = mergePeriodsWithTombstones(
            existingPeriods,
            Array.isArray(periods) ? periods : undefined,
            activeDelPerSet
          )
          return { nextValue: cleanPeriods }
        },
      })
      if (casPeriodsRes.conflict) return buildConflictResponse(casPeriodsRes.conflict)
      if (casPeriodsRes.ok && Array.isArray(casPeriodsRes.value)) {
        cachedPeriods = casPeriodsRes.value
      }
    }

    if (activePeriodId !== undefined) {
      cachedActivePeriodId = String(activePeriodId)
      await saveSetting(
        'issac_active_period_id',
        String(activePeriodId),
        'Cloud synchronized active period ID for iSSAC Web'
      )
    }

    if (activeEventId !== undefined) {
      const nextActiveEvtId = String(activeEventId || '')
      if (nextActiveEvtId && action !== 'create_event' && action !== 'delete_event') {
        const matchedActiveEvt = (cachedEvents || []).find((evt: any) => evt?.id === nextActiveEvtId)
        if (matchedActiveEvt && isEventFinalizedOrExpired(matchedActiveEvt)) {
          return buildConflictResponse({
            status: 409,
            error: `Sự kiện "${matchedActiveEvt.title}" (${matchedActiveEvt.date}) đã hết ngày hoặc đã chốt sổ, không thể kích hoạt làm phiên Check-in đang diễn ra!`,
          })
        }
      }
      cachedActiveEventId = nextActiveEvtId
      await saveSetting(
        'issac_active_event_id',
        nextActiveEvtId,
        'Cloud synchronized active event ID for iSSAC Web'
      )
    }

    if (customRules !== undefined) {
      if (cachedCustomRules === null) {
        cachedCustomRules = await loadSettingJson<any[]>(supabase, 'issac_custom_rules_cloud')
      }
      cachedCustomRules = customRules
      await saveSetting(
        'issac_custom_rules_cloud',
        JSON.stringify(customRules),
        'Cloud synchronized custom rules for iSSAC Web'
      )
    }

    if (
      proposalsWereMutated ||
      customPeriodScores !== undefined ||
      (action === 'delete_period' && periodId) ||
      action === 'reset_period_scores'
    ) {
      const casScoresRes = await saveSettingWithMergeCAS<Record<string, any>>({
        key: 'issac_custom_period_scores',
        description: 'Cloud synchronized period scores for iSSAC Web',
        transform: (serverScores) => {
          const mergedScores = computeAuthoritativePeriodScoresMap(
            cachedProposals,
            serverScores,
            cachedDeletedPeriodIds,
            Array.from(touchedProposalPeriodIds)
          )

          if (customPeriodScores && typeof customPeriodScores === 'object' && !proposalsWereMutated) {
            for (const [pid, deltaMap] of Object.entries(customPeriodScores)) {
              if (action === 'reset_period_scores' && pid === periodId) {
                mergedScores[pid] = {}
              } else if (deltaMap && typeof deltaMap === 'object' && !mergedScores[pid]) {
                mergedScores[pid] = { ...(deltaMap as Record<string, number>) }
              }
            }
          }

          if (action === 'reset_period_scores' && periodId) {
            mergedScores[periodId] = {}
          }
          if (action === 'delete_period' && periodId) {
            delete mergedScores[periodId]
          }
          if (
            proposalsWereMutated &&
            customPeriodScores === undefined &&
            action !== 'delete_period' &&
            action !== 'reset_period_scores' &&
            arePeriodScoresEqual(mergedScores, serverScores)
          ) {
            return { skip: true }
          }
          return { nextValue: mergedScores }
        },
      })
      if (casScoresRes.conflict) return buildConflictResponse(casScoresRes.conflict)
      if (casScoresRes.ok && casScoresRes.value) {
        cachedPeriodScores = casScoresRes.value
      }
    }

    if (accounts !== undefined || account !== undefined || action === 'create_account' || action === 'update_account') {
      if (cachedDeletedAccountIds === null) {
        cachedDeletedAccountIds = await loadSettingJson<string[]>(supabase, 'issac_deleted_account_ids')
      }
      if (cachedAccounts === null) {
        cachedAccounts = await loadSettingJson<any[]>(supabase, 'issac_issued_accounts_cloud')
      }
      const activeDelAccSet = new Set(cachedDeletedAccountIds || [])
      const existingAccs =
        Array.isArray(cachedAccounts) && cachedAccounts.length > 0 ? cachedAccounts : INITIAL_ISSUED_ACCOUNTS

      const incomingAccountsList: any[] = []
      if (account && typeof account === 'object') {
        const prevTarget = existingAccs.find((a: any) => a?.id === account.id)
        const prevPass = prevTarget?.passwordPlain ? String(prevTarget.passwordPlain).trim() : ''
        const nextPass = account.passwordPlain ? String(account.passwordPlain).trim() : ''
        const passChanged = Boolean(action === 'update_account' && prevPass && nextPass && prevPass !== nextPass)
        incomingAccountsList.push(
          passChanged
            ? { ...account, passwordUpdatedAt: Math.max(Number(account.passwordUpdatedAt || 0), serverNowMs) }
            : account
        )
      }
      if (Array.isArray(accounts)) {
        for (const aItem of accounts) {
          if (!aItem || typeof aItem !== 'object') continue
          if (account && typeof account === 'object' && aItem.id === account.id) continue
          incomingAccountsList.push(aItem)
        }
      }

      const cleanAccounts = mergeIssuedAccountsList({
        existingAccounts: existingAccs,
        incomingAccounts: incomingAccountsList,
        deletedSet: activeDelAccSet,
        explicitTargetId: account?.id,
      })
      cachedAccounts = cleanAccounts
      const healedAfterSave = healDeletedAccountIds({
        rawDeletedIds: activeDelAccSet,
        activeAccounts: cleanAccounts,
        deletedMemberCodes: cachedDeletedMemberCodes || [],
      })
      cachedDeletedAccountIds = healedAfterSave
      await saveSetting(
        'issac_deleted_account_ids',
        JSON.stringify(healedAfterSave),
        'Cloud synchronized deleted account IDs for iSSAC Web'
      )
      await saveSetting(
        'issac_issued_accounts_cloud',
        JSON.stringify(cleanAccounts),
        'Cloud synchronized issued accounts for iSSAC Web'
      )
    }

    if (deletedActivityIds !== undefined || (action === 'delete_activity' && activityId)) {
      if (cachedDeletedActivityIds === null) {
        cachedDeletedActivityIds = await loadSettingJson<string[]>(supabase, 'issac_deleted_activity_ids')
      }
      const incomingDelAct = Array.isArray(deletedActivityIds) ? [...deletedActivityIds] : []
      if (action === 'delete_activity' && activityId && !incomingDelAct.includes(activityId)) {
        incomingDelAct.push(activityId)
      }
      cachedDeletedActivityIds = Array.from(new Set([...(cachedDeletedActivityIds || []), ...incomingDelAct]))
      await saveSetting(
        'issac_deleted_activity_ids',
        JSON.stringify(cachedDeletedActivityIds),
        'Cloud synchronized deleted activity IDs for iSSAC Web'
      )
    }

    if (activities !== undefined || (action === 'delete_activity' && activityId)) {
      if (cachedActivities === null) {
        cachedActivities = await loadSettingJson<any[]>(supabase, 'issac_activities_cloud')
      }
      if (cachedDeletedActivityIds === null) {
        cachedDeletedActivityIds = await loadSettingJson<string[]>(supabase, 'issac_deleted_activity_ids')
      }
      const activeDelActSet = new Set(cachedDeletedActivityIds || [])
      let nextActivities = Array.isArray(activities)
        ? activities.filter((a: any) => a?.id && !activeDelActSet.has(a.id))
        : (cachedActivities || [])
      if (action === 'delete_activity' && activityId) {
        nextActivities = nextActivities.filter((a: any) => a.id !== activityId)
      }
      cachedActivities = nextActivities
      await saveSetting(
        'issac_activities_cloud',
        JSON.stringify(nextActivities),
        'Cloud synchronized activities schedule for iSSAC Web'
      )
    }

    if (schedulePendingRequests !== undefined) {
      cachedSchedulePendingRequests = schedulePendingRequests
      await saveSetting(
        'issac_schedule_pending_requests',
        JSON.stringify(schedulePendingRequests),
        'Cloud synchronized schedule pending requests for iSSAC Web'
      )
    }

    // Xử lý danh sách ID sự kiện khảo sát đã xóa (Tombstones để chống hồi sinh khi sync từ thiết bị khác)
    if (deletedSurveyEventIds !== undefined || (action === 'delete_survey_event' && surveyEventId)) {
      if (cachedDeletedSurveyEventIds === null) {
        cachedDeletedSurveyEventIds = await loadSettingJson<string[]>(supabase, 'issac_deleted_survey_event_ids')
      }
      if (cachedSurveyEvents === null) {
        cachedSurveyEvents = await loadSettingJson<any[]>(supabase, 'issac_survey_events_cloud')
      }
      if (cachedSurveyFeedbacks === null) {
        cachedSurveyFeedbacks = await loadSettingJson<any[]>(supabase, 'issac_survey_feedbacks_cloud')
      }

      const deletedTargetName =
        surveyEventName ||
        (Array.isArray(cachedSurveyEvents)
          ? cachedSurveyEvents.find((e: any) => e.id === surveyEventId)?.name
          : undefined)

      const incomingDelSurvey = Array.isArray(deletedSurveyEventIds) ? deletedSurveyEventIds : []
      if (action === 'delete_survey_event' && surveyEventId && !incomingDelSurvey.includes(surveyEventId)) {
        incomingDelSurvey.push(surveyEventId)
      }
      const combinedDelSurveySet = new Set([
        ...(cachedDeletedSurveyEventIds || []),
        ...incomingDelSurvey,
      ])
      cachedDeletedSurveyEventIds = Array.from(combinedDelSurveySet)

      if (cachedSurveyEvents && Array.isArray(cachedSurveyEvents)) {
        cachedSurveyEvents = cachedSurveyEvents.filter((e: any) => !combinedDelSurveySet.has(e.id))
      }

      // Dọn sạch feedbacks thuộc sự kiện khảo sát vừa bị xóa khỏi Cloud
      if (action === 'delete_survey_event' && deletedTargetName && Array.isArray(cachedSurveyFeedbacks)) {
        cachedSurveyFeedbacks = cachedSurveyFeedbacks.filter((f: any) => f.event !== deletedTargetName)
        await saveSetting(
          'issac_survey_feedbacks_cloud',
          JSON.stringify(cachedSurveyFeedbacks),
          'Cloud synchronized survey feedbacks for iSSAC Web'
        )
      }

      await saveSetting(
        'issac_deleted_survey_event_ids',
        JSON.stringify(cachedDeletedSurveyEventIds),
        'Cloud synchronized deleted survey event IDs for iSSAC Web'
      )
    }

    if (surveyEvents !== undefined || surveyEvent !== undefined) {
      if (cachedDeletedSurveyEventIds === null) {
        cachedDeletedSurveyEventIds = await loadSettingJson<string[]>(supabase, 'issac_deleted_survey_event_ids')
      }
      const activeDelSurveySet = new Set(cachedDeletedSurveyEventIds || [])
      const incomingEvents: any[] = []
      if (surveyEvent && typeof surveyEvent === 'object') {
        incomingEvents.push(surveyEvent)
      }
      if (Array.isArray(surveyEvents)) {
        for (const ev of surveyEvents) {
          if (ev && typeof ev === 'object') incomingEvents.push(ev)
        }
      }

      const casEventsRes = await saveSettingWithMergeCAS<any[]>({
        key: 'issac_survey_events_cloud',
        description: 'Cloud synchronized survey events for iSSAC Web',
        transform: (currentDbEvents) => {
          const evMap = new Map<string, any>()
          const baseList = Array.isArray(currentDbEvents)
            ? currentDbEvents
            : Array.isArray(cachedSurveyEvents)
              ? cachedSurveyEvents
              : []
          for (const ev of baseList) {
            if (ev?.id && !activeDelSurveySet.has(ev.id)) {
              evMap.set(ev.id, ev)
            }
          }
          for (const inc of incomingEvents) {
            if (!inc?.id || activeDelSurveySet.has(inc.id)) continue
            const prev = evMap.get(inc.id)
            if (!prev) {
              evMap.set(inc.id, inc)
              continue
            }
            const prevTs = prev.updatedAt ? Date.parse(prev.updatedAt) : prev.createdAt ? Date.parse(prev.createdAt) : 0
            const nextTs = inc.updatedAt ? Date.parse(inc.updatedAt) : inc.createdAt ? Date.parse(inc.createdAt) : 0
            const isExplicitTarget = Boolean(
              (surveyEvent && surveyEvent.id === inc.id) || (surveyEventId && surveyEventId === inc.id)
            )
            if (isExplicitTarget || nextTs >= prevTs) {
              evMap.set(inc.id, { ...prev, ...inc })
            }
          }
          return { nextValue: Array.from(evMap.values()) }
        },
      })
      if (casEventsRes.conflict) return buildConflictResponse(casEventsRes.conflict)
      if (casEventsRes.ok && Array.isArray(casEventsRes.value)) {
        cachedSurveyEvents = casEventsRes.value
      }
    }

    if (
      surveyFeedbacks !== undefined ||
      surveyFeedback !== undefined ||
      (previousEventName && surveyEvent?.name && previousEventName !== surveyEvent.name)
    ) {
      const incomingFeedbackItems: any[] = []
      if (surveyFeedback && typeof surveyFeedback === 'object') {
        incomingFeedbackItems.push(surveyFeedback)
      }
      if (Array.isArray(surveyFeedbacks)) {
        for (const f of surveyFeedbacks) {
          if (f && typeof f === 'object') incomingFeedbackItems.push(f)
        }
      }

      const getFbKey = (f: any) =>
        f?.event && f?.targetMemberCode && f?.evaluatorMemberCode
          ? `${f.event}::${f.targetMemberCode}::${f.evaluatorMemberCode}`
          : String(f?.id || Math.random())

      const casFbRes = await saveSettingWithMergeCAS<any[]>({
        key: 'issac_survey_feedbacks_cloud',
        description: 'Cloud synchronized survey feedbacks for iSSAC Web',
        transform: (currentDbList) => {
          const fbMap = new Map<string, any>()
          const existingFb = Array.isArray(currentDbList)
            ? currentDbList
            : Array.isArray(cachedSurveyFeedbacks)
              ? cachedSurveyFeedbacks
              : []
          for (const f of existingFb) {
            if (!f) continue
            const normalizedFb =
              previousEventName && surveyEvent?.name && f.event === previousEventName
                ? { ...f, event: surveyEvent.name }
                : f
            fbMap.set(getFbKey(normalizedFb), normalizedFb)
          }
          for (const f of incomingFeedbackItems) {
            const k = getFbKey(f)
            const prev = fbMap.get(k)
            if (!prev) {
              fbMap.set(k, f)
            } else {
              const prevTime = prev.submittedAt ? new Date(prev.submittedAt).getTime() : 0
              const newTime = f.submittedAt ? new Date(f.submittedAt).getTime() : 0
              if (newTime >= prevTime) {
                fbMap.set(k, f)
              }
            }
          }
          return { nextValue: Array.from(fbMap.values()) }
        },
      })
      if (casFbRes.conflict) return buildConflictResponse(casFbRes.conflict)
      if (casFbRes.ok && Array.isArray(casFbRes.value)) {
        cachedSurveyFeedbacks = casFbRes.value
      } else {
        const fbMap = new Map<string, any>()
        for (const f of Array.isArray(cachedSurveyFeedbacks) ? cachedSurveyFeedbacks : []) {
          if (f) fbMap.set(getFbKey(f), f)
        }
        for (const f of incomingFeedbackItems) {
          const k = getFbKey(f)
          const prev = fbMap.get(k)
          const prevTime = prev?.submittedAt ? new Date(prev.submittedAt).getTime() : 0
          const newTime = f.submittedAt ? new Date(f.submittedAt).getTime() : 0
          if (!prev || newTime >= prevTime) fbMap.set(k, f)
        }
        cachedSurveyFeedbacks = Array.from(fbMap.values())
      }
    }

    if (
      surveyCustomQuestions !== undefined ||
      (previousEventName && surveyEvent?.name && previousEventName !== surveyEvent.name)
    ) {
      if (cachedSurveyCustomQuestions === null) {
        cachedSurveyCustomQuestions = await loadSettingJson<Record<string, any>>(supabase, 'issac_survey_custom_questions_cloud')
      }
      const nextQuestionsMap: Record<string, any> = {
        ...(cachedSurveyCustomQuestions || {}),
        ...(surveyCustomQuestions || {}),
      }
      if (previousEventName && surveyEvent?.name && previousEventName !== surveyEvent.name) {
        if (nextQuestionsMap[previousEventName] && !nextQuestionsMap[surveyEvent.name]) {
          nextQuestionsMap[surveyEvent.name] = nextQuestionsMap[previousEventName]
        }
        delete nextQuestionsMap[previousEventName]
      }
      cachedSurveyCustomQuestions = nextQuestionsMap
      await saveSetting(
        'issac_survey_custom_questions_cloud',
        JSON.stringify(cachedSurveyCustomQuestions),
        'Cloud synchronized survey custom questions for iSSAC Web'
      )
    }

    if (bcnSurveyNotes !== undefined && typeof bcnSurveyNotes === 'object') {
      if (cachedBcnSurveyNotes === null) {
        cachedBcnSurveyNotes = await loadSettingJson<Record<string, string>>(supabase, 'issac_bcn_survey_notes_cloud')
      }
      cachedBcnSurveyNotes = {
        ...(cachedBcnSurveyNotes || {}),
        ...bcnSurveyNotes,
      }
      await saveSetting(
        'issac_bcn_survey_notes_cloud',
        JSON.stringify(cachedBcnSurveyNotes),
        'Cloud synchronized BCN survey notes for iSSAC Web'
      )
    }

    // ------------------------------------------------------------
    // Duyệt kế hoạch / ấn phẩm Truyền thông (Strict Maker-Checker CAS)
    // ------------------------------------------------------------
    if (action === 'submit_media_plan') {
      const rawTitle = String(mediaPlan?.title || '').trim()
      if (!rawTitle) {
        return NextResponse.json(
          { success: false, rejected: true, cloudSynced: false, error: 'Vui lòng nhập tên ấn phẩm.' },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }
      const normalizedLink = normalizeMediaLinkUrl(mediaPlan?.linkUrl ?? '')
      if (normalizedLink === null) {
        return NextResponse.json(
          {
            success: false,
            rejected: true,
            cloudSynced: false,
            error: 'Liên kết ấn phẩm không hợp lệ. Vui lòng nhập URL dạng https://...',
          },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }

      const activeDelMediaSet = new Set(cachedDeletedMediaPlanIds || [])
      const newPlanId =
        mediaPlan?.id && !activeDelMediaSet.has(String(mediaPlan.id))
          ? String(mediaPlan.id)
          : `mp-${serverNowMs}-${Math.random().toString(36).slice(2, 7)}`
      const authorActor = verifiedActor.actor
      const createdPlan: MediaPlanItem = {
        id: newPlanId,
        title: rawTitle,
        type: normalizeMediaPlanType(mediaPlan?.type),
        linkUrl: normalizedLink,
        deadlineAt: toVietnamDateTimeLocalValue(
          mediaPlan?.deadlineAt || new Date(serverNowMs + 3 * 60 * 60 * 1000)
        ),
        status: 'pending',
        submittedById: authorActor?.id || '',
        submittedByName: authorActor?.name || 'Core Ban Truyền thông',
        ...(authorActor?.memberCode ? { submittedByCode: authorActor.memberCode } : {}),
        submittedAt: serverFormattedTime,
        createdAt: serverNowMs,
        updatedAt: serverNowMs,
      }

      const casSubmitMedia = await saveSettingWithMergeCAS<MediaPlanItem[]>({
        key: 'issac_media_plans_cloud',
        description: 'Cloud synchronized media plans & approval items for iSSAC Web',
        transform: (currentDbList) => {
          const baseList = Array.isArray(currentDbList)
            ? currentDbList
            : Array.isArray(cachedMediaPlans)
              ? cachedMediaPlans
              : []
          const filtered = baseList.filter((m) => m?.id && m.id !== createdPlan.id && !activeDelMediaSet.has(m.id))
          return { nextValue: [createdPlan, ...filtered] }
        },
      })
      if (casSubmitMedia.conflict) return buildConflictResponse(casSubmitMedia.conflict)
      if (casSubmitMedia.ok && Array.isArray(casSubmitMedia.value)) {
        cachedMediaPlans = casSubmitMedia.value
      }
    }

    if (action === 'update_media_plan') {
      const targetId = String(mediaPlanId || mediaPlan?.id || '').trim()
      const rawTitle = String(mediaPlan?.title || '').trim()
      if (!targetId || !rawTitle) {
        return NextResponse.json(
          { success: false, rejected: true, cloudSynced: false, error: 'Thiếu mã ấn phẩm hoặc tên ấn phẩm.' },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }
      const normalizedLink = normalizeMediaLinkUrl(mediaPlan?.linkUrl ?? '')
      if (normalizedLink === null) {
        return NextResponse.json(
          {
            success: false,
            rejected: true,
            cloudSynced: false,
            error: 'Liên kết ấn phẩm không hợp lệ. Vui lòng nhập URL dạng https://...',
          },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }

      const activeDelMediaSet = new Set(cachedDeletedMediaPlanIds || [])
      let shouldClearApprovalNotifications = false

      const casUpdateMedia = await saveSettingWithMergeCAS<MediaPlanItem[]>({
        key: 'issac_media_plans_cloud',
        description: 'Cloud synchronized media plans & approval items for iSSAC Web',
        transform: (currentDbList) => {
          const baseList = Array.isArray(currentDbList)
            ? currentDbList
            : Array.isArray(cachedMediaPlans)
              ? cachedMediaPlans
              : []
          if (activeDelMediaSet.has(targetId)) {
            return {
              conflict: {
                status: 409,
                error: 'Ấn phẩm này đã bị xóa trước đó. Đang đồng bộ lại danh sách mới nhất.',
              },
            }
          }
          const idx = baseList.findIndex((m) => m?.id === targetId)
          if (idx === -1) {
            return {
              conflict: {
                status: 404,
                error: 'Không tìm thấy ấn phẩm cần chỉnh sửa trên cơ sở dữ liệu.',
              },
            }
          }
          const prev = baseList[idx]
          const nextType = normalizeMediaPlanType(mediaPlan?.type ?? prev.type)
          const nextDeadline = toVietnamDateTimeLocalValue(mediaPlan?.deadlineAt || prev.deadlineAt)
          const contentChanged =
            rawTitle !== prev.title ||
            nextType !== prev.type ||
            normalizedLink !== (prev.linkUrl || '') ||
            nextDeadline !== prev.deadlineAt

          // Bảo toàn tính công bằng & hoàn thiện quy trình sửa bài:
          // - Nếu Core TT sửa nội dung/link của bài đã duyệt -> chuyển về Chờ duyệt để BCN kiểm tra lại
          // - Nếu Core TT sửa bài đang ở trạng thái Cần chỉnh sửa -> tự chuyển về Chờ duyệt (Chờ BCN duyệt lại)
          const resetFromApproved = prev.status === 'approved' && contentChanged
          const resubmitFromRevision = prev.status === 'needs_revision'
          const nextStatus = resetFromApproved || resubmitFromRevision ? 'pending' : prev.status
          if (resetFromApproved || resubmitFromRevision) {
            shouldClearApprovalNotifications = true
          }

          const updatedItem: MediaPlanItem = {
            ...prev,
            title: rawTitle,
            type: nextType,
            linkUrl: normalizedLink,
            deadlineAt: nextDeadline,
            status: nextStatus,
            ...(resetFromApproved
              ? { approvedById: undefined, approvedByName: undefined, approvedAt: undefined, bcnFeedback: undefined, feedbackByName: undefined, feedbackAt: undefined }
              : {}),
            updatedAt: serverNowMs,
          }
          const nextList = [...baseList]
          nextList[idx] = updatedItem
          return { nextValue: nextList }
        },
      })
      if (casUpdateMedia.conflict) return buildConflictResponse(casUpdateMedia.conflict)
      if (casUpdateMedia.ok && Array.isArray(casUpdateMedia.value)) {
        cachedMediaPlans = casUpdateMedia.value
      }

      if (shouldClearApprovalNotifications) {
        const casCleanupNotif = await saveSettingWithMergeCAS<MediaApprovalNotification[]>({
          key: 'issac_media_notifications_cloud',
          description: 'Cloud synchronized media approval notifications for iSSAC Web',
          transform: (curNotifs) => {
            const list = Array.isArray(curNotifs)
              ? curNotifs
              : Array.isArray(cachedMediaNotifications)
                ? cachedMediaNotifications
                : []
            return { nextValue: list.filter((n) => n?.mediaPlanId !== targetId) }
          },
        })
        if (casCleanupNotif.ok && Array.isArray(casCleanupNotif.value)) {
          cachedMediaNotifications = casCleanupNotif.value
        }
      }
    }

    if (action === 'delete_media_plan') {
      const targetId = String(mediaPlanId || mediaPlan?.id || '').trim()
      if (!targetId) {
        return NextResponse.json(
          { success: false, rejected: true, cloudSynced: false, error: 'Thiếu mã ấn phẩm cần xóa.' },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }

      const casDelTombstone = await saveSettingWithMergeCAS<string[]>({
        key: 'issac_deleted_media_plan_ids',
        description: 'Cloud synchronized deleted media plan IDs',
        transform: (curIds) => {
          const set = new Set<string>(
            Array.isArray(curIds)
              ? curIds
              : Array.isArray(cachedDeletedMediaPlanIds)
                ? cachedDeletedMediaPlanIds
                : []
          )
          if (set.has(targetId)) {
            return { skip: true, value: Array.from(set) }
          }
          set.add(targetId)
          return { nextValue: Array.from(set).slice(-300) }
        },
      })
      if (casDelTombstone.ok && Array.isArray(casDelTombstone.value)) {
        cachedDeletedMediaPlanIds = casDelTombstone.value
      }

      const delSet = new Set(cachedDeletedMediaPlanIds || [targetId])
      const casRemovePlan = await saveSettingWithMergeCAS<MediaPlanItem[]>({
        key: 'issac_media_plans_cloud',
        description: 'Cloud synchronized media plans & approval items for iSSAC Web',
        transform: (curList) => {
          const list = Array.isArray(curList)
            ? curList
            : Array.isArray(cachedMediaPlans)
              ? cachedMediaPlans
              : []
          const next = list.filter((m) => m?.id && m.id !== targetId && !delSet.has(m.id))
          if (next.length === list.length) {
            return { skip: true, value: next }
          }
          return { nextValue: next }
        },
      })
      if (casRemovePlan.ok && Array.isArray(casRemovePlan.value)) {
        cachedMediaPlans = casRemovePlan.value
      }

      const casRemoveNotif = await saveSettingWithMergeCAS<MediaApprovalNotification[]>({
        key: 'issac_media_notifications_cloud',
        description: 'Cloud synchronized media approval notifications for iSSAC Web',
        transform: (curNotifs) => {
          const list = Array.isArray(curNotifs)
            ? curNotifs
            : Array.isArray(cachedMediaNotifications)
              ? cachedMediaNotifications
              : []
          const next = list.filter((n) => n?.mediaPlanId && !delSet.has(n.mediaPlanId))
          if (next.length === list.length) {
            return { skip: true, value: next }
          }
          return { nextValue: next }
        },
      })
      if (casRemoveNotif.ok && Array.isArray(casRemoveNotif.value)) {
        cachedMediaNotifications = casRemoveNotif.value
      }
    }

    if (action === 'approve_media_plan') {
      const targetId = String(mediaPlanId || mediaPlan?.id || '').trim()
      if (!targetId) {
        return NextResponse.json(
          { success: false, rejected: true, cloudSynced: false, error: 'Thiếu mã ấn phẩm cần duyệt.' },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }

      const activeDelMediaSet = new Set(cachedDeletedMediaPlanIds || [])
      let approvedItemForNotif: MediaPlanItem | null = null
      let newlyTransitionedToApproved = false

      const casApproveMedia = await saveSettingWithMergeCAS<MediaPlanItem[]>({
        key: 'issac_media_plans_cloud',
        description: 'Cloud synchronized media plans & approval items for iSSAC Web',
        transform: (currentDbList) => {
          const baseList = Array.isArray(currentDbList)
            ? currentDbList
            : Array.isArray(cachedMediaPlans)
              ? cachedMediaPlans
              : []
          if (activeDelMediaSet.has(targetId)) {
            return {
              conflict: {
                status: 409,
                error: 'Ấn phẩm này đã bị xóa trước khi phê duyệt.',
              },
            }
          }
          const idx = baseList.findIndex((m) => m?.id === targetId)
          if (idx === -1) {
            return {
              conflict: {
                status: 404,
                error: 'Không tìm thấy ấn phẩm trong cơ sở dữ liệu.',
              },
            }
          }
          const prev = baseList[idx]
          if (
            typeof expectedUpdatedAt === 'number' &&
            expectedUpdatedAt > 0 &&
            Number(prev.updatedAt || 0) > expectedUpdatedAt &&
            (prev.status === 'pending' || prev.status === 'needs_revision')
          ) {
            return {
              conflict: {
                status: 409,
                error:
                  'Ấn phẩm vừa được Core Truyền thông chỉnh sửa nội dung mới. Hệ thống đã tải bản mới nhất để Ban Chủ nhiệm kiểm tra trước khi duyệt!',
              },
            }
          }
          if (prev.status === 'approved') {
            approvedItemForNotif = prev
            return { skip: true, value: baseList }
          }
          newlyTransitionedToApproved = true
          const cleanApproveNote = String(bcnFeedback || note || '').trim()
          const nextItem: MediaPlanItem = {
            ...prev,
            status: 'approved',
            approvedById: verifiedActor.actor?.id || 'bcn',
            approvedByName: verifiedActor.actor?.name || 'Ban Chủ nhiệm',
            approvedAt: serverFormattedTime,
            ...(cleanApproveNote
              ? {
                  bcnFeedback: cleanApproveNote,
                  feedbackByName: verifiedActor.actor?.name || 'Ban Chủ nhiệm',
                  feedbackAt: serverFormattedTime,
                }
              : {
                  bcnFeedback: undefined,
                  feedbackByName: undefined,
                  feedbackAt: undefined,
                }),
            updatedAt: serverNowMs,
          }
          approvedItemForNotif = nextItem
          const nextList = [...baseList]
          nextList[idx] = nextItem
          return { nextValue: nextList }
        },
      })
      if (casApproveMedia.conflict) return buildConflictResponse(casApproveMedia.conflict)
      if (casApproveMedia.ok && Array.isArray(casApproveMedia.value)) {
        cachedMediaPlans = casApproveMedia.value
      }

      if (newlyTransitionedToApproved && approvedItemForNotif) {
        const item = approvedItemForNotif as MediaPlanItem
        const newNotif: MediaApprovalNotification = {
          id: `mnot-${serverNowMs}-${Math.random().toString(36).slice(2, 7)}`,
          notificationType: 'approved',
          mediaPlanId: item.id,
          mediaTitle: item.title,
          mediaType: item.type,
          ...(item.linkUrl ? { mediaLink: item.linkUrl } : {}),
          ...(item.bcnFeedback ? { feedback: item.bcnFeedback } : {}),
          approvedBy: item.approvedByName || 'Ban Chủ nhiệm',
          approvedAt: item.approvedAt || serverFormattedTime,
          createdAtMs: serverNowMs,
          message: `Ban Chủ nhiệm (${item.approvedByName || 'BCN'}) đã phê duyệt ấn phẩm "${item.title}" (${item.type}).`,
          readByUserIds: [],
        }

        const casNotif = await saveSettingWithMergeCAS<MediaApprovalNotification[]>({
          key: 'issac_media_notifications_cloud',
          description: 'Cloud synchronized media approval notifications for iSSAC Web',
          transform: (curNotifs) => {
            const list = Array.isArray(curNotifs)
              ? curNotifs
              : Array.isArray(cachedMediaNotifications)
                ? cachedMediaNotifications
                : []
            const withoutSamePlan = list.filter((n) => n?.mediaPlanId !== item.id)
            return { nextValue: [newNotif, ...withoutSamePlan].slice(0, 50) }
          },
        })
        if (casNotif.ok && Array.isArray(casNotif.value)) {
          cachedMediaNotifications = casNotif.value
        }
      }
    }

    if (action === 'request_media_revision') {
      const targetId = String(mediaPlanId || mediaPlan?.id || '').trim()
      const cleanFeedback = String(bcnFeedback || note || '').trim()
      if (!targetId) {
        return NextResponse.json(
          { success: false, rejected: true, cloudSynced: false, error: 'Thiếu mã ấn phẩm cần góp ý chỉnh sửa.' },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }
      if (!cleanFeedback) {
        return NextResponse.json(
          { success: false, rejected: true, cloudSynced: false, error: 'Vui lòng nhập nội dung feedback cần Core Truyền thông chỉnh sửa.' },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }

      const activeDelMediaSet = new Set(cachedDeletedMediaPlanIds || [])
      let revisedItemForNotif: MediaPlanItem | null = null

      const casRevisionMedia = await saveSettingWithMergeCAS<MediaPlanItem[]>({
        key: 'issac_media_plans_cloud',
        description: 'Cloud synchronized media plans & approval items for iSSAC Web',
        transform: (currentDbList) => {
          const baseList = Array.isArray(currentDbList)
            ? currentDbList
            : Array.isArray(cachedMediaPlans)
              ? cachedMediaPlans
              : []
          if (activeDelMediaSet.has(targetId)) {
            return {
              conflict: {
                status: 409,
                error: 'Ấn phẩm này đã bị xóa trước đó.',
              },
            }
          }
          const idx = baseList.findIndex((m) => m?.id === targetId)
          if (idx === -1) {
            return {
              conflict: {
                status: 404,
                error: 'Không tìm thấy ấn phẩm trong cơ sở dữ liệu.',
              },
            }
          }
          const prev = baseList[idx]
          if (
            typeof expectedUpdatedAt === 'number' &&
            expectedUpdatedAt > 0 &&
            Number(prev.updatedAt || 0) > expectedUpdatedAt &&
            prev.status !== 'approved'
          ) {
            return {
              conflict: {
                status: 409,
                error:
                  'Ấn phẩm vừa được Core Truyền thông cập nhật bản mới. Hệ thống đã tải lại bản mới nhất để Ban Chủ nhiệm xem xét!',
              },
            }
          }

          const reviewerName = verifiedActor.actor?.name || 'Ban Chủ nhiệm'
          const nextItem: MediaPlanItem = {
            ...prev,
            status: 'needs_revision',
            bcnFeedback: cleanFeedback,
            feedbackByName: reviewerName,
            feedbackAt: serverFormattedTime,
            approvedById: undefined,
            approvedByName: undefined,
            approvedAt: undefined,
            updatedAt: serverNowMs,
          }
          revisedItemForNotif = nextItem
          const nextList = [...baseList]
          nextList[idx] = nextItem
          return { nextValue: nextList }
        },
      })
      if (casRevisionMedia.conflict) return buildConflictResponse(casRevisionMedia.conflict)
      if (casRevisionMedia.ok && Array.isArray(casRevisionMedia.value)) {
        cachedMediaPlans = casRevisionMedia.value
      }

      if (revisedItemForNotif) {
        const item = revisedItemForNotif as MediaPlanItem
        const revNotif: MediaApprovalNotification = {
          id: `mnot-${serverNowMs}-${Math.random().toString(36).slice(2, 7)}`,
          notificationType: 'needs_revision',
          mediaPlanId: item.id,
          mediaTitle: item.title,
          mediaType: item.type,
          ...(item.linkUrl ? { mediaLink: item.linkUrl } : {}),
          feedback: cleanFeedback,
          approvedBy: item.feedbackByName || 'Ban Chủ nhiệm',
          approvedAt: item.feedbackAt || serverFormattedTime,
          createdAtMs: serverNowMs,
          message: `Ban Chủ nhiệm (${item.feedbackByName || 'BCN'}) yêu cầu chỉnh sửa ấn phẩm "${item.title}": ${cleanFeedback}`,
          readByUserIds: [],
        }

        const casNotifRev = await saveSettingWithMergeCAS<MediaApprovalNotification[]>({
          key: 'issac_media_notifications_cloud',
          description: 'Cloud synchronized media approval notifications for iSSAC Web',
          transform: (curNotifs) => {
            const list = Array.isArray(curNotifs)
              ? curNotifs
              : Array.isArray(cachedMediaNotifications)
                ? cachedMediaNotifications
                : []
            const withoutSamePlan = list.filter((n) => n?.mediaPlanId !== item.id)
            return { nextValue: [revNotif, ...withoutSamePlan].slice(0, 50) }
          },
        })
        if (casNotifRev.ok && Array.isArray(casNotifRev.value)) {
          cachedMediaNotifications = casNotifRev.value
        }
      }
    }

    if (action === 'unapprove_media_plan') {
      const targetId = String(mediaPlanId || mediaPlan?.id || '').trim()
      if (!targetId) {
        return NextResponse.json(
          { success: false, rejected: true, cloudSynced: false, error: 'Thiếu mã ấn phẩm cần hoàn duyệt.' },
          { status: 400, headers: NO_STORE_HEADERS }
        )
      }

      const casUnapproveMedia = await saveSettingWithMergeCAS<MediaPlanItem[]>({
        key: 'issac_media_plans_cloud',
        description: 'Cloud synchronized media plans & approval items for iSSAC Web',
        transform: (currentDbList) => {
          const baseList = Array.isArray(currentDbList)
            ? currentDbList
            : Array.isArray(cachedMediaPlans)
              ? cachedMediaPlans
              : []
          const idx = baseList.findIndex((m) => m?.id === targetId)
          if (idx === -1) {
            return {
              conflict: {
                status: 404,
                error: 'Không tìm thấy ấn phẩm trong cơ sở dữ liệu.',
              },
            }
          }
          const prev = baseList[idx]
          if (prev.status === 'pending') {
            return { skip: true, value: baseList }
          }
          const nextItem: MediaPlanItem = {
            ...prev,
            status: 'pending',
            approvedById: undefined,
            approvedByName: undefined,
            approvedAt: undefined,
            updatedAt: serverNowMs,
          }
          const nextList = [...baseList]
          nextList[idx] = nextItem
          return { nextValue: nextList }
        },
      })
      if (casUnapproveMedia.conflict) return buildConflictResponse(casUnapproveMedia.conflict)
      if (casUnapproveMedia.ok && Array.isArray(casUnapproveMedia.value)) {
        cachedMediaPlans = casUnapproveMedia.value
      }

      const casRemoveNotif = await saveSettingWithMergeCAS<MediaApprovalNotification[]>({
        key: 'issac_media_notifications_cloud',
        description: 'Cloud synchronized media approval notifications for iSSAC Web',
        transform: (curNotifs) => {
          const list = Array.isArray(curNotifs)
            ? curNotifs
            : Array.isArray(cachedMediaNotifications)
              ? cachedMediaNotifications
              : []
          const next = list.filter((n) => n?.mediaPlanId !== targetId)
          if (next.length === list.length) {
            return { skip: true, value: next }
          }
          return { nextValue: next }
        },
      })
      if (casRemoveNotif.ok && Array.isArray(casRemoveNotif.value)) {
        cachedMediaNotifications = casRemoveNotif.value
      }
    }

    if (action === 'mark_media_notification_read') {
      const readerKeys = getMediaNotificationReaderIds(verifiedActor.actor)
      if (readerKeys.length > 0) {
        const targetNotifIdSet =
          Array.isArray(notificationIds) && notificationIds.length > 0
            ? new Set(notificationIds.map((v: any) => String(v)))
            : null
        const casReadNotif = await saveSettingWithMergeCAS<MediaApprovalNotification[]>({
          key: 'issac_media_notifications_cloud',
          description: 'Cloud synchronized media approval notifications for iSSAC Web',
          transform: (curNotifs) => {
            const list = Array.isArray(curNotifs)
              ? curNotifs
              : Array.isArray(cachedMediaNotifications)
                ? cachedMediaNotifications
                : []
            let changed = false
            const nextList = list.map((n) => {
              if (!n?.id) return n
              if (targetNotifIdSet && !targetNotifIdSet.has(n.id)) return n
              const existingReaders = Array.isArray(n.readByUserIds) ? n.readByUserIds : []
              const existingSet = new Set(existingReaders.map((r) => String(r).toLowerCase()))
              const missing = readerKeys.filter((rk) => !existingSet.has(rk))
              if (missing.length === 0) return n
              changed = true
              return {
                ...n,
                readByUserIds: Array.from(new Set([...existingReaders, ...missing])),
              }
            })
            if (!changed) {
              return { skip: true, value: list }
            }
            return { nextValue: nextList }
          },
        })
        if (casReadNotif.ok && Array.isArray(casReadNotif.value)) {
          cachedMediaNotifications = casReadNotif.value
        }
      }
    }

    const allSavesOk = attemptedSaves > 0 ? succeededSaves === attemptedSaves : hasSupabaseConfig() && !dbErrorMsg
    if (allSavesOk && succeededSaves > 0) {
      await scheduleBroadcastClubRealtimeEvent(action, clientSenderId)
    }

    const postActivePeriodId =
      cachedActivePeriodId ||
      (Array.isArray(cachedPeriods)
        ? cachedPeriods.find((p: any) => p.scope === 'month' && p.isCurrent)?.id ||
          cachedPeriods.find((p: any) => p.scope === 'month' && p.status !== 'locked')?.id ||
          cachedPeriods[0]?.id
        : null) ||
      'month-2026-11'

    const postDelMemSet = new Set(cachedDeletedMemberCodes || [])
    const postBaseMembers =
      cachedMembers && cachedMembers.length > 0 ? cachedMembers : INITIAL_MEMBERS
    const postVisibleMembers = postBaseMembers.filter((m: any) => !postDelMemSet.has(m?.member_code))
    const reconciledPostMembers = reconcileCloudMembersFromProposals(
      postVisibleMembers,
      cachedProposals,
      postActivePeriodId
    )
    cachedMembers = reconciledPostMembers

    const responseMembers =
      isLightAction && members === undefined
        ? compactMembersForNarrowPost(reconciledPostMembers)
        : reconciledPostMembers

    return NextResponse.json(
      {
        success: true,
        ...(wasLoaded('issac_events_cloud') || events !== undefined ? { events: cachedEvents } : {}),
        ...(activeEventId !== undefined ? { activeEventId: cachedActiveEventId || '' } : {}),
        ...(wasLoaded('issac_proposals_cloud') || proposals !== undefined || proposal !== undefined
          ? { proposals: cachedProposals }
          : {}),
        members: responseMembers,
        ...(wasLoaded('issac_disputes_cloud') || disputes !== undefined ? { disputes: cachedDisputes } : {}),
        periods: cachedPeriods,
        activePeriodId: postActivePeriodId,
        ...(wasLoaded('issac_custom_period_scores') || customPeriodScores !== undefined || proposalsWereMutated
          ? { customPeriodScores: cachedPeriodScores }
          : {}),
        ...(customRules !== undefined ? { customRules: cachedCustomRules || [] } : {}),
        ...(wasLoaded('issac_deleted_proposal_ids') || deletedProposalIds !== undefined
          ? { deletedProposalIds: cachedDeletedProposalIds || [] }
          : {}),
        ...(wasLoaded('issac_deleted_event_ids') || deletedEventIds !== undefined
          ? { deletedEventIds: cachedDeletedEventIds || [] }
          : {}),
        ...(wasLoaded('issac_deleted_period_ids') || deletedPeriodIds !== undefined || periods !== undefined
          ? { deletedPeriodIds: cachedDeletedPeriodIds || [] }
          : {}),
        ...(accounts !== undefined || account !== undefined || action === 'create_account' || action === 'update_account' || action === 'delete_account'
          ? {
              accounts: sanitizeAccountsForViewer(
                cachedAccounts,
                Boolean(verifiedActor.authenticated && verifiedActor.isBCN)
              ),
              deletedAccountIds: cachedDeletedAccountIds || [],
            }
          : {}),
        ...(members !== undefined || action === 'add_member' || action === 'delete_member' || deletedMemberCodes !== undefined
          ? { deletedMemberCodes: cachedDeletedMemberCodes || [] }
          : {}),
        ...(wasLoaded('issac_activities_cloud') || activities !== undefined ? { activities: cachedActivities } : {}),
        ...(wasLoaded('issac_deleted_activity_ids') || deletedActivityIds !== undefined
          ? { deletedActivityIds: cachedDeletedActivityIds || [] }
          : {}),
        ...(schedulePendingRequests !== undefined
          ? { schedulePendingRequests: cachedSchedulePendingRequests || [] }
          : {}),
        ...(wasLoaded('issac_survey_events_cloud') || surveyEvents !== undefined || surveyEvent !== undefined
          ? { surveyEvents: cachedSurveyEvents }
          : {}),
        ...(wasLoaded('issac_survey_feedbacks_cloud') || surveyFeedbacks !== undefined || surveyFeedback !== undefined
          ? { surveyFeedbacks: cachedSurveyFeedbacks || [] }
          : {}),
        ...(wasLoaded('issac_deleted_survey_event_ids') || deletedSurveyEventIds !== undefined
          ? { deletedSurveyEventIds: cachedDeletedSurveyEventIds || [] }
          : {}),
        ...(wasLoaded('issac_survey_custom_questions_cloud') || surveyCustomQuestions !== undefined
          ? { surveyCustomQuestions: cachedSurveyCustomQuestions || {} }
          : {}),
        ...(wasLoaded('issac_bcn_survey_notes_cloud') || bcnSurveyNotes !== undefined
          ? { bcnSurveyNotes: cachedBcnSurveyNotes || {} }
          : {}),
        ...(wasLoaded('issac_media_plans_cloud') && (verifiedActor.isBCN || verifiedActor.isCoreTruyenThong)
          ? { mediaPlans: cachedMediaPlans || [] }
          : {}),
        ...(wasLoaded('issac_deleted_media_plan_ids') && (verifiedActor.isBCN || verifiedActor.isCoreTruyenThong)
          ? { deletedMediaPlanIds: cachedDeletedMediaPlanIds || [] }
          : {}),
        ...(wasLoaded('issac_media_notifications_cloud') && (verifiedActor.isBCN || verifiedActor.isCoreTruyenThong)
          ? { mediaNotifications: cachedMediaNotifications || [] }
          : {}),
        serverTimestamp: serverNowMs,
        attemptedSaves,
        succeededSaves,
        failedKeys,
        cloudSynced: allSavesOk,
        cloudError: dbErrorMsg,
        cloudNote: allSavesOk
          ? 'Đã đồng bộ trực tiếp lên cơ sở dữ liệu Supabase Cloud'
          : `Dữ liệu đang đồng bộ qua server memory cache (${dbErrorMsg || 'Cần cấu hình SUPABASE_SERVICE_ROLE_KEY hoặc kiểm tra RLS bảng settings'}).`,
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Server error'
    return NextResponse.json({ error: msg }, { status: 500, headers: NO_STORE_HEADERS })
  }
}
