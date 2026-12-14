// ============================================================
// iSSAC_Web - Media Plan Approval Data Model & Helpers
// Quản lý ấn phẩm / kế hoạch truyền thông (Core TT gửi, BCN duyệt)
// ============================================================

import { getVietnamTimeParts, VIETNAM_TIMEZONE } from './vietnamTime'

export type MediaPlanType = 'Thiết kế' | 'Bài viết' | 'Video' | 'Album ảnh' | 'Khác'

export const MEDIA_PLAN_TYPES: MediaPlanType[] = [
  'Thiết kế',
  'Bài viết',
  'Video',
  'Album ảnh',
  'Khác',
]

export type MediaPlanStatus = 'pending' | 'needs_revision' | 'approved'

export interface MediaPlanItem {
  id: string
  title: string
  type: MediaPlanType
  linkUrl: string
  deadlineAt: string // YYYY-MM-DDTHH:mm (giờ Việt Nam UTC+7)
  status: MediaPlanStatus
  bcnFeedback?: string
  feedbackByName?: string
  feedbackAt?: string
  submittedById: string
  submittedByName: string
  submittedByCode?: string
  submittedAt: string // "HH:mm DD/MM/YYYY" (giờ Việt Nam)
  approvedById?: string
  approvedByName?: string
  approvedAt?: string // "HH:mm DD/MM/YYYY" (giờ Việt Nam)
  createdAt: number
  updatedAt: number
}

export interface MediaApprovalNotification {
  id: string
  notificationType?: 'approved' | 'needs_revision'
  mediaPlanId: string
  mediaTitle: string
  mediaType: MediaPlanType
  mediaLink?: string
  feedback?: string
  approvedBy: string
  approvedAt: string
  createdAtMs: number
  message: string
  readByUserIds: string[]
}

export function normalizeMediaPlanType(raw: unknown): MediaPlanType {
  const val = String(raw || '').trim()
  if ((MEDIA_PLAN_TYPES as string[]).includes(val)) {
    return val as MediaPlanType
  }
  return 'Thiết kế'
}

/**
 * Chuẩn hóa liên kết ấn phẩm: chỉ chấp nhận http:// hoặc https:// để chống XSS/javascript: URI.
 * Trả về '' nếu người dùng để trống, null nếu đường dẫn không hợp lệ.
 */
export function normalizeMediaLinkUrl(raw: unknown): string | null {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return ''
  let candidate = trimmed
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    candidate = `https://${candidate}`
  }
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}

/**
 * Chuyển chuỗi deadline về milliseconds chuẩn theo múi giờ Việt Nam (UTC+7).
 */
export function parseMediaDeadlineMs(deadlineAt?: string | null): number {
  const raw = String(deadlineAt || '').trim()
  if (!raw) return 0

  const bareMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/)
  if (bareMatch) {
    const [, y, m, d, hh, mm, ss] = bareMatch
    const sec = ss || '00'
    const ms = Date.parse(`${y}-${m}-${d}T${hh}:${mm}:${sec}+07:00`)
    return Number.isFinite(ms) ? ms : 0
  }

  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Chuyển đổi mọi mốc thời gian sang giá trị input `datetime-local` (`YYYY-MM-DDTHH:mm`) theo giờ Việt Nam.
 */
export function toVietnamDateTimeLocalValue(input?: Date | string | number | null): string {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.trim())) {
    return input.trim()
  }
  const p = getVietnamTimeParts(input || undefined)
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

/**
 * Giá trị mặc định cho ô "Cần duyệt trước (giờ Việt Nam)" khi mở form Thêm ấn phẩm (+3 giờ từ hiện tại VN).
 */
export function getDefaultMediaDeadlineInput(): string {
  const future = new Date(Date.now() + 3 * 60 * 60 * 1000)
  return toVietnamDateTimeLocalValue(future)
}

/**
 * Định dạng hiển thị cột "CẦN DUYỆT TRƯỚC": { time: "15:00", date: "14/12/2026", sortMs }
 */
export function formatMediaDeadlineParts(deadlineAt?: string | null): {
  time: string
  date: string
  sortMs: number
  isOverdue: boolean
} {
  const sortMs = parseMediaDeadlineMs(deadlineAt)
  if (!deadlineAt || !sortMs) {
    return { time: '--:--', date: '--/--/----', sortMs: 0, isOverdue: false }
  }
  const partsFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: VIETNAM_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
  })
  const map: Record<string, string> = {}
  for (const part of partsFormatter.formatToParts(new Date(sortMs))) {
    map[part.type] = part.value
  }
  return {
    time: `${map.hour || '00'}:${map.minute || '00'}`,
    date: `${map.day || '01'}/${map.month || '01'}/${map.year || '2026'}`,
    sortMs,
    isOverdue: Date.now() > sortMs,
  }
}

export function getMediaNotificationReaderIds(user?: {
  id?: string | null
  memberCode?: string | null
} | null): string[] {
  if (!user) return []
  const ids: string[] = []
  if (user.id && String(user.id).trim()) {
    ids.push(`uid:${String(user.id).trim().toLowerCase()}`)
  }
  if (
    user.memberCode &&
    String(user.memberCode).trim() &&
    String(user.memberCode).trim().toLowerCase() !== 'staff-001'
  ) {
    ids.push(`mc:${String(user.memberCode).trim().toLowerCase()}`)
  }
  return ids
}

export function hasUserReadMediaNotification(
  notification: MediaApprovalNotification | null | undefined,
  user?: { id?: string | null; memberCode?: string | null } | null
): boolean {
  if (!notification || !user) return false
  const readerKeys = getMediaNotificationReaderIds(user)
  if (readerKeys.length === 0) return false
  const readSet = new Set((notification.readByUserIds || []).map((v) => String(v || '').toLowerCase()))
  return readerKeys.some((k) => readSet.has(k))
}

export function getUnreadMediaNotificationsForUser(
  notifications: MediaApprovalNotification[],
  user?: { id?: string | null; memberCode?: string | null } | null
): MediaApprovalNotification[] {
  if (!Array.isArray(notifications) || !user) return []
  return notifications
    .filter((n) => n?.id && !hasUserReadMediaNotification(n, user))
    .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0))
}

export function mergeMediaPlans(
  localList: MediaPlanItem[],
  incomingList: MediaPlanItem[],
  deletedIds: Set<string> = new Set()
): MediaPlanItem[] {
  const map = new Map<string, MediaPlanItem>()

  for (const item of incomingList || []) {
    if (item?.id && !deletedIds.has(item.id)) {
      map.set(item.id, item)
    }
  }

  for (const item of localList || []) {
    if (!item?.id || deletedIds.has(item.id)) continue
    const existing = map.get(item.id)
    if (!existing) {
      map.set(item.id, item)
      continue
    }
    const localTs = Number(item.updatedAt || item.createdAt || 0)
    const incomingTs = Number(existing.updatedAt || existing.createdAt || 0)
    if (localTs > incomingTs) {
      map.set(item.id, { ...existing, ...item })
    }
  }

  return Array.from(map.values()).sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
}

export function mergeMediaNotifications(
  localList: MediaApprovalNotification[],
  incomingList: MediaApprovalNotification[],
  activePlanIds?: Set<string>
): MediaApprovalNotification[] {
  const map = new Map<string, MediaApprovalNotification>()

  const upsert = (n: MediaApprovalNotification) => {
    if (!n?.id) return
    if (activePlanIds && n.mediaPlanId && !activePlanIds.has(n.mediaPlanId)) return
    const prev = map.get(n.id)
    if (!prev) {
      map.set(n.id, {
        ...n,
        readByUserIds: Array.from(new Set(Array.isArray(n.readByUserIds) ? n.readByUserIds : [])),
      })
      return
    }
    const mergedReaders = Array.from(
      new Set([
        ...(Array.isArray(prev.readByUserIds) ? prev.readByUserIds : []),
        ...(Array.isArray(n.readByUserIds) ? n.readByUserIds : []),
      ])
    )
    const keepIncoming = Number(n.createdAtMs || 0) >= Number(prev.createdAtMs || 0)
    map.set(n.id, {
      ...(keepIncoming ? prev : n),
      ...(keepIncoming ? n : prev),
      readByUserIds: mergedReaders,
    })
  }

  for (const n of incomingList || []) upsert(n)
  for (const n of localList || []) upsert(n)

  return Array.from(map.values())
    .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0))
    .slice(0, 50)
}
