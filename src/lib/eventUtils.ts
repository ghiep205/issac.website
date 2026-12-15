// ============================================================
// iSSAC_Web - Event Date & Registration Lifecycle Utilities
// Nguồn chân lý thống nhất cho Client và Server theo giờ Việt Nam (UTC+7)
// ============================================================

import { getVietnamTimeParts } from './vietnamTime'

export interface EventLifecycleShape {
  id?: string
  title?: string
  date?: string
  startTime?: string
  endTime?: string
  isFinalized?: boolean
  allowRegistration?: boolean
  maxAttendees?: number
  registeredMemberCodes?: string[]
}

export type EventClosedReasonCode =
  | 'not_found'
  | 'finalized'
  | 'expired'
  | 'registration_disabled'
  | 'full'

export interface EventClosedCheckResult {
  closed: boolean
  code: EventClosedReasonCode | null
  message: string
}

/**
 * Chuẩn hóa chuỗi ngày sự kiện ("DD/MM/YYYY" hoặc "YYYY-MM-DD") sang "YYYY-MM-DD".
 * Kiểm tra tính hợp lệ thực tế theo lịch (tránh 31/02, tháng > 12...).
 */
export function parseEventIsoDate(dateStr?: string | null): string | null {
  if (!dateStr || typeof dateStr !== 'string') return null
  const trimmed = dateStr.trim()
  if (!trimmed) return null

  let year: number
  let month: number
  let day: number

  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (slashMatch) {
    day = Number(slashMatch[1])
    month = Number(slashMatch[2])
    year = Number(slashMatch[3])
  } else {
    const dashMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/)
    if (!dashMatch) return null
    year = Number(dashMatch[1])
    month = Number(dashMatch[2])
    day = Number(dashMatch[3])
  }

  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null
  }

  const probe = new Date(Date.UTC(year, month - 1, day))
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null
  }

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * Lấy ngày hôm nay theo múi giờ Việt Nam (Asia/Ho_Chi_Minh) dạng "YYYY-MM-DD".
 */
export function getVietnamTodayIsoDate(referenceDate?: Date): string {
  const parts = getVietnamTimeParts(referenceDate)
  return `${parts.year}-${parts.month}-${parts.day}`
}

/**
 * Kiểm tra sự kiện đã HẾT NGÀY TỔ CHỨC hay chưa theo giờ Việt Nam (UTC+7).
 * Ví dụ: Sự kiện ngày 26/11/2026 sẽ hết hạn từ 00:00 ngày 27/11/2026 (giờ VN).
 */
export function isEventPastDate(
  event?: Pick<EventLifecycleShape, 'date'> | null,
  referenceDate?: Date
): boolean {
  if (!event) return false
  const eventIso = parseEventIsoDate(event.date)
  if (!eventIso) return false
  const todayIso = getVietnamTodayIsoDate(referenceDate)
  return eventIso < todayIso
}

/**
 * Sự kiện đã kết thúc do Ban Chủ nhiệm chốt sổ hoặc đã qua ngày tổ chức.
 */
export function isEventFinalizedOrExpired(
  event?: Pick<EventLifecycleShape, 'date' | 'isFinalized'> | null,
  referenceDate?: Date
): boolean {
  if (!event) return false
  return Boolean(event.isFinalized || isEventPastDate(event, referenceDate))
}

/**
 * Sự kiện còn đang mở phiên trực tiếp (chưa chốt sổ và chưa qua ngày tổ chức).
 */
export function isEventLiveSession(
  event?: Pick<EventLifecycleShape, 'date' | 'isFinalized'> | null,
  referenceDate?: Date
): boolean {
  if (!event) return false
  return !event.isFinalized && !isEventPastDate(event, referenceDate)
}

/**
 * Kiểm tra xem sự kiện có đang bị đóng đăng ký / cấp vé hay không.
 */
export function getEventRegistrationStatus(
  event?: EventLifecycleShape | null,
  options?: {
    checkCapacity?: boolean
    referenceDate?: Date
  }
): EventClosedCheckResult {
  if (!event) {
    return {
      closed: true,
      code: 'not_found',
      message: 'Không tìm thấy sự kiện!',
    }
  }

  const titleLabel = event.title ? `"${event.title}" ` : ''

  if (event.isFinalized) {
    return {
      closed: true,
      code: 'finalized',
      message: `Sự kiện ${titleLabel}đã kết thúc và chốt sổ điểm danh, cổng đăng ký và cấp vé đã đóng!`,
    }
  }

  if (isEventPastDate(event, options?.referenceDate)) {
    return {
      closed: true,
      code: 'expired',
      message: `Sự kiện ${titleLabel}(ngày ${event.date}) đã hết ngày tổ chức, không thể đăng ký hoặc lấy vé nữa!`,
    }
  }

  if (event.allowRegistration === false) {
    return {
      closed: true,
      code: 'registration_disabled',
      message: `Sự kiện ${titleLabel}không mở cổng đăng ký trước.`,
    }
  }

  if (options?.checkCapacity) {
    const registeredCount = event.registeredMemberCodes?.length || 0
    if (event.maxAttendees && event.maxAttendees > 0 && registeredCount >= event.maxAttendees) {
      return {
        closed: true,
        code: 'full',
        message: 'Sự kiện đã đạt số lượng đăng ký tối đa!',
      }
    }
  }

  return {
    closed: false,
    code: null,
    message: '',
  }
}

/**
 * Kiểm tra sự kiện còn cho phép thành viên tự điểm danh / lấy vé QR tại hội trường hay không.
 */
export function getEventTicketAndCheckinStatus(
  event?: Pick<EventLifecycleShape, 'title' | 'date' | 'isFinalized'> | null,
  referenceDate?: Date
): EventClosedCheckResult {
  if (!event) {
    return {
      closed: true,
      code: 'not_found',
      message: 'Không tìm thấy sự kiện!',
    }
  }

  const titleLabel = event.title ? `"${event.title}" ` : ''

  if (event.isFinalized) {
    return {
      closed: true,
      code: 'finalized',
      message: `Sự kiện ${titleLabel}đã kết thúc và chốt sổ điểm danh, không thể lấy vé QR hoặc điểm danh thêm!`,
    }
  }

  if (isEventPastDate(event, referenceDate)) {
    return {
      closed: true,
      code: 'expired',
      message: `Sự kiện ${titleLabel}(ngày ${event.date}) đã hết ngày tổ chức, không thể lấy vé hoặc điểm danh nữa!`,
    }
  }

  return {
    closed: false,
    code: null,
    message: '',
  }
}

/**
 * Sắp xếp sự kiện cho Cổng Đăng Ký / Quản trị:
 * - Sự kiện đang mở (hôm nay / sắp tới) lên đầu theo ngày gần nhất trước
 * - Sự kiện đã hết hạn / đã chốt sổ xuống dưới theo ngày mới nhất trước
 */
export function sortEventsByLifecycle<T extends Pick<EventLifecycleShape, 'date' | 'isFinalized'>>(
  events: T[],
  referenceDate?: Date
): T[] {
  return [...events].sort((a, b) => {
    const aClosed = isEventFinalizedOrExpired(a, referenceDate)
    const bClosed = isEventFinalizedOrExpired(b, referenceDate)
    if (aClosed !== bClosed) return aClosed ? 1 : -1

    const aIso = parseEventIsoDate(a.date) || ''
    const bIso = parseEventIsoDate(b.date) || ''
    if (!aIso && !bIso) return 0
    if (!aIso) return 1
    if (!bIso) return -1

    // Đang mở: sự kiện diễn ra gần nhất lên trước (tăng dần)
    // Đã kết thúc: sự kiện mới diễn ra gần đây lên trước (giảm dần)
    return aClosed ? bIso.localeCompare(aIso) : aIso.localeCompare(bIso)
  })
}
