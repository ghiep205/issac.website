// ============================================================
// iSSAC_Web - Multi-Period Scoring & Real-Time Monthly Management
// Hỗ trợ thiết lập chu kỳ tháng mới theo thời gian thực (ví dụ 10/2026)
// Cơ chế: Ban Nhân sự chọn tháng đang mở để cho điểm
// Ban Chủ nhiệm chốt tháng xong thì KHÓA SỔ ĐIỂM (Locked) để bảo toàn công bằng
// ============================================================

import type { RosterMember } from './clubData'
import { INITIAL_MEMBERS } from './clubData'
import { getRatingLevel } from './scoring/constants'
import type { RatingLevelName } from '@/types/database'
import { formatVietnamDateTime } from './vietnamTime'

export const STANDARD_MONTHLY_BASELINE = 60

export type PeriodScope = 'month' | 'quarter' | 'year'
export type PeriodStatus = 'active' | 'locked' | 'planned'

export interface PeriodItem {
  id: string
  scope: PeriodScope
  name: string
  shortLabel: string
  description: string
  timeRange: string
  status: PeriodStatus // 'active' (đang mở cho điểm) | 'locked' (đã khóa sổ bởi BCN) | 'planned'
  isCurrent?: boolean
  isFinalized?: boolean
  lockedAt?: string
  lockedBy?: string
  createdAt?: string
}

// Danh mục các chu kỳ thi đua chuẩn của iSSAC
export const AVAILABLE_PERIODS: PeriodItem[] = [
  // Theo Tháng
  {
    id: 'month-2026-11',
    scope: 'month',
    name: 'Tháng 11/2026',
    shortLabel: 'T11/2026',
    description: 'Chu kỳ thi đua Tháng 11/2026 - Chuỗi hoạt động Chào mừng Ngày Nhà giáo Việt Nam 20/11 & Tiếp sức Đại sứ',
    timeRange: '01/11/2026 - 30/11/2026',
    status: 'active', // Đang mở cổng chấm điểm
    isCurrent: true,
    isFinalized: false,
    createdAt: '01/11/2026 00:00',
  },
  {
    id: 'month-2026-10',
    scope: 'month',
    name: 'Tháng 10/2026',
    shortLabel: 'T10/2026',
    description: 'Chu kỳ thi đua cao điểm Chào tân sinh viên QH-2026 & Phát động phong trào Đại sứ (Đã tổng kết và khóa sổ)',
    timeRange: '01/10/2026 - 31/10/2026',
    status: 'locked', // Đã được BCN khóa sổ
    isCurrent: false,
    isFinalized: true,
    lockedAt: '31/10/2026 23:59',
    lockedBy: 'Nguyễn Thị Hồng Hân (Chủ nhiệm)',
    createdAt: '01/10/2026 00:00',
  },
  {
    id: 'month-2025-10',
    scope: 'month',
    name: 'Tháng 10/2025',
    shortLabel: 'T10/2025',
    description: 'Chu kỳ thi đua cao điểm Chào tân sinh viên QH-2025 & Gala Chào mừng',
    timeRange: '01/10/2025 - 31/10/2025',
    status: 'locked', // Đã được BCN khóa sổ
    isCurrent: false,
    isFinalized: true,
    lockedAt: '31/10/2025 23:59',
    lockedBy: 'Nguyễn Thị Hồng Hân (Chủ nhiệm)',
    createdAt: '01/10/2025 00:00',
  },
  {
    id: 'month-2025-09',
    scope: 'month',
    name: 'Tháng 09/2025',
    shortLabel: 'T09/2025',
    description: 'Chu kỳ Khai giảng năm học mới & Chiến dịch Tuyển quân đợt 1',
    timeRange: '01/09/2025 - 30/09/2025',
    status: 'locked', // Đã được BCN khóa sổ
    isCurrent: false,
    isFinalized: true,
    lockedAt: '30/09/2025 23:59',
    lockedBy: 'Nguyễn Thị Hồng Hân (Chủ nhiệm)',
  },
  {
    id: 'month-2025-08',
    scope: 'month',
    name: 'Tháng 08/2025',
    shortLabel: 'T08/2025',
    description: 'Chu kỳ Tập huấn kỹ năng Đại sứ & Tiếp sức Mùa thi VNU-IS',
    timeRange: '01/08/2025 - 31/08/2025',
    status: 'locked', // Đã được BCN khóa sổ
    isCurrent: false,
    isFinalized: true,
    lockedAt: '31/08/2025 23:59',
    lockedBy: 'Nguyễn Thị Hồng Hân (Chủ nhiệm)',
  },

  // Theo Quý
  {
    id: 'quarter-2026-q4',
    scope: 'quarter',
    name: 'Quý 4/2026 (Tháng 10 - 12)',
    shortLabel: 'Quý 4/2026',
    description: 'Tổng kết thi đua Quý 4: Chuỗi hoạt động Chào tân & Ngày hội Hướng nghiệp',
    timeRange: '01/10/2026 - 31/12/2026',
    status: 'active',
    isCurrent: true,
    isFinalized: false,
  },
  {
    id: 'quarter-2025-q4',
    scope: 'quarter',
    name: 'Quý 4/2025 (Tháng 10 - 12)',
    shortLabel: 'Quý 4/2025',
    description: 'Tổng kết thi đua Quý 4: Chuỗi hoạt động Chào tân & Ngày hội Hướng nghiệp',
    timeRange: '01/10/2025 - 31/12/2025',
    status: 'locked',
    isCurrent: false,
    isFinalized: true,
  },
  {
    id: 'quarter-2025-q3',
    scope: 'quarter',
    name: 'Quý 3/2025 (Tháng 7 - 9)',
    shortLabel: 'Quý 3/2025',
    description: 'Tổng kết thi đua Quý 3: Mùa hè tình nguyện, Tiếp sức tư vấn tuyển sinh',
    timeRange: '01/07/2025 - 30/09/2025',
    status: 'locked',
    isCurrent: false,
    isFinalized: true,
    lockedAt: '30/09/2025 23:59',
    lockedBy: 'Ban Chủ nhiệm CLB',
  },

  // Theo Năm / Toàn nhiệm kỳ
  {
    id: 'year-2026-2027',
    scope: 'year',
    name: 'Nhiệm kỳ 2026 - 2027 (Cả năm)',
    shortLabel: 'Năm 2026-2027',
    description: 'Toàn bộ năm hoạt động: Xét khen thưởng Đoàn - Hội & Danh hiệu Đại sứ tiêu biểu',
    timeRange: '01/08/2026 - 31/07/2027',
    status: 'active',
    isCurrent: true,
    isFinalized: false,
  },
  {
    id: 'year-2025-2026',
    scope: 'year',
    name: 'Nhiệm kỳ 2025 - 2026 (Cả năm)',
    shortLabel: 'Năm 2025-2026',
    description: 'Toàn bộ năm hoạt động: Xét khen thưởng Đoàn - Hội & Danh hiệu Đại sứ tiêu biểu',
    timeRange: '01/08/2025 - 31/07/2026',
    status: 'locked',
    isCurrent: false,
    isFinalized: true,
  },
]

/**
 * Khởi tạo chu kỳ tháng thi đua mới theo thời gian thực (ví dụ: Tháng 10/2026)
 * @param month Số tháng (1-12)
 * @param year Năm (ví dụ: 2026)
 * @param name Tên chu kỳ tùy chọn
 * @param description Mô tả/mục tiêu chu kỳ
 * @param creatorName Người khởi tạo (Ban Chủ nhiệm)
 */
export function createMonthlyPeriodItem(
  month: number,
  year: number,
  name?: string,
  description?: string,
  creatorName?: string
): PeriodItem {
  const monthStr = String(month).padStart(2, '0')
  const periodId = `month-${year}-${monthStr}`
  // Tính ngày cuối cùng của tháng
  const daysInMonth = new Date(year, month, 0).getDate()
  const timeRange = `01/${monthStr}/${year} - ${daysInMonth}/${monthStr}/${year}`
  const defaultName = `Tháng ${monthStr}/${year}`
  const shortLabel = `T${monthStr}/${year}`

  const createdAt = formatVietnamDateTime()

  return {
    id: periodId,
    scope: 'month',
    name: name?.trim() ? name.trim() : defaultName,
    shortLabel,
    description: description?.trim()
      ? description.trim()
      : `Chu kỳ thi đua ${defaultName} theo thời gian thực - Mốc xuất phát 60 điểm toàn CLB`,
    timeRange,
    status: 'active',
    isCurrent: true,
    isFinalized: false,
    createdAt: creatorName ? `${createdAt} bởi ${creatorName}` : createdAt,
  }
}

/**
 * Lấy tháng & năm hiện tại theo múi giờ Việt Nam (Asia/Ho_Chi_Minh).
 */
export function getVietnamCurrentMonthYear(now: Date = new Date()): { month: number; year: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: 'numeric',
    }).formatToParts(now)
    const month = Number(parts.find((p) => p.type === 'month')?.value)
    const year = Number(parts.find((p) => p.type === 'year')?.value)
    if (Number.isFinite(month) && month >= 1 && month <= 12 && Number.isFinite(year) && year >= 2020) {
      return { month, year }
    }
  } catch {}
  return { month: now.getMonth() + 1, year: now.getFullYear() }
}

function getPeriodSortWeight(period: PeriodItem): { scopeOrder: number; numericOrder: number } {
  const scopeOrder = period.scope === 'month' ? 0 : period.scope === 'quarter' ? 1 : 2
  const monthMatch = /^month-(\d{4})-(\d{2})$/.exec(period.id || '')
  if (monthMatch) {
    return { scopeOrder, numericOrder: Number(monthMatch[1]) * 100 + Number(monthMatch[2]) }
  }
  const quarterMatch = /^quarter-(\d{4})-q(\d)$/.exec(period.id || '')
  if (quarterMatch) {
    return { scopeOrder, numericOrder: Number(quarterMatch[1]) * 10 + Number(quarterMatch[2]) }
  }
  const yearMatch = /^year-(\d{4})-(\d{4})$/.exec(period.id || '')
  if (yearMatch) {
    return { scopeOrder, numericOrder: Number(yearMatch[1]) }
  }
  return { scopeOrder, numericOrder: 0 }
}

/**
 * Sắp xếp chu kỳ theo thứ tự phạm vi (Tháng -> Quý -> Năm), mới nhất lên đầu mỗi nhóm.
 */
export function sortPeriodsChronologically(list: PeriodItem[]): PeriodItem[] {
  return [...list].sort((a, b) => {
    const wa = getPeriodSortWeight(a)
    const wb = getPeriodSortWeight(b)
    if (wa.scopeOrder !== wb.scopeOrder) return wa.scopeOrder - wb.scopeOrder
    if (wa.numericOrder !== wb.numericOrder) return wb.numericOrder - wa.numericOrder
    return String(b.id || '').localeCompare(String(a.id || ''))
  })
}

/**
 * Hợp nhất danh sách chu kỳ giữa client và server:
 * - Xóa `lockedAt` / `lockedBy` khi chu kỳ được mở khóa lại (`status !== 'locked'`)
 * - Đảm bảo trong mỗi scope chỉ có tối đa 1 chu kỳ `isCurrent: true` nếu dữ liệu mới có chỉ định
 * - Lọc bỏ ID đã xóa (tombstones) và sắp xếp mới nhất lên đầu
 */
export function mergePeriodsWithTombstones(
  existingPeriods: PeriodItem[],
  incomingPeriods: PeriodItem[] | undefined,
  deletedIds: Iterable<string> = []
): PeriodItem[] {
  const deletedSet = new Set(deletedIds)
  const periodMap = new Map<string, PeriodItem>()

  for (const p of existingPeriods) {
    if (p?.id && !deletedSet.has(p.id)) {
      periodMap.set(p.id, { ...p })
    }
  }

  if (Array.isArray(incomingPeriods)) {
    // Nếu incoming có đánh dấu isCurrent trong một scope, hạ cờ isCurrent của các chu kỳ cùng scope trên server
    const scopesWithIncomingCurrent = new Set(
      incomingPeriods
        .filter((p) => p?.id && !deletedSet.has(p.id) && p.isCurrent)
        .map((p) => p.scope)
    )
    if (scopesWithIncomingCurrent.size > 0) {
      for (const [id, existing] of periodMap.entries()) {
        if (scopesWithIncomingCurrent.has(existing.scope)) {
          periodMap.set(id, { ...existing, isCurrent: false })
        }
      }
    }

    for (const p of incomingPeriods) {
      if (!p?.id || deletedSet.has(p.id)) continue
      const prev = periodMap.get(p.id)
      const merged: PeriodItem = { ...(prev || {}), ...p }
      if (merged.status !== 'locked') {
        delete merged.lockedAt
        delete merged.lockedBy
        if (merged.isFinalized === undefined || p.status === 'active') {
          merged.isFinalized = false
        }
      }
      periodMap.set(p.id, merged)
    }
  }

  return sortPeriodsChronologically(Array.from(periodMap.values()))
}

/**
 * Kiểm tra xem một chu kỳ có đang bị khóa sổ bởi BCN hay không
 */
export function isPeriodLocked(periodId: string, periods: PeriodItem[] = AVAILABLE_PERIODS): boolean {
  const found = periods.find((p) => p.id === periodId)
  return found?.status === 'locked'
}

/**
 * Trích xuất periodId (ví dụ 'month-2026-11') từ sự kiện dựa trên periodId hoặc date
 */
export function getEventPeriodId(event?: { periodId?: string; date?: string } | null): string {
  if (!event) return 'month-2026-11'
  if (event.periodId) return event.periodId
  if (event.date) {
    const slashParts = event.date.trim().split('/')
    if (slashParts.length === 3) {
      const year = slashParts[2]
      const month = slashParts[1].padStart(2, '0')
      return `month-${year}-${month}`
    }
    const dashParts = event.date.trim().split('-')
    if (dashParts.length === 3) {
      const year = dashParts[0]
      const month = dashParts[1].padStart(2, '0')
      return `month-${year}-${month}`
    }
  }
  return 'month-2026-10'
}

// Delta điểm lịch sử Tháng 10/2026 (Đã tổng kết và khóa sổ theo sổ cái 613 bản ghi điểm phê duyệt)
export const OCTOBER_2026_DELTAS: Record<string, number> = {
  '24310069': 40,  // Lê Trần Thuỷ Nguyên: 100đ (#1 Top 1 CLB)
  '23071317': 30,  // Trần Thanh Hiền: 90đ (#2 Top 2 CLB)
  '23070764': 29,  // Ngô Phương Hoa: 89đ (#3 Top 3 CLB)
  '24310108': 27,  // Hoàng Triều Xuân: 87đ (#4)
  '25070407': 27,  // Vũ Đình Hải: 87đ (#5)
  '26070772': 26,  // Hoàng Công Minh: 86đ (#6)
  '24070845': 25,  // Hoàng Thị Lan Nhi: 85đ (#7)
  '25070014': 23,  // Nguyễn Mai Thanh Hương: 83đ (#8)
  '25070863': 23,  // Đặng Thị Lê Na: 83đ (#9)
  '23070691': 22,  // Giang Lê Hiệp: 82đ (#10)
  '24070680': 22,  // Phương Gia Huy: 82đ (#11)
  '24070608': 21,  // Nguyễn Phú Cường: 81đ (#12)
  '25070868': 21,  // Phạm Thanh Hải: 81đ (#13)
  '24070778': 20,  // Đỗ Trần Ái Linh: 80đ (#14)
  '25070088': 20,  // Trần Phương Linh: 80đ (#15)
  '25071191': 20,  // Nguyễn Ngọc Anh Thư: 80đ
  '26070773': 20,  // Nguyễn Thanh Tùng: 80đ
  '24310088': 19,  // Trần Đức Thắng: 79đ
  '26070775': 19,  // Trần Bùi Thanh Thuỷ: 79đ
  '24070622': 18,  // Nguyễn Ngọc Anh: 78đ
  '24071358': 18,  // Vũ Gia Linh: 78đ
  '24310078': 18,  // Nguyễn Tố Như: 78đ
  '24070752': 16,  // Phùng Thị Thu Hiền: 76đ
  '26070437': 16,  // Lê Mai Anh: 76đ
  '25070345': 15,  // Lâm Thị Bình Dương: 75đ
  '25070857': 15,  // Trần Mỹ Ngọc: 75đ
  '24070676': 12,  // Phan Thành Đạt: 72đ
  '25070860': 11,  // Hoàng Thị Thuỳ Linh: 71đ
  '26070774': 11,  // Tô Mai Trang: 71đ
  '25070267': 10,  // Nguyễn Thị Hải Yến: 70đ
  '25071139': 10,  // Hoàng Mẫn Quỳnh Chi: 70đ
  '25071203': 10,  // Lục Xuân Huy: 70đ
  '26070440': 10,  // Nguyễn Khánh Linh: 70đ
  '23071234': 9,   // Nguyễn Thu Thảo: 69đ
  '24070753': 9,   // Hoàng Thị Khánh Linh: 69đ
  '25070098': 9,   // Nguyễn Thị Thuỳ Dương: 69đ
  '25070203': 7,   // Hoàng Thị Tú An: 67đ
  '24070732': 6,   // Nguyễn Thành Trung: 66đ
  '24310099': 6,   // Lê Duy Tuấn: 66đ
  '24310072': 5,   // Nguyễn Thị Nguyệt: 65đ
  '25071210': 4,   // Nguyễn Vũ Hồng Hạnh: 64đ
  'STAFF-001': 4,  // Nguyễn Thị Hồng Hân: 64đ
  '25070097': 2,   // Phạm Thị Hải Chi: 62đ
  '25070193': 2,   // Phạm Thị Phương Thảo: 62đ
  '25070278': -2,  // Đinh Tấn Tài: 58đ
  '26070162': -2,  // Ngô Ánh Dương: 58đ
  '22073125': -4,  // Nguyễn Trịnh Minh Trang: 56đ
  '23070355': -9,  // Vũ Bá Quốc Hưng: 51đ
  '24070659': -14, // Nguyễn Thị Thuỳ Dương: 46đ
}

// Delta điểm lịch sử Tháng 09/2025 (Đã khóa sổ)
export const SEPTEMBER_2025_DELTAS: Record<string, number> = {
  'STAFF-001': 35, // Nguyễn Thị Hồng Hân: 95đ (#1)
  '23070691': 32,  // Giang Lê Hiệp: 92đ (#2)
  '24310069': 31,  // Lê Trần Thuỷ Nguyên: 91đ (#3)
  '24310088': 29,  // Trần Đức Thắng: 89đ (#4)
  '24310108': 27,  // Hoàng Triều Xuân: 87đ (#5)
  '24070752': 25,  // Phùng Thị Thu Hiền: 85đ (#6)
  '25070407': 24,  // Vũ Đình Hải: 84đ (#7)
  '25070345': 23,  // Lâm Thị Bình Dương: 83đ (#8)
  '24070622': 22,  // Nguyễn Ngọc Anh: 82đ (#9)
  '23071317': 21,  // Nguyễn Thị Hải Yến (NS): 81đ (#10)
  '22073125': 21,  // Nguyễn Trịnh Minh Trang: 81đ
  '24310099': 20,  // Lê Duy Tuấn: 80đ
  '23071234': 19,  // Nguyễn Thu Thảo: 79đ
  '24070680': 18,  // Phương Gia Huy: 78đ
  '26070440': 18,  // Nguyễn Khánh Linh (NS): 78đ
  '24070753': 17,  // Hoàng Thị Khánh Linh: 77đ
  '24310072': 17,  // Nguyễn Thị Nguyệt: 77đ
  '25070203': 16,  // Hoàng Thị Tú An: 76đ
  '25071139': 16,  // Hoàng Mẫn Quỳnh Chi: 76đ
  '26070775': 15,  // Trần Bùi Thanh Thuỷ: 75đ
  '25070278': 15,  // Đinh Tấn Tài: 75đ
  '25071210': 14,  // Nguyễn Vũ Hồng Hạnh: 74đ
  '23070355': 14,  // Vũ Bá Quốc Hưng: 74đ
  '26070773': 13,  // Nguyễn Thanh Tùng: 73đ
  '24310078': 13,  // Nguyễn Tố Như: 73đ
  '24070659': 12,  // Nguyễn Thị Thuỳ Dương: 72đ
  '26070162': 12,  // Ngô Ánh Dương: 72đ
  '24070676': 11,  // Phan Thành Đạt: 71đ
  '25070088': 11,  // Nguyễn Nhật Ánh: 71đ
  '26070774': 11,  // Tô Mai Trang: 71đ
  '25070097': 10,  // Phạm Thị Hải Chi: 70đ
  '24070608': 10,  // Nguyễn Phú Cường: 70đ
  '24071358': 10,  // Vũ Gia Linh: 70đ
  '26070437': 9,   // Lê Mai Anh: 69đ
  '24070778': 9,   // Phùng Đình Thiệp: 69đ
  '25070868': 8,   // Nguyễn Phương Thảo: 68đ
  '24070732': 7,   // Nguyễn Thành Trung: 67đ
  '25070267': 6,   // Nguyễn Thị Hải Yến: 66đ
  '24070845': 5,   // Nguyễn Thị Linh Chi: 65đ
  '25070014': 5,   // Lê Hoàng Anh: 65đ
  '25071191': 4,   // Nguyễn Ngọc Anh Thư: 64đ
  '25070860': 3,   // Hoàng Thị Thuỳ Linh: 63đ
  '25070857': 3,   // Trần Mỹ Ngọc: 63đ
  '25070863': 2,   // Nguyễn Duy Khánh: 62đ
  '25071203': 1,   // Lục Xuân Huy: 61đ
  '25070193': 0,   // Phạm Thị Phương Thảo: 60đ
  '26070772': -1,  // Bùi Phương Linh: 59đ
}

// Delta điểm lịch sử Tháng 08/2025 (Đã khóa sổ)
export const AUGUST_2025_DELTAS: Record<string, number> = {
  '24310088': 34,  // Trần Đức Thắng: 94đ (#1)
  '23070691': 30,  // Giang Lê Hiệp: 90đ (#2)
  '24310108': 28,  // Hoàng Triều Xuân: 88đ (#3)
  'STAFF-001': 27, // Nguyễn Thị Hồng Hân: 87đ (#4)
  '24070752': 26,  // Phùng Thị Thu Hiền: 86đ (#5)
  '24310069': 25,  // Lê Trần Thuỷ Nguyên: 85đ (#6)
  '24310099': 24,  // Lê Duy Tuấn: 84đ (#7)
  '22073125': 23,  // Nguyễn Trịnh Minh Trang: 83đ (#8)
  '25070407': 22,  // Vũ Đình Hải: 82đ (#9)
  '24070680': 21,  // Phương Gia Huy: 81đ (#10)
  '23071317': 20,  // Nguyễn Thị Hải Yến (NS): 80đ
  '25070345': 19,  // Lâm Thị Bình Dương: 79đ
  '24070622': 19,  // Nguyễn Ngọc Anh: 79đ
  '23071234': 18,  // Nguyễn Thu Thảo: 78đ
  '26070440': 17,  // Nguyễn Khánh Linh (NS): 77đ
  '24070753': 16,  // Hoàng Thị Khánh Linh: 76đ
  '24310072': 16,  // Nguyễn Thị Nguyệt: 76đ
  '25070203': 15,  // Hoàng Thị Tú An: 75đ
  '25071139': 15,  // Hoàng Mẫn Quỳnh Chi: 75đ
  '26070775': 15,  // Trần Bùi Thanh Thuỷ: 75đ
  '25070278': 14,  // Đinh Tấn Tài: 74đ
  '25071210': 14,  // Nguyễn Vũ Hồng Hạnh: 74đ
  '23070355': 13,  // Vũ Bá Quốc Hưng: 73đ
  '26070773': 13,  // Nguyễn Thanh Tùng: 73đ
  '24310078': 12,  // Nguyễn Tố Như: 72đ
  '24070659': 12,  // Nguyễn Thị Thuỳ Dương: 72đ
  '26070162': 11,  // Ngô Ánh Dương: 71đ
  '24070676': 11,  // Phan Thành Đạt: 71đ
  '25070088': 10,  // Nguyễn Nhật Ánh: 70đ
  '26070774': 10,  // Tô Mai Trang: 70đ
  '25070097': 9,   // Phạm Thị Hải Chi: 69đ
  '24070608': 9,   // Nguyễn Phú Cường: 69đ
  '24071358': 8,   // Vũ Gia Linh: 68đ
  '26070437': 8,   // Lê Mai Anh: 68đ
  '24070778': 7,   // Phùng Đình Thiệp: 67đ
  '25070868': 7,   // Nguyễn Phương Thảo: 67đ
  '24070732': 6,   // Nguyễn Thành Trung: 66đ
  '25070267': 6,   // Nguyễn Thị Hải Yến: 66đ
  '24070845': 5,   // Nguyễn Thị Linh Chi: 65đ
  '25070014': 5,   // Lê Hoàng Anh: 65đ
  '25071191': 4,   // Nguyễn Ngọc Anh Thư: 64đ
  '25070860': 4,   // Hoàng Thị Thuỳ Linh: 64đ
  '25070857': 3,   // Trần Mỹ Ngọc: 63đ
  '25070863': 3,   // Nguyễn Duy Khánh: 63đ
  '25071203': 2,   // Lục Xuân Huy: 62đ
  '25070193': 1,   // Phạm Thị Phương Thảo: 61đ
  '26070772': 0,   // Bùi Phương Linh: 60đ
}

export interface MemberPeriodRanking {
  member: RosterMember
  baseScore: number
  earnedDelta: number
  finalScore: number
  rankInPeriod: number
  rankInDepartment: number
  deltaRank: number
  ratingLevel: RatingLevelName
  periodId: string
  periodName: string
  isLocked: boolean
  note?: string
}

/**
 * Tính toán bảng xếp hạng của 48 thành viên theo chu kỳ được chọn
 * @param periodId ID của chu kỳ (ví dụ: 'month-2025-10', 'month-2026-10', 'quarter-2025-q3')
 * @param activeMembers Danh sách thành viên hiện tại trong Context
 * @param periods Danh mục chu kỳ mở rộng từ context
 * @param customPeriodDeltas Bảng điểm lưu cho các tháng mới tạo
 */
export function calculatePeriodLeaderboard(
  periodId: string,
  activeMembers: RosterMember[],
  periods: PeriodItem[] = AVAILABLE_PERIODS,
  customPeriodDeltas: Record<string, Record<string, number>> = {},
  proposalsList: any[] = []
): MemberPeriodRanking[] {
  const currentPeriod = periods.find((p) => p.id === periodId) || periods[0]
  const isLocked = currentPeriod?.status === 'locked'

  // Map tổng điểm từ sổ cái các bản ghi đã duyệt (Single Source of Truth)
  const proposalDeltasByPeriod = new Map<string, Map<string, number>>()
  if (Array.isArray(proposalsList) && proposalsList.length > 0) {
    for (const p of proposalsList) {
      if (p.status === 'approved' && p.memberCode && p.memberCode !== 'ALL-CLUB') {
        const pPeriod = p.periodId || 'month-2026-10'
        if (!proposalDeltasByPeriod.has(pPeriod)) {
          proposalDeltasByPeriod.set(pPeriod, new Map<string, number>())
        }
        const m = proposalDeltasByPeriod.get(pPeriod)!
        m.set(p.memberCode, (m.get(p.memberCode) || 0) + Number(p.points || 0))
      }
    }
  }

  const getMemberDeltaForPeriod = (mCode: string, pId: string): number => {
    // 1. Ưu tiên điểm tính động trực tiếp từ sổ cái proposalsList (Single Source of Truth đồng bộ đa thiết bị)
    const periodProps = proposalDeltasByPeriod.get(pId)
    if (periodProps && periodProps.has(mCode)) {
      return periodProps.get(mCode)!
    }
    // 2. Điểm tùy chỉnh trong customPeriodDeltas (nếu chưa có proposal trực tiếp)
    if (customPeriodDeltas[pId] && customPeriodDeltas[pId][mCode] !== undefined) {
      return customPeriodDeltas[pId][mCode]
    }
    // 3. Fallback vào các hằng số chuẩn
    if (pId === 'month-2026-10') {
      return OCTOBER_2026_DELTAS[mCode] ?? 0
    }
    if (pId === 'month-2025-09') {
      return SEPTEMBER_2025_DELTAS[mCode] ?? 10
    }
    if (pId === 'month-2025-08') {
      return AUGUST_2025_DELTAS[mCode] ?? 8
    }
    return 0
  }

  // Helper chuẩn hóa gán rank và xếp loại
  const buildRankedResult = (
    list: { member: RosterMember; baseScore: number; earnedDelta: number; finalScore: number }[],
    periodName: string,
    locked: boolean,
    customNote?: string
  ): MemberPeriodRanking[] => {
    list.sort((a, b) => b.finalScore - a.finalScore || b.earnedDelta - a.earnedDelta || a.member.source_stt - b.member.source_stt)
    const deptMap: Record<string, number> = {}
    return list.map((item, idx) => {
      deptMap[item.member.department_slug] = (deptMap[item.member.department_slug] || 0) + 1
      const rating = getRatingLevel(item.finalScore).level_name as RatingLevelName
      return {
        ...item,
        rankInPeriod: idx + 1,
        rankInDepartment: deptMap[item.member.department_slug],
        deltaRank: item.member.delta_rank || (idx === 0 ? 1 : idx === 1 ? -1 : 0),
        ratingLevel: rating,
        periodId,
        periodName,
        isLocked: locked,
        note: customNote || (locked ? 'Đã khóa sổ bởi BCN' : 'Đang mở chấm điểm'),
      }
    })
  }

  // 1. Nếu chu kỳ tháng có lưu delta tùy chỉnh trong customPeriodDeltas (không chặn quý/năm và luôn ưu tiên proposalsList đã sync)
  const periodCustomDeltas = customPeriodDeltas[periodId]
  const periodProposalDeltas = proposalDeltasByPeriod.get(periodId)
  const hasCustomDeltas =
    !periodId.startsWith('quarter-') &&
    !periodId.startsWith('year-') &&
    periodCustomDeltas &&
    Object.keys(periodCustomDeltas).length > 0
  if (hasCustomDeltas) {
    const list = activeMembers.map((m) => {
      const propDelta = periodProposalDeltas?.get(m.member_code)
      const delta =
        propDelta !== undefined
          ? propDelta
          : periodCustomDeltas[m.member_code] !== undefined
          ? periodCustomDeltas[m.member_code]
          : isLocked
          ? getMemberDeltaForPeriod(m.member_code, periodId)
          : 0
      const finalScore = Math.max(0, Math.min(100, STANDARD_MONTHLY_BASELINE + delta))
      return {
        member: m,
        baseScore: STANDARD_MONTHLY_BASELINE,
        earnedDelta: delta,
        finalScore,
      }
    })
    return buildRankedResult(list, currentPeriod?.name || periodId, isLocked)
  }

  // 2. Chu kỳ Tháng 10/2026 (Khóa sổ theo sổ cái 613 bản ghi điểm phê duyệt)
  if (periodId === 'month-2026-10') {
    const list = activeMembers.map((m) => {
      const delta = getMemberDeltaForPeriod(m.member_code, 'month-2026-10')
      const finalScore = Math.max(0, Math.min(100, STANDARD_MONTHLY_BASELINE + delta))
      return {
        member: m,
        baseScore: STANDARD_MONTHLY_BASELINE,
        earnedDelta: delta,
        finalScore,
      }
    })
    return buildRankedResult(list, currentPeriod?.name || 'Tháng 10/2026', true)
  }

  // Helper kiểm tra tháng có tồn tại hoặc có dữ liệu không
  const hasMonthInSystem = (mId: string) =>
    periods.some((p) => p.id === mId) ||
    proposalDeltasByPeriod.has(mId) ||
    Boolean(customPeriodDeltas[mId] && Object.keys(customPeriodDeltas[mId]).length > 0)

  // 3. Chu kỳ Quý 4/2026 (Tháng 10 - 12, tự động gồm cả T12 nếu đã khởi tạo)
  if (periodId === 'quarter-2026-q4') {
    const q4Months = ['month-2026-10', 'month-2026-11']
    if (hasMonthInSystem('month-2026-12')) {
      q4Months.push('month-2026-12')
    }
    const monthCount = q4Months.length || 1
    const list = activeMembers.map((m) => {
      const totalQuarterEarned = q4Months.reduce(
        (sum, mId) => sum + getMemberDeltaForPeriod(m.member_code, mId),
        0
      )
      const avgScore = Math.max(
        0,
        Math.min(100, Math.round(STANDARD_MONTHLY_BASELINE + totalQuarterEarned / monthCount))
      )
      return {
        member: m,
        baseScore: STANDARD_MONTHLY_BASELINE,
        earnedDelta: totalQuarterEarned,
        finalScore: avgScore,
      }
    })
    return buildRankedResult(
      list,
      currentPeriod?.name || 'Quý 4/2026 (Tháng 10 - 12)',
      isLocked
    ).map((item) => ({
      ...item,
      note: `Tổng tích lũy Quý 4: ${item.earnedDelta >= 0 ? `+${item.earnedDelta}` : item.earnedDelta}đ`,
    }))
  }

  // 4. Chu kỳ Cả Năm / Nhiệm kỳ 2026-2027 (Tự động cộng dồn mọi tháng đã mở trong năm học)
  if (periodId === 'year-2026-2027') {
    const academicMonths = [
      'month-2026-08',
      'month-2026-09',
      'month-2026-10',
      'month-2026-11',
      'month-2026-12',
      'month-2027-01',
      'month-2027-02',
      'month-2027-03',
      'month-2027-04',
      'month-2027-05',
      'month-2027-06',
      'month-2027-07',
    ]
    const activeAcademicMonths = academicMonths.filter(
      (mId) => mId === 'month-2026-10' || mId === 'month-2026-11' || hasMonthInSystem(mId)
    )
    const monthCount = activeAcademicMonths.length || 1
    const list = activeMembers.map((m) => {
      const totalYearNet = activeAcademicMonths.reduce(
        (sum, mId) => sum + getMemberDeltaForPeriod(m.member_code, mId),
        0
      )
      const avgYearScore = Math.max(
        0,
        Math.min(100, Math.round(STANDARD_MONTHLY_BASELINE + totalYearNet / monthCount))
      )
      return {
        member: m,
        baseScore: STANDARD_MONTHLY_BASELINE,
        earnedDelta: totalYearNet,
        finalScore: avgYearScore,
      }
    })
    return buildRankedResult(list, 'Nhiệm kỳ 2026 - 2027 (Cả năm)', isLocked).map((item) => ({
      ...item,
      note: `Tổng điểm cống hiến: ${item.earnedDelta >= 0 ? `+${item.earnedDelta}` : item.earnedDelta}đ`,
    }))
  }

  // 5. Chu kỳ đang mở (active/current): phản ánh trực tiếp điểm số thực tế từ sổ cái
  if (!isLocked && (currentPeriod?.isCurrent || periodId.startsWith('month-') || periodId.startsWith('quarter-'))) {
    const list = activeMembers.map((m) => {
      const delta = getMemberDeltaForPeriod(m.member_code, periodId)
      const finalScore = Math.max(0, Math.min(100, STANDARD_MONTHLY_BASELINE + delta))

      return {
        member: {
          ...m,
          current_score: currentPeriod?.isCurrent ? finalScore : m.current_score,
        },
        baseScore: STANDARD_MONTHLY_BASELINE,
        earnedDelta: delta,
        finalScore,
      }
    })
    return buildRankedResult(list, currentPeriod?.name || periodId, false, 'Đang mở chấm điểm')
  }

  // 6. Chu kỳ Tháng 09/2025 (Đã khóa sổ)
  if (periodId === 'month-2025-09') {
    const list = activeMembers.map((m) => {
      const delta = SEPTEMBER_2025_DELTAS[m.member_code] ?? 10
      const finalScore = STANDARD_MONTHLY_BASELINE + delta
      return {
        member: m,
        baseScore: STANDARD_MONTHLY_BASELINE,
        earnedDelta: delta,
        finalScore,
      }
    })
    return buildRankedResult(list, 'Tháng 09/2025', true)
  }

  // 7. Chu kỳ Tháng 08/2025 (Đã khóa sổ)
  if (periodId === 'month-2025-08') {
    const list = activeMembers.map((m) => {
      const delta = AUGUST_2025_DELTAS[m.member_code] ?? 8
      const finalScore = STANDARD_MONTHLY_BASELINE + delta
      return {
        member: m,
        baseScore: STANDARD_MONTHLY_BASELINE,
        earnedDelta: delta,
        finalScore,
      }
    })
    return buildRankedResult(list, 'Tháng 08/2025', true)
  }

  // 8. Chu kỳ Quý 3/2025 (T7, T8, T9)
  if (periodId === 'quarter-2025-q3') {
    const list = activeMembers.map((m) => {
      const deltaAug = AUGUST_2025_DELTAS[m.member_code] ?? 8
      const deltaSep = SEPTEMBER_2025_DELTAS[m.member_code] ?? 10
      const deltaJul = Math.round((deltaAug + deltaSep) / 2)
      const totalQuarterEarned = deltaAug + deltaSep + deltaJul
      const avgScore = Math.round(STANDARD_MONTHLY_BASELINE + totalQuarterEarned / 3)
      return {
        member: m,
        baseScore: STANDARD_MONTHLY_BASELINE,
        earnedDelta: totalQuarterEarned,
        finalScore: avgScore,
      }
    })
    return buildRankedResult(list, 'Quý 3/2025 (T7-T9)', true).map((item) => ({
      ...item,
      note: `Tổng tích lũy Quý: +${item.earnedDelta}đ`,
    }))
  }

  // 9. Nhiệm kỳ 2025-2026 (Cả năm)
  if (periodId === 'year-2025-2026') {
    const list = activeMembers.map((m) => {
      const deltaAug = AUGUST_2025_DELTAS[m.member_code] ?? 8
      const deltaSep = SEPTEMBER_2025_DELTAS[m.member_code] ?? 10
      const deltaOct = getMemberDeltaForPeriod(m.member_code, 'month-2026-10')
      const totalYearNet = deltaAug + deltaSep + deltaOct
      const avgYearScore = Math.round(STANDARD_MONTHLY_BASELINE + totalYearNet / 3)
      return {
        member: m,
        baseScore: STANDARD_MONTHLY_BASELINE,
        earnedDelta: totalYearNet,
        finalScore: avgYearScore,
      }
    })
    return buildRankedResult(list, 'Nhiệm kỳ 2025 - 2026 (Cả năm)', true).map((item) => ({
      ...item,
      note: `Tổng điểm cống hiến: +${item.earnedDelta}đ`,
    }))
  }

  // 10. Fallback các chu kỳ khác
  const monthCustomScores = customPeriodDeltas[periodId] || {}
  const list = activeMembers.map((m) => {
    const delta = monthCustomScores[m.member_code] ?? getMemberDeltaForPeriod(m.member_code, periodId)
    const finalScore = Math.max(0, Math.min(100, STANDARD_MONTHLY_BASELINE + delta))
    return {
      member: m,
      baseScore: STANDARD_MONTHLY_BASELINE,
      earnedDelta: delta,
      finalScore,
    }
  })
  return buildRankedResult(list, currentPeriod?.name || periodId, isLocked)
}
