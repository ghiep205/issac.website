// ============================================================
// iSSAC_Web - Survey Data & Cross-Evaluation Storage for BCN
// ============================================================

import {
  emitRealtimeSyncSignal,
  getRealtimeClientId,
  getSyncActorHeaders,
  invalidateSharedCloudSyncCache,
} from '@/lib/supabase/realtimeBus'

export interface SurveyFeedbackItem {
  id: string
  event: string
  targetMemberCode: string
  targetMemberName: string
  targetDepartment: string
  targetPosition: string
  targetAvatarUrl?: string
  evaluatorMemberCode?: string
  evaluatorName: string
  evaluatorDept: string
  evaluatorRole: string
  evaluatorAvatarUrl?: string
  rating: number // 1 to 10
  scoreScale?: 5 | 10
  feedback: string // Nhận xét sau sự kiện
  improvement: string // Mong muốn cải thiện
  criteriaScores: {
    responsibility: number // Tinh thần trách nhiệm (1-10)
    taskDelivery: number // Hoàn thành nhiệm vụ (1-10)
    collaboration: number // Phối hợp & Giao tiếp (1-10)
    initiative: number // Tác phong & Chủ động (1-10)
  }
  customAnswers?: Record<string, string | number>
  submittedAt: string
}

export const SURVEY_STORAGE_KEY = 'issac_all_survey_feedbacks_v5'

export const INITIAL_SURVEY_FEEDBACKS: SurveyFeedbackItem[] = []

// ============================================================
// Core Evaluation Criteria (Bộ 4 tiêu chí cốt lõi)
// ============================================================
export interface CoreCriterion {
  key: 'responsibility' | 'taskDelivery' | 'collaboration' | 'initiative'
  label: string
  shortLabel: string
  description: string
  weight: number
}

export const CORE_EVALUATION_CRITERIA: CoreCriterion[] = [
  {
    key: 'responsibility',
    label: 'Tinh thần trách nhiệm',
    shortLabel: 'Trách nhiệm',
    description: 'Tỉ mỉ, đúng hạn, tận tâm và không bỏ lửng đầu việc được giao',
    weight: 1,
  },
  {
    key: 'taskDelivery',
    label: 'Thực thi nhiệm vụ',
    shortLabel: 'Thực thi nhiệm vụ',
    description: 'Chất lượng đầu ra công việc, độ chuẩn xác và cam kết tiến độ',
    weight: 1,
  },
  {
    key: 'collaboration',
    label: 'Phối hợp & Giao tiếp',
    shortLabel: 'Phối hợp & Giao tiếp',
    description: 'Tương tác nhịp nhàng, lắng nghe đồng đội và phản hồi nhanh chóng',
    weight: 1,
  },
  {
    key: 'initiative',
    label: 'Chủ động sáng tạo',
    shortLabel: 'Chủ động sáng tạo',
    description: 'Đề xuất giải pháp mới, linh hoạt ứng biến trong các tình huống phát sinh',
    weight: 1,
  },
]

// ============================================================
// Survey Events & Questions Configuration
// ============================================================
export interface SurveyQuestionItem {
  id: string
  title: string
  description?: string
  type: 'rating_stars' | 'textarea' | 'text'
  required: boolean
  isCore?: boolean
  criteriaKey?: 'responsibility' | 'taskDelivery' | 'collaboration' | 'initiative'
}

export interface SurveyEventItem {
  id: string
  name: string
  date: string       // Ngày bắt đầu / ngày diễn ra (YYYY-MM-DD)
  endDate?: string   // Ngày kết thúc / hạn chót khảo sát (YYYY-MM-DD)
  status: 'active' | 'closed'
  description: string
  targetGroup: string
  customQuestions?: SurveyQuestionItem[]
  createdAt: string
  updatedAt?: string
}

export function getVietnamIsoDateToday(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const clean = /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : getVietnamIsoDateToday()
  const baseMs = Date.parse(`${clean}T00:00:00.000Z`)
  if (!Number.isFinite(baseMs)) return getVietnamIsoDateToday()
  const next = new Date(baseMs + days * 24 * 60 * 60 * 1000)
  return next.toISOString().slice(0, 10)
}

export function computeExtendedSurveyEndDate(
  currentEndDate: string | undefined,
  addDays: number
): string {
  const todayVn = getVietnamIsoDateToday()
  const validEnd =
    currentEndDate && /^\d{4}-\d{2}-\d{2}$/.test(currentEndDate) ? currentEndDate : todayVn
  const baseDate = validEnd >= todayVn ? validEnd : todayVn
  return addDaysToIsoDate(baseDate, addDays)
}

export function isSurveyEventExpired(event: SurveyEventItem): boolean {
  if (event.status === 'closed') return true
  if (event.endDate) {
    const today = getVietnamIsoDateToday()
    return today > event.endDate
  }
  return false
}

export const SURVEY_EVENTS_STORAGE_KEY = 'issac_survey_events_v3'
export const SURVEY_QUESTIONS_STORAGE_KEY = 'issac_survey_custom_questions_v2'
export const SURVEY_DELETED_EVENTS_STORAGE_KEY = 'issac_deleted_survey_event_ids'

export function getDeletedSurveyEventIds(): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    const raw = localStorage.getItem(SURVEY_DELETED_EVENTS_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return new Set(Array.isArray(parsed) ? parsed : [])
  } catch {
    return new Set()
  }
}

export function addDeletedSurveyEventId(id: string): void {
  if (typeof window === 'undefined') return
  try {
    const set = getDeletedSurveyEventIds()
    set.add(id)
    localStorage.setItem(SURVEY_DELETED_EVENTS_STORAGE_KEY, JSON.stringify(Array.from(set)))
  } catch (err) {
    console.error('Failed to save deleted survey event id:', err)
  }
}

export function removeDeletedSurveyEventId(id: string): void {
  if (typeof window === 'undefined') return
  try {
    const set = getDeletedSurveyEventIds()
    set.delete(id)
    localStorage.setItem(SURVEY_DELETED_EVENTS_STORAGE_KEY, JSON.stringify(Array.from(set)))
  } catch (err) {
    console.error('Failed to remove deleted survey event id:', err)
  }
}

export const INITIAL_SURVEY_EVENTS: SurveyEventItem[] = [
  {
    id: 'evt-core-t10',
    name: 'Đánh giá hoạt động Core Team T10',
    date: '2026-11-07',
    endDate: '2026-11-30',
    status: 'active',
    description: 'Đánh giá khách quan quá trình đồng hành làm việc với nhau, đánh giá đúng và chuẩn, nếu đánh giá qua qua BCN sẽ note thái độ làm việc của chính thành viên đánh giá.',
    targetGroup: 'Toàn bộ Core Team (trừ BCN)',
    createdAt: '2026-11-07T08:00:00.000Z',
  },
]

// Default questions template for events
export const DEFAULT_EVENT_CUSTOM_QUESTIONS: SurveyQuestionItem[] = [
  {
    id: 'q-custom-1',
    title: 'Điểm ấn tượng nhất khi làm việc cùng thành viên này trong sự kiện?',
    description: 'Ghi nhận những đóng góp nổi bật hoặc khoảnh khắc hỗ trợ đồng đội tốt',
    type: 'textarea',
    required: false,
  },
]

// ============================================================
// Data access helpers
// ============================================================

const LEGACY_SCALE5_CUTOFF_MS = Date.parse('2026-11-25T00:00:00.000Z')

export function normalizeFeedbacksToScale10(feedbacks: SurveyFeedbackItem[]): SurveyFeedbackItem[] {
  if (!Array.isArray(feedbacks)) return []
  return feedbacks.map((f) => {
    if (!f) return f
    const submittedMs = f.submittedAt ? Date.parse(f.submittedAt) : NaN
    const hasCriteriaOver5 = Boolean(
      f.criteriaScores &&
        (f.criteriaScores.responsibility > 5 ||
          f.criteriaScores.taskDelivery > 5 ||
          f.criteriaScores.collaboration > 5 ||
          f.criteriaScores.initiative > 5)
    )
    // Tuyệt đối không nhân đôi điểm hợp lệ (1-5) trên thang 10 hiện tại
    const isAlreadyScale10 =
      f.scoreScale === 10 ||
      f.rating > 5 ||
      hasCriteriaOver5 ||
      Boolean(f.customAnswers) ||
      (Number.isFinite(submittedMs) && submittedMs >= LEGACY_SCALE5_CUTOFF_MS)

    if (isAlreadyScale10) {
      return f.scoreScale === 10 ? f : { ...f, scoreScale: 10 }
    }

    // Chỉ quy đổi các bản ghi thang 5 sao rất cũ trước mốc thang 10
    const isScale5 = f.rating > 0 && f.rating <= 5
    const newRating = isScale5 ? Number((f.rating * 2).toFixed(1)) : f.rating
    const newScores = f.criteriaScores
      ? {
          responsibility:
            f.criteriaScores.responsibility > 0 && f.criteriaScores.responsibility <= 5
              ? Number((f.criteriaScores.responsibility * 2).toFixed(1))
              : f.criteriaScores.responsibility,
          taskDelivery:
            f.criteriaScores.taskDelivery > 0 && f.criteriaScores.taskDelivery <= 5
              ? Number((f.criteriaScores.taskDelivery * 2).toFixed(1))
              : f.criteriaScores.taskDelivery,
          collaboration:
            f.criteriaScores.collaboration > 0 && f.criteriaScores.collaboration <= 5
              ? Number((f.criteriaScores.collaboration * 2).toFixed(1))
              : f.criteriaScores.collaboration,
          initiative:
            f.criteriaScores.initiative > 0 && f.criteriaScores.initiative <= 5
              ? Number((f.criteriaScores.initiative * 2).toFixed(1))
              : f.criteriaScores.initiative,
        }
      : {
          responsibility: newRating,
          taskDelivery: newRating,
          collaboration: newRating,
          initiative: newRating,
        }
    return {
      ...f,
      scoreScale: 10,
      rating: newRating,
      criteriaScores: newScores,
    }
  })
}

export function getStoredSurveyFeedbacks(): SurveyFeedbackItem[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = localStorage.getItem(SURVEY_STORAGE_KEY)
    if (raw === null) {
      // Chỉ giữ lại những phản hồi do người dùng thực sự gửi qua form (id bắt đầu bằng fb-sub-)
      let realUserFeedbacks: SurveyFeedbackItem[] = []
      try {
        const legacyKeys = [
          'issac_all_survey_feedbacks_v4',
          'issac_all_survey_feedbacks_v3',
          'issac_all_survey_feedbacks_v2',
        ]
        for (const k of legacyKeys) {
          const legacy = localStorage.getItem(k)
          if (legacy) {
            const parsed = JSON.parse(legacy)
            if (Array.isArray(parsed)) {
              const real = parsed.filter((f: SurveyFeedbackItem) => f.id?.startsWith('fb-sub-'))
              if (real.length > 0) {
                realUserFeedbacks = real
                break
              }
            }
          }
        }
      } catch {}

      localStorage.setItem(SURVEY_STORAGE_KEY, JSON.stringify(realUserFeedbacks))
      return realUserFeedbacks
    }
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? normalizeFeedbacksToScale10(parsed) : []
  } catch {
    return []
  }
}

export function deleteFeedbacksByEvent(eventName: string): SurveyFeedbackItem[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = localStorage.getItem(SURVEY_STORAGE_KEY)
    const current: SurveyFeedbackItem[] = raw !== null ? (JSON.parse(raw) || []) : []
    if (Array.isArray(current)) {
      const updated = current.filter((f) => f.event !== eventName)
      localStorage.setItem(SURVEY_STORAGE_KEY, JSON.stringify(updated))
      return updated
    }
    return []
  } catch (err) {
    console.error('Failed to delete feedbacks for event:', err)
    return []
  }
}

export const PENDING_SURVEY_FEEDBACKS_KEY = 'issac_pending_survey_feedbacks_v1'

export interface SurveyCloudSyncResult {
  ok: boolean
  pendingCount: number
  error?: string
}

let pendingSurveySync: Promise<any> | null = null
let pendingFeedbackFlushPromise: Promise<SurveyCloudSyncResult> | null = null
let lastLocalSurveyMutationAt = 0

export function getSurveyFeedbackKey(f: Partial<SurveyFeedbackItem>): string {
  if (f?.event && f?.targetMemberCode && f?.evaluatorMemberCode) {
    return `${f.event}::${f.targetMemberCode}::${f.evaluatorMemberCode}`
  }
  return String(f?.id || '')
}

export function mergeSurveyFeedbackLists(
  baseList: SurveyFeedbackItem[],
  incomingList: SurveyFeedbackItem[],
  deletedEventNames: Set<string> = new Set()
): SurveyFeedbackItem[] {
  const fbMap = new Map<string, SurveyFeedbackItem>()
  const upsert = (raw: SurveyFeedbackItem, preferOnEqual: boolean) => {
    if (!raw || deletedEventNames.has(raw.event)) return
    const key = getSurveyFeedbackKey(raw)
    if (!key) return
    const prev = fbMap.get(key)
    if (!prev) {
      fbMap.set(key, raw)
      return
    }
    const prevTs = prev.submittedAt ? Date.parse(prev.submittedAt) : 0
    const nextTs = raw.submittedAt ? Date.parse(raw.submittedAt) : 0
    const safePrev = Number.isFinite(prevTs) ? prevTs : 0
    const safeNext = Number.isFinite(nextTs) ? nextTs : 0
    if (safeNext > safePrev || (preferOnEqual && safeNext >= safePrev)) {
      fbMap.set(key, raw)
    }
  }
  for (const f of baseList || []) upsert(f, false)
  for (const f of incomingList || []) upsert(f, true)
  return normalizeFeedbacksToScale10(Array.from(fbMap.values()))
}

export function getPendingSurveyFeedbacks(): SurveyFeedbackItem[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = localStorage.getItem(PENDING_SURVEY_FEEDBACKS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function getPendingSurveyFeedbackCount(): number {
  return getPendingSurveyFeedbacks().length
}

function persistPendingSurveyFeedbacks(list: SurveyFeedbackItem[]): void {
  if (typeof window === 'undefined') return
  try {
    if (list.length === 0) {
      localStorage.removeItem(PENDING_SURVEY_FEEDBACKS_KEY)
    } else {
      localStorage.setItem(PENDING_SURVEY_FEEDBACKS_KEY, JSON.stringify(list))
    }
  } catch (err) {
    console.error('Failed to persist pending survey feedbacks:', err)
  }
}

export async function flushPendingSurveyFeedbacks(): Promise<SurveyCloudSyncResult> {
  if (typeof window === 'undefined') return { ok: true, pendingCount: 0 }
  if (pendingFeedbackFlushPromise) return pendingFeedbackFlushPromise

  const initialQueue = getPendingSurveyFeedbacks()
  if (initialQueue.length === 0) {
    return { ok: true, pendingCount: 0 }
  }

  const runFlush = (async (): Promise<SurveyCloudSyncResult> => {
    try {
      const queue = getPendingSurveyFeedbacks()
      if (queue.length === 0) return { ok: true, pendingCount: 0 }

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
      const timeoutId = controller ? setTimeout(() => controller.abort(), 12000) : null
      const bodyStr = JSON.stringify({
        action: 'save_survey_feedback',
        surveyFeedback: queue[0],
        surveyFeedbacks: queue,
      })

      let res: Response
      try {
        res = await fetch('/api/db/sync', {
          method: 'POST',
          cache: 'no-store',
          keepalive: bodyStr.length < 56000,
          headers: {
            'Content-Type': 'application/json',
            'x-issac-client-id': getRealtimeClientId(),
            ...getSyncActorHeaders(),
          },
          body: bodyStr,
          ...(controller ? { signal: controller.signal } : {}),
        })
      } finally {
        if (timeoutId) clearTimeout(timeoutId)
      }

      const data = await res.json().catch(() => null)
      if (!res.ok || !data || data.cloudSynced === false) {
        const errMsg =
          data?.error ||
          data?.cloudError ||
          data?.cloudNote ||
          `Đồng bộ khảo sát thất bại (HTTP ${res.status})`
        // Nếu server từ chối vĩnh viễn do phân quyền/tài khoản bị thu hồi -> dừng đẩy lại vòng lặp
        if (res.status === 401 || res.status === 403 || data?.rejected) {
          return { ok: false, pendingCount: getPendingSurveyFeedbacks().length, error: errMsg }
        }
        return { ok: false, pendingCount: getPendingSurveyFeedbacks().length, error: errMsg }
      }

      // Gỡ các phiếu đã đồng bộ xong khỏi hàng đợi (giữ lại nếu người dùng vừa nộp bản mới hơn trong lúc đang gọi API)
      const flushedTsByKey = new Map<string, number>()
      for (const item of queue) {
        const key = getSurveyFeedbackKey(item)
        const ts = item.submittedAt ? Date.parse(item.submittedAt) : 0
        flushedTsByKey.set(key, Number.isFinite(ts) ? ts : 0)
      }
      const latestQueue = getPendingSurveyFeedbacks()
      const remainingQueue = latestQueue.filter((item) => {
        const key = getSurveyFeedbackKey(item)
        const flushedTs = flushedTsByKey.get(key)
        if (flushedTs === undefined) return true
        const curTs = item.submittedAt ? Date.parse(item.submittedAt) : 0
        return (Number.isFinite(curTs) ? curTs : 0) > flushedTs
      })
      persistPendingSurveyFeedbacks(remainingQueue)

      // Hợp nhất danh sách feedbacks chuẩn từ server nếu có thay đổi
      if (Array.isArray(data.surveyFeedbacks)) {
        const localCurrent = getStoredSurveyFeedbacks()
        const merged = mergeSurveyFeedbackLists(localCurrent, [
          ...data.surveyFeedbacks,
          ...remainingQueue,
        ])
        const prevStr = localStorage.getItem(SURVEY_STORAGE_KEY) || '[]'
        const nextStr = JSON.stringify(merged)
        if (prevStr !== nextStr) {
          localStorage.setItem(SURVEY_STORAGE_KEY, nextStr)
          window.dispatchEvent(new Event('storage'))
        }
      }

      invalidateSharedCloudSyncCache()
      emitRealtimeSyncSignal('survey_sync')

      if (remainingQueue.length > 0) {
        return { ok: true, pendingCount: remainingQueue.length }
      }
      return { ok: true, pendingCount: 0 }
    } catch (err: any) {
      const msg =
        err?.name === 'AbortError'
          ? 'Mạng chậm hoặc hết thời gian chờ máy chủ. Phiếu đã được lưu tạm và sẽ tự đồng bộ lại.'
          : err?.message || 'Không thể kết nối máy chủ. Phiếu đã được lưu tạm và sẽ tự đồng bộ lại.'
      return { ok: false, pendingCount: getPendingSurveyFeedbacks().length, error: msg }
    } finally {
      pendingFeedbackFlushPromise = null
    }
  })()

  pendingFeedbackFlushPromise = runFlush
  return runFlush
}

// Đồng bộ dữ liệu khảo sát đa thiết bị qua Supabase Cloud API và BroadcastChannel
export function syncSurveyToCloud(payload: Record<string, any>): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)
  lastLocalSurveyMutationAt = Date.now()
  try {
    const bodyStr = JSON.stringify(payload)
    const p = fetch('/api/db/sync', {
      method: 'POST',
      cache: 'no-store',
      keepalive: bodyStr.length < 56000,
      headers: {
        'Content-Type': 'application/json',
        'x-issac-client-id': getRealtimeClientId(),
        ...getSyncActorHeaders(),
      },
      body: bodyStr,
    })
      .then(async (res) => {
        if (!res.ok) return false
        const data = await res.json().catch(() => null)
        if (data && data.cloudSynced === false) return false
        invalidateSharedCloudSyncCache()
        emitRealtimeSyncSignal('survey_sync')
        return true
      })
      .catch((e) => {
        console.error('Survey cloud sync notice:', e)
        return false
      })
      .finally(() => {
        if (pendingSurveySync === p) {
          pendingSurveySync = null
        }
      })
    pendingSurveySync = p
    return p
  } catch (err) {
    console.error('Failed to trigger survey cloud sync:', err)
    return Promise.resolve(false)
  }
}

export function saveAndSyncSurveyFeedback(item: SurveyFeedbackItem): {
  feedbacks: SurveyFeedbackItem[]
  syncPromise: Promise<SurveyCloudSyncResult>
} {
  const normalizedItem: SurveyFeedbackItem = {
    ...item,
    scoreScale: 10,
  }
  if (typeof window === 'undefined') {
    return {
      feedbacks: INITIAL_SURVEY_FEEDBACKS,
      syncPromise: Promise.resolve({ ok: false, pendingCount: 0, error: 'SSR environment' }),
    }
  }
  try {
    lastLocalSurveyMutationAt = Date.now()
    const current = getStoredSurveyFeedbacks()
    const itemKey = getSurveyFeedbackKey(normalizedItem)
    const filtered = current.filter((f) => getSurveyFeedbackKey(f) !== itemKey)
    const updated = [normalizedItem, ...filtered]
    localStorage.setItem(SURVEY_STORAGE_KEY, JSON.stringify(updated))

    const currentPending = getPendingSurveyFeedbacks().filter(
      (f) => getSurveyFeedbackKey(f) !== itemKey
    )
    persistPendingSurveyFeedbacks([normalizedItem, ...currentPending])

    window.dispatchEvent(new Event('storage'))
    const syncPromise = flushPendingSurveyFeedbacks()
    return { feedbacks: updated, syncPromise }
  } catch (err: any) {
    console.error('Failed to save survey feedback:', err)
    return {
      feedbacks: INITIAL_SURVEY_FEEDBACKS,
      syncPromise: Promise.resolve({
        ok: false,
        pendingCount: getPendingSurveyFeedbacks().length,
        error: err?.message || 'Lỗi lưu phản hồi khảo sát',
      }),
    }
  }
}

export function saveNewSurveyFeedback(item: SurveyFeedbackItem): SurveyFeedbackItem[] {
  return saveAndSyncSurveyFeedback(item).feedbacks
}

export function getStoredSurveyEvents(): SurveyEventItem[] {
  if (typeof window === 'undefined') return INITIAL_SURVEY_EVENTS
  try {
    const deletedIds = getDeletedSurveyEventIds()
    const raw = localStorage.getItem(SURVEY_EVENTS_STORAGE_KEY)

    // Nếu chưa từng có dữ liệu lưu và chưa có ID nào bị xóa -> Khởi tạo mặc định lần đầu
    if (raw === null && deletedIds.size === 0) {
      localStorage.setItem(SURVEY_EVENTS_STORAGE_KEY, JSON.stringify(INITIAL_SURVEY_EVENTS))
      return [...INITIAL_SURVEY_EVENTS]
    }

    let events: SurveyEventItem[] = []
    if (raw) {
      try {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          events = parsed.filter((e) => e && e.id && !deletedIds.has(e.id))
        }
      } catch (err) {
        console.error('Error parsing stored survey events:', err)
      }
    }

    return events
  } catch (err) {
    console.error('Failed to get survey events:', err)
    return []
  }
}

export function saveNewSurveyEvent(item: SurveyEventItem): SurveyEventItem[] {
  if (typeof window === 'undefined') return [item]
  try {
    removeDeletedSurveyEventId(item.id)
    const stampedItem: SurveyEventItem = {
      ...item,
      updatedAt: item.updatedAt || new Date().toISOString(),
    }
    const current = getStoredSurveyEvents()
    const filtered = current.filter(
      (e) => e.id !== stampedItem.id && e.name.toLowerCase() !== stampedItem.name.toLowerCase()
    )
    const updated = [stampedItem, ...filtered]
    localStorage.setItem(SURVEY_EVENTS_STORAGE_KEY, JSON.stringify(updated))

    void syncSurveyToCloud({
      action: 'save_survey_event',
      surveyEvent: stampedItem,
      surveyEvents: updated,
      deletedSurveyEventIds: Array.from(getDeletedSurveyEventIds()),
    })

    window.dispatchEvent(new Event('storage'))
    return updated
  } catch (err) {
    console.error('Failed to save survey event:', err)
    return [item]
  }
}

export function updateSurveyEvent(
  id: string,
  updates: Partial<Omit<SurveyEventItem, 'id' | 'createdAt'>>
): SurveyEventItem[] {
  if (typeof window === 'undefined') return []
  try {
    const current = getStoredSurveyEvents()
    const existing = current.find((e) => e.id === id)
    if (!existing) return current

    const previousName = existing.name
    const nextName =
      typeof updates.name === 'string' && updates.name.trim()
        ? updates.name.trim()
        : previousName
    const nextDate = updates.date !== undefined ? updates.date : existing.date
    const nextEndDate = updates.endDate !== undefined ? updates.endDate : existing.endDate
    const nowIso = new Date().toISOString()

    const updatedItem: SurveyEventItem = {
      ...existing,
      ...updates,
      name: nextName,
      date: nextDate,
      endDate: nextEndDate || undefined,
      description:
        updates.description !== undefined
          ? updates.description.trim() || existing.description
          : existing.description,
      targetGroup:
        updates.targetGroup !== undefined
          ? updates.targetGroup.trim() || existing.targetGroup
          : existing.targetGroup,
      updatedAt: nowIso,
    }

    const updated = current.map((e) => (e.id === id ? updatedItem : e))
    localStorage.setItem(SURVEY_EVENTS_STORAGE_KEY, JSON.stringify(updated))

    // Nếu BCN đổi tên sự kiện, di chuyển đồng bộ nhận xét & câu hỏi mở rộng theo tên mới
    let migratedFeedbacks: SurveyFeedbackItem[] | undefined
    let migratedCustomQuestions: Record<string, SurveyQuestionItem[]> | undefined
    if (previousName && nextName && previousName !== nextName) {
      try {
        const currentFeedbacks = getStoredSurveyFeedbacks()
        if (currentFeedbacks.some((f) => f.event === previousName)) {
          migratedFeedbacks = currentFeedbacks.map((f) =>
            f.event === previousName ? { ...f, event: nextName } : f
          )
          localStorage.setItem(SURVEY_STORAGE_KEY, JSON.stringify(migratedFeedbacks))
        }
        const prevQKey = `${SURVEY_QUESTIONS_STORAGE_KEY}_${previousName}`
        const nextQKey = `${SURVEY_QUESTIONS_STORAGE_KEY}_${nextName}`
        const prevQRaw = localStorage.getItem(prevQKey)
        if (prevQRaw) {
          localStorage.setItem(nextQKey, prevQRaw)
          localStorage.removeItem(prevQKey)
          try {
            const parsedQ = JSON.parse(prevQRaw)
            if (Array.isArray(parsedQ)) {
              migratedCustomQuestions = { [nextName]: parsedQ }
            }
          } catch {}
        }
      } catch (migErr) {
        console.error('Error migrating renamed survey event data:', migErr)
      }
    }

    void syncSurveyToCloud({
      action: 'update_survey_event',
      surveyEventId: id,
      previousEventName: previousName !== nextName ? previousName : undefined,
      surveyEvent: updatedItem,
      surveyEvents: updated,
      ...(migratedFeedbacks ? { surveyFeedbacks: migratedFeedbacks } : {}),
      ...(migratedCustomQuestions ? { surveyCustomQuestions: migratedCustomQuestions } : {}),
    })

    window.dispatchEvent(new Event('storage'))
    return updated
  } catch (err) {
    console.error('Failed to update survey event:', err)
    return []
  }
}

export function updateSurveyEventStatus(id: string, status: 'active' | 'closed'): SurveyEventItem[] {
  return updateSurveyEvent(id, { status })
}

export function deleteSurveyEvent(id: string): SurveyEventItem[] {
  if (typeof window === 'undefined') return []
  try {
    const current = getStoredSurveyEvents()
    const targetEvent = current.find((e) => e.id === id)
    addDeletedSurveyEventId(id)
    const updated = current.filter((e) => e.id !== id)
    localStorage.setItem(SURVEY_EVENTS_STORAGE_KEY, JSON.stringify(updated))

    // Dọn dẹp sạch sẽ toàn bộ dữ liệu phụ thuộc của sự kiện bị xóa
    if (targetEvent) {
      try {
        localStorage.removeItem(`issac_survey_evaluations_${encodeURIComponent(targetEvent.name)}`)
        localStorage.removeItem(`issac_survey_evaluations_v5_${encodeURIComponent(targetEvent.name)}`)
        localStorage.removeItem(`${SURVEY_QUESTIONS_STORAGE_KEY}_${targetEvent.id}`)
        localStorage.removeItem(`${SURVEY_QUESTIONS_STORAGE_KEY}_${encodeURIComponent(targetEvent.name)}`)
        deleteFeedbacksByEvent(targetEvent.name)
      } catch (cleanErr) {
        console.error('Error cleaning event artifacts:', cleanErr)
      }
    }

    // Đẩy cập nhật xóa sự kiện lên Cloud tức thì để điện thoại và các thiết bị khác nhận ngay
    syncSurveyToCloud({
      action: 'delete_survey_event',
      surveyEventId: id,
      surveyEventName: targetEvent?.name,
      surveyEvents: updated,
      deletedSurveyEventIds: Array.from(getDeletedSurveyEventIds()),
    })

    window.dispatchEvent(new Event('storage'))
    return updated
  } catch (err) {
    console.error('Failed to delete survey event:', err)
    return []
  }
}

export function getStoredCustomQuestions(eventId: string): SurveyQuestionItem[] {
  if (typeof window === 'undefined') return DEFAULT_EVENT_CUSTOM_QUESTIONS
  try {
    const raw = localStorage.getItem(`${SURVEY_QUESTIONS_STORAGE_KEY}_${eventId}`)
    if (!raw) {
      return DEFAULT_EVENT_CUSTOM_QUESTIONS
    }
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (q) => q.id !== 'q-custom-2' && !q.title.includes('Mức độ sẵn sàng tiếp tục đồng hành')
      )
    }
    return DEFAULT_EVENT_CUSTOM_QUESTIONS
  } catch {
    return DEFAULT_EVENT_CUSTOM_QUESTIONS
  }
}

export function saveCustomQuestions(eventId: string, questions: SurveyQuestionItem[]): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(`${SURVEY_QUESTIONS_STORAGE_KEY}_${eventId}`, JSON.stringify(questions))

    syncSurveyToCloud({
      action: 'save_survey_custom_questions',
      surveyCustomQuestions: { [eventId]: questions },
    })

    window.dispatchEvent(new Event('storage'))
  } catch (err) {
    console.error('Failed to save custom questions:', err)
  }
}

// Hàm hợp nhất dữ liệu khảo sát từ Supabase Cloud vào LocalStorage khi chạy sync đa thiết bị
export function applyCloudSurveyData(cloudData: {
  surveyEvents?: SurveyEventItem[]
  surveyFeedbacks?: SurveyFeedbackItem[]
  deletedSurveyEventIds?: string[]
  surveyCustomQuestions?: Record<string, SurveyQuestionItem[]>
}): void {
  if (typeof window === 'undefined' || !cloudData) return
  if (pendingSurveySync || pendingFeedbackFlushPromise || Date.now() - lastLocalSurveyMutationAt < 2500) {
    return
  }
  let changed = false

  try {
    // 1. Cập nhật danh sách ID sự kiện đã xóa từ cloud (Tombstones)
    if (Array.isArray(cloudData.deletedSurveyEventIds) && cloudData.deletedSurveyEventIds.length > 0) {
      const currentDelSet = getDeletedSurveyEventIds()
      let addedDel = false
      cloudData.deletedSurveyEventIds.forEach((id) => {
        if (!currentDelSet.has(id)) {
          currentDelSet.add(id)
          addedDel = true
        }
      })
      if (addedDel) {
        localStorage.setItem(SURVEY_DELETED_EVENTS_STORAGE_KEY, JSON.stringify(Array.from(currentDelSet)))
        changed = true
      }
    }

    const deletedIds = getDeletedSurveyEventIds()

    // 2. Cập nhật danh sách sự kiện khảo sát từ cloud
    if (Array.isArray(cloudData.surveyEvents)) {
      const cleanEvents = cloudData.surveyEvents.filter((e) => e && e.id && !deletedIds.has(e.id))
      const currentLocal = localStorage.getItem(SURVEY_EVENTS_STORAGE_KEY)
      const currentStr = currentLocal || '[]'
      const newStr = JSON.stringify(cleanEvents)
      if (currentStr !== newStr) {
        localStorage.setItem(SURVEY_EVENTS_STORAGE_KEY, newStr)
        changed = true
      }
    }

    // 3. Hợp nhất danh sách nhận xét khảo sát 2 chiều (bảo toàn phiếu chưa đẩy xong + giữ bản mới nhất)
    if (Array.isArray(cloudData.surveyFeedbacks)) {
      const currentFbStr = localStorage.getItem(SURVEY_STORAGE_KEY)
      let localFbList: SurveyFeedbackItem[] = []
      if (currentFbStr) {
        try {
          const parsed = JSON.parse(currentFbStr)
          if (Array.isArray(parsed)) localFbList = parsed
        } catch {}
      }

      const deletedEventNames = new Set(
        getStoredSurveyEvents()
          .filter((e) => deletedIds.has(e.id))
          .map((e) => e.name)
      )
      const pendingLocal = getPendingSurveyFeedbacks()
      const mergedCloudAndLocal = mergeSurveyFeedbackLists(
        localFbList,
        [...cloudData.surveyFeedbacks, ...pendingLocal],
        deletedEventNames
      )

      const newFbStr = JSON.stringify(mergedCloudAndLocal)
      if ((currentFbStr || '[]') !== newFbStr) {
        localStorage.setItem(SURVEY_STORAGE_KEY, newFbStr)
        changed = true
      }
    }

    // 4. Cập nhật câu hỏi khảo sát từ cloud
    if (cloudData.surveyCustomQuestions && typeof cloudData.surveyCustomQuestions === 'object') {
      Object.entries(cloudData.surveyCustomQuestions).forEach(([eventId, questions]) => {
        if (Array.isArray(questions)) {
          const key = `${SURVEY_QUESTIONS_STORAGE_KEY}_${eventId}`
          const cur = localStorage.getItem(key)
          const newStr = JSON.stringify(questions)
          if (cur !== newStr) {
            localStorage.setItem(key, newStr)
            changed = true
          }
        }
      })
    }

    if (changed) {
      window.dispatchEvent(new Event('storage'))
    }
  } catch (err) {
    console.error('Error applying cloud survey data:', err)
  }
}

export const EVENT_EVALS_PREFIX = 'issac_survey_evaluations_v6_'

export function getSurveyDraftStorageKey(eventName: string, userIdentity?: string): string {
  const safeUser = encodeURIComponent((userIdentity || 'guest').trim() || 'guest')
  const safeEvent = encodeURIComponent(eventName || '')
  return `${EVENT_EVALS_PREFIX}${safeUser}_${safeEvent}`
}

export function getStoredEventEvaluations(eventName: string, userIdentity?: string): Record<string, any> | null {
  if (typeof window === 'undefined') return null
  try {
    const key = getSurveyDraftStorageKey(eventName, userIdentity)
    const raw = localStorage.getItem(key)
    if (raw) {
      return JSON.parse(raw)
    }
    return null
  } catch {
    return null
  }
}

export function saveStoredEventEvaluations(
  eventName: string,
  evals: Record<string, any>,
  userIdentity?: string
): void {
  if (typeof window === 'undefined') return
  try {
    const key = getSurveyDraftStorageKey(eventName, userIdentity)
    localStorage.setItem(key, JSON.stringify(evals))
    window.dispatchEvent(new Event('storage'))
  } catch (err) {
    console.error('Failed to save event evaluations:', err)
  }
}


