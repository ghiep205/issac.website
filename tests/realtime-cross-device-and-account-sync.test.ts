import { describe, it, expect, beforeEach, vi } from 'vitest'
import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'
import { AVAILABLE_PERIODS, calculatePeriodLeaderboard } from '@/lib/periodData'
import { reconcileMemberScores } from '@/lib/context/ClubContext'
import { resolveAuthUserSession } from '@/lib/auth/AuthContext'
import type { IssuedAccount } from '@/lib/auth/accountData'
import { getSurveyDraftStorageKey } from '@/lib/surveyData'
import {
  getSyncActorHeaders,
  parseFlexibleTimestampMs,
  reconcileTombstonesWithCloud,
  setSyncActorHeaders,
} from '@/lib/supabase/realtimeBus'

// In-memory Supabase settings store with row version (`updated_at`) for true CAS testing + realtime broadcast spy
interface MockSettingRow {
  key: string
  value: string
  description?: string
  updated_at: string
}

const mockSettingsStore = new Map<string, MockSettingRow>()
let mockCasRaceInterceptor: ((key: string) => void) | null = null
const mockHttpSend = vi.fn().mockResolvedValue('ok')
const mockChannel = vi.fn(() => ({
  httpSend: mockHttpSend,
}))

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
    channel: mockChannel,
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
                data: row
                  ? { key: row.key, value: row.value, updated_at: row.updated_at }
                  : null,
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

const HR_HEADERS = {
  'Content-Type': 'application/json',
  'x-issac-user-id': 'user-hr',
  'x-issac-role': 'hr',
  'x-issac-dept': 'B03',
  'x-issac-core': 'true',
  'x-issac-member-code': '23070764',
}

const BCN_HEADERS = {
  'Content-Type': 'application/json',
  'x-issac-user-id': 'user-bcn',
  'x-issac-role': 'bcn',
  'x-issac-dept': 'B04',
  'x-issac-core': 'true',
  'x-issac-member-code': 'STAFF-001',
}

describe('Real-Time Cross-Device Sync, Account Isolation & Cross-Module Parity', () => {
  beforeEach(() => {
    mockSettingsStore.clear()
    mockCasRaceInterceptor = null
    mockHttpSend.mockClear()
    mockChannel.mockClear()
  })

  it('1. /api/db/sync reconciles mobile GET score after desktop approve_proposal and clears ghost scores on delete_proposal', async () => {
    const { GET, POST } = await import('@/app/api/db/sync/route')

    // Seed stale cloud snapshot on DB (all members at baseline 60, active period raw text month-2026-11)
    setMockSetting('issac_active_period_id', 'month-2026-11')
    setMockSetting(
      'issac_periods_cloud',
      JSON.stringify([
        {
          id: 'month-2026-11',
          scope: 'month',
          month: 11,
          year: 2026,
          name: 'Tháng 11/2026',
          shortLabel: 'T11/2026',
          description: 'Chu kỳ thử nghiệm',
          timeRange: '01/11/2026 - 30/11/2026',
          status: 'active',
          isCurrent: true,
          isFinalized: false,
        },
      ])
    )
    setMockSetting(
      'issac_members_cloud',
      JSON.stringify(INITIAL_MEMBERS.slice(0, 5).map((m) => ({ ...m, current_score: 60 })))
    )
    setMockSetting('issac_proposals_cloud', JSON.stringify([]))
    setMockSetting('issac_custom_period_scores', JSON.stringify({}))
    setMockSetting('issac_deleted_proposal_ids', JSON.stringify([]))

    const proposalId = 'prop-sync-test-1'
    const pendingProposal = {
      id: proposalId,
      memberCode: '23070691',
      memberName: 'Giang Lê Hiệp',
      memberDept: 'Ban Chủ nhiệm',
      isCore: true,
      criterionCode: 'C04',
      criterionName: 'Ý tưởng sáng tạo',
      points: 5,
      reason: 'Desktop created proposal',
      proposedBy: 'Ban Nhân sự',
      proposedByRole: 'hr',
      status: 'pending_bcn',
      createdAt: '26/11/2026 10:00',
      updatedAt: 1000,
      periodId: 'month-2026-11',
      periodName: 'Tháng 11/2026',
    }

    // Step A: HR creates pending proposal
    const createRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: HR_HEADERS,
        body: JSON.stringify({
          action: 'create_proposal',
          proposal: pendingProposal,
        }),
      })
    )
    expect(createRes.status).toBe(200)
    expect(mockHttpSend).toHaveBeenCalled()

    // Step B: BCN approves proposal on Desktop using lean delta payload (zero bloated arrays)
    const approveRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: BCN_HEADERS,
        body: JSON.stringify({
          action: 'approve_proposal',
          proposalId,
          expectedPrevStatus: 'pending_bcn',
        }),
      })
    )
    const approveJson = await approveRes.json()
    expect(approveRes.status).toBe(200)
    expect(approveJson.customPeriodScores['month-2026-11']['23070691']).toBe(5)
    expect(approveJson.members.find((m: RosterMember) => m.member_code === '23070691')?.current_score).toBe(65)
    expect(typeof approveJson.serverTimestamp).toBe('number')

    // Step C: Mobile device runs GET /api/db/sync — must receive updated score (65) dynamically reconciled
    const mobileGetRes1 = await GET(new Request('http://localhost/api/db/sync?_ts=1'))
    const mobileJson1 = await mobileGetRes1.json()
    const mobileTarget1 = mobileJson1.members.find((m: RosterMember) => m.member_code === '23070691')
    expect(mobileTarget1?.current_score).toBe(65)
    expect(mobileJson1.proposals).toHaveLength(1)
    expect(mobileJson1.proposals[0].status).toBe('approved')

    // Step D: BCN deletes/reverts the proposal — must clear ghost delta in customPeriodScores and revert mobile GET score to 60
    const deleteRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: BCN_HEADERS,
        body: JSON.stringify({
          action: 'delete_proposal',
          proposalId,
        }),
      })
    )
    const deleteJson = await deleteRes.json()
    expect(deleteRes.status).toBe(200)
    expect(deleteJson.proposals).toEqual([])
    expect(deleteJson.customPeriodScores['month-2026-11']?.['23070691']).toBeUndefined()

    const mobileGetRes2 = await GET(new Request('http://localhost/api/db/sync?_ts=2'))
    const mobileJson2 = await mobileGetRes2.json()
    const mobileTarget2 = mobileJson2.members.find((m: RosterMember) => m.member_code === '23070691')
    expect(mobileTarget2?.current_score).toBe(60)
  })

  it('2. resolveAuthUserSession prioritizes newer RosterMember role/dept updates without breaking static account defaults', () => {
    const olderIssued: IssuedAccount = {
      id: 'acc-live-test',
      email: '24070001@vnuis.edu.vn',
      studentId: '24070001',
      fullName: 'Thành viên Cũ',
      departmentCode: 'B02',
      departmentSlug: 'tu-van',
      departmentName: 'Ban Tư vấn',
      role: 'member',
      roleTitle: 'Thành viên - Ban Tư vấn',
      passwordPlain: '123456',
      status: 'active',
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: Date.parse('2026-11-10T00:00:00.000Z'),
    }

    const newerPromotedMember: RosterMember = {
      ...INITIAL_MEMBERS[0],
      member_code: '24070001',
      student_id: '24070001',
      full_name: 'Thành viên Mới Core HR',
      department_code: 'B03',
      department_slug: 'nhan-su',
      department_name: 'Ban Nhân sự',
      position: 'Phó ban',
      is_core: true,
      updated_at: '2026-12-01T09:00:00.000Z',
    }

    const promotedSession = resolveAuthUserSession({
      issued: olderIssued,
      member: newerPromotedMember,
    })
    expect(promotedSession.role).toBe('hr')
    expect(promotedSession.isCore).toBe(true)
    expect(promotedSession.departmentCode).toBe('B03')
    expect(promotedSession.name).toBe('Thành viên Mới Core HR')

    // Conversely, when IssuedAccount was edited MORE recently than static/older member record, keep IssuedAccount
    const newerIssued: IssuedAccount = {
      ...olderIssued,
      role: 'dept_head',
      roleTitle: 'Trưởng ban Truyền thông',
      departmentCode: 'B01',
      departmentSlug: 'truyen-thong',
      departmentName: 'Ban Truyền thông',
      updatedAt: Date.parse('2026-12-05T00:00:00.000Z'),
    }
    const olderMember: RosterMember = {
      ...newerPromotedMember,
      updated_at: '2026-10-15T00:00:00.000Z',
    }

    const issuedSession = resolveAuthUserSession({
      issued: newerIssued,
      member: olderMember,
    })
    expect(issuedSession.role).toBe('dept_head')
    expect(issuedSession.isCore).toBe(true)
    expect(issuedSession.departmentCode).toBe('B01')
  })

  it('3. getSurveyDraftStorageKey isolates evaluation drafts strictly per user identity', () => {
    const keyUserA = getSurveyDraftStorageKey('Hello iSSAC 2026', '23070691')
    const keyUserB = getSurveyDraftStorageKey('Hello iSSAC 2026', 'STAFF-001')
    const keyGuest = getSurveyDraftStorageKey('Hello iSSAC 2026')

    expect(keyUserA).not.toBe(keyUserB)
    expect(keyUserA).not.toBe(keyGuest)
    expect(keyUserA).toContain('23070691')
    expect(keyUserB).toContain('STAFF-001')
  })

  it('4. Period leaderboard, member reconciliation, and Q06 refund ledger preserve exact score invariants', () => {
    const periodId = 'month-2026-11'
    const periodsList = [
      {
        id: periodId,
        scope: 'month' as const,
        month: 11,
        year: 2026,
        name: 'Tháng 11/2026',
        shortLabel: 'T11/2026',
        description: 'Active',
        timeRange: '01/11/2026 - 30/11/2026',
        status: 'active' as const,
        isCurrent: true,
        isFinalized: false,
      },
      ...AVAILABLE_PERIODS,
    ]

    const penaltyAndRefundProposals: any[] = [
      {
        id: 'pen-1',
        memberCode: '23070691',
        memberName: 'Giang Lê Hiệp',
        memberDept: 'Ban Chủ nhiệm',
        isCore: true,
        criterionCode: 'T02',
        criterionName: 'Vắng họp không phép',
        points: -4,
        reason: 'Test T02',
        proposedBy: 'HR',
        proposedByRole: 'hr',
        status: 'approved',
        createdAt: '20/11/2026 09:00',
        periodId,
      },
      {
        id: 'refund-1',
        memberCode: '23070691',
        memberName: 'Giang Lê Hiệp',
        memberDept: 'Ban Chủ nhiệm',
        isCore: true,
        criterionCode: 'C09',
        criterionName: 'Hoàn điểm khiếu nại Q06 thành công',
        points: 4,
        reason: 'Chấp thuận Q06',
        proposedBy: 'Ban Chủ nhiệm CLB',
        proposedByRole: 'bcn',
        status: 'approved',
        createdAt: '21/11/2026 10:00',
        periodId,
      },
    ]

    const reconciled = reconcileMemberScores(INITIAL_MEMBERS, penaltyAndRefundProposals, periodId)
    const targetMember = reconciled.find((m) => m.member_code === '23070691')
    expect(targetMember?.current_score).toBe(60)
    expect(targetMember?.absent_count_t02).toBe(1)

    const leaderboard = calculatePeriodLeaderboard(
      periodId,
      reconciled,
      periodsList,
      {},
      penaltyAndRefundProposals
    )
    const entry = leaderboard.find((item) => item.member.member_code === '23070691')
    expect(entry?.finalScore).toBe(60)
  })

  it('5. parseFlexibleTimestampMs parses Vietnamese timestamps so older records without updatedAt merge cleanly', () => {
    const t1 = parseFlexibleTimestampMs('12:07 27/11/2026')
    const t2 = parseFlexibleTimestampMs('17:36 25/11/2026')
    const t3 = parseFlexibleTimestampMs('27/11/2026 12:10')
    expect(t1).toBeGreaterThan(t2)
    expect(t3).toBeGreaterThan(t1)
    expect(parseFlexibleTimestampMs(1795756052888)).toBe(1795756052888)
  })

  it('6. reconcileTombstonesWithCloud clears stale local member deletions when Cloud is authoritative, while preserving pending offline ops', () => {
    // Device A had 3 extra stale deleted codes locally (causing 43 vs Cloud 46)
    const staleLocal = ['25070278', '24310072', '24310088', '25070203', '24310078']
    const authoritativeCloud = ['25070278', '24310072']

    const converged = reconcileTombstonesWithCloud({
      cloudDeletedCodes: authoritativeCloud,
      localDeletedCodes: staleLocal,
      canTrustCloudTruth: true,
    })
    expect(Array.from(converged)).toEqual(['25070278', '24310072'])

    // When an offline delete_member or add_member op is pending in queue, preserve/apply it
    const offlinePreserved = reconcileTombstonesWithCloud({
      cloudDeletedCodes: authoritativeCloud,
      localDeletedCodes: ['25070278', '24310072'],
      canTrustCloudTruth: false,
      pendingDeleteCodes: ['26070772'],
      pendingAddCodes: ['24310072'],
    })
    expect(offlinePreserved.has('26070772')).toBe(true)
    expect(offlinePreserved.has('24310072')).toBe(false)
  })

  it('7. Concurrent CAS writes on separate proposals preserve both approvals with zero lost updates', async () => {
    const { GET, POST } = await import('@/app/api/db/sync/route')

    setMockSetting('issac_active_period_id', 'month-2026-11')
    setMockSetting(
      'issac_periods_cloud',
      JSON.stringify([
        {
          id: 'month-2026-11',
          scope: 'month',
          name: 'Tháng 11/2026',
          shortLabel: 'T11/2026',
          status: 'active',
          isCurrent: true,
        },
      ])
    )
    setMockSetting(
      'issac_members_cloud',
      JSON.stringify(INITIAL_MEMBERS.slice(0, 6).map((m) => ({ ...m, current_score: 60 })))
    )

    const p1 = {
      id: 'prop-cas-1',
      memberCode: '23070691',
      memberName: 'Giang Lê Hiệp',
      memberDept: 'Ban Chủ nhiệm',
      isCore: true,
      criterionCode: 'C04',
      criterionName: 'Ý tưởng sáng tạo',
      points: 5,
      reason: 'Proposal 1',
      proposedBy: 'HR',
      proposedByRole: 'hr',
      status: 'pending_bcn',
      periodId: 'month-2026-11',
      updatedAt: 1000,
    }
    const p2 = {
      id: 'prop-cas-2',
      memberCode: '23070764',
      memberName: 'Vũ Thị Minh Ngọc',
      memberDept: 'Ban Nhân sự',
      isCore: true,
      criterionCode: 'C05',
      criterionName: 'Hỗ trợ sự kiện',
      points: 3,
      reason: 'Proposal 2',
      proposedBy: 'HR',
      proposedByRole: 'hr',
      status: 'pending_bcn',
      periodId: 'month-2026-11',
      updatedAt: 1000,
    }
    setMockSetting('issac_proposals_cloud', JSON.stringify([p1, p2]), '2026-12-07T00:00:00.000Z')
    setMockSetting('issac_custom_period_scores', JSON.stringify({}))
    setMockSetting('issac_deleted_proposal_ids', JSON.stringify([]))

    // Inject mid-flight concurrent DB modification from Device B right before Device A's CAS UPDATE executes
    let injected = false
    mockCasRaceInterceptor = (key) => {
      if (key === 'issac_proposals_cloud' && !injected) {
        injected = true
        const current = JSON.parse(mockSettingsStore.get(key)!.value)
        const updatedByDeviceB = current.map((p: any) =>
          p.id === 'prop-cas-2'
            ? { ...p, status: 'approved', reviewedAt: '09:00 07/12/2026', reviewedBy: 'Chủ nhiệm (Device B)', updatedAt: Date.now() }
            : p
        )
        setMockSetting(key, JSON.stringify(updatedByDeviceB), '2026-12-07T00:00:01.000Z')
      }
    }

    // Device A tries to approve p1 while Device B committed p2 between Device A's read and write!
    const resA = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: BCN_HEADERS,
        body: JSON.stringify({
          action: 'approve_proposal',
          proposalId: 'prop-cas-1',
          expectedPrevStatus: 'pending_bcn',
        }),
      })
    )
    mockCasRaceInterceptor = null
    expect(resA.status).toBe(200)
    expect(injected).toBe(true)

    const verifyGet = await GET(new Request('http://localhost/api/db/sync?_ts=cas'))
    const verifyJson = await verifyGet.json()
    const gotP1 = verifyJson.proposals.find((p: any) => p.id === 'prop-cas-1')
    const gotP2 = verifyJson.proposals.find((p: any) => p.id === 'prop-cas-2')
    expect(gotP1?.status).toBe('approved')
    expect(gotP2?.status).toBe('approved')
    expect(verifyJson.customPeriodScores['month-2026-11']['23070691']).toBe(5)
    expect(verifyJson.customPeriodScores['month-2026-11']['23070764']).toBe(3)
    expect(verifyJson.members.find((m: RosterMember) => m.member_code === '23070691')?.current_score).toBe(65)
    expect(verifyJson.members.find((m: RosterMember) => m.member_code === '23070764')?.current_score).toBe(63)
  })

  it('8. Concurrent conflicting actions on the SAME proposal or Q06 dispute return 409 Conflict with DB truth & prevent duplicate refunds', async () => {
    const { POST } = await import('@/app/api/db/sync/route')

    setMockSetting('issac_active_period_id', 'month-2026-11')
    setMockSetting(
      'issac_periods_cloud',
      JSON.stringify([{ id: 'month-2026-11', scope: 'month', name: 'Tháng 11/2026', status: 'active', isCurrent: true }])
    )
    setMockSetting(
      'issac_proposals_cloud',
      JSON.stringify([
        {
          id: 'prop-race-1',
          memberCode: '23070691',
          memberName: 'Giang Lê Hiệp',
          points: 4,
          status: 'pending_bcn',
          periodId: 'month-2026-11',
          updatedAt: 1000,
        },
      ])
    )
    setMockSetting(
      'issac_disputes_cloud',
      JSON.stringify([
        {
          id: 'disp-race-1',
          memberCode: '23070691',
          memberName: 'Giang Lê Hiệp',
          memberDept: 'Ban Chủ nhiệm',
          criterionCode: 'T02',
          pointsContested: -4,
          reason: 'Xin hoàn điểm',
          status: 'pending_bcn',
          periodId: 'month-2026-11',
        },
      ])
    )
    setMockSetting('issac_deleted_proposal_ids', JSON.stringify([]))

    // Device A approves prop-race-1
    const resApprove = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: BCN_HEADERS,
        body: JSON.stringify({
          action: 'approve_proposal',
          proposalId: 'prop-race-1',
          expectedPrevStatus: 'pending_bcn',
        }),
      })
    )
    expect(resApprove.status).toBe(200)

    // Device B (stale UI still thinking pending_bcn) attempts to reject prop-race-1 -> HTTP 409 Conflict + returns DB snapshot
    const resRejectStale = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: BCN_HEADERS,
        body: JSON.stringify({
          action: 'reject_proposal',
          proposalId: 'prop-race-1',
          expectedPrevStatus: 'pending_bcn',
        }),
      })
    )
    expect(resRejectStale.status).toBe(409)
    const staleJson = await resRejectStale.json()
    expect(staleJson.rejected).toBe(true)
    expect(staleJson.conflict).toBe(true)
    expect(staleJson.proposals.find((p: any) => p.id === 'prop-race-1')?.status).toBe('approved')

    // Device A resolves Q06 dispute (approved: true) twice (idempotent check) -> deterministic refund-disp-race-1, NO duplicate!
    const resDisp1 = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: BCN_HEADERS,
        body: JSON.stringify({
          action: 'resolve_dispute',
          disputeId: 'disp-race-1',
          approved: true,
          verdict: 'Chấp thuận hoàn điểm',
        }),
      })
    )
    expect(resDisp1.status).toBe(200)

    const resDisp2Same = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: BCN_HEADERS,
        body: JSON.stringify({
          action: 'resolve_dispute',
          disputeId: 'disp-race-1',
          approved: true,
          verdict: 'Chấp thuận hoàn điểm',
        }),
      })
    )
    expect(resDisp2Same.status).toBe(200)
    const disp2Json = await resDisp2Same.json()
    const refundProps = disp2Json.proposals.filter((p: any) => p.id === 'refund-disp-race-1')
    expect(refundProps).toHaveLength(1)

    // Conflicting reject on already-approved dispute -> HTTP 409
    const resDispConflict = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: BCN_HEADERS,
        body: JSON.stringify({
          action: 'resolve_dispute',
          disputeId: 'disp-race-1',
          approved: false,
          verdict: 'Bác',
        }),
      })
    )
    expect(resDispConflict.status).toBe(409)
  })

  it('9. Server enforces RBAC (blocks unauthenticated/non-BCN/spoofed roles), locked periods (409), and authoritative timestamps against skewed clocks', async () => {
    const { POST } = await import('@/app/api/db/sync/route')

    setMockSetting('issac_active_period_id', 'month-2026-10')
    setMockSetting(
      'issac_periods_cloud',
      JSON.stringify([
        { id: 'month-2026-10', scope: 'month', name: 'Tháng 10/2026', status: 'locked', isCurrent: false },
        { id: 'month-2026-11', scope: 'month', name: 'Tháng 11/2026', status: 'active', isCurrent: true },
      ])
    )
    setMockSetting('issac_proposals_cloud', JSON.stringify([]))
    setMockSetting('issac_deleted_proposal_ids', JSON.stringify([]))

    // Unauthenticated call to BCN action -> 401
    const unauthRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve_proposal', proposalId: 'x' }),
      })
    )
    expect(unauthRes.status).toBe(401)

    // HR tries to approve a proposal -> 403 Forbidden (only BCN can approve!)
    const hrApproveRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: HR_HEADERS,
        body: JSON.stringify({ action: 'approve_proposal', proposalId: 'x' }),
      })
    )
    expect(hrApproveRes.status).toBe(403)

    // Regular member tries to spoof x-issac-role: bcn with member userId/memberCode -> server resolves DB identity (member) -> 403 Forbidden!
    const spoofedRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-issac-user-id': 'user-member',
          'x-issac-member-code': '25071203',
          'x-issac-role': 'bcn',
          'x-issac-dept': 'B04',
        },
        body: JSON.stringify({
          action: 'create_proposal',
          proposal: { id: 'spoof-1', memberCode: '23070691', points: 10, periodId: 'month-2026-11' },
        }),
      })
    )
    expect(spoofedRes.status).toBe(403)

    // Creating proposal into a LOCKED period -> 409 Conflict
    const lockedRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: BCN_HEADERS,
        body: JSON.stringify({
          action: 'create_proposal',
          proposal: { id: 'locked-p-1', memberCode: '23070691', points: 5, periodId: 'month-2026-10' },
        }),
      })
    )
    expect(lockedRes.status).toBe(409)

    // HR sends skewed client clock (createdAt: 01/01/2020, updatedAt: 1000) trying to self-mark 'approved' ->
    // Server forces status: 'pending_bcn' AND stamps real server clock!
    const beforeCall = Date.now()
    const skewedCreateRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: HR_HEADERS,
        body: JSON.stringify({
          action: 'create_proposal',
          proposal: {
            id: 'skew-p-1',
            memberCode: '23070691',
            points: 5,
            status: 'approved',
            createdAt: '01/01/2020 00:00',
            updatedAt: 1000,
            periodId: 'month-2026-11',
          },
        }),
      })
    )
    expect(skewedCreateRes.status).toBe(200)
    const skewedJson = await skewedCreateRes.json()
    const savedProp = skewedJson.proposals.find((p: any) => p.id === 'skew-p-1')
    expect(savedProp.status).toBe('pending_bcn')
    expect(savedProp.updatedAt).toBeGreaterThanOrEqual(beforeCall)
    expect(savedProp.createdAt).not.toBe('01/01/2020 00:00')
  })

  it('10. Master BCN (acc-master / user-bcn with STAFF-001) still succeeds when STAFF-001 is in deletedMemberCodes, and approve_proposal omits heavy data: avatars & untouched keys', async () => {
    const { POST } = await import('@/app/api/db/sync/route')

    setMockSetting('issac_active_period_id', 'month-2026-11')
    setMockSetting(
      'issac_periods_cloud',
      JSON.stringify([{ id: 'month-2026-11', scope: 'month', name: 'Tháng 11/2026', status: 'active', isCurrent: true }])
    )
    setMockSetting('issac_deleted_member_codes_v2', JSON.stringify(['STAFF-001', '25070278']))
    setMockSetting('issac_deleted_account_ids', JSON.stringify([]))
    setMockSetting(
      'issac_members_cloud',
      JSON.stringify([
        {
          ...INITIAL_MEMBERS[1],
          member_code: '23070691',
          avatar_url: 'data:image/jpeg;base64,' + 'A'.repeat(200),
          current_score: 60,
        },
        {
          ...INITIAL_MEMBERS[2],
          member_code: '24310069',
          avatar_url: '/thuy-nguyen-avatar.png',
          current_score: 60,
        },
      ])
    )
    setMockSetting(
      'issac_proposals_cloud',
      JSON.stringify([
        {
          id: 'prop-master-bcn-1',
          memberCode: '23070691',
          memberName: 'Giang Lê Hiệp',
          memberDept: 'Ban Chủ nhiệm',
          isCore: true,
          criterionCode: 'C06',
          criterionName: 'Xuất sắc',
          points: 3,
          reason: 'Test master approval',
          proposedBy: 'HR',
          proposedByRole: 'hr',
          status: 'pending_bcn',
          periodId: 'month-2026-11',
          updatedAt: 1000,
        },
      ])
    )
    setMockSetting('issac_custom_period_scores', JSON.stringify({}))
    setMockSetting('issac_deleted_proposal_ids', JSON.stringify([]))

    const res = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-issac-user-id': 'acc-master',
          'x-issac-member-code': 'STAFF-001',
          'x-issac-role': 'bcn',
          'x-issac-dept': 'B04',
        },
        body: JSON.stringify({
          action: 'approve_proposal',
          proposalId: 'prop-master-bcn-1',
          expectedPrevStatus: 'pending_bcn',
        }),
      })
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.success).toBe(true)
    expect(json.events).toBeUndefined()
    expect(json.activities).toBeUndefined()
    expect(json.proposals.find((p: any) => p.id === 'prop-master-bcn-1')?.status).toBe('approved')
    const memHiep = json.members.find((m: any) => m.member_code === '23070691')
    expect(memHiep?.current_score).toBe(63)
    expect(memHiep?._avatarOmitted).toBe(true)
    expect(memHiep?.avatar_url).toBeUndefined()
    const memNguyen = json.members.find((m: any) => m.member_code === '24310069')
    expect(memNguyen?.avatar_url).toBe('/thuy-nguyen-avatar.png')
  })

  it('11. setSyncActorHeaders & getSyncActorHeaders persist and hydrate cleanly via localStorage fallback', () => {
    const store = new Map<string, string>()
    const prevWindow = (globalThis as any).window
    const prevStorage = (globalThis as any).localStorage
    ;(globalThis as any).window = {}
    ;(globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    }
    try {
      setSyncActorHeaders({
        id: 'acc-master',
        name: 'Ban Chủ nhiệm',
        role: 'bcn',
        departmentCode: 'B04',
        memberCode: 'STAFF-001',
        isCore: true,
      })
      const direct = getSyncActorHeaders()
      expect(direct['x-issac-user-id']).toBe('acc-master')
      expect(direct['x-issac-role']).toBe('bcn')

      setSyncActorHeaders(null)
      expect(getSyncActorHeaders()).toEqual({})
      expect(store.has('issac_sync_actor_headers_v1')).toBe(false)
    } finally {
      ;(globalThis as any).window = prevWindow
      ;(globalThis as any).localStorage = prevStorage
    }
  })

  it('12. mergeRemainingQueueOps preserves concurrently queued ops added while a flush is awaiting I/O', async () => {
    const { mergeRemainingQueueOps } = await import('@/lib/sync/syncQueueUtils')

    const opOld = { id: 'op-old', payload: { action: 'sync_state' }, queuedAt: 1000 }
    const opFailedRetry = { id: 'op-retry', payload: { action: 'upsert_period' }, queuedAt: 1001 }
    const opConcurrent = { id: 'op-new-concurrent', payload: { action: 'create_proposal' }, queuedAt: 1050 }

    // Flush snapshot contained opOld and opFailedRetry; while flush awaited fetch, opConcurrent arrived
    const processedIds = new Set([opOld.id, opFailedRetry.id])
    const currentQueueAfterAwait = [opOld, opFailedRetry, opConcurrent]

    // Case A: old ops flushed cleanly (remaining = []), concurrent op MUST be preserved
    const mergedAfterCleanFlush = mergeRemainingQueueOps([], currentQueueAfterAwait, processedIds)
    expect(mergedAfterCleanFlush).toEqual([opConcurrent])

    // Case B: opFailedRetry stayed in remaining; concurrent op MUST be appended once after it
    const mergedWithRetry = mergeRemainingQueueOps([opFailedRetry], [opOld, opFailedRetry, opConcurrent, opFailedRetry], processedIds)
    expect(mergedWithRetry).toEqual([opFailedRetry, opConcurrent])
  })

  it('13. shouldEnqueueFailedSyncOp never retains ephemeral approve/reject or server-rejected errors in background queue', async () => {
    const { shouldEnqueueFailedSyncOp } = await import('@/lib/sync/syncQueueUtils')

    expect(
      shouldEnqueueFailedSyncOp('approve_proposal', { ok: false, retryable: true, rejected: false })
    ).toBe(false)
    expect(
      shouldEnqueueFailedSyncOp('reject_proposal', { ok: false, retryable: true, rejected: false })
    ).toBe(false)
    expect(
      shouldEnqueueFailedSyncOp('create_proposal', { ok: false, retryable: false, rejected: true })
    ).toBe(false)
    expect(
      shouldEnqueueFailedSyncOp('create_proposal', { ok: false, retryable: true, rejected: false })
    ).toBe(true)
    expect(
      shouldEnqueueFailedSyncOp('create_proposal', { ok: true })
    ).toBe(false)
  })

  it('14. Conditional GET /api/db/sync?v=<cloudVersion> returns tiny unchanged payload when idle, and reject_proposal skips redundant period-scores write while tagging senderId', async () => {
    const { GET, POST } = await import('@/app/api/db/sync/route')
    mockHttpSend.mockClear()

    setMockSetting('issac_active_period_id', 'month-2026-11', '2026-12-07T01:00:00.000Z')
    setMockSetting(
      'issac_periods_cloud',
      JSON.stringify([{ id: 'month-2026-11', scope: 'month', name: 'Tháng 11/2026', status: 'active', isCurrent: true }]),
      '2026-12-07T01:00:00.000Z'
    )
    setMockSetting(
      'issac_custom_period_scores',
      JSON.stringify({ 'month-2026-11': {}, 'month-2026-10': { '23070691': 5 } }),
      '2026-12-07T01:00:00.000Z'
    )
    setMockSetting(
      'issac_proposals_cloud',
      JSON.stringify([
        {
          id: 'prop-reject-fast-1',
          memberCode: '24070753',
          memberName: 'Hoàng Thị Khánh Linh',
          memberDept: 'Ban Truyền thông',
          isCore: false,
          criterionCode: 'C02',
          criterionName: 'Bình luận chất lượng',
          points: 2,
          reason: 'Test reject skip',
          proposedBy: 'HR',
          proposedByRole: 'hr',
          status: 'pending_bcn',
          periodId: 'month-2026-11',
          updatedAt: 1000,
        },
      ]),
      '2026-12-07T01:00:00.000Z'
    )

    // 1. Initial full GET returns cloudVersion
    const fullRes = await GET(new Request('http://localhost/api/db/sync?force=1'))
    expect(fullRes.status).toBe(200)
    const fullJson = await fullRes.json()
    expect(fullJson.cloudVersion).toBeTruthy()
    expect(Array.isArray(fullJson.proposals)).toBe(true)

    // 2. Conditional GET with matching cloudVersion returns tiny unchanged response
    const condRes = await GET(
      new Request(`http://localhost/api/db/sync?v=${encodeURIComponent(fullJson.cloudVersion)}`)
    )
    expect(condRes.status).toBe(200)
    const condJson = await condRes.json()
    expect(condJson.unchanged).toBe(true)
    expect(condJson.cloudVersion).toBe(fullJson.cloudVersion)
    expect(condJson.proposals).toBeUndefined()

    // 3. reject_proposal skips redundant issac_custom_period_scores write (attemptedSaves === 1) & tags senderId
    const postRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-issac-client-id': 'tab-test-sender-99',
          'x-issac-user-id': 'acc-master',
          'x-issac-member-code': 'STAFF-001',
          'x-issac-role': 'bcn',
          'x-issac-dept': 'B04',
        },
        body: JSON.stringify({
          action: 'reject_proposal',
          proposalId: 'prop-reject-fast-1',
          expectedPrevStatus: 'pending_bcn',
        }),
      })
    )
    expect(postRes.status).toBe(200)
    const postJson = await postRes.json()
    expect(postJson.success).toBe(true)
    expect(postJson.attemptedSaves).toBe(1)
    expect(postJson.succeededSaves).toBe(1)
    expect(mockHttpSend).toHaveBeenCalledWith(
      'club_sync',
      expect.objectContaining({
        action: 'reject_proposal',
        senderId: 'tab-test-sender-99',
      }),
      expect.any(Object)
    )

    // 4. Conditional GET with old cloudVersion detects mutation and returns fresh full payload
    const staleCondRes = await GET(
      new Request(`http://localhost/api/db/sync?v=${encodeURIComponent(fullJson.cloudVersion)}`)
    )
    const staleCondJson = await staleCondRes.json()
    expect(staleCondJson.unchanged).toBeUndefined()
    expect(staleCondJson.cloudVersion).not.toBe(fullJson.cloudVersion)
    expect(staleCondJson.proposals.find((p: any) => p.id === 'prop-reject-fast-1')?.status).toBe('rejected')
  })

  it('15. fetchSharedCloudSyncSnapshot coalesces simultaneous GET calls into a single HTTP request', async () => {
    const {
      fetchSharedCloudSyncSnapshot,
      invalidateSharedCloudSyncCache,
    } = await import('@/lib/supabase/realtimeBus')
    invalidateSharedCloudSyncCache(null)

    const prevFetch = globalThis.fetch
    let fetchCalls = 0
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      fetchCalls += 1
      const url = String(input)
      await new Promise((r) => setTimeout(r, 10))
      if (url.includes('&v=v1-coalesce')) {
        return new Response(
          JSON.stringify({ success: true, unchanged: true, cloudVersion: 'v1-coalesce' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({ success: true, cloudVersion: 'v1-coalesce', proposals: [], members: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    }) as any

    try {
      // Simulate AuthContext, ClubContext, and ScheduleView calling simultaneously
      const [r1, r2, r3] = await Promise.all([
        fetchSharedCloudSyncSnapshot({ force: true, includeActorHeaders: true }),
        fetchSharedCloudSyncSnapshot({ force: true, includeActorHeaders: false }),
        fetchSharedCloudSyncSnapshot({ force: false, includeActorHeaders: false }),
      ])
      expect(fetchCalls).toBe(1)
      expect(r1.ok).toBe(true)
      expect(r2.data?.cloudVersion).toBe('v1-coalesce')
      expect(r3.data?.cloudVersion).toBe('v1-coalesce')
    } finally {
      globalThis.fetch = prevFetch
      invalidateSharedCloudSyncCache(null)
    }
  })
})
