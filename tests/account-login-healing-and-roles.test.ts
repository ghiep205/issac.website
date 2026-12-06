import { describe, it, expect } from 'vitest'
import {
  DEFAULT_DELETED_ACCOUNT_IDS,
  INITIAL_ISSUED_ACCOUNTS,
  PRESET_USERS,
  evaluateCredentialLogin,
  getRoleForMember,
  isRecordEntityDeleted,
  resolveAllAssociatedIdentities,
  resolveAuthUserSession,
} from '@/lib/auth/AuthContext'
import {
  healDeletedAccountIds,
  isAccountDeletedBySet,
  reconcileAccountsAndTombstones,
} from '@/lib/auth/accountSync'
import {
  canUserAddOrProposeScore,
  canUserManageAccounts,
  canUserScoreMember,
  getAllowedScoringMembers,
  isUserCoreTeam,
} from '@/lib/auth/permissions'
import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'
import type { IssuedAccount } from '@/lib/auth/accountData'

describe('Login Healing, Tombstone Isolation & Department Role Accuracy', () => {
  it('1. resolveAllAssociatedIdentities("user-dept-head") never poisons Le Tran Thuy Nguyen (24310069)', () => {
    const aliases = resolveAllAssociatedIdentities('user-dept-head')
    expect(aliases).toContain('acc-thang')
    expect(aliases).toContain('24310088')
    expect(aliases).toContain('tdthang@vnuis.edu.vn')
    expect(aliases).not.toContain('24310069')
    expect(aliases.map((a) => a.toLowerCase())).not.toContain('lê trần thuỷ nguyên')

    const presetNguyen = PRESET_USERS.find((u) => u.id === 'user-dept-head')
    expect(presetNguyen?.memberCode).toBe('24310069')

    // Thuy Nguyen's preset is NOT treated as deleted even with DEFAULT_DELETED_ACCOUNT_IDS
    const defaultDelSet = new Set(DEFAULT_DELETED_ACCOUNT_IDS)
    expect(isRecordEntityDeleted(presetNguyen, defaultDelSet)).toBe(false)

    // Tran Duc Thang's legacy preset ID remains blocked
    expect(
      isRecordEntityDeleted(
        { id: 'user-dept-head', name: 'Trần Đức Thắng', memberCode: '24310088', role: 'dept_head' },
        defaultDelSet
      )
    ).toBe(true)
  })

  it('2. heals poisoned 24310069 / stale studentId / email tombstones when active accounts exist', () => {
    const poisonedDeleted = [
      ...DEFAULT_DELETED_ACCOUNT_IDS,
      '24310069',
      'lê trần thuỷ nguyên',
      'acc-dup-huy',
      '24070680',
      '24070680@vnu.edu.vn',
    ]

    const cloudSnapshotWithoutNguyen = INITIAL_ISSUED_ACCOUNTS.filter(
      (a) => a.id !== 'acc-nguyen'
    )

    const reconciled = reconcileAccountsAndTombstones({
      rawAccounts: cloudSnapshotWithoutNguyen,
      defaultAccounts: INITIAL_ISSUED_ACCOUNTS,
      rawDeletedAccountIds: poisonedDeleted,
      rawDeletedMemberCodes: [],
    })

    // Le Tran Thuy Nguyen & Phuong Gia Huy are both restored/preserved
    expect(reconciled.accounts.some((a) => a.id === 'acc-nguyen')).toBe(true)
    expect(reconciled.accounts.some((a) => a.id === 'acc-huy')).toBe(true)

    // Healed tombstone list drops poisoned/active studentIds/emails while preserving old deleted ID & Thang
    const lowerDel = new Set(reconciled.deletedAccountIds.map((x) => x.toLowerCase()))
    expect(lowerDel.has('acc-dup-huy')).toBe(true)
    expect(lowerDel.has('acc-thang')).toBe(true)
    expect(lowerDel.has('24310088')).toBe(true)
    expect(lowerDel.has('24310069')).toBe(false)
    expect(lowerDel.has('24070680')).toBe(false)
    expect(lowerDel.has('24070680@vnu.edu.vn')).toBe(false)
  })

  it('3. allows all 19 INITIAL_ISSUED_ACCOUNTS to log in even if stale studentId/email/user-dept-head tombstones leaked', () => {
    const simulatedStaleTombstones = [
      ...DEFAULT_DELETED_ACCOUNT_IDS,
      '24310069',
      'lê trần thuỷ nguyên',
      'acc-old-duplicate-1',
      '24070680',
      '24070622',
      '25070407',
      '25070345',
    ]

    for (const acc of INITIAL_ISSUED_ACCOUNTS) {
      const resByEmail = evaluateCredentialLogin({
        accountInput: acc.email,
        passwordInput: acc.passwordPlain,
        issuedAccountsList: INITIAL_ISSUED_ACCOUNTS,
        membersList: INITIAL_MEMBERS,
        deletedAccountIds: simulatedStaleTombstones,
        deletedMemberCodes: [],
      })
      expect(resByEmail.success, `Failed email login for ${acc.id}: ${resByEmail.message}`).toBe(true)
      expect(resByEmail.user?.role).toBe(acc.role)
      expect(resByEmail.user?.departmentCode).toBe(acc.departmentCode)

      if (acc.studentId && acc.studentId.toUpperCase() !== 'STAFF-001') {
        const resByMssv = evaluateCredentialLogin({
          accountInput: acc.studentId,
          passwordInput: acc.passwordPlain,
          issuedAccountsList: INITIAL_ISSUED_ACCOUNTS,
          membersList: INITIAL_MEMBERS,
          deletedAccountIds: simulatedStaleTombstones,
          deletedMemberCodes: [],
        })
        expect(resByMssv.success, `Failed MSSV login for ${acc.id}: ${resByMssv.message}`).toBe(true)
      }
    }
  })

  it('4. still strictly blocks deleted standalone accounts, deleted club members, Tran Duc Thang, and suspended accounts', () => {
    const customAccounts: IssuedAccount[] = [
      ...INITIAL_ISSUED_ACCOUNTS.filter((a) => a.id !== 'acc-26070180'),
      {
        id: 'acc-suspended-test',
        fullName: 'Tài Khoản Tạm Khóa',
        email: 'suspended@vnu.edu.vn',
        studentId: '26079991',
        departmentCode: 'B01',
        departmentName: 'Ban Truyền thông',
        departmentSlug: 'truyen-thong',
        role: 'member',
        roleTitle: 'Thành viên - Ban Truyền thông',
        passwordPlain: 'Pass@2026',
        status: 'suspended',
        createdAt: '01/12/2026',
      },
    ]

    const delIds = [...DEFAULT_DELETED_ACCOUNT_IDS, 'acc-26070180', '26070180', 'daothingan19899@gmail.com']

    // Deleted standalone account (acc-26070180)
    const deletedRes = evaluateCredentialLogin({
      accountInput: '26070180',
      passwordInput: 'ISSAC2026@26070180',
      issuedAccountsList: customAccounts,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: delIds,
      deletedMemberCodes: [],
    })
    expect(deletedRes.success).toBe(false)
    expect(deletedRes.message).toContain('đã bị xóa khỏi hệ thống')

    // Deleted club member from MembersView (by MSSV or email)
    const deletedMember = INITIAL_MEMBERS.find((m) => m.member_code === '24070753')!
    const deletedMemRes = evaluateCredentialLogin({
      accountInput: deletedMember.email,
      passwordInput: 'issac2026',
      issuedAccountsList: customAccounts,
      membersList: INITIAL_MEMBERS.filter((m) => m.member_code !== '24070753'),
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
      deletedMemberCodes: ['24070753'],
    })
    expect(deletedMemRes.success).toBe(false)
    expect(deletedMemRes.message).toContain('đã bị xóa khỏi hệ thống')

    // Tran Duc Thang remains strictly blocked
    for (const id of ['24310088', 'tdthang@vnuis.edu.vn', 'Trần Đức Thắng']) {
      const res = evaluateCredentialLogin({
        accountInput: id,
        passwordInput: 'issac2026',
        issuedAccountsList: customAccounts,
        membersList: INITIAL_MEMBERS,
        deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
      })
      expect(res.success).toBe(false)
      expect(res.message).toContain('đã bị xóa khỏi hệ thống')
    }

    // Suspended active account gets suspended notice instead of deleted notice
    const suspendedRes = evaluateCredentialLogin({
      accountInput: 'suspended@vnu.edu.vn',
      passwordInput: 'Pass@2026',
      issuedAccountsList: customAccounts,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
    })
    expect(suspendedRes.success).toBe(false)
    expect(suspendedRes.message).toContain('tạm khóa')
  })

  it('5. verifies exact login role & permissions for every department (B04 BCN, B03 HR officers/members, B02 Advisory, B01 Media)', () => {
    const sampleTarget: RosterMember = INITIAL_MEMBERS[0]

    // B04 BCN (Giang Le Hiep & Nguyen Thi Hong Han)
    const bcnLogin = evaluateCredentialLogin({
      accountInput: 'glhiep@vnuis.edu.vn',
      passwordInput: 'ISSAC2026@23070691',
      issuedAccountsList: INITIAL_ISSUED_ACCOUNTS,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
    })
    expect(bcnLogin.success).toBe(true)
    expect(bcnLogin.user?.role).toBe('bcn')
    expect(bcnLogin.user?.isCore).toBe(true)
    expect(canUserManageAccounts(bcnLogin.user!)).toBe(true)
    expect(canUserAddOrProposeScore(bcnLogin.user)).toBe(true)
    expect(canUserScoreMember(bcnLogin.user, sampleTarget).allowed).toBe(true)
    expect(isUserCoreTeam(bcnLogin.user, INITIAL_MEMBERS)).toBe(true)

    // B04 with mistaken role 'member' must NOT bypass BCN gate
    const b04MemberOnly = {
      ...bcnLogin.user!,
      role: 'member' as const,
      roleTitle: 'Thành viên hỗ trợ BCN',
    }
    expect(canUserManageAccounts(b04MemberOnly)).toBe(false)
    expect(canUserAddOrProposeScore(b04MemberOnly)).toBe(false)

    // B03 Officer (hr)
    const hrOfficerLogin = evaluateCredentialLogin({
      accountInput: 'minhngocvu1302@gmail.com',
      passwordInput: 'ISSAC2026@ngoc',
      issuedAccountsList: INITIAL_ISSUED_ACCOUNTS,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
    })
    expect(hrOfficerLogin.success).toBe(true)
    expect(hrOfficerLogin.user?.role).toBe('hr')
    expect(hrOfficerLogin.user?.isCore).toBe(true)
    expect(canUserManageAccounts(hrOfficerLogin.user!)).toBe(false)
    expect(canUserAddOrProposeScore(hrOfficerLogin.user)).toBe(true)
    expect(getAllowedScoringMembers(hrOfficerLogin.user, INITIAL_MEMBERS).length).toBe(INITIAL_MEMBERS.length)
    expect(isUserCoreTeam(hrOfficerLogin.user, INITIAL_MEMBERS)).toBe(true)

    // B03 Member (member): can propose scores for all departments, NOT Core Team, NOT account manager
    const b03MemberLogin = evaluateCredentialLogin({
      accountInput: '26070316',
      passwordInput: 'ISSAC2026@26070316',
      issuedAccountsList: INITIAL_ISSUED_ACCOUNTS,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
    })
    expect(b03MemberLogin.success).toBe(true)
    expect(b03MemberLogin.user?.role).toBe('member')
    expect(b03MemberLogin.user?.departmentCode).toBe('B03')
    expect(canUserManageAccounts(b03MemberLogin.user!)).toBe(false)
    expect(canUserAddOrProposeScore(b03MemberLogin.user)).toBe(true)
    expect(canUserScoreMember(b03MemberLogin.user, sampleTarget).allowed).toBe(true)
    expect(isUserCoreTeam(b03MemberLogin.user, INITIAL_MEMBERS)).toBe(false)

    // B02 Dept Head (Le Tran Thuy Nguyen)
    const b02HeadLogin = evaluateCredentialLogin({
      accountInput: '24310069',
      passwordInput: 'ISSAC2026@24310069',
      issuedAccountsList: INITIAL_ISSUED_ACCOUNTS,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
    })
    expect(b02HeadLogin.success).toBe(true)
    expect(b02HeadLogin.user?.role).toBe('dept_head')
    expect(b02HeadLogin.user?.departmentCode).toBe('B02')
    expect(b02HeadLogin.user?.isCore).toBe(true)
    expect(isUserCoreTeam(b02HeadLogin.user, INITIAL_MEMBERS)).toBe(true)
    expect(canUserAddOrProposeScore(b02HeadLogin.user)).toBe(false)
    expect(canUserManageAccounts(b02HeadLogin.user!)).toBe(false)

    // B01 Dept Head (Vu Dinh Hai) & B01 Regular Member (Luc Xuan Huy)
    const b01HeadLogin = evaluateCredentialLogin({
      accountInput: '25070407',
      passwordInput: 'ISSAC2026@25070407',
      issuedAccountsList: INITIAL_ISSUED_ACCOUNTS,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
    })
    expect(b01HeadLogin.success).toBe(true)
    expect(b01HeadLogin.user?.role).toBe('dept_head')
    expect(b01HeadLogin.user?.departmentCode).toBe('B01')
    expect(isUserCoreTeam(b01HeadLogin.user, INITIAL_MEMBERS)).toBe(true)
    expect(canUserAddOrProposeScore(b01HeadLogin.user)).toBe(false)

    const b01MemberLogin = evaluateCredentialLogin({
      accountInput: '25071203',
      passwordInput: 'issac2026',
      issuedAccountsList: INITIAL_ISSUED_ACCOUNTS,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
    })
    expect(b01MemberLogin.success).toBe(true)
    expect(b01MemberLogin.user?.role).toBe('member')
    expect(b01MemberLogin.user?.departmentCode).toBe('B01')
    expect(b01MemberLogin.user?.isCore).toBe(false)
    expect(isUserCoreTeam(b01MemberLogin.user, INITIAL_MEMBERS)).toBe(false)
    expect(canUserAddOrProposeScore(b01MemberLogin.user)).toBe(false)
    expect(canUserManageAccounts(b01MemberLogin.user!)).toBe(false)

    // Roster member role helper checks across all departments
    const hanMember = INITIAL_MEMBERS.find((m) => m.member_code === 'STAFF-001')!
    expect(getRoleForMember(hanMember).role).toBe('bcn')
    const b03RosterMember = INITIAL_MEMBERS.find((m) => m.department_code === 'B03' && m.position === 'Thành viên')!
    expect(getRoleForMember(b03RosterMember).role).toBe('member')
    const b03RosterOfficer = INITIAL_MEMBERS.find((m) => m.department_code === 'B03' && m.position === 'Trưởng ban')!
    expect(getRoleForMember(b03RosterOfficer).role).toBe('hr')

    // Direct resolveAuthUserSession check for B03 Truong ban with departmentCode='B03' & dept_head role
    const upgradedB03 = resolveAuthUserSession({
      issued: {
        id: 'acc-test-b03-upgrade',
        fullName: 'Test HR Head',
        email: 'hrhead@vnu.edu.vn',
        departmentCode: 'B03',
        departmentName: 'Ban Nhân sự',
        departmentSlug: 'nhan-su',
        role: 'dept_head',
        roleTitle: 'Trưởng Ban Nhân sự',
        passwordPlain: 'Pass@123',
        status: 'active',
        createdAt: '01/12/2026',
      },
    })
    expect(upgradedB03.role).toBe('hr')
    expect(upgradedB03.isCore).toBe(true)

    // Unused helper smoke assertion to keep imports utilized
    expect(
      isAccountDeletedBySet(
        { id: 'acc-huy', studentId: '24070680', email: '24070680@vnu.edu.vn' },
        new Set(['acc-old-huy', '24070680', '24070680@vnu.edu.vn'])
      )
    ).toBe(false)
    expect(
      healDeletedAccountIds({
        rawDeletedIds: ['acc-old', '24070680', '24310069'],
        activeAccounts: INITIAL_ISSUED_ACCOUNTS,
      })
    ).toEqual(['acc-old'])
  })
})
