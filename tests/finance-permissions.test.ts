import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>()
  return {
    ...actual,
    connection: vi.fn().mockResolvedValue(undefined),
  }
})
import {
  canUserApproveFinanceCampaign,
  canUserCreateFinanceCampaign,
  canUserViewFinance,
  isUserCoreBanNhanSu,
} from '@/lib/auth/permissions'
import { INITIAL_ISSUED_ACCOUNTS } from '@/lib/auth/accountData'
import { evaluateCredentialLogin } from '@/lib/auth/AuthContext'
import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'
import { resolveFinanceActorPermissions } from '@/lib/finance/rbac'
import { FinancialStore } from '@/lib/finance/store'
import { buildCampaignTrackingSummary } from '@/lib/finance/memberTracking'
import { GET as dashboardGET } from '@/app/api/finance/dashboard/route'
import { POST as campaignsPOST } from '@/app/api/finance/campaigns/route'
import { POST as verifyMemberPOST } from '@/app/api/finance/verify-member/route'
import { POST as resetPOST } from '@/app/api/finance/reset/route'
import { POST as ledgerAdjustPOST } from '@/app/api/finance/ledger-adjust/route'

describe('Finance & Ledger RBAC + Final BCN Campaign Approval', () => {
  beforeEach(async () => {
    await FinancialStore.resetAllFinanceData('Test Setup')
  })

  it('1. restricts Sổ cái & Quỹ viewing and campaign creation strictly to BCN and Core Ban Nhân sự', () => {
    const loginAs = (identifier: string, password: string) => {
      const res = evaluateCredentialLogin({
        accountInput: identifier,
        passwordInput: password,
        issuedAccountsList: INITIAL_ISSUED_ACCOUNTS,
        membersList: INITIAL_MEMBERS,
        deletedAccountIds: [],
      })
      expect(res.success).toBe(true)
      return res.user!
    }

    // BCN (B04)
    const bcnUser = loginAs('glhiep@vnuis.edu.vn', 'ISSAC2026@23070691')
    expect(canUserViewFinance(bcnUser, INITIAL_MEMBERS)).toBe(true)
    expect(canUserCreateFinanceCampaign(bcnUser, INITIAL_MEMBERS)).toBe(true)
    expect(canUserApproveFinanceCampaign(bcnUser)).toBe(true)

    // B04 with mistaken role 'member' cannot access finance
    expect(
      canUserViewFinance({ ...bcnUser, role: 'member', roleTitle: 'Thành viên hỗ trợ BCN' }, INITIAL_MEMBERS)
    ).toBe(false)

    // Core Ban Nhân sự (B03 HR officer)
    const hrCoreUser = loginAs('minhngocvu1302@gmail.com', 'ISSAC2026@ngoc')
    expect(isUserCoreBanNhanSu(hrCoreUser, INITIAL_MEMBERS)).toBe(true)
    expect(canUserViewFinance(hrCoreUser, INITIAL_MEMBERS)).toBe(true)
    expect(canUserCreateFinanceCampaign(hrCoreUser, INITIAL_MEMBERS)).toBe(true)
    expect(canUserApproveFinanceCampaign(hrCoreUser)).toBe(false)

    // B03 member promoted to Core Team (is_core: true in roster)
    const b03MemberUser = loginAs('26070316', 'ISSAC2026@26070316')
    expect(isUserCoreBanNhanSu(b03MemberUser, INITIAL_MEMBERS)).toBe(false)
    expect(canUserViewFinance(b03MemberUser, INITIAL_MEMBERS)).toBe(false)
    expect(canUserCreateFinanceCampaign(b03MemberUser, INITIAL_MEMBERS)).toBe(false)

    const promotedRoster: RosterMember[] = [
      ...INITIAL_MEMBERS,
      {
        source_stt: 99,
        member_code: '26070316',
        student_id: '26070316',
        full_name: 'Nguyễn Mai Thanh Hương',
        department_name: 'Ban Nhân sự',
        department_code: 'B03',
        department_slug: 'nhan-su',
        position: 'Thành viên nòng cốt',
        is_core: true,
        class_name: 'HR2026',
        email: 'huongth484@gmail.com',
        phone: '0900000001',
        current_score: 60,
        absent_count_t02: 0,
        delta_rank: 0,
      },
    ]
    expect(isUserCoreBanNhanSu(b03MemberUser, promotedRoster)).toBe(true)
    expect(canUserViewFinance(b03MemberUser, promotedRoster)).toBe(true)

    // Ban Tư vấn (B02 Trưởng ban & Thành viên) -> forbidden
    const b02Head = loginAs('24310069', 'ISSAC2026@24310069')
    expect(canUserViewFinance(b02Head, INITIAL_MEMBERS)).toBe(false)
    expect(canUserCreateFinanceCampaign(b02Head, INITIAL_MEMBERS)).toBe(false)
    expect(canUserApproveFinanceCampaign(b02Head)).toBe(false)

    // Ban Truyền thông (B01 Phó ban & Thành viên) -> forbidden
    const b01Head = loginAs('25070407', 'ISSAC2026@25070407')
    expect(canUserViewFinance(b01Head, INITIAL_MEMBERS)).toBe(false)
    expect(canUserCreateFinanceCampaign(b01Head, INITIAL_MEMBERS)).toBe(false)

    const b01Member = loginAs('25071203', 'issac2026')
    expect(canUserViewFinance(b01Member, INITIAL_MEMBERS)).toBe(false)
    expect(canUserCreateFinanceCampaign(b01Member, INITIAL_MEMBERS)).toBe(false)

    // Unauthenticated
    expect(canUserViewFinance(null, INITIAL_MEMBERS)).toBe(false)
  })

  it('2. blocks non-authorized roles at Finance API routes with HTTP 403', async () => {
    const blockedActors = [
      { role: 'dept_head', dept: 'B01', core: 'true', title: 'Phó Ban Truyền thông' },
      { role: 'dept_head', dept: 'B02', core: 'true', title: 'Trưởng Ban Tư vấn' },
      { role: 'member', dept: 'B03', core: 'false', title: 'Thành viên - Ban Nhân sự' },
      { role: 'member', dept: 'B01', core: 'false', title: 'Thành viên Ban Truyền thông' },
    ]

    for (const actor of blockedActors) {
      const dashRes = await dashboardGET(
        new Request('http://localhost/api/finance/dashboard', {
          headers: {
            'x-issac-role': actor.role,
            'x-issac-dept': actor.dept,
            'x-issac-core': actor.core,
            'x-issac-title': encodeURIComponent(actor.title),
          },
        })
      )
      expect(dashRes.status).toBe(403)

      const campRes = await campaignsPOST(
        new Request('http://localhost/api/finance/campaigns', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Thu quỹ trái phép',
            defaultAmount: 50000,
            creatorRole: actor.role,
            creatorDepartmentCode: actor.dept,
            creatorIsCore: actor.core === 'true',
            creatorRoleTitle: actor.title,
          }),
        })
      )
      expect(campRes.status).toBe(403)
    }

    // Core Ban Nhan su cannot call BCN-only reset or manual ledger adjustment
    const hrResetRes = await resetPOST(
      new Request('http://localhost/api/finance/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirm: true,
          actor: 'Vũ Thị Minh Ngọc',
          actorRole: 'hr',
          actorDepartmentCode: 'B03',
          actorIsCore: true,
        }),
      })
    )
    expect(hrResetRes.status).toBe(403)

    const hrAdjustRes = await ledgerAdjustPOST(
      new Request('http://localhost/api/finance/ledger-adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direction: 'increase',
          amount: 100000,
          reason: 'Test',
          actorRole: 'hr',
          actorDepartmentCode: 'B03',
          actorIsCore: true,
        }),
      })
    )
    expect(hrAdjustRes.status).toBe(403)
  })

  it('3. enforces Core HR creation -> pending_bcn -> BCN final approval before opening payments', async () => {
    // Step 1: Core Ban Nhân sự creates a fund event campaign -> forced to pending_bcn
    const createRes = await campaignsPOST(
      new Request('http://localhost/api/finance/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          title: 'Sự kiện Gala Mùa Đông 2026',
          slug: 'su-kien-gala-mua-dong-2026',
          defaultAmount: 100000,
          description: 'Core HR đề xuất thu phí sự kiện',
          campaignType: 'event',
          createdBy: 'Vũ Thị Minh Ngọc (Trưởng Ban Nhân sự)',
          creatorRole: 'hr',
          creatorDepartmentCode: 'B03',
          creatorRoleTitle: 'Trưởng Ban Nhân sự (HR)',
          creatorIsCore: true,
        }),
      })
    )
    expect(createRes.status).toBe(200)
    const createJson = await createRes.json()
    expect(createJson.success).toBe(true)
    expect(createJson.data.status).toBe('draft')
    expect(createJson.data.approvalStatus).toBe('pending_bcn')

    const campId = createJson.data.id

    // Step 2: Payment verification is blocked while awaiting BCN final approval
    const verifyWhilePending = await verifyMemberPOST(
      new Request('http://localhost/api/finance/verify-member', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Giang Lê Hiệp',
          studentId: '23070691',
          email: 'glhiep@vnuis.edu.vn',
          phone: '0374140705',
          campaignSlug: createJson.data.slug,
          campaignId: campId,
        }),
      })
    )
    expect(verifyWhilePending.status).toBe(400)
    const verifyPendingJson = await verifyWhilePending.json()
    expect(verifyPendingJson.error).toContain('chờ Ban Chủ nhiệm phê duyệt cuối')

    // Pending campaign must NOT appear as an active unpaid target obligation yet
    const trackingPending = buildCampaignTrackingSummary({
      clubMembers: INITIAL_MEMBERS,
      paidRecords: [],
      campaigns: [createJson.data],
      activeIntents: [],
      activeTab: 'events',
      selectedCampaignId: 'all',
      isEventCampaign: (c) => c.campaignType === 'event',
    })
    expect(trackingPending.rosterPaidCount).toBe(0)

    // Step 3: Core Ban Nhân sự cannot self-approve final status
    const hrSelfApproveRes = await campaignsPOST(
      new Request('http://localhost/api/finance/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve',
          campaignId: campId,
          approverName: 'Vũ Thị Minh Ngọc',
          approverRole: 'hr',
          approverDepartmentCode: 'B03',
          approverIsCore: true,
        }),
      })
    )
    expect(hrSelfApproveRes.status).toBe(403)

    // Step 4: Ban Chủ nhiệm (B04) approves final campaign -> opens payment portal immediately
    const bcnApproveRes = await campaignsPOST(
      new Request('http://localhost/api/finance/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve',
          campaignId: campId,
          approverName: 'Giang Lê Hiệp',
          approverRole: 'bcn',
          approverDepartmentCode: 'B04',
          approverRoleTitle: 'Phó chủ nhiệm - Ban Chủ nhiệm',
        }),
      })
    )
    expect(bcnApproveRes.status).toBe(200)
    const approveJson = await bcnApproveRes.json()
    expect(approveJson.data.status).toBe('active')
    expect(approveJson.data.approvalStatus).toBe('approved')
    expect(approveJson.data.approvedBy).toBe('Giang Lê Hiệp')

    const verifyAfterApprove = await verifyMemberPOST(
      new Request('http://localhost/api/finance/verify-member', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Giang Lê Hiệp',
          studentId: '23070691',
          email: 'glhiep@vnuis.edu.vn',
          phone: '0374140705',
          campaignSlug: createJson.data.slug,
          campaignId: campId,
        }),
      })
    )
    expect(verifyAfterApprove.status).toBe(200)

    // Step 5: BCN can reject another pending campaign
    const secondRes = await campaignsPOST(
      new Request('http://localhost/api/finance/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          title: 'Khoản thu thử nghiệm',
          defaultAmount: 20000,
          createdBy: 'Nguyễn Thị Hải Yến',
          creatorRole: 'hr',
          creatorDepartmentCode: 'B03',
          creatorIsCore: true,
        }),
      })
    )
    const secondJson = await secondRes.json()
    const rejectRes = await campaignsPOST(
      new Request('http://localhost/api/finance/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reject',
          campaignId: secondJson.data.id,
          approverName: 'Nguyễn Thị Hồng Hân',
          approverRole: 'bcn',
          approverDepartmentCode: 'B04',
          reason: 'Chưa phù hợp kế hoạch',
        }),
      })
    )
    expect(rejectRes.status).toBe(200)
    const rejectJson = await rejectRes.json()
    expect(rejectJson.data.status).toBe('closed')
    expect(rejectJson.data.approvalStatus).toBe('rejected')
    expect(rejectJson.data.rejectionReason).toBe('Chưa phù hợp kế hoạch')

    // Helper sanity check
    expect(
      resolveFinanceActorPermissions({ role: 'hr', departmentCode: 'B03', isCore: true })
    ).toMatchObject({
      isBCN: false,
      isCoreBanNhanSu: true,
      canViewFinance: true,
      canCreateCampaign: true,
      canApproveCampaign: false,
      canManageLedger: false,
    })
  })
})
