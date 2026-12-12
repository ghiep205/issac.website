import { describe, expect, it } from 'vitest'
import { INITIAL_ISSUED_ACCOUNTS, type IssuedAccount } from '@/lib/auth/accountData'
import { mergeIssuedAccountsList, sanitizeAccountsForViewer } from '@/lib/auth/accountSync'
import { DEFAULT_DELETED_ACCOUNT_IDS, evaluateCredentialLogin } from '@/lib/auth/credentialAuth'
import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'
import { getSyncActorHeaders, setSyncActorHeaders } from '@/lib/supabase/realtimeBus'
import { resolveVerifiedSyncActor } from '@/lib/sync/serverSyncHelpers'

describe('Password Change Security & Cross-Device Session Revocation', () => {
  const thuyNguyenAccount: IssuedAccount = {
    id: 'acc-1797046713456-7kn1d',
    fullName: 'Lê Trần Thuỷ Nguyên',
    email: 'tnguyenletran@gmail.com',
    studentId: '24310069',
    passwordPlain: 'BCN2026@24310069',
    departmentCode: 'B04',
    departmentSlug: 'bcn',
    departmentName: 'Ban Chủ nhiệm',
    role: 'bcn',
    roleTitle: 'Phó Chủ nhiệm - Ban Chủ nhiệm',
    status: 'active',
    createdAt: '2026-12-12T00:00:00.000Z',
    updatedAt: 1797078000000,
    passwordUpdatedAt: 1797078000000,
  }

  const thuyNguyenRosterMember: RosterMember = {
    ...(INITIAL_MEMBERS.find((m) => m.student_id === '24310069') || INITIAL_MEMBERS[0]),
    member_code: '24310069',
    student_id: '24310069',
    full_name: 'Lê Trần Thuỷ Nguyên',
    email: 'tnguyenletran@gmail.com',
    phone: '0912158734',
  }

  const accountsWithUpdatedThuyNguyen: IssuedAccount[] = [
    thuyNguyenAccount,
    ...INITIAL_ISSUED_ACCOUNTS.filter((a) => a.id !== 'acc-nguyen' && a.studentId !== '24310069'),
  ]

  it('rejects old, default, backdoor passwords and preset bypass for Thuy Nguyen after password change', () => {
    const rejectedPasswords = [
      'ISSAC2026@24310069',
      'issac2026',
      'issac2025',
      '123456',
      'ISSAC2026@clb',
      '24310069',
      '0912158734',
    ]

    for (const badPass of rejectedPasswords) {
      for (const identifier of ['24310069', 'tnguyenletran@gmail.com', 'user-dept-head']) {
        const res = evaluateCredentialLogin({
          accountInput: identifier,
          passwordInput: badPass,
          issuedAccountsList: accountsWithUpdatedThuyNguyen,
          membersList: [thuyNguyenRosterMember, ...INITIAL_MEMBERS.filter((m) => m.member_code !== '24310069')],
          deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
          deletedMemberCodes: [],
        })
        expect(res.success).toBe(false)
        expect(res.user).toBeUndefined()
      }
    }

    const okByMssv = evaluateCredentialLogin({
      accountInput: '24310069',
      passwordInput: 'BCN2026@24310069',
      issuedAccountsList: accountsWithUpdatedThuyNguyen,
      membersList: [thuyNguyenRosterMember, ...INITIAL_MEMBERS.filter((m) => m.member_code !== '24310069')],
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
      deletedMemberCodes: [],
    })
    expect(okByMssv.success).toBe(true)
    expect(okByMssv.user?.id).toBe('acc-1797046713456-7kn1d')
    expect(okByMssv.user?.role).toBe('bcn')
    expect(okByMssv.user?.passwordVersion).toBe(1797078000000)

    const okByEmail = evaluateCredentialLogin({
      accountInput: 'tnguyenletran@gmail.com',
      passwordInput: 'BCN2026@24310069',
      issuedAccountsList: accountsWithUpdatedThuyNguyen,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
      deletedMemberCodes: [],
    })
    expect(okByEmail.success).toBe(true)
    expect(okByEmail.user?.passwordVersion).toBe(1797078000000)
  })

  it('rejects default/preset bypass passwords when preset ID (e.g. user-hiep) links to an IssuedAccount', () => {
    const hiepChanged: IssuedAccount = {
      ...(INITIAL_ISSUED_ACCOUNTS.find((a) => a.studentId === '23070691') as IssuedAccount),
      passwordPlain: 'NewHiep@2026!',
      updatedAt: 1797078100000,
      passwordUpdatedAt: 1797078100000,
    }
    const list = [
      hiepChanged,
      ...INITIAL_ISSUED_ACCOUNTS.filter((a) => a.studentId !== '23070691'),
    ]

    for (const badPass of ['issac2026', '123456', 'ISSAC2026@23070691', '23070691']) {
      const blocked = evaluateCredentialLogin({
        accountInput: 'user-hiep',
        passwordInput: badPass,
        issuedAccountsList: list,
        membersList: INITIAL_MEMBERS,
        deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
        deletedMemberCodes: [],
      })
      expect(blocked.success).toBe(false)
    }

    const ok = evaluateCredentialLogin({
      accountInput: 'user-hiep',
      passwordInput: 'NewHiep@2026!',
      issuedAccountsList: list,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
      deletedMemberCodes: [],
    })
    expect(ok.success).toBe(true)
    expect(ok.user?.passwordVersion).toBe(1797078100000)
  })

  it('allows regular members without an IssuedAccount to log in with issac2026', () => {
    const res = evaluateCredentialLogin({
      accountInput: '25071203',
      passwordInput: 'issac2026',
      issuedAccountsList: accountsWithUpdatedThuyNguyen,
      membersList: INITIAL_MEMBERS,
      deletedAccountIds: DEFAULT_DELETED_ACCOUNT_IDS,
      deletedMemberCodes: [],
    })
    expect(res.success).toBe(true)
    expect(res.user?.memberCode).toBe('25071203')
  })

  it('sanitizes plaintext passwords for non-BCN viewers while preserving for BCN', () => {
    const masked = sanitizeAccountsForViewer([thuyNguyenAccount], false)
    expect(masked[0].passwordPlain).toBe('')
    expect(masked[0].passwordUpdatedAt).toBe(1797078000000)

    const unmasked = sanitizeAccountsForViewer([thuyNguyenAccount], true)
    expect(unmasked[0].passwordPlain).toBe('BCN2026@24310069')
  })

  it('preserves existing passwordPlain against masked incoming updates and stamps passwordUpdatedAt on change', () => {
    const maskedIncoming: IssuedAccount[] = [
      {
        ...thuyNguyenAccount,
        passwordPlain: '',
        roleTitle: 'Phó Chủ nhiệm (Updated Title)',
        updatedAt: 1797078200000,
      },
    ]
    const preserved = mergeIssuedAccountsList({
      existingAccounts: [thuyNguyenAccount],
      incomingAccounts: maskedIncoming,
      deletedSet: new Set(),
      explicitTargetId: thuyNguyenAccount.id,
    })
    expect(preserved[0].passwordPlain).toBe('BCN2026@24310069')
    expect(preserved[0].roleTitle).toBe('Phó Chủ nhiệm (Updated Title)')

    const passwordChangeIncoming: IssuedAccount[] = [
      {
        ...thuyNguyenAccount,
        passwordPlain: 'BrandNewPass#99',
        updatedAt: 1797078300000,
      },
    ]
    const updated = mergeIssuedAccountsList({
      existingAccounts: [thuyNguyenAccount],
      incomingAccounts: passwordChangeIncoming,
      deletedSet: new Set(),
      explicitTargetId: thuyNguyenAccount.id,
    })
    expect(updated[0].passwordPlain).toBe('BrandNewPass#99')
    expect(updated[0].passwordUpdatedAt).toBe(1797078300000)
  })

  it('revokes server sync actor verification when x-issac-pw-ver is missing or older than passwordUpdatedAt', () => {
    const missingPwHeaders = new Headers({
      'x-issac-user-id': 'acc-1797046713456-7kn1d',
      'x-issac-member-code': '24310069',
      'x-issac-role': 'bcn',
    })
    const staleResult = resolveVerifiedSyncActor({
      headers: missingPwHeaders,
      issuedAccounts: accountsWithUpdatedThuyNguyen,
      members: INITIAL_MEMBERS,
      deletedAccountIds: [],
      deletedMemberCodes: [],
    })
    expect(staleResult.authenticated).toBe(false)
    expect(staleResult.revoked).toBe(true)
    expect(staleResult.error).toContain('Mật khẩu')

    const outdatedPwHeaders = new Headers({
      'x-issac-user-id': 'acc-1797046713456-7kn1d',
      'x-issac-member-code': '24310069',
      'x-issac-role': 'bcn',
      'x-issac-pw-ver': String(1797046784340),
    })
    const outdatedResult = resolveVerifiedSyncActor({
      headers: outdatedPwHeaders,
      issuedAccounts: accountsWithUpdatedThuyNguyen,
      members: INITIAL_MEMBERS,
      deletedAccountIds: [],
      deletedMemberCodes: [],
    })
    expect(outdatedResult.authenticated).toBe(false)
    expect(outdatedResult.revoked).toBe(true)

    setSyncActorHeaders({
      id: 'acc-1797046713456-7kn1d',
      name: 'Lê Trần Thuỷ Nguyên',
      role: 'bcn',
      roleTitle: 'Phó Chủ nhiệm - Ban Chủ nhiệm',
      memberCode: '24310069',
      departmentCode: 'B04',
      isCore: true,
      passwordVersion: 1797078000000,
    })
    const clientHeaders = getSyncActorHeaders()
    expect(clientHeaders['x-issac-pw-ver']).toBe('1797078000000')

    const freshHeaders = new Headers(clientHeaders)
    const freshResult = resolveVerifiedSyncActor({
      headers: freshHeaders,
      issuedAccounts: accountsWithUpdatedThuyNguyen,
      members: INITIAL_MEMBERS,
      deletedAccountIds: [],
      deletedMemberCodes: [],
    })
    expect(freshResult.authenticated).toBe(true)
    expect(freshResult.isBCN).toBe(true)

    setSyncActorHeaders(null)
    expect(getSyncActorHeaders()['x-issac-pw-ver']).toBeUndefined()
  })
})
