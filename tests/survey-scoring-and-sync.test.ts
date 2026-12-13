import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_ISSUED_ACCOUNTS } from '@/lib/auth/accountData'
import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'
import {
  addDaysToIsoDate,
  applyCloudSurveyData,
  computeExtendedSurveyEndDate,
  flushPendingSurveyFeedbacks,
  getPendingSurveyFeedbackCount,
  getStoredCustomQuestions,
  getStoredSurveyEvents,
  getStoredSurveyFeedbacks,
  getVietnamIsoDateToday,
  isSurveyEventExpired,
  mergeSurveyFeedbackLists,
  normalizeFeedbacksToScale10,
  PENDING_SURVEY_FEEDBACKS_KEY,
  saveAndSyncSurveyFeedback,
  SURVEY_EVENTS_STORAGE_KEY,
  SURVEY_QUESTIONS_STORAGE_KEY,
  SURVEY_STORAGE_KEY,
  type SurveyEventItem,
  type SurveyFeedbackItem,
  updateSurveyEvent,
} from '@/lib/surveyData'

interface MockSettingRow {
  key: string
  value: string
  description?: string
  updated_at: string
}

const mockSettingsStore = new Map<string, MockSettingRow>()
let mockCasRaceInterceptor: ((key: string) => void) | null = null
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
              if (mockCasRaceInterceptor) {
                mockCasRaceInterceptor(keyVal)
              }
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

function installMockBrowserEnv(fetchImpl: typeof fetch) {
  const storageMap = new Map<string, string>()
  const prevWindow = (globalThis as any).window
  const prevStorage = (globalThis as any).localStorage
  const prevFetch = (globalThis as any).fetch

  const mockLocalStorage = {
    getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
    setItem: (k: string, v: string) => {
      storageMap.set(k, String(v))
    },
    removeItem: (k: string) => {
      storageMap.delete(k)
    },
    clear: () => storageMap.clear(),
  }

  const mockWindow = {
    dispatchEvent: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }

  ;(globalThis as any).window = mockWindow
  ;(globalThis as any).localStorage = mockLocalStorage
  ;(globalThis as any).fetch = fetchImpl

  return {
    storageMap,
    mockWindow,
    restore: () => {
      if (prevWindow === undefined) delete (globalThis as any).window
      else (globalThis as any).window = prevWindow
      if (prevStorage === undefined) delete (globalThis as any).localStorage
      else (globalThis as any).localStorage = prevStorage
      ;(globalThis as any).fetch = prevFetch
    },
  }
}

describe('Core Team Survey Scoring Stability, Scale-10 Preservation & CAS Cloud Sync', () => {
  beforeEach(() => {
    mockSettingsStore.clear()
    mockCasRaceInterceptor = null
    mockHttpSend.mockClear()
    const coreMemberWithCustom: RosterMember = {
      ...INITIAL_MEMBERS[0],
      member_code: '25079999',
      student_id: '25079999',
      full_name: 'Core Member Test',
      department_code: 'B01',
      department_slug: 'truyen-thong',
      department_name: 'Ban Truyền thông',
      position: 'Thành viên',
      is_core: true,
    }
    setMockSetting(
      'issac_members_cloud',
      JSON.stringify([coreMemberWithCustom, ...INITIAL_MEMBERS]),
      '2026-12-10T00:00:00.000Z'
    )
    setMockSetting(
      'issac_issued_accounts_cloud',
      JSON.stringify(INITIAL_ISSUED_ACCOUNTS),
      '2026-12-10T00:00:00.000Z'
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('never doubles legitimate 1-10 scores (<= 5) back up to 10 while migrating legacy 5-star items', () => {
    const scale10Low: SurveyFeedbackItem = {
      id: 'fb-sub-1797070000001-24070622',
      event: 'Hội nghị kiện toàn CLB',
      targetMemberCode: '24070622',
      targetMemberName: 'Nguyễn Ngọc Anh',
      targetDepartment: 'Ban Tư vấn',
      targetPosition: 'Phó ban',
      evaluatorMemberCode: '25070345',
      evaluatorName: 'Lâm Thị Bình Dương',
      evaluatorDept: 'Ban Truyền thông',
      evaluatorRole: 'Phó ban - Ban Truyền thông',
      rating: 4.5,
      scoreScale: 10,
      feedback: 'Cần chủ động báo cáo tiến độ sớm hơn.',
      improvement: 'Cải thiện phản hồi tin nhắn.',
      criteriaScores: {
        responsibility: 4,
        taskDelivery: 5,
        collaboration: 4,
        initiative: 5,
      },
      submittedAt: '2026-12-12T10:00:00.000Z',
    }

    const scale10MixedWithoutTag: SurveyFeedbackItem = {
      ...scale10Low,
      id: 'fb-sub-1797070000002-25070407',
      targetMemberCode: '25070407',
      scoreScale: undefined,
      rating: 6,
      criteriaScores: {
        responsibility: 4,
        taskDelivery: 5,
        collaboration: 7,
        initiative: 8,
      },
      submittedAt: '2026-11-10T10:00:00.000Z',
    }

    const legacyScale5: SurveyFeedbackItem = {
      ...scale10Low,
      id: 'fb-sub-legacy-1',
      targetMemberCode: '24070752',
      scoreScale: undefined,
      rating: 4,
      criteriaScores: {
        responsibility: 4,
        taskDelivery: 5,
        collaboration: 3,
        initiative: 4,
      },
      submittedAt: '2026-11-10T10:00:00.000Z',
    }

    const normalized = normalizeFeedbacksToScale10([
      scale10Low,
      scale10MixedWithoutTag,
      legacyScale5,
    ])

    expect(normalized[0].rating).toBe(4.5)
    expect(normalized[0].criteriaScores).toEqual({
      responsibility: 4,
      taskDelivery: 5,
      collaboration: 4,
      initiative: 5,
    })

    expect(normalized[1].rating).toBe(6)
    expect(normalized[1].criteriaScores).toEqual({
      responsibility: 4,
      taskDelivery: 5,
      collaboration: 7,
      initiative: 8,
    })

    expect(normalized[2].rating).toBe(8)
    expect(normalized[2].scoreScale).toBe(10)
    expect(normalized[2].criteriaScores).toEqual({
      responsibility: 8,
      taskDelivery: 10,
      collaboration: 6,
      initiative: 8,
    })
  })

  it('evaluates survey event expiration consistently against Vietnam timezone date', () => {
    const todayVn = getVietnamIsoDateToday()
    expect(
      isSurveyEventExpired({
        id: 'evt-today',
        name: 'Active Today',
        date: todayVn,
        endDate: todayVn,
        status: 'active',
        description: '',
        targetGroup: '',
        createdAt: new Date().toISOString(),
      })
    ).toBe(false)

    expect(
      isSurveyEventExpired({
        id: 'evt-closed',
        name: 'Closed',
        date: todayVn,
        endDate: '2099-12-31',
        status: 'closed',
        description: '',
        targetGroup: '',
        createdAt: new Date().toISOString(),
      })
    ).toBe(true)

    expect(
      isSurveyEventExpired({
        id: 'evt-past',
        name: 'Past',
        date: '2020-01-01',
        endDate: '2020-01-02',
        status: 'active',
        description: '',
        targetGroup: '',
        createdAt: new Date().toISOString(),
      })
    ).toBe(true)
  })

  it('queues survey feedback reliably on offline/network error, resists stale cloud overwrites, and flushes on reconnect', async () => {
    let online = false
    const mockFetch = vi.fn(async (_url: any, init?: RequestInit) => {
      if (!online) {
        throw new Error('Network disconnected')
      }
      const parsed = JSON.parse(String(init?.body || '{}'))
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          cloudSynced: true,
          surveyFeedbacks: parsed.surveyFeedbacks,
        }),
      } as unknown as Response
    })

    const env = installMockBrowserEnv(mockFetch as unknown as typeof fetch)
    try {
      const item: SurveyFeedbackItem = {
        id: 'fb-sub-1797070001000-24070622',
        event: 'Hội nghị kiện toàn CLB',
        targetMemberCode: '24070622',
        targetMemberName: 'Nguyễn Ngọc Anh',
        targetDepartment: 'Ban Tư vấn',
        targetPosition: 'Phó ban',
        evaluatorMemberCode: '25070345',
        evaluatorName: 'Lâm Thị Bình Dương',
        evaluatorDept: 'Ban Truyền thông',
        evaluatorRole: 'Phó ban - Ban Truyền thông',
        rating: 5,
        scoreScale: 10,
        feedback: 'Đánh giá thử khi mất mạng',
        improvement: 'Cải thiện thêm',
        criteriaScores: {
          responsibility: 5,
          taskDelivery: 5,
          collaboration: 5,
          initiative: 5,
        },
        submittedAt: '2026-12-12T14:00:00.000Z',
      }

      const { feedbacks, syncPromise } = saveAndSyncSurveyFeedback(item)
      expect(feedbacks).toHaveLength(1)
      expect(feedbacks[0].rating).toBe(5)
      expect(getPendingSurveyFeedbackCount()).toBe(1)

      const firstRes = await syncPromise
      expect(firstRes.ok).toBe(false)
      expect(firstRes.pendingCount).toBe(1)

      // Giả lập đã qua cooldown 3.5s và Cloud trả snapshot cũ chưa có phiếu mới -> vẫn KHÔNG được làm mất phiếu đang chờ đẩy
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5000)
      try {
        const rawPending = JSON.parse(env.storageMap.get(PENDING_SURVEY_FEEDBACKS_KEY) || '[]')
        expect(rawPending).toHaveLength(1)

        const mergedDirect = mergeSurveyFeedbackLists([], rawPending)
        expect(mergedDirect).toHaveLength(1)
        expect(mergedDirect[0].rating).toBe(5)

        applyCloudSurveyData({
          surveyFeedbacks: [],
        })
        const storedAfterEmptyCloud = getStoredSurveyFeedbacks()
        expect(storedAfterEmptyCloud).toHaveLength(1)
        expect(storedAfterEmptyCloud[0].rating).toBe(5)
        expect(storedAfterEmptyCloud[0].criteriaScores.responsibility).toBe(5)
        expect(env.storageMap.get(SURVEY_STORAGE_KEY)).toContain('"rating":5')
      } finally {
        nowSpy.mockRestore()
      }

      // Khi mạng kết nối lại -> flushPendingSurveyFeedbacks đẩy thành công và xóa hàng đợi
      online = true
      const flushRes = await flushPendingSurveyFeedbacks()
      expect(flushRes.ok).toBe(true)
      expect(flushRes.pendingCount).toBe(0)
      expect(getPendingSurveyFeedbackCount()).toBe(0)
    } finally {
      env.restore()
    }
  })

  it('merges concurrent survey feedbacks via server CAS across different Core Team accounts without losing any review', async () => {
    const { POST } = await import('@/app/api/db/sync/route')

    setMockSetting(
      'issac_survey_feedbacks_cloud',
      JSON.stringify([]),
      '2026-12-12T10:00:00.000Z'
    )

    const fbFromDeptHead: SurveyFeedbackItem = {
      id: 'fb-sub-1-24070622',
      event: 'Hội nghị kiện toàn CLB',
      targetMemberCode: '24070622',
      targetMemberName: 'Nguyễn Ngọc Anh',
      targetDepartment: 'Ban Tư vấn',
      targetPosition: 'Phó ban',
      evaluatorMemberCode: '25070345',
      evaluatorName: 'Lâm Thị Bình Dương',
      evaluatorDept: 'Ban Truyền thông',
      evaluatorRole: 'Phó ban - Ban Truyền thông',
      rating: 6,
      scoreScale: 10,
      feedback: 'Nhận xét từ Phó ban Truyền thông',
      improvement: 'Cần phối hợp tốt hơn',
      criteriaScores: { responsibility: 6, taskDelivery: 6, collaboration: 6, initiative: 6 },
      submittedAt: '2026-12-12T14:05:00.000Z',
    }

    const fbFromCoreMember: SurveyFeedbackItem = {
      id: 'fb-sub-2-24070752',
      event: 'Hội nghị kiện toàn CLB',
      targetMemberCode: '24070752',
      targetMemberName: 'Phùng Thị Thu Hiền',
      targetDepartment: 'Ban Tư vấn',
      targetPosition: 'Trưởng ban',
      evaluatorMemberCode: '25079999',
      evaluatorName: 'Core Member Test',
      evaluatorDept: 'Ban Truyền thông',
      evaluatorRole: 'Thành viên - Ban Truyền thông',
      rating: 5,
      scoreScale: 10,
      feedback: 'Nhận xét từ thành viên Core Team',
      improvement: 'Phản hồi nhanh hơn',
      criteriaScores: { responsibility: 5, taskDelivery: 5, collaboration: 5, initiative: 5 },
      submittedAt: '2026-12-12T14:05:01.000Z',
    }

    // Giả lập CAS race condition: đúng lúc Core Member chuẩn bị ghi đè lên DB thì Dept Head vừa ghi xong trước 1ms
    let injected = false
    mockCasRaceInterceptor = (keyVal: string) => {
      if (keyVal === 'issac_survey_feedbacks_cloud' && !injected) {
        injected = true
        setMockSetting(
          'issac_survey_feedbacks_cloud',
          JSON.stringify([fbFromDeptHead]),
          '2026-12-12T14:05:00.500Z'
        )
      }
    }

    const reqFromCoreMember = new Request('http://localhost/api/db/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-issac-user-id': 'member-25079999',
        'x-issac-member-code': '25079999',
        'x-issac-username': encodeURIComponent('Core Member Test'),
        'x-issac-role': 'member',
        'x-issac-dept': 'B01',
        'x-issac-core': 'true',
      },
      body: JSON.stringify({
        action: 'save_survey_feedback',
        surveyFeedback: fbFromCoreMember,
        surveyFeedbacks: [fbFromCoreMember],
      }),
    })

    const res = await POST(reqFromCoreMember)
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.cloudSynced).toBe(true)
    expect(Array.isArray(json.surveyFeedbacks)).toBe(true)
    expect(json.surveyFeedbacks).toHaveLength(2)

    const savedRow = JSON.parse(mockSettingsStore.get('issac_survey_feedbacks_cloud')!.value)
    expect(savedRow).toHaveLength(2)
    expect(savedRow.find((f: any) => f.evaluatorMemberCode === '25070345')?.rating).toBe(6)
    expect(savedRow.find((f: any) => f.evaluatorMemberCode === '25079999')?.rating).toBe(5)

    // Thành viên thường không thuộc Core Team -> bị chặn 403
    const regularMemberReq = new Request('http://localhost/api/db/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-issac-user-id': 'member-25071203',
        'x-issac-member-code': '25071203',
        'x-issac-username': encodeURIComponent('Lục Xuân Huy'),
        'x-issac-role': 'member',
        'x-issac-dept': 'B01',
        'x-issac-core': 'false',
      },
      body: JSON.stringify({
        action: 'save_survey_feedback',
        surveyFeedback: fbFromCoreMember,
      }),
    })
    const forbiddenRes = await POST(regularMemberReq)
    expect(forbiddenRes.status).toBe(403)
  })

  it('computes extended deadlines from max(today, oldEndDate) and migrates feedbacks/questions cleanly on updateSurveyEvent', async () => {
    const todayVn = getVietnamIsoDateToday()
    const expiredEnd = '2026-12-12'
    const expectedFromToday = addDaysToIsoDate(todayVn, 3)
    expect(computeExtendedSurveyEndDate(expiredEnd, 3)).toBe(
      expiredEnd >= todayVn ? addDaysToIsoDate(expiredEnd, 3) : expectedFromToday
    )

    const futureEnd = '2099-12-10'
    expect(computeExtendedSurveyEndDate(futureEnd, 3)).toBe('2099-12-13')

    const fetchSpy = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, cloudSynced: true }),
    }))
    const env = installMockBrowserEnv(fetchSpy as unknown as typeof fetch)
    try {
      const ev: SurveyEventItem = {
        id: 'evt-1796849128162',
        name: 'Hội nghị kiện toàn CLB',
        date: '2026-12-11',
        endDate: '2026-12-12',
        status: 'active',
        description: 'Mô tả ban đầu',
        targetGroup: 'Toàn bộ Core Team (trừ BCN)',
        createdAt: '2026-12-09T20:45:28.162Z',
      }
      env.storageMap.set(SURVEY_EVENTS_STORAGE_KEY, JSON.stringify([ev]))
      env.storageMap.set(
        SURVEY_STORAGE_KEY,
        JSON.stringify([
          {
            id: 'fb-sub-1',
            event: 'Hội nghị kiện toàn CLB',
            targetMemberCode: '24070622',
            targetMemberName: 'Nguyễn Ngọc Anh',
            targetDepartment: 'Ban Tư vấn',
            targetPosition: 'Phó ban',
            evaluatorMemberCode: '25070345',
            evaluatorName: 'Lâm Thị Bình Dương',
            evaluatorDept: 'Ban Truyền thông',
            evaluatorRole: 'Phó ban',
            rating: 8.5,
            scoreScale: 10,
            feedback: 'Tốt',
            improvement: 'Không',
            criteriaScores: { responsibility: 8, taskDelivery: 9, collaboration: 8, initiative: 9 },
            submittedAt: '2026-12-12T10:00:00.000Z',
          },
        ])
      )
      env.storageMap.set(
        `${SURVEY_QUESTIONS_STORAGE_KEY}_Hội nghị kiện toàn CLB`,
        JSON.stringify([{ id: 'q-1', title: 'Câu hỏi riêng', type: 'text', required: false }])
      )

      // Gia hạn + đổi tên + mở lại
      const extendedEnd = computeExtendedSurveyEndDate(ev.endDate, 5)
      const updatedEvents = updateSurveyEvent(ev.id, {
        name: 'Hội nghị kiện toàn CLB (Gia hạn)',
        endDate: extendedEnd,
        status: 'active',
      })
      expect(updatedEvents).toHaveLength(1)
      expect(updatedEvents[0].endDate).toBe(extendedEnd)
      expect(updatedEvents[0].updatedAt).toBeTruthy()
      expect(isSurveyEventExpired(updatedEvents[0])).toBe(false)
      expect(getStoredSurveyEvents()[0].name).toBe('Hội nghị kiện toàn CLB (Gia hạn)')

      // Phản hồi & câu hỏi mở rộng phải di chuyển theo tên mới
      const fbs = getStoredSurveyFeedbacks()
      expect(fbs[0].event).toBe('Hội nghị kiện toàn CLB (Gia hạn)')
      const qs = getStoredCustomQuestions('Hội nghị kiện toàn CLB (Gia hạn)')
      expect(qs.some((q) => q.id === 'q-1')).toBe(true)

      expect(fetchSpy).toHaveBeenCalledTimes(1)
    } finally {
      env.restore()
    }
  })

  it('allows only BCN to update/extend survey events on server CAS while preserving existing feedbacks', async () => {
    const { POST } = await import('@/app/api/db/sync/route')

    const initialEvt: SurveyEventItem = {
      id: 'evt-1796849128162',
      name: 'Hội nghị kiện toàn CLB',
      date: '2026-12-11',
      endDate: '2026-12-12',
      status: 'active',
      description: 'Đánh giá Core Team',
      targetGroup: 'Toàn bộ Core Team (trừ BCN)',
      createdAt: '2026-12-09T20:45:28.162Z',
    }
    setMockSetting('issac_survey_events_cloud', JSON.stringify([initialEvt]), '2026-12-12T00:00:00.000Z')
    setMockSetting(
      'issac_survey_feedbacks_cloud',
      JSON.stringify([{ id: 'fb-keep', event: 'Hội nghị kiện toàn CLB', targetMemberCode: '24070622', evaluatorMemberCode: '25070345', rating: 9 }]),
      '2026-12-12T00:00:00.000Z'
    )

    // Non-BCN (dept_head) attempting update_survey_event must be rejected with 403
    const nonBcnReq = new Request('http://localhost/api/db/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-issac-user-id': 'acc-duong',
        'x-issac-member-code': '25070345',
        'x-issac-username': encodeURIComponent('Lâm Thị Bình Dương'),
        'x-issac-role': 'dept_head',
        'x-issac-dept': 'B01',
      },
      body: JSON.stringify({
        action: 'update_survey_event',
        surveyEventId: initialEvt.id,
        surveyEvent: { ...initialEvt, endDate: '2099-12-31', updatedAt: new Date().toISOString() },
      }),
    })
    const nonBcnRes = await POST(nonBcnReq)
    expect(nonBcnRes.status).toBe(403)

    // BCN updating/extending endDate succeeds and saves via CAS without dropping feedbacks
    const bcnReq = new Request('http://localhost/api/db/sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-issac-user-id': 'acc-hiep',
        'x-issac-member-code': '23070691',
        'x-issac-username': encodeURIComponent('Giang Lê Hiệp'),
        'x-issac-role': 'bcn',
        'x-issac-dept': 'B04',
        'x-issac-core': 'true',
      },
      body: JSON.stringify({
        action: 'update_survey_event',
        surveyEventId: initialEvt.id,
        surveyEvent: { ...initialEvt, endDate: '2026-12-20', status: 'active', updatedAt: new Date().toISOString() },
        surveyEvents: [{ ...initialEvt, endDate: '2026-12-20', status: 'active', updatedAt: new Date().toISOString() }],
      }),
    })
    const bcnRes = await POST(bcnReq)
    const bcnJson = await bcnRes.json()
    expect(bcnRes.status).toBe(200)
    expect(bcnJson.cloudSynced).toBe(true)
    expect(bcnJson.surveyEvents).toHaveLength(1)
    expect(bcnJson.surveyEvents[0].endDate).toBe('2026-12-20')

    const storedFeedbacks = JSON.parse(mockSettingsStore.get('issac_survey_feedbacks_cloud')!.value)
    expect(storedFeedbacks).toHaveLength(1)
    expect(storedFeedbacks[0].id).toBe('fb-keep')
  })
})
