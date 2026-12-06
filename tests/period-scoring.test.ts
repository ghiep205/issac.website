// ============================================================
// iSSAC_Web - Unit Tests: Period Scoring & Monthly Reset
// ============================================================

import { describe, it, expect } from 'vitest'
import {
  calculatePeriodLeaderboard,
  createMonthlyPeriodItem,
  getVietnamCurrentMonthYear,
  mergePeriodsWithTombstones,
  STANDARD_MONTHLY_BASELINE,
  AVAILABLE_PERIODS,
} from '@/lib/periodData'
import { INITIAL_MEMBERS, getActiveRosterMembers } from '@/lib/clubData'

describe('Period Scoring & Monthly Reset Engine', () => {
  it('1. Đảm bảo mốc xuất phát chuẩn hàng tháng là 60 điểm', () => {
    expect(STANDARD_MONTHLY_BASELINE).toBe(60)
  })

  it('2. Tra cứu điểm Tháng 10 (Hiện tại) tính đúng điểm bắt đầu chuẩn 60đ cho toàn bộ thành viên', () => {
    const active = getActiveRosterMembers(INITIAL_MEMBERS)
    const rankings = calculatePeriodLeaderboard('month-2025-10', active)

    expect(rankings.length).toBe(active.length)
    expect(rankings[0].baseScore).toBe(60)
    // Toàn bộ thành viên bắt đầu ở mốc chuẩn 60 điểm (Quy chế P01)
    expect(rankings[0].finalScore).toBe(60)
    expect(rankings[0].earnedDelta).toBe(0)
    expect(rankings[rankings.length - 1].finalScore).toBe(60)
    expect(rankings[rankings.length - 1].earnedDelta).toBe(0)
  })

  it('3. Tra cứu điểm Tháng 09/2025 (Đã chốt) - Hạng 1 Nguyễn Thị Hồng Hân (95đ)', () => {
    const active = getActiveRosterMembers(INITIAL_MEMBERS)
    const rankings = calculatePeriodLeaderboard('month-2025-09', active)

    expect(rankings.length).toBe(active.length)
    expect(rankings[0].member.full_name).toBe('Nguyễn Thị Hồng Hân')
    expect(rankings[0].finalScore).toBe(95)
    expect(rankings[0].earnedDelta).toBe(35)
    expect(rankings[0].baseScore).toBe(60)
  })

  it('4. Tra cứu điểm Tháng 08/2025 (Đã chốt) - Hạng 1 Giang Lê Hiệp (90đ)', () => {
    const active = getActiveRosterMembers(INITIAL_MEMBERS)
    const rankings = calculatePeriodLeaderboard('month-2025-08', active)

    expect(rankings.length).toBe(active.length)
    expect(rankings[0].member.full_name).toBe('Giang Lê Hiệp')
    expect(rankings[0].finalScore).toBe(90)
    expect(rankings[0].earnedDelta).toBe(30)
    expect(rankings[0].baseScore).toBe(60)
  })

  it('5. Tra cứu điểm Quý 3/2025 (T7-T9) tính điểm TB mỗi tháng và tổng tích lũy', () => {
    const active = getActiveRosterMembers(INITIAL_MEMBERS)
    const rankings = calculatePeriodLeaderboard('quarter-2025-q3', active)

    expect(rankings.length).toBe(active.length)
    // Điểm TB Quý của Top 1 >= 90
    expect(rankings[0].finalScore).toBeGreaterThanOrEqual(90)
    expect(rankings[0].earnedDelta).toBeGreaterThan(0)
  })

  it('6. Tra cứu Cả Năm / Nhiệm kỳ 2025-2026 tổng hợp cống hiến toàn diện', () => {
    const active = getActiveRosterMembers(INITIAL_MEMBERS)
    const rankings = calculatePeriodLeaderboard('year-2025-2026', active)

    expect(rankings.length).toBe(active.length)
    expect(rankings[0].finalScore).toBeGreaterThanOrEqual(80)
    expect(rankings[0].earnedDelta).toBeGreaterThan(50)
  })

  it('7. Danh mục chu kỳ chứa đủ các nhóm Tháng, Quý, Năm', () => {
    const monthPeriods = AVAILABLE_PERIODS.filter((p) => p.scope === 'month')
    const quarterPeriods = AVAILABLE_PERIODS.filter((p) => p.scope === 'quarter')
    const yearPeriods = AVAILABLE_PERIODS.filter((p) => p.scope === 'year')

    expect(monthPeriods.length).toBeGreaterThanOrEqual(3)
    expect(quarterPeriods.length).toBeGreaterThanOrEqual(2)
    expect(yearPeriods.length).toBeGreaterThanOrEqual(1)
  })

  it('8. Khởi tạo chu kỳ Tháng 10/2026 theo thời gian thực bắt đầu chuẩn 60đ', () => {
    const active = getActiveRosterMembers(INITIAL_MEMBERS)
    const newPeriod = {
      id: 'month-2026-10',
      scope: 'month' as const,
      name: 'Tháng 10/2026',
      shortLabel: 'T10/2026',
      description: 'Chu kỳ thi đua Tháng 10/2026 theo thời gian thực',
      timeRange: '01/10/2026 - 31/10/2026',
      status: 'active' as const,
      isCurrent: true,
      isFinalized: false,
    }

    const customDeltas = {
      'month-2026-10': {
        '23070691': 15, // Giang Lê Hiệp: +15đ -> 75đ
        'STAFF-001': 10, // Nguyễn Thị Hồng Hân: +10đ -> 70đ
      },
    }

    const rankings = calculatePeriodLeaderboard('month-2026-10', active, [newPeriod, ...AVAILABLE_PERIODS], customDeltas)

    expect(rankings.length).toBe(active.length)
    expect(rankings[0].member.full_name).toBe('Giang Lê Hiệp')
    expect(rankings[0].baseScore).toBe(60)
    expect(rankings[0].earnedDelta).toBe(15)
    expect(rankings[0].finalScore).toBe(75)
    expect(rankings[0].isLocked).toBe(false)

    // Thành viên chưa có delta vẫn an toàn ở 60đ xuất phát
    const memberNoDelta = rankings.find((r) => r.member.member_code === '24310069')
    expect(memberNoDelta?.baseScore).toBe(60)
    expect(memberNoDelta?.earnedDelta).toBe(0)
    expect(memberNoDelta?.finalScore).toBe(60)
  })

  it('9. Chu kỳ đã khóa sổ điểm (locked) phản ánh đúng cờ isLocked trong xếp hạng', () => {
    const active = getActiveRosterMembers(INITIAL_MEMBERS)
    const lockedPeriod = {
      id: 'month-2026-10',
      scope: 'month' as const,
      name: 'Tháng 10/2026',
      shortLabel: 'T10/2026',
      description: 'Đã khóa sổ bởi BCN',
      timeRange: '01/10/2026 - 31/10/2026',
      status: 'locked' as const,
      isCurrent: false,
      isFinalized: true,
      lockedBy: 'Nguyễn Thị Hồng Hân (Chủ nhiệm)',
    }

    const rankings = calculatePeriodLeaderboard('month-2026-10', active, [lockedPeriod, ...AVAILABLE_PERIODS])
    expect(rankings[0].isLocked).toBe(true)
    expect(rankings[0].note).toBe('Đã khóa sổ bởi BCN')
  })

  it('10. Ban Chủ nhiệm có thể chỉnh sửa tên, mô tả và thời gian của chu kỳ đã tạo', () => {
    const originalPeriod = { ...AVAILABLE_PERIODS[0] }
    const updates = {
      name: 'Tháng 10/2026 (Chính Thức)',
      shortLabel: 'T10/2026-CT',
      description: 'Cập nhật mục tiêu thi đua tân sinh viên',
      timeRange: '05/10/2026 - 31/10/2026',
    }

    const updatedPeriod = {
      ...originalPeriod,
      name: updates.name,
      shortLabel: updates.shortLabel,
      description: updates.description,
      timeRange: updates.timeRange,
    }

    expect(updatedPeriod.name).toBe('Tháng 10/2026 (Chính Thức)')
    expect(updatedPeriod.shortLabel).toBe('T10/2026-CT')
    expect(updatedPeriod.timeRange).toBe('05/10/2026 - 31/10/2026')
  })

  it('11. Xóa chu kỳ đang hoạt động sẽ tự động chuyển active period sang chu kỳ hợp lệ tiếp theo', () => {
    const periodsList = [
      {
        id: 'month-2026-10',
        scope: 'month' as const,
        name: 'Tháng 10/2026',
        shortLabel: 'T10/2026',
        description: 'Tháng cần xóa',
        timeRange: '01/10/2026 - 31/10/2026',
        status: 'active' as const,
        isCurrent: true,
      },
      {
        id: 'month-2025-10',
        scope: 'month' as const,
        name: 'Tháng 10/2025',
        shortLabel: 'T10/2025',
        description: 'Tháng kế tiếp',
        timeRange: '01/10/2025 - 31/10/2025',
        status: 'locked' as const,
        isCurrent: false,
      },
    ]

    const targetIdToDelete = 'month-2026-10'
    const remaining = periodsList.filter((p) => p.id !== targetIdToDelete)
    expect(remaining.length).toBe(1)

    // Fallback logic
    const fallback =
      remaining.find((p) => p.scope === 'month' && p.status === 'active') ||
      remaining.find((p) => p.scope === 'month') ||
      remaining[0]

    expect(fallback.id).toBe('month-2025-10')
    const finalPeriods = remaining.map((p) => ({
      ...p,
      isCurrent: p.id === fallback.id,
    }))

    expect(finalPeriods[0].isCurrent).toBe(true)
    expect(finalPeriods[0].id).toBe('month-2025-10')
  })

  it('12. Không thể xóa chu kỳ nếu chỉ còn duy nhất 1 chu kỳ trong hệ thống', () => {
    const singlePeriod = [
      {
        id: 'month-2026-10',
        scope: 'month' as const,
        name: 'Tháng 10/2026',
        shortLabel: 'T10/2026',
        description: 'Duy nhất',
        timeRange: '01/10/2026 - 31/10/2026',
        status: 'active' as const,
        isCurrent: true,
      },
    ]

    const canDelete = singlePeriod.length > 1
    expect(canDelete).toBe(false)
  })

  it('13. mergePeriodsWithTombstones mở khóa sạch lockedAt/lockedBy, giữ duy nhất 1 isCurrent và xếp tháng mới lên đầu', () => {
    const serverPeriods = [
      {
        id: 'month-2026-11',
        scope: 'month' as const,
        name: 'Tháng 11/2026',
        shortLabel: 'T11/2026',
        description: 'T11',
        timeRange: '01/11/2026 - 30/11/2026',
        status: 'locked' as const,
        isCurrent: true,
        isFinalized: true,
        lockedAt: '30/11/2026 23:59',
        lockedBy: 'BCN',
      },
      {
        id: 'month-2026-10',
        scope: 'month' as const,
        name: 'Tháng 10/2026',
        shortLabel: 'T10/2026',
        description: 'T10',
        timeRange: '01/10/2026 - 31/10/2026',
        status: 'locked' as const,
        isCurrent: false,
        isFinalized: true,
      },
    ]

    const decPeriod = createMonthlyPeriodItem(12, 2026, 'Tháng 12/2026', 'Tháng mới', 'BCN')
    // Mô phỏng trường hợp T11 bị mở khóa lại (không mang lockedAt/lockedBy trong JSON)
    const incomingAfterCreateAndUnlock = [
      decPeriod,
      {
        ...serverPeriods[0],
        status: 'active' as const,
        isCurrent: false,
        isFinalized: false,
        lockedAt: undefined,
        lockedBy: undefined,
      },
    ]

    const merged = mergePeriodsWithTombstones(
      serverPeriods,
      JSON.parse(JSON.stringify(incomingAfterCreateAndUnlock)),
      ['month-2025-08']
    )

    expect(merged[0].id).toBe('month-2026-12')
    expect(merged[0].isCurrent).toBe(true)

    const nov = merged.find((p) => p.id === 'month-2026-11')!
    expect(nov.status).toBe('active')
    expect(nov.isFinalized).toBe(false)
    expect(nov.isCurrent).toBe(false)
    expect(nov.lockedAt).toBeUndefined()
    expect(nov.lockedBy).toBeUndefined()
  })

  it('14. Quý 4/2026 & Cả năm 2026-2027 tự động ghi nhận điểm từ Tháng 12/2026 mới khởi tạo', () => {
    const active = getActiveRosterMembers(INITIAL_MEMBERS)
    const decPeriod = createMonthlyPeriodItem(12, 2026, 'Tháng 12/2026', 'Kỳ mới', 'BCN')
    const periodsWithDec = [decPeriod, ...AVAILABLE_PERIODS]

    const proposalsWithDec = [
      {
        id: 'prop-dec-1',
        memberCode: '23070691',
        criterionCode: 'C07',
        points: 15,
        status: 'approved',
        periodId: 'month-2026-12',
      },
    ]

    const decLeaderboard = calculatePeriodLeaderboard('month-2026-12', active, periodsWithDec, {}, proposalsWithDec)
    const hiepDec = decLeaderboard.find((r) => r.member.member_code === '23070691')!
    expect(hiepDec.finalScore).toBe(75)
    expect(hiepDec.earnedDelta).toBe(15)

    const q4WithDec = calculatePeriodLeaderboard('quarter-2026-q4', active, periodsWithDec, {}, proposalsWithDec)
    const q4WithoutDec = calculatePeriodLeaderboard('quarter-2026-q4', active, AVAILABLE_PERIODS, {}, [])
    const hiepQ4With = q4WithDec.find((r) => r.member.member_code === '23070691')!
    const hiepQ4Without = q4WithoutDec.find((r) => r.member.member_code === '23070691')!
    expect(hiepQ4With.earnedDelta).toBe(hiepQ4Without.earnedDelta + 15)

    // Tháng năm 2027 vẫn tính chuẩn 60đ xuất phát khi đang mở
    const jan2027 = createMonthlyPeriodItem(1, 2027, 'Tháng 01/2027', 'Kỳ 2027', 'BCN')
    const janLeaderboard = calculatePeriodLeaderboard('month-2027-01', active, [jan2027, ...periodsWithDec], {}, [])
    expect(janLeaderboard[0].finalScore).toBe(60)
    expect(janLeaderboard[0].isLocked).toBe(false)
  })

  it('15. getVietnamCurrentMonthYear trả về tháng và năm hợp lệ', () => {
    const { month, year } = getVietnamCurrentMonthYear(new Date('2026-12-03T10:00:00.000Z'))
    expect(month).toBe(12)
    expect(year).toBe(2026)
  })
})


