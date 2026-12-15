import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_ISSUED_ACCOUNTS } from '@/lib/auth/accountData'
import { INITIAL_MEMBERS } from '@/lib/clubData'
import {
  getEventRegistrationStatus,
  getEventTicketAndCheckinStatus,
  getVietnamTodayIsoDate,
  isEventFinalizedOrExpired,
  isEventLiveSession,
  isEventPastDate,
  parseEventIsoDate,
  sortEventsByLifecycle,
} from '@/lib/eventUtils'

interface MockSettingRow {
  key: string
  value: string
  description?: string
  updated_at: string
}

const mockSettingsStore = new Map<string, MockSettingRow>()
const mockHttpSend = vi.fn().mockResolvedValue('ok')

function setMockSetting(key: string, value: string, updatedAt?: string) {
  mockSettingsStore.set(key, {
    key,
    value,
    updated_at: updatedAt || new Date().toISOString(),
  })
}

vi.mock('@/lib/supabase/admin', () => ({
  hasSupabaseConfig: () => true,
  createAdminClient: () => ({
    channel: vi.fn(() => ({ httpSend: mockHttpSend })),
    removeChannel: vi.fn().mockResolvedValue('ok'),
    from: (table: string) => {
      if (table !== 'settings') {
        throw new Error(`Unexpected table ${table}`)
      }
      return {
        select: () => ({
          in: async (_col: string, keys: string[]) => ({
            data: keys
              .filter((k) => mockSettingsStore.has(k))
              .map((k) => {
                const row = mockSettingsStore.get(k)!
                return { key: row.key, value: row.value, updated_at: row.updated_at }
              }),
            error: null,
          }),
          eq: (_col: string, key: string) => ({
            maybeSingle: async () => {
              const row = mockSettingsStore.get(key)
              return {
                data: row ? { key: row.key, value: row.value, updated_at: row.updated_at } : null,
                error: null,
              }
            },
          }),
        }),
        insert: (row: { key: string; value: string; description?: string; updated_at?: string }) => ({
          select: async () => {
            if (mockSettingsStore.has(row.key)) {
              return { data: null, error: { code: '23505', message: 'duplicate key value' } }
            }
            const nextRow: MockSettingRow = {
              key: row.key,
              value: row.value,
              description: row.description,
              updated_at: row.updated_at || new Date().toISOString(),
            }
            mockSettingsStore.set(row.key, nextRow)
            return { data: [{ key: nextRow.key, updated_at: nextRow.updated_at }], error: null }
          },
        }),
        update: (patch: { value: string; description?: string; updated_at?: string }) => ({
          eq: (_col1: string, keyVal: string) => {
            const runUpdate = async (expectedUpdatedAt?: string) => {
              const existing = mockSettingsStore.get(keyVal)
              if (!existing) {
                return { data: [], error: null }
              }
              if (expectedUpdatedAt !== undefined && existing.updated_at !== expectedUpdatedAt) {
                return { data: [], error: null }
              }
              const nextRow: MockSettingRow = {
                ...existing,
                value: patch.value,
                description: patch.description ?? existing.description,
                updated_at: patch.updated_at || new Date().toISOString(),
              }
              mockSettingsStore.set(keyVal, nextRow)
              return { data: [{ key: nextRow.key, updated_at: nextRow.updated_at }], error: null }
            }
            return {
              eq: (_col2: string, expectedUpdatedAt: string) => ({
                select: () => runUpdate(expectedUpdatedAt),
              }),
              select: () => runUpdate(undefined),
            }
          },
        }),
        upsert: async (row: { key: string; value: string; description?: string; updated_at?: string }) => {
          setMockSetting(row.key, row.value, row.updated_at)
          return { error: null }
        },
      }
    },
  }),
}))

function makeActorHeaders(params: {
  id: string
  memberCode: string
  name: string
  role: string
  dept: string
  isCore?: boolean
}): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-issac-user-id': params.id,
    'x-issac-member-code': params.memberCode,
    'x-issac-username': encodeURIComponent(params.name),
    'x-issac-role': params.role,
    'x-issac-dept': params.dept,
    ...(params.isCore !== undefined ? { 'x-issac-core': String(params.isCore) } : {}),
  }
}

describe('Event Expiration & Ticket Lifecycle Enforcement', () => {
  beforeEach(() => {
    mockSettingsStore.clear()
    mockHttpSend.mockClear()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-15T16:30:00+07:00'))

    setMockSetting(
      'issac_issued_accounts_cloud',
      JSON.stringify(INITIAL_ISSUED_ACCOUNTS),
      '2026-12-15T00:00:00.000Z'
    )
    setMockSetting(
      'issac_members_cloud',
      JSON.stringify(INITIAL_MEMBERS),
      '2026-12-15T00:00:00.000Z'
    )
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('parses DD/MM/YYYY and YYYY-MM-DD strictly and rejects invalid calendar dates', () => {
    expect(parseEventIsoDate('26/11/2026')).toBe('2026-11-26')
    expect(parseEventIsoDate('2026-12-20')).toBe('2026-12-20')
    expect(parseEventIsoDate('5/1/2026')).toBe('2026-01-05')
    expect(parseEventIsoDate('31/02/2026')).toBeNull()
    expect(parseEventIsoDate('99/99/2026')).toBeNull()
    expect(parseEventIsoDate('')).toBeNull()
  })

  it('evaluates event date expiration accurately in Vietnam timezone (UTC+7)', () => {
    const vnDec15Afternoon = new Date('2026-12-15T16:30:00+07:00')
    const vnDec15AlmostMidnight = new Date('2026-12-15T23:59:59+07:00') // 16:59:59Z
    const vnDec16Midnight = new Date('2026-12-16T00:00:01+07:00') // 17:00:01Z

    expect(getVietnamTodayIsoDate(vnDec15Afternoon)).toBe('2026-12-15')

    // Sự kiện 26/11/2026 đã hết ngày
    const pastEvt = { id: 'evt-past', title: 'Annual Launch Conference', date: '26/11/2026', isFinalized: false }
    expect(isEventPastDate(pastEvt, vnDec15Afternoon)).toBe(true)
    expect(isEventFinalizedOrExpired(pastEvt, vnDec15Afternoon)).toBe(true)
    expect(isEventLiveSession(pastEvt, vnDec15Afternoon)).toBe(false)

    // Sự kiện diễn ra đúng ngày hôm nay (15/12/2026): còn mở đến 23:59:59 giờ VN, sang 00:00:01 ngày 16/12 tự đóng
    const todayEvt = { id: 'evt-today', title: 'Workshop Kỹ Năng', date: '15/12/2026', isFinalized: false }
    expect(isEventPastDate(todayEvt, vnDec15Afternoon)).toBe(false)
    expect(isEventLiveSession(todayEvt, vnDec15AlmostMidnight)).toBe(true)
    expect(isEventPastDate(todayEvt, vnDec16Midnight)).toBe(true)
    expect(isEventLiveSession(todayEvt, vnDec16Midnight)).toBe(false)

    // Sự kiện đã chốt sổ dù ngày tương lai vẫn đóng đăng ký & cấp vé
    const finalizedEvt = { id: 'evt-done', title: 'Closed Meeting', date: '20/12/2026', isFinalized: true }
    expect(getEventRegistrationStatus(finalizedEvt, { referenceDate: vnDec15Afternoon })).toMatchObject({
      closed: true,
      code: 'finalized',
    })
    expect(getEventTicketAndCheckinStatus(finalizedEvt, vnDec15Afternoon)).toMatchObject({
      closed: true,
      code: 'finalized',
    })
  })

  it('sorts open upcoming events first and places expired/finalized events afterwards', () => {
    const ref = new Date('2026-12-15T16:30:00+07:00')
    const list = [
      { id: 'past-nov', date: '26/11/2026', isFinalized: false },
      { id: 'future-far', date: '28/12/2026', isFinalized: false },
      { id: 'today', date: '15/12/2026', isFinalized: false },
      { id: 'past-dec', date: '10/12/2026', isFinalized: true },
    ]
    const sorted = sortEventsByLifecycle(list, ref)
    expect(sorted.map((e) => e.id)).toEqual(['today', 'future-far', 'past-dec', 'past-nov'])
  })

  it('blocks expired registration, unregistration, ticket check-in, and active activation on /api/db/sync while preserving upcoming & HR flows', async () => {
    const expiredEvt = {
      id: 'evt-nov-26',
      title: 'iSSAC | ANNUAL LAUNCH CONFERENCE 2026-2027',
      description: 'Tổng kết hoạt động và công bố BCN',
      date: '26/11/2026',
      startTime: '19:30',
      endTime: '21:00',
      location: 'Phòng 401, Phan Tây Nhạc',
      pinCode: '1510',
      isRequired: true,
      isFinalized: false,
      allowRegistration: true,
      maxAttendees: 45,
      registeredMemberCodes: ['23070691'],
      records: {},
    }

    const upcomingEvt = {
      id: 'evt-dec-20',
      title: 'Workshop Truyền thông Số cuối năm',
      description: 'Đào tạo nội bộ Gen 3',
      date: '20/12/2026',
      startTime: '19:00',
      endTime: '21:00',
      location: 'Hội trường G4',
      pinCode: '9988',
      isRequired: false,
      isFinalized: false,
      allowRegistration: true,
      maxAttendees: 50,
      registeredMemberCodes: [],
      records: {},
    }

    const finalizedEvt = {
      id: 'evt-dec-finalized',
      title: 'Họp BCN đã khóa sổ',
      description: 'Đã hoàn tất',
      date: '15/12/2026',
      startTime: '14:00',
      endTime: '15:30',
      location: 'Phòng BCN',
      pinCode: '4455',
      isRequired: true,
      isFinalized: true,
      allowRegistration: true,
      maxAttendees: 20,
      registeredMemberCodes: [],
      records: {},
    }

    setMockSetting(
      'issac_events_cloud',
      JSON.stringify([expiredEvt, upcomingEvt, finalizedEvt]),
      '2026-12-15T00:00:00.000Z'
    )
    setMockSetting('issac_active_event_id', 'evt-dec-20', '2026-12-15T00:00:00.000Z')

    const { POST } = await import('@/app/api/db/sync/route')

    // 1. Thành viên tự đăng ký vào sự kiện đã hết ngày (26/11/2026) -> Bị server chặn HTTP 409
    const regExpiredRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'register',
          eventId: 'evt-nov-26',
          memberCode: '25071203',
        }),
      })
    )
    expect(regExpiredRes.status).toBe(409)
    const regExpiredJson = await regExpiredRes.json()
    expect(regExpiredJson.rejected).toBe(true)
    expect(regExpiredJson.error).toContain('hết ngày')

    // 2. Thành viên hủy đăng ký vé của sự kiện đã hết ngày -> Bị server chặn HTTP 409
    const unregExpiredRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'unregister',
          eventId: 'evt-nov-26',
          memberCode: '23070691',
        }),
      })
    )
    expect(unregExpiredRes.status).toBe(409)

    // 3. Thành viên tự check-in vào sự kiện đã hết ngày -> Bị server chặn HTTP 409
    const selfCheckinExpiredRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'checkin',
          eventId: 'evt-nov-26',
          memberCode: '23070691',
          status: 'present_on_time',
          note: 'Tự điểm danh',
        }),
      })
    )
    expect(selfCheckinExpiredRes.status).toBe(409)

    // 4. BCN / HR điều chỉnh điểm danh truy thu cho sự kiện quá ngày CHƯA chốt sổ -> Được phép
    const hrHeaders = makeActorHeaders({
      id: 'acc-ngoc',
      memberCode: '23070764',
      name: 'Vũ Thị Minh Ngọc',
      role: 'hr',
      dept: 'B03',
      isCore: true,
    })
    const hrBackfillRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: hrHeaders,
        body: JSON.stringify({
          action: 'checkin',
          eventId: 'evt-nov-26',
          memberCode: '23070691',
          status: 'present_on_time',
          note: 'HR cập nhật trước khi chốt sổ',
        }),
      })
    )
    expect(hrBackfillRes.status).toBe(200)

    // 5. Không thể checkin hoặc đăng ký vào sự kiện ĐÃ CHỐT SỔ
    const hrCheckinFinalizedRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: hrHeaders,
        body: JSON.stringify({
          action: 'checkin',
          eventId: 'evt-dec-finalized',
          memberCode: '23070691',
          status: 'present_on_time',
        }),
      })
    )
    expect(hrCheckinFinalizedRes.status).toBe(409)

    // 6. Không thể kích hoạt sự kiện đã hết ngày làm sự kiện Check-in đang chiếu
    const bcnHeaders = makeActorHeaders({
      id: 'acc-hiep',
      memberCode: '23070691',
      name: 'Giang Lê Hiệp',
      role: 'bcn',
      dept: 'B04',
      isCore: true,
    })
    const activateExpiredRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: bcnHeaders,
        body: JSON.stringify({
          activeEventId: 'evt-nov-26',
        }),
      })
    )
    expect(activateExpiredRes.status).toBe(409)
    expect(mockSettingsStore.get('issac_active_event_id')?.value).toBe('evt-dec-20')

    // 7. Đăng ký & hủy đăng ký sự kiện còn hạn (20/12/2026) hoạt động bình thường
    const regUpcomingRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'register',
          eventId: 'evt-dec-20',
          memberCode: '25071203',
        }),
      })
    )
    expect(regUpcomingRes.status).toBe(200)
    const regUpcomingJson = await regUpcomingRes.json()
    const savedUpcoming = regUpcomingJson.events.find((e: any) => e.id === 'evt-dec-20')
    expect(savedUpcoming.registeredMemberCodes).toContain('25071203')
  })
})
