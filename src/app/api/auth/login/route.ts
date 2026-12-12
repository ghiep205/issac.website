import { NextResponse } from 'next/server'
import { createAdminClient, hasSupabaseConfig } from '@/lib/supabase/admin'
import { INITIAL_ISSUED_ACCOUNTS, type IssuedAccount } from '@/lib/auth/accountData'
import { reconcileAccountsAndTombstones } from '@/lib/auth/accountSync'
import { evaluateCredentialLogin } from '@/lib/auth/credentialAuth'
import { INITIAL_MEMBERS, type RosterMember } from '@/lib/clubData'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const accountInput = String(body?.account ?? '')
    const passwordInput = String(body?.password ?? '')

    let issuedList: IssuedAccount[] = INITIAL_ISSUED_ACCOUNTS
    let deletedAccountIds: string[] = []
    let membersList: RosterMember[] = INITIAL_MEMBERS
    let deletedMemberCodes: string[] = []
    let supabase: ReturnType<typeof createAdminClient> | null = null

    if (hasSupabaseConfig()) {
      supabase = createAdminClient()
      const { data, error } = await supabase
        .from('settings')
        .select('key, value')
        .in('key', [
          'issac_issued_accounts_cloud',
          'issac_deleted_account_ids',
          'issac_members_cloud',
          'issac_deleted_member_codes_v2',
        ])

      if (error || !Array.isArray(data)) {
        return NextResponse.json(
          {
            success: false,
            message: 'Không thể kết nối Cơ sở dữ liệu để xác thực tài khoản lúc này.',
          },
          { status: 503, headers: NO_STORE_HEADERS }
        )
      }

      const accRow = data.find((r) => r.key === 'issac_issued_accounts_cloud')
      const delAccRow = data.find((r) => r.key === 'issac_deleted_account_ids')
      const memRow = data.find((r) => r.key === 'issac_members_cloud')
      const delMemRow = data.find((r) => r.key === 'issac_deleted_member_codes_v2')

      let rawAccounts: IssuedAccount[] | null = null
      if (accRow?.value) {
        try {
          const parsed = JSON.parse(accRow.value)
          if (Array.isArray(parsed)) rawAccounts = parsed
        } catch {}
      }
      if (delAccRow?.value) {
        try {
          const parsed = JSON.parse(delAccRow.value)
          if (Array.isArray(parsed)) deletedAccountIds = parsed
        } catch {}
      }
      if (delMemRow?.value) {
        try {
          const parsed = JSON.parse(delMemRow.value)
          if (Array.isArray(parsed)) deletedMemberCodes = parsed
        } catch {}
      }
      if (memRow?.value) {
        try {
          const parsed = JSON.parse(memRow.value)
          if (Array.isArray(parsed) && parsed.length > 0) {
            const existingCodes = new Set(parsed.map((m: any) => m?.member_code))
            const missingInitial = INITIAL_MEMBERS.filter(
              (m) => !existingCodes.has(m.member_code) && !deletedMemberCodes.includes(m.member_code)
            )
            membersList = [...parsed, ...missingInitial]
          }
        } catch {}
      }

      const reconciled = reconcileAccountsAndTombstones({
        rawAccounts,
        defaultAccounts: INITIAL_ISSUED_ACCOUNTS,
        rawDeletedAccountIds: deletedAccountIds,
        rawDeletedMemberCodes: deletedMemberCodes,
      })
      issuedList = reconciled.accounts
      deletedAccountIds = reconciled.deletedAccountIds
    }

    const outcome = evaluateCredentialLogin({
      accountInput,
      passwordInput,
      issuedAccountsList: issuedList,
      membersList,
      deletedAccountIds,
      deletedMemberCodes,
    })

    if (!outcome.success || !outcome.user) {
      return NextResponse.json(
        {
          success: false,
          message: outcome.message,
        },
        { status: 401, headers: NO_STORE_HEADERS }
      )
    }

    if (
      supabase &&
      outcome.healedDeletedAccountIds &&
      outcome.healedDeletedAccountIds.length !== deletedAccountIds.length
    ) {
      await supabase.from('settings').upsert(
        {
          key: 'issac_deleted_account_ids',
          value: JSON.stringify(outcome.healedDeletedAccountIds),
          description: 'Cloud synchronized deleted account IDs for iSSAC Web',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'key' }
      )
    }

    return NextResponse.json(
      {
        success: true,
        user: outcome.user,
        message: outcome.message,
        ...(outcome.healedDeletedAccountIds
          ? { healedDeletedAccountIds: outcome.healedDeletedAccountIds }
          : {}),
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch {
    return NextResponse.json(
      {
        success: false,
        message: 'Lỗi xử lý xác thực tài khoản trên máy chủ.',
      },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
