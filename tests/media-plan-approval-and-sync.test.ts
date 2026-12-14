import { beforeEach, describe, expect, it, vi } from 'vitest'
import { INITIAL_ISSUED_ACCOUNTS } from '@/lib/auth/accountData'
import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'
import {
  canUserApproveMediaPlan,
  canUserSubmitMediaPlan,
  canUserViewMediaPlans,
  isUserCoreTruyenThong,
} from '@/lib/auth/permissions'
import {
  formatMediaDeadlineParts,
  getUnreadMediaNotificationsForUser,
  normalizeMediaLinkUrl,
  toVietnamDateTimeLocalValue,
} from '@/lib/mediaPlanData'
import type { AuthUser } from '@/lib/auth/credentialAuth'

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

function makeHeadersForActor(params: {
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

describe('Media Plan Approval (Duyệt kế hoạch TT): Strict RBAC, CAS Sync & Core TT Notifications', () => {
  beforeEach(() => {
    mockSettingsStore.clear()
    mockHttpSend.mockClear()
    setMockSetting(
      'issac_issued_accounts_cloud',
      JSON.stringify(INITIAL_ISSUED_ACCOUNTS),
      '2026-12-14T00:00:00.000Z'
    )
    setMockSetting(
      'issac_members_cloud',
      JSON.stringify(INITIAL_MEMBERS),
      '2026-12-14T00:00:00.000Z'
    )
  })

  it('grants view/submit ONLY to Core Truyen Thong and view/approve ONLY to BCN', () => {
    const bcnUser: AuthUser = {
      id: 'acc-hiep',
      name: 'Giang Lê Hiệp',
      role: 'bcn',
      roleTitle: 'Phó chủ nhiệm - Ban Chủ nhiệm',
      departmentCode: 'B04',
      departmentName: 'Ban Chủ nhiệm',
      memberCode: '23070691',
      isCore: true,
      avatarBg: 'bg-blue-600',
    }
    const coreMediaHead: AuthUser = {
      id: 'acc-duong',
      name: 'Lâm Thị Bình Dương',
      role: 'dept_head',
      roleTitle: 'Phó Ban Truyền thông',
      departmentCode: 'B01',
      departmentName: 'Ban Truyền thông',
      memberCode: '25070345',
      isCore: true,
      avatarBg: 'bg-blue-600',
    }
    const promotedCoreMediaMember: AuthUser = {
      id: 'member-24310108',
      name: 'Hoàng Triều Xuân',
      role: 'member',
      roleTitle: 'Thành viên Ban Truyền thông',
      departmentCode: 'B01',
      departmentName: 'Ban Truyền thông',
      memberCode: '24310108',
      isCore: false,
      avatarBg: 'bg-blue-600',
    }
    const regularMediaMember: AuthUser = {
      id: 'member-25071203',
      name: 'Lục Xuân Huy',
      role: 'member',
      roleTitle: 'Thành viên Ban Truyền thông',
      departmentCode: 'B01',
      departmentName: 'Ban Truyền thông',
      memberCode: '25071203',
      isCore: false,
      avatarBg: 'bg-blue-600',
    }
    const hrHeadUser: AuthUser = {
      id: 'acc-ngoc',
      name: 'Vũ Thị Minh Ngọc',
      role: 'hr',
      roleTitle: 'Trưởng Ban Nhân sự (HR)',
      departmentCode: 'B03',
      departmentName: 'Ban Nhân sự',
      memberCode: '23070764',
      isCore: true,
      avatarBg: 'bg-blue-600',
    }
    const consultingHeadUser: AuthUser = {
      id: 'acc-nguyen',
      name: 'Lê Trần Thuỷ Nguyên',
      role: 'dept_head',
      roleTitle: 'Trưởng Ban Tư vấn',
      departmentCode: 'B02',
      departmentName: 'Ban Tư vấn',
      memberCode: '24310069',
      isCore: true,
      avatarBg: 'bg-blue-600',
    }

    const customMembers: RosterMember[] = INITIAL_MEMBERS.map((m) =>
      m.member_code === '24310108' ? { ...m, is_core: true } : m
    )

    // BCN: can view & approve, CANNOT submit
    expect(canUserViewMediaPlans(bcnUser, customMembers)).toBe(true)
    expect(canUserApproveMediaPlan(bcnUser)).toBe(true)
    expect(canUserSubmitMediaPlan(bcnUser, customMembers)).toBe(false)
    expect(isUserCoreTruyenThong(bcnUser, customMembers)).toBe(false)

    // Core Truyền thông (Phó ban & thành viên B01 được gắn is_core): can view & submit, CANNOT approve
    expect(canUserViewMediaPlans(coreMediaHead, customMembers)).toBe(true)
    expect(canUserSubmitMediaPlan(coreMediaHead, customMembers)).toBe(true)
    expect(canUserApproveMediaPlan(coreMediaHead)).toBe(false)

    expect(canUserViewMediaPlans(promotedCoreMediaMember, customMembers)).toBe(true)
    expect(canUserSubmitMediaPlan(promotedCoreMediaMember, customMembers)).toBe(true)
    expect(canUserApproveMediaPlan(promotedCoreMediaMember)).toBe(false)

    // Regular member B01, HR Head, Consulting Head: completely blocked
    for (const blocked of [regularMediaMember, hrHeadUser, consultingHeadUser]) {
      expect(canUserViewMediaPlans(blocked, customMembers)).toBe(false)
      expect(canUserSubmitMediaPlan(blocked, customMembers)).toBe(false)
      expect(canUserApproveMediaPlan(blocked)).toBe(false)
    }
  })

  it('sanitizes external URLs and formats deadlines consistently in Vietnam UTC+7', () => {
    expect(normalizeMediaLinkUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeMediaLinkUrl('data:text/html,hi')).toBeNull()
    expect(normalizeMediaLinkUrl('canva.com/design/abc')).toBe('https://canva.com/design/abc')
    expect(normalizeMediaLinkUrl('')).toBe('')

    expect(toVietnamDateTimeLocalValue('2026-12-14T15:00')).toBe('2026-12-14T15:00')
    const formatted = formatMediaDeadlineParts('2026-12-14T15:00')
    expect(formatted.time).toBe('15:00')
    expect(formatted.date).toBe('14/12/2026')
  })

  it('enforces server RBAC, CAS approval notifications to Core TT, and re-approval on edits', async () => {
    const { POST, GET } = await import('@/app/api/db/sync/route')

    const coreDuongHeaders = makeHeadersForActor({
      id: 'acc-duong',
      memberCode: '25070345',
      name: 'Lâm Thị Bình Dương',
      role: 'dept_head',
      dept: 'B01',
      isCore: true,
    })
    const coreHaiHeaders = makeHeadersForActor({
      id: 'acc-hai',
      memberCode: '25070407',
      name: 'Vũ Đình Hải',
      role: 'dept_head',
      dept: 'B01',
      isCore: true,
    })
    const bcnHiepHeaders = makeHeadersForActor({
      id: 'acc-hiep',
      memberCode: '23070691',
      name: 'Giang Lê Hiệp',
      role: 'bcn',
      dept: 'B04',
      isCore: true,
    })
    const hrNgocHeaders = makeHeadersForActor({
      id: 'acc-ngoc',
      memberCode: '23070764',
      name: 'Vũ Thị Minh Ngọc',
      role: 'hr',
      dept: 'B03',
      isCore: true,
    })
    const tvNguyenHeaders = makeHeadersForActor({
      id: 'acc-nguyen',
      memberCode: '24310069',
      name: 'Lê Trần Thuỷ Nguyên',
      role: 'dept_head',
      dept: 'B02',
      isCore: true,
    })
    const regularMemberHeaders = makeHeadersForActor({
      id: 'member-25071203',
      memberCode: '25071203',
      name: 'Lục Xuân Huy',
      role: 'member',
      dept: 'B01',
      isCore: false,
    })

    // 1. BCN cannot submit a media plan (strict Maker-Checker)
    const bcnSubmitRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: bcnHiepHeaders,
        body: JSON.stringify({
          action: 'submit_media_plan',
          mediaPlan: {
            id: 'mp-1',
            title: 'Poster Mùa đông sẻ chia',
            type: 'Thiết kế',
            linkUrl: 'https://canva.com/poster',
            deadlineAt: '2026-12-14T15:00',
          },
        }),
      })
    )
    expect(bcnSubmitRes.status).toBe(403)

    // 2. HR / Tư vấn / regular B01 member cannot submit
    for (const badHeaders of [hrNgocHeaders, tvNguyenHeaders, regularMemberHeaders]) {
      const badRes = await POST(
        new Request('http://localhost/api/db/sync', {
          method: 'POST',
          headers: badHeaders,
          body: JSON.stringify({
            action: 'submit_media_plan',
            mediaPlan: {
              id: 'mp-1',
              title: 'Spam',
              type: 'Thiết kế',
              linkUrl: 'https://canva.com/poster',
              deadlineAt: '2026-12-14T15:00',
            },
          }),
        })
      )
      expect(badRes.status).toBe(403)
    }

    // 3. Core TT (Lâm Thị Bình Dương) submits item -> succeeds as pending
    const submitRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: coreDuongHeaders,
        body: JSON.stringify({
          action: 'submit_media_plan',
          mediaPlan: {
            id: 'mp-1',
            title: 'Poster chương trình Mùa đông sẻ chia',
            type: 'Thiết kế',
            linkUrl: 'https://canva.com/design/mua-dong',
            deadlineAt: '2026-12-14T15:00',
          },
        }),
      })
    )
    expect(submitRes.status).toBe(200)
    const submitJson = await submitRes.json()
    expect(submitJson.cloudSynced).toBe(true)
    expect(submitJson.mediaPlans).toHaveLength(1)
    expect(submitJson.mediaPlans[0].status).toBe('pending')
    expect(submitJson.mediaPlans[0].submittedByName).toBe('Lâm Thị Bình Dương')

    // 4. Core TT CANNOT self-approve
    const selfApproveRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: coreDuongHeaders,
        body: JSON.stringify({
          action: 'approve_media_plan',
          mediaPlanId: 'mp-1',
        }),
      })
    )
    expect(selfApproveRes.status).toBe(403)

    // 5. Unauthorized viewers (HR / TV / regular member) receive empty mediaPlans on GET
    const hrGetRes = await GET(new Request('http://localhost/api/db/sync?force=1', { headers: hrNgocHeaders }))
    const hrGetJson = await hrGetRes.json()
    expect(hrGetJson.mediaPlans).toEqual([])
    expect(hrGetJson.mediaNotifications).toEqual([])

    // 6. BCN (Giang Lê Hiệp) approves -> succeeds & creates notification for Core TT
    const approveRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: bcnHiepHeaders,
        body: JSON.stringify({
          action: 'approve_media_plan',
          mediaPlanId: 'mp-1',
          expectedUpdatedAt: submitJson.mediaPlans[0].updatedAt,
        }),
      })
    )
    expect(approveRes.status).toBe(200)
    const approveJson = await approveRes.json()
    expect(approveJson.mediaPlans[0].status).toBe('approved')
    expect(approveJson.mediaPlans[0].approvedByName).toBe('Giang Lê Hiệp')
    expect(approveJson.mediaNotifications).toHaveLength(1)
    expect(approveJson.mediaNotifications[0].mediaTitle).toBe('Poster chương trình Mùa đông sẻ chia')
    expect(mockHttpSend).toHaveBeenCalled()

    // 7. Both Core TT accounts see the unread notification via GET, and marking read is per-user
    const duongGetRes = await GET(
      new Request('http://localhost/api/db/sync?force=1', { headers: coreDuongHeaders })
    )
    const duongGetJson = await duongGetRes.json()
    expect(duongGetJson.mediaNotifications).toHaveLength(1)

    const markReadRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: coreDuongHeaders,
        body: JSON.stringify({
          action: 'mark_media_notification_read',
          notificationIds: [duongGetJson.mediaNotifications[0].id],
        }),
      })
    )
    expect(markReadRes.status).toBe(200)
    const markReadJson = await markReadRes.json()

    expect(
      getUnreadMediaNotificationsForUser(markReadJson.mediaNotifications, {
        id: 'acc-duong',
        memberCode: '25070345',
      })
    ).toHaveLength(0)
    expect(
      getUnreadMediaNotificationsForUser(markReadJson.mediaNotifications, {
        id: 'acc-hai',
        memberCode: '25070407',
      })
    ).toHaveLength(1)
    // Suppress unused variable warning while ensuring Core Hai actor headers work
    expect(coreHaiHeaders['x-issac-dept']).toBe('B01')

    // 8. Core TT edits an approved item -> auto-resets status to pending & removes old approval notif
    const editRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: coreDuongHeaders,
        body: JSON.stringify({
          action: 'update_media_plan',
          mediaPlanId: 'mp-1',
          mediaPlan: {
            id: 'mp-1',
            title: 'Poster chương trình Mùa đông sẻ chia (Bản v2)',
            type: 'Thiết kế',
            linkUrl: 'https://canva.com/design/mua-dong-v2',
            deadlineAt: '2026-12-14T18:00',
          },
        }),
      })
    )
    expect(editRes.status).toBe(200)
    const editJson = await editRes.json()
    expect(editJson.mediaPlans[0].status).toBe('pending')
    expect(editJson.mediaPlans[0].approvedByName).toBeUndefined()
    expect(editJson.mediaNotifications).toHaveLength(0)

    // 8b. BCN sends Feedback & moves status to needs_revision (Core TT blocked from calling this action)
    const coreRevRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: coreDuongHeaders,
        body: JSON.stringify({
          action: 'request_media_revision',
          mediaPlanId: 'mp-1',
          bcnFeedback: 'Thử tự chuyển',
        }),
      })
    )
    expect(coreRevRes.status).toBe(403)

    const emptyRevRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: bcnHiepHeaders,
        body: JSON.stringify({
          action: 'request_media_revision',
          mediaPlanId: 'mp-1',
          bcnFeedback: '   ',
        }),
      })
    )
    expect(emptyRevRes.status).toBe(400)

    const revRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: bcnHiepHeaders,
        body: JSON.stringify({
          action: 'request_media_revision',
          mediaPlanId: 'mp-1',
          bcnFeedback: 'Sửa lại font tiêu đề và thêm logo CLB',
        }),
      })
    )
    expect(revRes.status).toBe(200)
    const revJson = await revRes.json()
    expect(revJson.mediaPlans[0].status).toBe('needs_revision')
    expect(revJson.mediaPlans[0].bcnFeedback).toBe('Sửa lại font tiêu đề và thêm logo CLB')
    expect(revJson.mediaNotifications).toHaveLength(1)
    expect(revJson.mediaNotifications[0].notificationType).toBe('needs_revision')
    expect(revJson.mediaNotifications[0].feedback).toBe('Sửa lại font tiêu đề và thêm logo CLB')

    // 8c. Core TT fixes and resubmits -> status returns to pending for BCN re-approval
    const resubmitRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: coreDuongHeaders,
        body: JSON.stringify({
          action: 'update_media_plan',
          mediaPlanId: 'mp-1',
          mediaPlan: {
            id: 'mp-1',
            title: 'Poster chương trình Mùa đông sẻ chia (Bản v3 hoàn chỉnh)',
            type: 'Thiết kế',
            linkUrl: 'https://canva.com/design/mua-dong-v3',
            deadlineAt: '2026-12-14T19:00',
          },
        }),
      })
    )
    expect(resubmitRes.status).toBe(200)
    const resubmitJson = await resubmitRes.json()
    expect(resubmitJson.mediaPlans[0].status).toBe('pending')

    // 9. BCN cannot delete Core TT's item; Core TT can delete
    const bcnDelRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: bcnHiepHeaders,
        body: JSON.stringify({ action: 'delete_media_plan', mediaPlanId: 'mp-1' }),
      })
    )
    expect(bcnDelRes.status).toBe(403)

    const delRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: coreDuongHeaders,
        body: JSON.stringify({ action: 'delete_media_plan', mediaPlanId: 'mp-1' }),
      })
    )
    expect(delRes.status).toBe(200)
    const delJson = await delRes.json()
    expect(delJson.mediaPlans).toHaveLength(0)
  })
})
