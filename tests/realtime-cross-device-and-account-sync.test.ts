import { describe, it, expect, beforeEach, vi } from 'vitest'
import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'
import { AVAILABLE_PERIODS, calculatePeriodLeaderboard } from '@/lib/periodData'
import { reconcileMemberScores } from '@/lib/context/ClubContext'
import { resolveAuthUserSession } from '@/lib/auth/AuthContext'
import type { IssuedAccount } from '@/lib/auth/accountData'
import { getSurveyDraftStorageKey } from '@/lib/surveyData'
import {
  parseFlexibleTimestampMs,
  reconcileTombstonesWithCloud,
} from '@/lib/supabase/realtimeBus'

// In-memory Supabase settings store + realtime broadcast spy for /api/db/sync tests
const mockSettingsStore = new Map<string, string>()
const mockHttpSend = vi.fn().mockResolvedValue('ok')
const mockChannel = vi.fn(() => ({
  httpSend: mockHttpSend,
}))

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
              .map((k) => ({ key: k, value: mockSettingsStore.get(k)! })),
            error: null,
          }),
          eq: (_col: string, key: string) => ({
            maybeSingle: async () => ({
              data: mockSettingsStore.has(key)
                ? { key, value: mockSettingsStore.get(key)! }
                : null,
              error: null,
            }),
          }),
        }),
        upsert: async (row: { key: string; value: string }) => {
          mockSettingsStore.set(row.key, row.value)
          return { error: null }
        },
      }
    },
  }),
}))

describe('Real-Time Cross-Device Sync, Account Isolation & Cross-Module Parity', () => {
  beforeEach(() => {
    mockSettingsStore.clear()
    mockHttpSend.mockClear()
    mockChannel.mockClear()
  })

  it('1. /api/db/sync reconciles mobile GET score after desktop approve_proposal and clears ghost scores on delete_proposal', async () => {
    const { GET, POST } = await import('@/app/api/db/sync/route')

    // Seed stale cloud snapshot on DB (all members at baseline 60, active period raw text month-2026-11)
    mockSettingsStore.set('issac_active_period_id', 'month-2026-11')
    mockSettingsStore.set(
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
    mockSettingsStore.set(
      'issac_members_cloud',
      JSON.stringify(INITIAL_MEMBERS.slice(0, 5).map((m) => ({ ...m, current_score: 60 })))
    )
    mockSettingsStore.set('issac_proposals_cloud', JSON.stringify([]))
    mockSettingsStore.set('issac_custom_period_scores', JSON.stringify({}))
    mockSettingsStore.set('issac_deleted_proposal_ids', JSON.stringify([]))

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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_proposal',
          proposal: pendingProposal,
          proposals: [pendingProposal],
        }),
      })
    )
    expect(createRes.status).toBe(200)
    expect(mockHttpSend).toHaveBeenCalled()

    // Step B: BCN approves proposal on Desktop (without bloated members array)
    const approvedProposal = {
      ...pendingProposal,
      status: 'approved',
      reviewedAt: '26/11/2026 10:05',
      updatedAt: 2000,
    }
    const approveRes = await POST(
      new Request('http://localhost/api/db/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve_proposal',
          proposal: approvedProposal,
          proposals: [approvedProposal],
          customPeriodScores: { 'month-2026-11': { '23070691': 5 } },
        }),
      })
    )
    const approveJson = await approveRes.json()
    expect(approveJson.customPeriodScores['month-2026-11']['23070691']).toBe(5)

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
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete_proposal',
          proposalId,
          deletedProposalIds: [proposalId],
          proposals: [],
          customPeriodScores: { 'month-2026-11': {} },
        }),
      })
    )
    const deleteJson = await deleteRes.json()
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
})
