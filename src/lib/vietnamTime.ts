// ============================================================
// iSSAC_Web - Vietnam Real-Time Clock & History Formatter
// Múi giờ chuẩn: Asia/Ho_Chi_Minh (UTC+7)
// Đảm bảo tính toán chính xác tuyệt đối trên cả Client (Trình duyệt) và Server (Node/Next.js/Vercel)
// ============================================================

export const VIETNAM_TIMEZONE = 'Asia/Ho_Chi_Minh'

const VIETNAM_PARTS_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: VIETNAM_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour12: false,
})

const NORMALIZED_HISTORY_TS_CACHE = new Map<string, string>()

export interface VietnamTimeParts {
  hour: string
  minute: string
  second: string
  day: string
  month: string
  year: string
}

/**
 * Trích xuất các thành phần thời gian chuẩn xác theo Múi giờ Việt Nam (UTC+7)
 */
export function getVietnamTimeParts(inputDate?: Date | string | number): VietnamTimeParts {
  let d: Date

  if (!inputDate) {
    d = new Date()
  } else if (inputDate instanceof Date) {
    d = inputDate
  } else if (typeof inputDate === 'number') {
    d = new Date(inputDate)
  } else if (typeof inputDate === 'string') {
    const trimmed = inputDate.trim()
    if (trimmed === 'Vừa xong' || !trimmed) {
      d = new Date()
    } else if (/^\d{10,13}$/.test(trimmed)) {
      d = new Date(Number(trimmed))
    } else {
      // 1. Phân tích chuỗi có cấu trúc "HH:mm DD/MM/YYYY" hoặc "HH:mm:ss DD/MM/YYYY"
      const hmMatch = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
      if (hmMatch) {
        const [, hour, minute, second, day, month, year] = hmMatch
        const sec = second ? Number(second) : 0
        const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${hour.padStart(2, '0')}:${minute.padStart(2, '0')}:${String(sec).padStart(2, '0')}+07:00`
        const parsed = new Date(iso)
        d = isNaN(parsed.getTime()) ? new Date() : parsed
      } else {
        // 2. Phân tích chuỗi có cấu trúc "DD/MM/YYYY HH:mm" hoặc "DD/MM/YYYY"
        const dmMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)
        if (dmMatch) {
          const [, day, month, year, hour, minute, second] = dmMatch
          const h = hour ? hour.padStart(2, '0') : '00'
          const m = minute ? minute.padStart(2, '0') : '00'
          const s = second ? second.padStart(2, '0') : '00'
          const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${h}:${m}:${s}+07:00`
          const parsed = new Date(iso)
          d = isNaN(parsed.getTime()) ? new Date() : parsed
        } else {
          // 3. Phân tích chuỗi dạng SQL / Sổ cái không kèm múi giờ ("YYYY-MM-DD HH:mm:ss" hoặc "YYYY-MM-DD HH:mm")
          // Mặc định chuỗi nội bộ không có hậu tố múi giờ là giờ Việt Nam (UTC+7), tránh bị server UTC cộng sai +7h
          const sqlMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/)
          if (sqlMatch) {
            const [, year, month, day, hour, minute, second] = sqlMatch
            const s = second ? second.padStart(2, '0') : '00'
            const iso = `${year}-${month}-${day}T${hour}:${minute}:${s}+07:00`
            const parsed = new Date(iso)
            d = isNaN(parsed.getTime()) ? new Date() : parsed
          } else {
            // 4. Fallback cho ISO datetime có múi giờ (Z / +07:00 / ...) hoặc dạng chuẩn khác
            const parsed = new Date(trimmed)
            d = isNaN(parsed.getTime()) ? new Date() : parsed
          }
        }
      }
    }
  } else {
    d = new Date()
  }

  const parts = VIETNAM_PARTS_FORMATTER.formatToParts(d)
  const map: Record<string, string> = {}
  for (const part of parts) {
    map[part.type] = part.value
  }

  return {
    hour: map.hour || '00',
    minute: map.minute || '00',
    second: map.second || '00',
    day: map.day || '01',
    month: map.month || '01',
    year: map.year || '2026',
  }
}

/**
 * Lấy chuỗi ngày giờ hiện tại chuẩn giờ Việt Nam: "HH:mm DD/MM/YYYY" (VD: "21:30 17/10/2026")
 */
export function getVietnamNowFormatted(): string {
  const p = getVietnamTimeParts()
  return `${p.hour}:${p.minute} ${p.day}/${p.month}/${p.year}`
}

/**
 * Lấy giờ phút hiện tại chuẩn giờ Việt Nam: "HH:mm" (VD: "21:30")
 */
export function getVietnamNowTimeFormatted(): string {
  const p = getVietnamTimeParts()
  return `${p.hour}:${p.minute}`
}

/**
 * Lấy ngày tháng năm hiện tại chuẩn giờ Việt Nam: "DD/MM/YYYY" (VD: "17/10/2026")
 */
export function getVietnamNowDateFormatted(): string {
  const p = getVietnamTimeParts()
  return `${p.day}/${p.month}/${p.year}`
}

/**
 * Định dạng giờ phút cho bất kỳ thời điểm nào: "HH:mm"
 */
export function formatVietnamTime(input?: Date | string | number): string {
  const p = getVietnamTimeParts(input)
  return `${p.hour}:${p.minute}`
}

/**
 * Định dạng ngày tháng năm cho bất kỳ thời điểm nào: "DD/MM/YYYY"
 */
export function formatVietnamDate(input?: Date | string | number): string {
  const p = getVietnamTimeParts(input)
  return `${p.day}/${p.month}/${p.year}`
}

/**
 * Định dạng bất kỳ Date/timestamp/string nào sang "HH:mm DD/MM/YYYY" theo giờ Việt Nam
 */
export function formatVietnamDateTime(input?: Date | string | number): string {
  if (typeof input === 'string') {
    const trimmed = input.trim()
    // Nếu chuỗi đã có định dạng giờ Việt Nam hoàn chỉnh, giữ nguyên
    if (/^\d{2}:\d{2}\s+\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
      return trimmed
    }
    if (/^\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}$/.test(trimmed)) {
      return trimmed
    }
  }
  const p = getVietnamTimeParts(input)
  return `${p.hour}:${p.minute} ${p.day}/${p.month}/${p.year}`
}

/**
 * Định dạng ngày giờ kèm giây theo giờ Việt Nam: "HH:mm:ss DD/MM/YYYY"
 */
export function formatVietnamDateTimeWithSeconds(input?: Date | string | number): string {
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (/^\d{2}:\d{2}:\d{2}\s+\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
      return trimmed
    }
  }
  const p = getVietnamTimeParts(input)
  return `${p.hour}:${p.minute}:${p.second} ${p.day}/${p.month}/${p.year}`
}

/**
 * Chuỗi ngày giờ chuẩn SQL/Sổ cái theo múi giờ Việt Nam (UTC+7): "YYYY-MM-DD HH:mm:ss"
 */
export function getVietnamSqlDateTime(inputDate?: Date | string | number): string {
  const p = getVietnamTimeParts(inputDate)
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}

/**
 * Chuẩn hóa chuỗi thời gian lịch sử:
 * Nếu là 'Vừa xong' hoặc rỗng thì tự động gán thời gian thực hiện tại theo giờ Việt Nam.
 * Nếu là dạng ISO "2026-10-17T13:30:00Z" thì chuyển về "HH:mm DD/MM/YYYY" theo giờ Việt Nam.
 */
export function normalizeHistoryTimestamp(timeStr?: string): string {
  if (!timeStr || timeStr === 'Vừa xong') {
    return getVietnamNowFormatted()
  }
  if (/^\d{2}:\d{2} \d{2}\/\d{2}\/\d{4}$/.test(timeStr)) {
    return timeStr
  }
  const cached = NORMALIZED_HISTORY_TS_CACHE.get(timeStr)
  if (cached !== undefined) {
    return cached
  }
  const trimmed = timeStr.trim().replace(/^\(|\)$/g, '').trim()
  if (!trimmed || trimmed === 'Vừa xong') {
    return getVietnamNowFormatted()
  }
  // Nếu chỉ có ngày "DD/MM/YYYY", thêm giờ hiện tại của Việt Nam (không cache theo đồng hồ)
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
    return `${getVietnamNowTimeFormatted()} ${trimmed}`
  }

  let normalized: string
  // Nếu đã là "HH:mm DD/MM/YYYY"
  if (/^\d{2}:\d{2}\s+\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
    normalized = trimmed
  } else if (/^\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}$/.test(trimmed)) {
    // Nếu là "DD/MM/YYYY HH:mm" -> đảo thành "HH:mm DD/MM/YYYY"
    const parts = trimmed.split(/\s+/)
    normalized = `${parts[1]} ${parts[0]}`
  } else {
    normalized = formatVietnamDateTime(trimmed)
  }

  if (NORMALIZED_HISTORY_TS_CACHE.size >= 2000) {
    NORMALIZED_HISTORY_TS_CACHE.clear()
  }
  NORMALIZED_HISTORY_TS_CACHE.set(timeStr, normalized)
  return normalized
}
