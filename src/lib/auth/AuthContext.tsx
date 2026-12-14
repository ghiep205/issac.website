'use client'

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react'
import {
  subscribeClubRealtime,
  setSyncActorHeaders,
  getSyncActorHeaders,
  emitRealtimeSyncSignal,
  fetchSharedCloudSyncSnapshot,
  getRealtimeClientId,
  invalidateSharedCloudSyncCache,
  isRealtimeChannelHealthy,
} from '@/lib/supabase/realtimeBus'
import {
  isUserBCN,
  isUserCoreBanNhanSu,
  isUserCoreTruyenThong,
  canUserApproveFinanceCampaign,
  canUserCreateFinanceCampaign,
  canUserViewMediaPlans,
  canUserSubmitMediaPlan,
  canUserApproveMediaPlan,
  canUserManageAccounts,
  canUserScoreMember,
  canUserViewFinance,
  getAllowedScoringMembers,
  isUserCoreTeam,
  canUserAddOrProposeScore,
} from './permissions'
import type { RosterMember } from '@/lib/clubData'
import { INITIAL_MEMBERS } from '@/lib/clubData'
import type { DepartmentSlug } from '@/types/database'
import {
  healDeletedAccountIds,
  isAccountDeletedBySet,
  isThangEntity,
  normalizeAccountIdentity,
  sanitizeAccountsForViewer,
} from './accountSync'
import {
  PRESET_USERS,
  DEFAULT_DELETED_ACCOUNT_IDS,
  getRoleForMember,
  resolveAllAssociatedIdentities,
  resolveAuthUserSession,
  isRecordEntityDeleted,
  evaluateCredentialLogin,
  type AuthUser,
} from './credentialAuth'

export {
  PRESET_USERS,
  DEFAULT_DELETED_ACCOUNT_IDS,
  getRoleForMember,
  resolveAllAssociatedIdentities,
  resolveAuthUserSession,
  isRecordEntityDeleted,
  evaluateCredentialLogin,
  type AuthUser,
} from './credentialAuth'

export type { IssuedAccount } from './accountData'
export { INITIAL_ISSUED_ACCOUNTS } from './accountData'
import { INITIAL_ISSUED_ACCOUNTS, type IssuedAccount } from './accountData'

export interface AccountMutationResult {
  success: boolean
  message: string
  account?: IssuedAccount
  cloudSynced?: boolean
  syncPromise?: Promise<boolean>
}

export interface AuthContextType {
  currentUser: AuthUser | null
  isAuthChecked: boolean
  isAuthenticated: boolean
  switchUser: (userId: string) => void
  login: (account: string, password?: string) => { success: boolean; user?: AuthUser; message?: string }
  loginWithSync: (account: string, password?: string) => Promise<{ success: boolean; user?: AuthUser; message?: string }>
  logout: () => void
  issuedAccounts: IssuedAccount[]
  createIssuedAccount: (accountData: Omit<IssuedAccount, 'id' | 'createdAt'>) => AccountMutationResult
  updateIssuedAccount: (id: string, updates: Partial<IssuedAccount>) => AccountMutationResult
  deleteIssuedAccount: (id: string) => AccountMutationResult
  refreshCloudAccounts: () => Promise<void>
  cloudSyncError: string | null
  isBCN: boolean
  isHR: boolean
  isDeptHead: boolean
  isMember: boolean
  isCoreTeam: boolean
  isCoreBanNhanSu: boolean
  isCoreTruyenThong: boolean
  canManageAccounts: boolean
  canAddOrProposeScore: boolean
  canViewFinance: boolean
  canCreateFinanceCampaign: boolean
  canApproveFinanceCampaign: boolean
  canViewMediaPlans: boolean
  canSubmitMediaPlan: boolean
  canApproveMediaPlan: boolean
  canScoreMember: (targetMember: { department_code?: string; department_slug?: string; full_name?: string } | null) => { allowed: boolean; reason?: string }
  getAllowedMembers: (members: RosterMember[]) => RosterMember[]
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

const DEPT_SLUG_BY_CODE: Record<string, DepartmentSlug> = {
  B01: 'truyen-thong',
  B02: 'tu-van',
  B03: 'nhan-su',
  B04: 'bcn',
}

const UNSYNCED_ACCOUNTS_KEY = 'issac_unsynced_accounts_v1'

interface UnsyncedAccountRecord {
  account: IssuedAccount
  savedAt: number
}

function loadUnsyncedAccountRecords(): Map<string, UnsyncedAccountRecord> {
  const map = new Map<string, UnsyncedAccountRecord>()
  if (typeof window === 'undefined') return map
  try {
    const raw = localStorage.getItem(UNSYNCED_ACCOUNTS_KEY)
    if (!raw) return map
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (entry?.account?.id) {
          map.set(entry.account.id, entry)
        }
      }
    }
  } catch {}
  return map
}

function persistUnsyncedAccountRecords(map: Map<string, UnsyncedAccountRecord>) {
  if (typeof window === 'undefined') return
  try {
    const entries = Array.from(map.values())
    if (entries.length === 0) {
      localStorage.removeItem(UNSYNCED_ACCOUNTS_KEY)
    } else {
      localStorage.setItem(UNSYNCED_ACCOUNTS_KEY, JSON.stringify(entries))
    }
  } catch {}
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null)
  const [isAuthChecked, setIsAuthChecked] = useState(false)
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null)
  const [issuedAccounts, setIssuedAccounts] = useState<IssuedAccount[]>(() => {
    return INITIAL_ISSUED_ACCOUNTS.filter((a) => !DEFAULT_DELETED_ACCOUNT_IDS.includes(a.id))
  })
  const issuedAccountsRef = useRef<IssuedAccount[]>(issuedAccounts)
  useEffect(() => {
    issuedAccountsRef.current = issuedAccounts
  }, [issuedAccounts])
  const [cloudMembers, setCloudMembers] = useState<RosterMember[]>(INITIAL_MEMBERS)
  const cloudMembersRef = useRef<RosterMember[]>(INITIAL_MEMBERS)
  const deletedAccountIdsRef = useRef<Set<string>>(new Set(DEFAULT_DELETED_ACCOUNT_IDS))
  const deletedMemberCodesRef = useRef<Set<string>>(new Set())
  const unsyncedLocalAccountsRef = useRef<Map<string, UnsyncedAccountRecord>>(new Map())
  const pendingAccountSyncRef = useRef<Promise<boolean> | null>(null)
  const lastLocalAccountMutationAtRef = useRef<number>(0)
  const lastUnsyncedRetryAtRef = useRef<number>(0)

  const notifySessionChanged = useCallback((nextUser: AuthUser | null) => {
    setSyncActorHeaders(nextUser)
    if (typeof window === 'undefined') return
    try {
      window.dispatchEvent(
        new CustomEvent('issac_user_switched', {
          detail: { userId: nextUser?.id || null, memberCode: nextUser?.memberCode || null },
        })
      )
    } catch {}
  }, [])

  const commitIssuedAccounts = useCallback((nextList: IssuedAccount[]) => {
    issuedAccountsRef.current = nextList
    setIssuedAccounts(nextList)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_issued_accounts', JSON.stringify(nextList))
      } catch (e) {
        console.error(e)
      }
    }
  }, [])

  // Kiểm tra một chuỗi bất kỳ có nằm trong danh sách đã bị xóa không
  const isIdentityDeleted = useCallback((val?: string | null): boolean => {
    if (!val) return false
    const clean = val.trim().toLowerCase()
    if (deletedMemberCodesRef.current.has(val.trim()) || deletedMemberCodesRef.current.has(clean)) {
      return true
    }
    const delSet = deletedAccountIdsRef.current
    for (const d of delSet) {
      if (!d) continue
      const cleanD = d.trim().toLowerCase()
      if (clean === cleanD) return true
    }
    return false
  }, [])

  // Kiểm tra một thực thể (User / Member / Account / Preset) có bị xóa không
  const isEntityDeleted = useCallback(
    (entity: any): boolean => {
      return isRecordEntityDeleted(entity, deletedAccountIdsRef.current, deletedMemberCodesRef.current)
    },
    []
  )

  // Helper gửi danh sách tài khoản lên Supabase Cloud API để Máy tính và Điện thoại cùng đồng bộ
  const syncAccountsToCloud = useCallback(
    (payload: {
      account?: IssuedAccount
      accounts?: IssuedAccount[]
      deletedAccountIds?: string[]
      deletedMemberCodes?: string[]
      unblockAccountIdentities?: string[]
      action?: string
      accountId?: string
      studentId?: string
      email?: string
      fullName?: string
    }): Promise<boolean> => {
      if (typeof window === 'undefined') return Promise.resolve(false)

      const bodyStr = JSON.stringify(payload)
      const p = fetch('/api/db/sync', {
        method: 'POST',
        keepalive: bodyStr.length < 56000,
        headers: {
          'Content-Type': 'application/json',
          'x-issac-client-id': getRealtimeClientId(),
          ...getSyncActorHeaders(),
        },
        body: bodyStr,
      })
        .then(async (res) => {
          const data = await res.json().catch(() => null)
          if (!res.ok || !data || data.cloudSynced === false) {
            const errText =
              data?.cloudError ||
              data?.cloudNote ||
              data?.error ||
              `Đồng bộ Cloud thất bại (HTTP ${res.status})`
            setCloudSyncError(errText)
            return false
          }

          setCloudSyncError(null)
          invalidateSharedCloudSyncCache()
          if (Array.isArray(data.accounts)) {
            const cloudIds = new Set(data.accounts.map((a: any) => a?.id).filter(Boolean))
            if (
              (payload.action === 'create_account' || payload.action === 'update_account') &&
              payload.account?.id &&
              !cloudIds.has(payload.account.id)
            ) {
              setCloudSyncError('Cloud đã từ chối hoặc chưa lưu được tài khoản mới. Vui lòng thử đồng bộ lại.')
              return false
            }
            if (Array.isArray(data.deletedAccountIds)) {
              const healedAfterPost = healDeletedAccountIds({
                rawDeletedIds: data.deletedAccountIds,
                activeAccounts: data.accounts,
                deletedMemberCodes: deletedMemberCodesRef.current,
              })
              deletedAccountIdsRef.current = new Set(healedAfterPost)
              try {
                localStorage.setItem('issac_deleted_account_ids', JSON.stringify(healedAfterPost))
              } catch {}
            }
            let changedUnsynced = false
            for (const [unsyncedId] of Array.from(unsyncedLocalAccountsRef.current.entries())) {
              if (cloudIds.has(unsyncedId)) {
                unsyncedLocalAccountsRef.current.delete(unsyncedId)
                changedUnsynced = true
              }
            }
            if (changedUnsynced) {
              persistUnsyncedAccountRecords(unsyncedLocalAccountsRef.current)
            }
            if (payload.action === 'update_account' && payload.account?.id) {
              const serverAcc = data.accounts.find((a: any) => a?.id === payload.account?.id)
              const serverPwVer = Number(serverAcc?.passwordUpdatedAt || 0)
              if (serverPwVer > 0) {
                setCurrentUser((cur) => {
                  if (
                    cur &&
                    (cur.id === serverAcc.id ||
                      (!serverAcc.isFixed &&
                        serverAcc.studentId &&
                        serverAcc.studentId.toUpperCase() !== 'STAFF-001' &&
                        cur.memberCode &&
                        serverAcc.studentId.toLowerCase() === cur.memberCode.toLowerCase())) &&
                    Number(cur.passwordVersion || 0) < serverPwVer
                  ) {
                    const updatedCur: AuthUser = { ...cur, passwordVersion: serverPwVer }
                    setSyncActorHeaders(updatedCur)
                    try {
                      localStorage.setItem('issac_session_pw_ver', String(serverPwVer))
                    } catch {}
                    return updatedCur
                  }
                  return cur
                })
              }
            }
          }

          emitRealtimeSyncSignal('accounts_sync')
          return true
        })
        .catch((e) => {
          console.error('Cloud account sync notice:', e)
          setCloudSyncError('Không thể kết nối Cloud để lưu tài khoản. Hệ thống sẽ tự đồng bộ lại khi có mạng.')
          return false
        })
        .finally(() => {
          if (pendingAccountSyncRef.current === p) {
            pendingAccountSyncRef.current = null
          }
        })
      pendingAccountSyncRef.current = p
      return p
    },
    []
  )

  const hasHydratedCloudAccountsRef = useRef(false)
  const lastAccountBroadcastAtRef = useRef(0)

  // Tải và hợp nhất tài khoản đám mây (Chống mất tài khoản mới tạo và chống hồi sinh tài khoản đã xóa)
  const fetchCloudAccounts = useCallback(async (options?: { force?: boolean }): Promise<{
    accounts: IssuedAccount[]
    members: RosterMember[]
    deletedMemberCodes: string[]
  } | null> => {
    try {
      const collectUnblockIdentities = (accs: IssuedAccount[]) => {
        const set = new Set<string>()
        for (const a of accs) {
          if (a.id) set.add(a.id)
          if (a.email) set.add(a.email)
          if (a.studentId && a.studentId.toUpperCase() !== 'STAFF-001') set.add(a.studentId)
          if (a.fullName) set.add(a.fullName)
        }
        return Array.from(set)
      }

      if (pendingAccountSyncRef.current) {
        await pendingAccountSyncRef.current
      } else if (unsyncedLocalAccountsRef.current.size > 0) {
        const pendingEntries = Array.from(unsyncedLocalAccountsRef.current.values()).map((e) => e.account)
        if (pendingEntries.length > 0) {
          const primary = pendingEntries[0]
          await syncAccountsToCloud({
            action: 'create_account',
            account: primary,
            accounts: pendingEntries,
            unblockAccountIdentities: collectUnblockIdentities(pendingEntries),
          })
        }
      }

      const fetchStartedAt = Date.now()
      const shouldForce = Boolean(options?.force) || !hasHydratedCloudAccountsRef.current
      const syncRes = await fetchSharedCloudSyncSnapshot({
        force: shouldForce,
        includeActorHeaders: true,
      })
      if (!syncRes.ok || !syncRes.data) {
        return null
      }
      if (lastLocalAccountMutationAtRef.current > fetchStartedAt) {
        // Có thao tác tạo/sửa/xóa tài khoản mới hơn xảy ra trong lúc đang GET -> bỏ qua response cũ này
        return null
      }
      const data = syncRes.data
      if (data.unchanged) {
        hasHydratedCloudAccountsRef.current = true
        return {
          accounts: issuedAccountsRef.current,
          members: cloudMembersRef.current,
          deletedMemberCodes: Array.from(deletedMemberCodesRef.current),
        }
      }
      hasHydratedCloudAccountsRef.current = true

      if (Array.isArray(data.deletedMemberCodes)) {
        const nextDelMembers = new Set<string>()
        for (const code of data.deletedMemberCodes) {
          if (code) {
            nextDelMembers.add(String(code))
            nextDelMembers.add(String(code).toLowerCase().trim())
          }
        }
        deletedMemberCodesRef.current = nextDelMembers
      }

      if (data.members && Array.isArray(data.members) && data.members.length > 0) {
        const prevMembers = cloudMembersRef.current
        const nextMembers = data.members as RosterMember[]
        let membersChanged = prevMembers.length !== nextMembers.length
        if (!membersChanged) {
          for (let i = 0; i < nextMembers.length; i++) {
            const p = prevMembers[i]
            const n = nextMembers[i]
            if (
              p.member_code !== n.member_code ||
              p.current_score !== n.current_score ||
              p.updated_at !== n.updated_at ||
              p.department_code !== n.department_code ||
              p.is_core !== n.is_core ||
              p.position !== n.position
            ) {
              membersChanged = true
              break
            }
          }
        }
        if (membersChanged) {
          cloudMembersRef.current = nextMembers
          setCloudMembers(nextMembers)
        }
      }

      // Thu thập identity của các tài khoản ĐANG HOẠT ĐỘNG trên Cloud
      const activeCloudKeys = new Set<string>()
      const cloudAccountsArr: IssuedAccount[] = Array.isArray(data.accounts) ? data.accounts : []
      for (const ca of cloudAccountsArr) {
        if (ca?.id) activeCloudKeys.add(String(ca.id).toLowerCase().trim())
        if (ca?.email) activeCloudKeys.add(String(ca.email).toLowerCase().trim())
        if (ca?.studentId && String(ca.studentId).toUpperCase() !== 'STAFF-001') {
          activeCloudKeys.add(String(ca.studentId).toLowerCase().trim())
        }
      }

      const unsyncedKeys = new Set<string>()
      for (const { account } of unsyncedLocalAccountsRef.current.values()) {
        if (account.id) unsyncedKeys.add(account.id.toLowerCase().trim())
        if (account.email) unsyncedKeys.add(account.email.toLowerCase().trim())
        if (account.studentId && account.studentId.toUpperCase() !== 'STAFF-001') {
          unsyncedKeys.add(account.studentId.toLowerCase().trim())
        }
      }

      // 1. Đồng bộ tombstones hai chiều từ Cloud:
      //    - Gỡ các định danh đã được Cloud cấp lại tài khoản mới
      //    - Nạp thêm các tài khoản bị xóa trên thiết bị khác
      const skipTombstoneOverwrite = Date.now() - lastLocalAccountMutationAtRef.current < 4000
      const defaultThangSet = new Set(DEFAULT_DELETED_ACCOUNT_IDS.map((s) => s.toLowerCase().trim()))
      const cloudDeletedArr: string[] = Array.isArray(data.deletedAccountIds) ? data.deletedAccountIds : []
      const cloudDeletedLower = new Set(cloudDeletedArr.map((s) => String(s || '').toLowerCase().trim()).filter(Boolean))
      const hasActiveOrPendingThang =
        cloudAccountsArr.some((ca) => ca?.id && isThangEntity(ca) && !isAccountDeletedBySet(ca, cloudDeletedLower)) ||
        Array.from(unsyncedLocalAccountsRef.current.values()).some((e) => e?.account?.id && isThangEntity(e.account))

      // Nếu thiết bị khác vừa gỡ chặn hoặc tồn tại tài khoản đang hoạt động trên Cloud/local -> gỡ khỏi deletedAccountIdsRef local
      if (!skipTombstoneOverwrite) {
        for (const existingDel of Array.from(deletedAccountIdsRef.current)) {
          const cleanDel = existingDel.toLowerCase().trim()
          if (cleanDel === 'acc-thang' || cleanDel === 'user-dept-head') continue
          if (activeCloudKeys.has(cleanDel) || unsyncedKeys.has(cleanDel) || (hasActiveOrPendingThang && defaultThangSet.has(cleanDel))) {
            deletedAccountIdsRef.current.delete(existingDel)
          }
        }
      }

      if (!skipTombstoneOverwrite && cloudDeletedArr.length > 0) {
        for (const rawId of cloudDeletedArr) {
          if (!rawId) continue
          const cleanRaw = rawId.toLowerCase().trim()
          if (activeCloudKeys.has(cleanRaw) || unsyncedKeys.has(cleanRaw)) {
            continue
          }
          if (hasActiveOrPendingThang && defaultThangSet.has(cleanRaw) && cleanRaw !== 'acc-thang' && cleanRaw !== 'user-dept-head') {
            continue
          }
          deletedAccountIdsRef.current.add(rawId)
          deletedAccountIdsRef.current.add(cleanRaw)
          if (!hasActiveOrPendingThang && defaultThangSet.has(cleanRaw)) {
            const aliases = resolveAllAssociatedIdentities(rawId, issuedAccountsRef.current)
            for (const a of aliases) {
              deletedAccountIdsRef.current.add(a)
              deletedAccountIdsRef.current.add(a.toLowerCase())
            }
          }
        }
      }

      // 2. Hợp nhất danh sách tài khoản (bảo toàn unsynced local accounts đến khi Cloud xác nhận)
      let nextCleanAccounts = issuedAccountsRef.current
      if (Array.isArray(data.accounts)) {
        const mergedMap = new Map<string, IssuedAccount>()
        const cloudIds = new Set<string>()
        const cloudById = new Map<string, IssuedAccount>()
        for (const ca of cloudAccountsArr) {
          if (ca?.id && !isAccountDeletedBySet(ca, deletedAccountIdsRef.current)) {
            cloudIds.add(ca.id)
            cloudById.set(ca.id, ca)
          }
        }

        // Đặt các thay đổi local chưa xác nhận (hoặc mới hơn Cloud) lên đầu
        const remainingUnsynced: IssuedAccount[] = []
        let unsyncedChanged = false
        for (const [id, entry] of Array.from(unsyncedLocalAccountsRef.current.entries())) {
          if (isAccountDeletedBySet(entry.account, deletedAccountIdsRef.current)) {
            unsyncedLocalAccountsRef.current.delete(id)
            unsyncedChanged = true
            continue
          }
          const cloudMatch = cloudById.get(id)
          const cloudUpdated = Number(cloudMatch?.updatedAt || 0)
          const localUpdated = Number(entry.account.updatedAt || entry.savedAt || 0)
          if (cloudMatch && cloudUpdated >= localUpdated) {
            // Cloud đã nhận phiên bản mới nhất
            unsyncedLocalAccountsRef.current.delete(id)
            unsyncedChanged = true
          } else {
            mergedMap.set(id, entry.account)
            remainingUnsynced.push(entry.account)
          }
        }
        if (unsyncedChanged) {
          persistUnsyncedAccountRecords(unsyncedLocalAccountsRef.current)
        }

        // Nạp danh sách từ Cloud
        for (const cloudAcc of cloudAccountsArr) {
          if (cloudAcc?.id && !isAccountDeletedBySet(cloudAcc, deletedAccountIdsRef.current) && !mergedMap.has(cloudAcc.id)) {
            mergedMap.set(cloudAcc.id, cloudAcc)
          }
        }

        nextCleanAccounts = Array.from(mergedMap.values()).filter(
          (a) => !isAccountDeletedBySet(a, deletedAccountIdsRef.current)
        )

        // Tự động giải độc các định danh của những tài khoản ĐANG HOẠT ĐỘNG và Thuỷ Nguyên (24310069)
        const healedDeleted = healDeletedAccountIds({
          rawDeletedIds: deletedAccountIdsRef.current,
          activeAccounts: nextCleanAccounts,
          deletedMemberCodes: deletedMemberCodesRef.current,
        })
        deletedAccountIdsRef.current = new Set(healedDeleted)
        try {
          localStorage.setItem('issac_deleted_account_ids', JSON.stringify(healedDeleted))
        } catch {}

        // Cập nhật Ref & localStorage đồng bộ NGAY LẬP TỨC (không đặt bên trong setState updater của React 19)
        const accountsChanged = JSON.stringify(nextCleanAccounts) !== JSON.stringify(issuedAccountsRef.current)
        issuedAccountsRef.current = nextCleanAccounts
        if (accountsChanged) {
          try {
            localStorage.setItem('issac_issued_accounts', JSON.stringify(nextCleanAccounts))
          } catch {}
          setIssuedAccounts(nextCleanAccounts)
        }

        // Nếu còn tài khoản local chưa lên được Cloud (do lỗi mạng / cold-start), tự đẩy lại mỗi 10s
        if (
          remainingUnsynced.length > 0 &&
          !pendingAccountSyncRef.current &&
          Date.now() - lastUnsyncedRetryAtRef.current > 10000
        ) {
          lastUnsyncedRetryAtRef.current = Date.now()
          const target = remainingUnsynced[0]
          syncAccountsToCloud({
            action: 'create_account',
            account: target,
            accounts: remainingUnsynced,
            unblockAccountIdentities: collectUnblockIdentities(remainingUnsynced),
          })
        }
      } else {
        const clean = issuedAccountsRef.current.filter(
          (a) => !isAccountDeletedBySet(a, deletedAccountIdsRef.current)
        )
        const healedDeleted = healDeletedAccountIds({
          rawDeletedIds: deletedAccountIdsRef.current,
          activeAccounts: clean,
          deletedMemberCodes: deletedMemberCodesRef.current,
        })
        deletedAccountIdsRef.current = new Set(healedDeleted)
        try {
          localStorage.setItem('issac_deleted_account_ids', JSON.stringify(healedDeleted))
        } catch {}

        const changed = clean.length !== issuedAccountsRef.current.length
        issuedAccountsRef.current = clean
        nextCleanAccounts = clean
        if (changed) {
          try {
            localStorage.setItem('issac_issued_accounts', JSON.stringify(clean))
          } catch {}
          setIssuedAccounts(clean)
        }
      }

      // 3. FORCE LOGOUT & LIVE ROLE SYNC REAL-TIME TRÊN TẤT CẢ THIẾT BỊ:
      const latestMembers: RosterMember[] = Array.isArray(data.members) && data.members.length > 0
        ? data.members
        : cloudMembersRef.current

      setCurrentUser((current) => {
        if (current) {
          const matchedActiveIssued = nextCleanAccounts.find(
            (a) =>
              a.id === current.id ||
              (a.studentId &&
                a.studentId.toUpperCase() !== 'STAFF-001' &&
                current.memberCode &&
                a.studentId.toLowerCase() === current.memberCode.toLowerCase()) ||
              (current.id === 'user-bcn' && a.id === 'acc-bcn')
          )
          const currentMemLower = current.memberCode ? current.memberCode.toLowerCase().trim() : ''
          const isDeletedMember = Boolean(
            !matchedActiveIssued?.isFixed &&
              current.memberCode &&
              currentMemLower !== 'staff-001' &&
              (deletedMemberCodesRef.current.has(current.memberCode) ||
                deletedMemberCodesRef.current.has(currentMemLower))
          )
          const isRevokedLegacyThang =
            (current.id === 'acc-thang' || isThangEntity(current)) && !matchedActiveIssued
          const shouldForceLogout =
            isRevokedLegacyThang ||
            isDeletedMember ||
            (!matchedActiveIssued && isEntityDeleted(current))

          const forceKickSession = (reason: 'deleted' | 'suspended' | 'password_changed', eventName: string) => {
            setSyncActorHeaders(null)
            try {
              localStorage.removeItem('issac_active_user')
              localStorage.removeItem('issac_session_pw_ver')
              const sanitizedLocal = sanitizeAccountsForViewer(nextCleanAccounts, false)
              localStorage.setItem('issac_issued_accounts', JSON.stringify(sanitizedLocal))
            } catch {}
            invalidateSharedCloudSyncCache(null)
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent(eventName, { detail: { user: current } }))
              if (window.location.pathname !== '/login') {
                window.location.href = `/login?reason=${reason}`
              }
            }
            return null
          }

          if (shouldForceLogout) {
            return forceKickSession('deleted', 'issac_account_deleted')
          }

          const matchedIssued = matchedActiveIssued
          if (matchedIssued?.status === 'suspended') {
            return forceKickSession('suspended', 'issac_account_suspended')
          }

          const cloudPwVer = Number(matchedIssued?.passwordUpdatedAt || 0)
          const currentPwVer = Number(current.passwordVersion || 0)
          if (matchedIssued && cloudPwVer > 0 && currentPwVer < cloudPwVer) {
            return forceKickSession('password_changed', 'issac_password_changed')
          }

          const matchedMember = latestMembers.find(
            (m) =>
              (!matchedIssued?.isFixed &&
                current.memberCode &&
                current.memberCode.toUpperCase() !== 'STAFF-001' &&
                m.member_code === current.memberCode) ||
              (matchedIssued?.studentId &&
                matchedIssued.studentId.toUpperCase() !== 'STAFF-001' &&
                (m.student_id === matchedIssued.studentId || m.member_code === matchedIssued.studentId))
          )

          if (matchedIssued && (!matchedMember || !matchedIssued.isFixed)) {
            const refreshed = resolveAuthUserSession({ issued: matchedIssued, member: matchedMember })
            if (
              refreshed.id !== current.id ||
              refreshed.role !== current.role ||
              refreshed.roleTitle !== current.roleTitle ||
              refreshed.departmentCode !== current.departmentCode ||
              refreshed.departmentName !== current.departmentName ||
              refreshed.name !== current.name ||
              refreshed.isCore !== current.isCore ||
              refreshed.memberCode !== current.memberCode ||
              refreshed.avatarUrl !== current.avatarUrl ||
              refreshed.passwordVersion !== current.passwordVersion
            ) {
              setSyncActorHeaders(refreshed)
              try {
                localStorage.setItem('issac_active_user', refreshed.id)
                if (refreshed.passwordVersion) {
                  localStorage.setItem('issac_session_pw_ver', String(refreshed.passwordVersion))
                }
              } catch {}
              return refreshed
            }
          } else if (matchedIssued && matchedIssued.passwordUpdatedAt && matchedIssued.passwordUpdatedAt !== current.passwordVersion) {
            const refreshed = { ...current, passwordVersion: Number(matchedIssued.passwordUpdatedAt) }
            setSyncActorHeaders(refreshed)
            try {
              localStorage.setItem('issac_session_pw_ver', String(matchedIssued.passwordUpdatedAt))
            } catch {}
            return refreshed
          } else if (!matchedIssued && matchedMember) {
            const refreshed = resolveAuthUserSession({ member: matchedMember })
            if (
              refreshed.id !== current.id ||
              refreshed.role !== current.role ||
              refreshed.roleTitle !== current.roleTitle ||
              refreshed.departmentCode !== current.departmentCode ||
              refreshed.departmentName !== current.departmentName ||
              refreshed.name !== current.name ||
              refreshed.isCore !== current.isCore ||
              refreshed.avatarUrl !== current.avatarUrl
            ) {
              setSyncActorHeaders(refreshed)
              return refreshed
            }
          }
        }

        if (!current && typeof window !== 'undefined') {
          const saved = localStorage.getItem('issac_active_user')
          const savedPwVer = Number(localStorage.getItem('issac_session_pw_ver') || 0)
          if (saved) {
            const cleanSaved = saved.trim().toLowerCase()
            const presetMatch = PRESET_USERS.find((u) => u.id === saved && !isEntityDeleted(u))
            const matchedPresetIssued = presetMatch
              ? nextCleanAccounts.find(
                  (a) =>
                    !isAccountDeletedBySet(a, deletedAccountIdsRef.current) &&
                    ((presetMatch.memberCode &&
                      presetMatch.memberCode.toUpperCase() !== 'STAFF-001' &&
                      a.studentId?.toLowerCase() === presetMatch.memberCode.toLowerCase()) ||
                      (presetMatch.id === 'user-bcn' && a.id === 'acc-bcn'))
                )
              : undefined
            if (presetMatch) {
              const presetPwVer = Number(matchedPresetIssued?.passwordUpdatedAt || 0)
              if (matchedPresetIssued?.status === 'suspended' || (presetPwVer > 0 && savedPwVer < presetPwVer)) {
                try {
                  localStorage.removeItem('issac_active_user')
                  localStorage.removeItem('issac_session_pw_ver')
                } catch {}
                return null
              }
              const resolved = matchedPresetIssued
                ? resolveAuthUserSession({ issued: matchedPresetIssued, preset: presetMatch })
                : presetMatch
              setSyncActorHeaders(resolved)
              return resolved
            }
            const foundCloudIssued = nextCleanAccounts.find(
              (a) =>
                (a.id === saved ||
                  (a.studentId && a.studentId.toUpperCase() !== 'STAFF-001' && a.studentId.toLowerCase() === cleanSaved) ||
                  a.email.toLowerCase() === cleanSaved) &&
                !isAccountDeletedBySet(a, deletedAccountIdsRef.current)
            )
            const foundIssuedPwVer = Number(foundCloudIssued?.passwordUpdatedAt || 0)
            if (foundCloudIssued?.status === 'suspended' || (foundIssuedPwVer > 0 && savedPwVer < foundIssuedPwVer)) {
              try {
                localStorage.removeItem('issac_active_user')
                localStorage.removeItem('issac_session_pw_ver')
              } catch {}
              return null
            }
            const foundCloudMem = latestMembers.find(
              (m) =>
                ((m.member_code === saved || m.student_id === saved) &&
                  (Boolean(foundCloudIssued) || !isEntityDeleted(m))) ||
                (foundCloudIssued?.studentId &&
                  foundCloudIssued.studentId.toUpperCase() !== 'STAFF-001' &&
                  (m.student_id === foundCloudIssued.studentId || m.member_code === foundCloudIssued.studentId))
            )
            if (foundCloudIssued || foundCloudMem) {
              const resolved = resolveAuthUserSession({ issued: foundCloudIssued, member: foundCloudMem })
              setSyncActorHeaders(resolved)
              return resolved
            }
          }
        }
        return current
      })
      return {
        accounts: nextCleanAccounts,
        members: latestMembers,
        deletedMemberCodes: Array.from(deletedMemberCodesRef.current),
      }
    } catch {
      // Offline fallback
      return null
    }
  }, [isEntityDeleted, syncAccountsToCloud])

  // Load saved accounts & active user from localStorage
  useEffect(() => {
    unsyncedLocalAccountsRef.current = loadUnsyncedAccountRecords()

    // Chỉ nạp tombstones thành viên (tách biệt với tài khoản)
    try {
      const savedDelMem = localStorage.getItem('issac_deleted_member_codes_v2')
      if (savedDelMem) {
        const parsed = JSON.parse(savedDelMem)
        if (Array.isArray(parsed)) {
          parsed.forEach((code: string) => {
            if (code) {
              deletedMemberCodesRef.current.add(String(code))
              deletedMemberCodesRef.current.add(String(code).toLowerCase().trim())
            }
          })
        }
      }
    } catch {}

    // Chỉ nạp tombstones tài khoản (tách biệt hoàn toàn với danh sách xóa thành viên)
    try {
      const savedDelAccs = localStorage.getItem('issac_deleted_account_ids')
      if (savedDelAccs) {
        const parsed = JSON.parse(savedDelAccs)
        if (Array.isArray(parsed)) {
          parsed.forEach((id: string) => {
            deletedAccountIdsRef.current.add(id)
            deletedAccountIdsRef.current.add(id.toLowerCase())
          })
        }
      }
    } catch {}

    let initialAccList: IssuedAccount[] = []
    try {
      const savedAccs = localStorage.getItem('issac_issued_accounts')
      const baseAccounts: IssuedAccount[] = savedAccs ? JSON.parse(savedAccs) : INITIAL_ISSUED_ACCOUNTS
      const accById = new Map<string, IssuedAccount>()
      for (const { account } of unsyncedLocalAccountsRef.current.values()) {
        if (account?.id) accById.set(account.id, account)
      }
      for (const a of baseAccounts) {
        if (a?.id && !accById.has(a.id)) accById.set(a.id, a)
      }
      const mergedLocal = Array.from(accById.values())

      const defaultThangSet = new Set(DEFAULT_DELETED_ACCOUNT_IDS.map((s) => s.toLowerCase().trim()))
      const hasActiveLocalThang = mergedLocal.some(
        (a) =>
          a?.id &&
          a.id !== 'acc-thang' &&
          a.id !== 'user-dept-head' &&
          isThangEntity(a) &&
          !deletedAccountIdsRef.current.has(a.id.toLowerCase())
      )
      const initialDelList = Array.from(deletedAccountIdsRef.current)
      if (!hasActiveLocalThang) {
        for (const d of initialDelList) {
          if (defaultThangSet.has(d.toLowerCase().trim())) {
            const aliases = resolveAllAssociatedIdentities(d)
            aliases.forEach((a) => {
              deletedAccountIdsRef.current.add(a)
              deletedAccountIdsRef.current.add(a.toLowerCase())
            })
          }
        }
      }

      initialAccList = mergedLocal.filter((a) => !isAccountDeletedBySet(a, deletedAccountIdsRef.current))
      const healedInitialDel = healDeletedAccountIds({
        rawDeletedIds: deletedAccountIdsRef.current,
        activeAccounts: initialAccList,
        deletedMemberCodes: deletedMemberCodesRef.current,
      })
      deletedAccountIdsRef.current = new Set(healedInitialDel)
      try {
        localStorage.setItem('issac_deleted_account_ids', JSON.stringify(healedInitialDel))
      } catch {}

      commitIssuedAccounts(initialAccList)
    } catch (err) {
      console.error(err)
    }

    let resolvedLocally = false
    let savedIdentifier: string | null = null
    let savedIdentifierWasDeleted = false
    let savedIdentifierPwStale = false
    try {
      savedIdentifier = localStorage.getItem('issac_active_user')
      const savedPwVer = Number(localStorage.getItem('issac_session_pw_ver') || 0)

      if (savedIdentifier) {
        const cleanSaved = savedIdentifier.trim().toLowerCase()

        // 1. Nạp danh sách thành viên local (để gắn thông tin thành viên nếu có)
        let localRoster: RosterMember[] = cloudMembersRef.current
        try {
          const savedMembersStr = localStorage.getItem('issac_members_clean_v1')
          if (savedMembersStr) {
            const parsedMembers = JSON.parse(savedMembersStr)
            if (Array.isArray(parsedMembers) && parsedMembers.length > 0) {
              const memberMap = new Map<string, RosterMember>()
              INITIAL_MEMBERS.forEach((m) => memberMap.set(m.member_code, m))
              parsedMembers.forEach((m: RosterMember) => {
                if (m?.member_code && !deletedMemberCodesRef.current.has(m.member_code)) {
                  memberMap.set(m.member_code, m)
                }
              })
              localRoster = Array.from(memberMap.values()).filter(
                (m) => !deletedMemberCodesRef.current.has(m.member_code)
              )
              cloudMembersRef.current = localRoster
              setCloudMembers(localRoster)
            }
          }
        } catch {}

        const accSource = initialAccList.length > 0 ? initialAccList : INITIAL_ISSUED_ACCOUNTS

        // 2. Check preset users
        const foundPreset = PRESET_USERS.find((u) => u.id === savedIdentifier && !isEntityDeleted(u))
        if (foundPreset) {
          const matchedPresetIssued = accSource.find(
            (a) =>
              !isAccountDeletedBySet(a, deletedAccountIdsRef.current) &&
              ((foundPreset.memberCode &&
                foundPreset.memberCode.toUpperCase() !== 'STAFF-001' &&
                a.studentId?.toLowerCase() === foundPreset.memberCode.toLowerCase()) ||
                (foundPreset.id === 'user-bcn' && a.id === 'acc-bcn'))
          )
          const presetPwVer = Number(matchedPresetIssued?.passwordUpdatedAt || 0)
          if (matchedPresetIssued?.status === 'suspended' || (presetPwVer > 0 && savedPwVer < presetPwVer)) {
            savedIdentifierPwStale = true
            setSyncActorHeaders(null)
            try {
              localStorage.removeItem('issac_active_user')
              localStorage.removeItem('issac_session_pw_ver')
            } catch {}
          } else {
            const resolvedPreset = matchedPresetIssued
              ? resolveAuthUserSession({ issued: matchedPresetIssued, preset: foundPreset })
              : foundPreset
            setSyncActorHeaders(resolvedPreset)
            setCurrentUser(resolvedPreset)
            setIsAuthChecked(true)
            resolvedLocally = true
          }
        } else {
          const foundIssued = accSource.find(
            (a) =>
              !isAccountDeletedBySet(a, deletedAccountIdsRef.current) &&
              (a.id === savedIdentifier ||
                a.email.toLowerCase() === cleanSaved ||
                (!a.isFixed && a.studentId && a.studentId.toLowerCase() === cleanSaved))
          )
          const foundPwVer = Number(foundIssued?.passwordUpdatedAt || 0)
          if (foundIssued?.status === 'suspended' || (foundPwVer > 0 && savedPwVer < foundPwVer)) {
            savedIdentifierPwStale = true
            setSyncActorHeaders(null)
            try {
              localStorage.removeItem('issac_active_user')
              localStorage.removeItem('issac_session_pw_ver')
            } catch {}
          } else {
            const foundMember = localRoster.find(
              (m) =>
                !deletedMemberCodesRef.current.has(m.member_code) &&
                (!foundIssued?.isFixed) &&
                (m.member_code === savedIdentifier ||
                  m.student_id === savedIdentifier ||
                  (foundIssued?.studentId &&
                    foundIssued.studentId.toUpperCase() !== 'STAFF-001' &&
                    (m.student_id === foundIssued.studentId || m.member_code === foundIssued.studentId))) &&
                (Boolean(foundIssued) || !isEntityDeleted(m))
            )

            if (foundIssued || foundMember) {
              const resolved = resolveAuthUserSession({ issued: foundIssued, member: foundMember })
              setSyncActorHeaders(resolved)
              setCurrentUser(resolved)
              setIsAuthChecked(true)
              resolvedLocally = true
            } else if (isIdentityDeleted(savedIdentifier) && cleanSaved !== 'user-dept-head') {
              savedIdentifierWasDeleted = true
              setSyncActorHeaders(null)
              try {
                localStorage.removeItem('issac_active_user')
                localStorage.removeItem('issac_session_pw_ver')
              } catch {}
            }
          }
        }
      }
    } catch (e) {
      console.error(e)
    }

    if (!resolvedLocally) {
      if (savedIdentifier && !savedIdentifierWasDeleted && !savedIdentifierPwStale) {
        // Đợi tải Cloud trước khi chuyển hướng /login phòng trường hợp cache local trống nhưng Cloud vẫn có user
        fetchCloudAccounts().finally(() => {
          setIsAuthChecked(true)
        })
      } else {
        setSyncActorHeaders(null)
        setCurrentUser(null)
        setIsAuthChecked(true)
        fetchCloudAccounts()
      }
    } else {
      fetchCloudAccounts()
    }
  }, [commitIssuedAccounts, fetchCloudAccounts, isEntityDeleted, isIdentityDeleted])

  useEffect(() => {
    setSyncActorHeaders(currentUser)
  }, [currentUser])

  // Lắng nghe visibilitychange, storage, Supabase Realtime và chu kỳ polling để cập nhật tài khoản trên mọi thiết bị
  useEffect(() => {
    let backoffUntil = 0
    let lastPollAt = 0
    const pollAccounts = async (forceResume = false) => {
      if (!forceResume && typeof document !== 'undefined' && document.hidden) return
      if (!forceResume && isRealtimeChannelHealthy() && Date.now() - lastPollAt < 20000) {
        return
      }
      if (forceResume) {
        backoffUntil = 0
      } else if (Date.now() < backoffUntil) {
        return
      }
      lastPollAt = Date.now()
      try {
        const res = await fetchCloudAccounts({ force: forceResume })
        if (!res) {
          backoffUntil = Date.now() + 15000
        } else {
          backoffUntil = 0
        }
      } catch {
        backoffUntil = Date.now() + 15000
      }
    }

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void pollAccounts(true)
      }
    }
    const handleFocus = () => {
      void pollAccounts(true)
    }
    const handleOnline = () => {
      void pollAccounts(true)
    }
    const handlePageShow = () => {
      void pollAccounts(true)
    }
    const handleStorage = (e: StorageEvent) => {
      if (
        e.key === 'issac_issued_accounts' ||
        e.key === 'issac_active_user' ||
        e.key === 'issac_deleted_account_ids' ||
        e.key === 'issac_deleted_member_codes_v2'
      ) {
        try {
          if (e.key === 'issac_deleted_account_ids' && e.newValue) {
            const parsed = JSON.parse(e.newValue)
            if (Array.isArray(parsed)) {
              const healed = healDeletedAccountIds({
                rawDeletedIds: parsed,
                activeAccounts: issuedAccountsRef.current,
                deletedMemberCodes: deletedMemberCodesRef.current,
              })
              deletedAccountIdsRef.current = new Set(healed)
            }
          }
          if (e.key === 'issac_deleted_member_codes_v2' && e.newValue) {
            const parsed = JSON.parse(e.newValue)
            if (Array.isArray(parsed)) {
              const nextMem = new Set<string>()
              parsed.forEach((code: string) => {
                if (code) {
                  nextMem.add(String(code))
                  nextMem.add(String(code).toLowerCase().trim())
                }
              })
              deletedMemberCodesRef.current = nextMem
            }
          }
        } catch {}
        void pollAccounts(true)
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility)
    }
    let broadcastChannel: BroadcastChannel | null = null
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        broadcastChannel = new BroadcastChannel('issac_realtime_bus')
        broadcastChannel.onmessage = (event) => {
          if (event.data?.senderId && event.data.senderId === getRealtimeClientId()) {
            return
          }
          if (event.data?.type === 'SYNC_TRIGGER') {
            lastAccountBroadcastAtRef.current = Date.now()
            void pollAccounts(true)
          }
        }
      } catch {}
    }

    const unsubscribeRealtime = subscribeClubRealtime((info) => {
      if (info?.source === 'postgres' && Date.now() - lastLocalAccountMutationAtRef.current < 1800) {
        return
      }
      if (info?.source === 'broadcast') {
        lastAccountBroadcastAtRef.current = Date.now()
      }
      void pollAccounts(true)
    })

    const handleMemberUpdated = () => {
      void pollAccounts(true)
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleFocus)
      window.addEventListener('online', handleOnline)
      window.addEventListener('pageshow', handlePageShow)
      window.addEventListener('storage', handleStorage)
      window.addEventListener('issac_member_updated', handleMemberUpdated)
    }
    // Poll mỗi 10 giây khi tab đang active
    const timer = setInterval(() => void pollAccounts(false), 10000)

    return () => {
      unsubscribeRealtime()
      if (broadcastChannel) {
        try {
          broadcastChannel.close()
        } catch {}
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleFocus)
        window.removeEventListener('online', handleOnline)
        window.removeEventListener('pageshow', handlePageShow)
        window.removeEventListener('storage', handleStorage)
        window.removeEventListener('issac_member_updated', handleMemberUpdated)
      }
      clearInterval(timer)
    }
  }, [fetchCloudAccounts])

  const switchUser = (userId: string) => {
    const foundPreset = PRESET_USERS.find((u) => u.id === userId && !isEntityDeleted(u))
    if (foundPreset) {
      try {
        localStorage.setItem('issac_active_user', foundPreset.id)
        localStorage.removeItem('issac_session_pw_ver')
      } catch {}
      setSyncActorHeaders(foundPreset)
      invalidateSharedCloudSyncCache(null)
      setCurrentUser(foundPreset)
      notifySessionChanged(foundPreset)
      void fetchCloudAccounts({ force: true })
      return
    }

    if (isIdentityDeleted(userId)) return

    const activeRoster = cloudMembersRef.current.length > 0 ? cloudMembersRef.current : INITIAL_MEMBERS
    const foundMember = activeRoster.find(
      (m) => (m.member_code === userId || m.student_id === userId) && !isEntityDeleted(m)
    )
    if (foundMember) {
      const roleInfo = getRoleForMember(foundMember)
      const mappedUser: AuthUser = {
        id: foundMember.member_code,
        name: foundMember.full_name,
        role: roleInfo.role,
        roleTitle: roleInfo.roleTitle,
        departmentCode: foundMember.department_code,
        departmentName: foundMember.department_name,
        memberCode: foundMember.member_code,
        isCore: roleInfo.isCore,
        avatarBg: 'bg-blue-600',
        avatarUrl: foundMember.avatar_url,
      }
      try {
        localStorage.setItem('issac_active_user', mappedUser.id)
        localStorage.removeItem('issac_session_pw_ver')
      } catch {}
      setSyncActorHeaders(mappedUser)
      invalidateSharedCloudSyncCache(null)
      setCurrentUser(mappedUser)
      notifySessionChanged(mappedUser)
      void fetchCloudAccounts({ force: true })
    }
  }

  const createIssuedAccount = (data: Omit<IssuedAccount, 'id' | 'createdAt'>): AccountMutationResult => {
    // Chỉ Ban Chủ nhiệm mới có thể cấp tài khoản
    if (!canUserManageAccounts(currentUser)) {
      return { success: false, message: 'Chỉ Ban Chủ nhiệm mới có quyền cấp tài khoản cán bộ!' }
    }

    const cleanName = (data.fullName || '').trim()
    const cleanEmail = (data.email || '').trim().toLowerCase()
    const cleanStudentId = (data.studentId || '').trim()
    const cleanPassword = (data.passwordPlain || '').trim()

    if (!cleanName || !cleanEmail || !cleanPassword) {
      return { success: false, message: 'Vui lòng điền đầy đủ Họ tên, Email và Mật khẩu!' }
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return { success: false, message: 'Định dạng Email đăng nhập chưa hợp lệ (VD: 24070622@vnu.edu.vn).' }
    }

    const currentList = issuedAccountsRef.current.length > 0 ? issuedAccountsRef.current : issuedAccounts
    const dupEmailAcc = currentList.find((a) => a.email.trim().toLowerCase() === cleanEmail)
    if (dupEmailAcc) {
      return {
        success: false,
        message: `Email "${cleanEmail}" đã được cấp cho tài khoản "${dupEmailAcc.fullName}"! Vui lòng dùng nút Sửa thông tin hoặc nhập email khác.`,
      }
    }

    if (cleanStudentId && cleanStudentId.toUpperCase() !== 'STAFF-001') {
      const dupMssvAcc = currentList.find(
        (a) => a.studentId && a.studentId.trim().toLowerCase() === cleanStudentId.toLowerCase() && !a.isFixed
      )
      if (dupMssvAcc) {
        return {
          success: false,
          message: `Mã sinh viên "${cleanStudentId}" đã có tài khoản của "${dupMssvAcc.fullName}" (${dupMssvAcc.email}). Vui lòng sửa tài khoản hiện có thay vì tạo trùng!`,
        }
      }
    }

    const nowTs = Date.now()
    const newAcc: IssuedAccount = {
      ...data,
      departmentSlug: data.departmentSlug || DEPT_SLUG_BY_CODE[data.departmentCode] || 'truyen-thong',
      fullName: cleanName,
      email: cleanEmail,
      studentId: cleanStudentId || undefined,
      passwordPlain: cleanPassword,
      roleTitle: (data.roleTitle || 'Thành viên CLB iSSAC').trim(),
      status: data.status || 'active',
      id: `acc-${nowTs}-${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
      updatedAt: nowTs,
    }

    // Gỡ ID/email/MSSV/họ tên của tài khoản mới tạo khỏi blacklist nếu người này từng bị xóa tài khoản trước đó
    const unblockIdentities: string[] = [newAcc.id, cleanEmail]
    if (cleanStudentId && cleanStudentId.toUpperCase() !== 'STAFF-001') unblockIdentities.push(cleanStudentId)
    if (cleanName) unblockIdentities.push(cleanName)
    const unblockLower = new Set(unblockIdentities.map((v) => v.toLowerCase().trim()))

    for (const delItem of Array.from(deletedAccountIdsRef.current)) {
      if (unblockLower.has(delItem.toLowerCase().trim())) {
        deletedAccountIdsRef.current.delete(delItem)
      }
    }
    const updatedDelArr = Array.from(deletedAccountIdsRef.current)
    lastLocalAccountMutationAtRef.current = nowTs
    try {
      localStorage.setItem('issac_deleted_account_ids', JSON.stringify(updatedDelArr))
    } catch {}

    // Ghi nhận vào hàng đợi local chưa đồng bộ để chống mất sau 2.5s hoặc khi F5
    unsyncedLocalAccountsRef.current.set(newAcc.id, { account: newAcc, savedAt: nowTs })
    persistUnsyncedAccountRecords(unsyncedLocalAccountsRef.current)

    const updated = [newAcc, ...currentList.filter((a) => a.id !== newAcc.id)]
    commitIssuedAccounts(updated)

    const syncPromise = syncAccountsToCloud({
      action: 'create_account',
      account: newAcc,
      accounts: updated,
      unblockAccountIdentities: unblockIdentities,
    })

    return {
      success: true,
      message: `Cấp tài khoản thành công cho "${cleanName}"!`,
      account: newAcc,
      syncPromise,
    }
  }

  const updateIssuedAccount = (id: string, updates: Partial<IssuedAccount>): AccountMutationResult => {
    // Chỉ Ban Chủ nhiệm mới có thể sửa tài khoản
    if (!canUserManageAccounts(currentUser)) {
      return { success: false, message: 'Chỉ Ban Chủ nhiệm mới có quyền chỉnh sửa tài khoản cán bộ!' }
    }

    const currentList = issuedAccountsRef.current.length > 0 ? issuedAccountsRef.current : issuedAccounts
    const existing = currentList.find((a) => a.id === id)
    if (!existing) {
      return { success: false, message: 'Không tìm thấy tài khoản cần cập nhật.' }
    }

    const nextName = updates.fullName !== undefined ? updates.fullName.trim() : existing.fullName
    const nextEmail = updates.email !== undefined ? updates.email.trim().toLowerCase() : existing.email.trim().toLowerCase()
    const nextStudentId =
      updates.studentId !== undefined ? updates.studentId.trim() || undefined : existing.studentId
    const nextPassword =
      updates.passwordPlain !== undefined ? updates.passwordPlain.trim() : existing.passwordPlain

    if (!nextName || !nextEmail || !nextPassword) {
      return { success: false, message: 'Họ tên, Email và Mật khẩu không được để trống!' }
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      return { success: false, message: 'Định dạng Email đăng nhập chưa hợp lệ.' }
    }

    const dupEmail = currentList.find((a) => a.id !== id && a.email.trim().toLowerCase() === nextEmail)
    if (dupEmail) {
      return {
        success: false,
        message: `Email "${nextEmail}" đã được sử dụng bởi tài khoản "${dupEmail.fullName}".`,
      }
    }

    if (nextStudentId && nextStudentId.toUpperCase() !== 'STAFF-001' && !existing.isFixed) {
      const dupStudent = currentList.find(
        (a) =>
          a.id !== id &&
          !a.isFixed &&
          a.studentId &&
          a.studentId.trim().toLowerCase() === nextStudentId.toLowerCase()
      )
      if (dupStudent) {
        return {
          success: false,
          message: `Mã sinh viên "${nextStudentId}" đã gắn với tài khoản "${dupStudent.fullName}".`,
        }
      }
    }

    const nowTs = Date.now()
    const nextDeptCode = updates.departmentCode || existing.departmentCode
    const passwordChanged = nextPassword !== String(existing.passwordPlain || '').trim()
    const nextPasswordUpdatedAt = passwordChanged ? nowTs : existing.passwordUpdatedAt
    const updatedTarget: IssuedAccount = {
      ...existing,
      ...updates,
      departmentCode: nextDeptCode,
      departmentSlug: updates.departmentSlug || DEPT_SLUG_BY_CODE[nextDeptCode] || existing.departmentSlug,
      fullName: nextName,
      email: nextEmail,
      studentId: nextStudentId,
      passwordPlain: nextPassword,
      ...(nextPasswordUpdatedAt ? { passwordUpdatedAt: nextPasswordUpdatedAt } : {}),
      roleTitle: (updates.roleTitle !== undefined ? updates.roleTitle : existing.roleTitle).trim(),
      updatedAt: nowTs,
    }

    const unblockIdentities = [updatedTarget.id, nextEmail, nextStudentId || '', nextName].filter(Boolean)
    const unblockLower = new Set(unblockIdentities.map((v) => v.toLowerCase().trim()))
    for (const delItem of Array.from(deletedAccountIdsRef.current)) {
      if (unblockLower.has(delItem.toLowerCase().trim())) {
        deletedAccountIdsRef.current.delete(delItem)
      }
    }
    try {
      localStorage.setItem('issac_deleted_account_ids', JSON.stringify(Array.from(deletedAccountIdsRef.current)))
    } catch {}

    lastLocalAccountMutationAtRef.current = nowTs
    unsyncedLocalAccountsRef.current.set(id, { account: updatedTarget, savedAt: nowTs })
    persistUnsyncedAccountRecords(unsyncedLocalAccountsRef.current)

    const updated = currentList.map((a) => (a.id === id ? updatedTarget : a))
    commitIssuedAccounts(updated)

    // Cập nhật ngay phiên hiện tại nếu đang sửa tài khoản đang đăng nhập
    if (
      currentUser &&
      (currentUser.id === id ||
        (!existing.isFixed && nextStudentId && currentUser.memberCode === nextStudentId) ||
        (currentUser.id === 'user-bcn' && id === 'acc-bcn'))
    ) {
      if (updatedTarget.status === 'suspended') {
        logout()
      } else {
        const refreshedSelf = resolveAuthUserSession({ issued: updatedTarget })
        try {
          if (refreshedSelf.passwordVersion) {
            localStorage.setItem('issac_session_pw_ver', String(refreshedSelf.passwordVersion))
          }
        } catch {}
        setSyncActorHeaders(refreshedSelf)
        setCurrentUser(refreshedSelf)
      }
    }

    const syncPromise = syncAccountsToCloud({
      action: 'update_account',
      account: updatedTarget,
      accounts: updated,
      unblockAccountIdentities: unblockIdentities,
    })

    return {
      success: true,
      message: 'Cập nhật tài khoản thành công!',
      account: updatedTarget,
      syncPromise,
    }
  }

  const deleteIssuedAccount = (id: string): AccountMutationResult => {
    // Chỉ Ban Chủ nhiệm mới có thể xóa tài khoản
    if (!canUserManageAccounts(currentUser)) {
      return { success: false, message: 'Chỉ Ban Chủ nhiệm mới có quyền xóa tài khoản cán bộ!' }
    }

    const currentList = issuedAccountsRef.current.length > 0 ? issuedAccountsRef.current : issuedAccounts
    const target =
      currentList.find((a) => a.id === id) || INITIAL_ISSUED_ACCOUNTS.find((a) => a.id === id)
    if (target?.isFixed) {
      return { success: false, message: 'Không thể xóa tài khoản cố định của Ban Chủ nhiệm!' }
    }

    if (unsyncedLocalAccountsRef.current.has(id)) {
      unsyncedLocalAccountsRef.current.delete(id)
      persistUnsyncedAccountRecords(unsyncedLocalAccountsRef.current)
    }

    // 1. Lưu tombstone cho ID tài khoản bị xóa; chỉ lưu MSSV/Email nếu không còn tài khoản hoạt động nào khác dùng cùng MSSV/Email đó
    deletedAccountIdsRef.current.add(id)
    deletedAccountIdsRef.current.add(id.toLowerCase())

    const remainingAccounts = currentList.filter(
      (a) => a.id !== id && !isAccountDeletedBySet(a, deletedAccountIdsRef.current)
    )

    const targetStuLower =
      target?.studentId && target.studentId.toUpperCase() !== 'STAFF-001'
        ? target.studentId.trim().toLowerCase()
        : ''
    const targetEmailLower = target?.email ? target.email.trim().toLowerCase() : ''

    const hasOtherWithStu = Boolean(
      targetStuLower &&
        remainingAccounts.some((a) => normalizeAccountIdentity(a.studentId) === targetStuLower)
    )
    const hasOtherWithEmail = Boolean(
      targetEmailLower &&
        remainingAccounts.some((a) => normalizeAccountIdentity(a.email) === targetEmailLower)
    )

    if (targetStuLower && !hasOtherWithStu) {
      deletedAccountIdsRef.current.add(target!.studentId!.trim())
      deletedAccountIdsRef.current.add(targetStuLower)
    }
    if (targetEmailLower && !hasOtherWithEmail) {
      deletedAccountIdsRef.current.add(target!.email.trim())
      deletedAccountIdsRef.current.add(targetEmailLower)
    }

    const deletedArr = healDeletedAccountIds({
      rawDeletedIds: deletedAccountIdsRef.current,
      activeAccounts: remainingAccounts,
      deletedMemberCodes: deletedMemberCodesRef.current,
    })
    deletedAccountIdsRef.current = new Set(deletedArr)
    lastLocalAccountMutationAtRef.current = Date.now()
    try {
      localStorage.setItem('issac_deleted_account_ids', JSON.stringify(deletedArr))
    } catch {}

    // 2. Lọc bỏ tài khoản khỏi danh sách
    commitIssuedAccounts(remainingAccounts)

    // 3. Nếu người dùng hiện tại bị xóa (và không còn tài khoản hoạt động thay thế) -> Đăng xuất ngay lập tức
    const currentStillHasActive = Boolean(
      currentUser &&
        remainingAccounts.some(
          (a) =>
            a.id === currentUser.id ||
            (!a.isFixed &&
              a.studentId &&
              a.studentId.toUpperCase() !== 'STAFF-001' &&
              currentUser.memberCode &&
              normalizeAccountIdentity(a.studentId) === normalizeAccountIdentity(currentUser.memberCode))
        )
    )
    if (currentUser && !currentStillHasActive && isEntityDeleted(currentUser)) {
      setCurrentUser(null)
      try {
        localStorage.removeItem('issac_active_user')
      } catch {}
      if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
        window.location.href = '/login?reason=deleted'
      }
    }

    // 4. Đồng bộ lập tức lên Cloud Supabase để Điện thoại và Laptop nhận ngay xóa bỏ trong thời gian thực
    const syncPromise = syncAccountsToCloud({
      accounts: remainingAccounts,
      deletedAccountIds: deletedArr,
      action: 'delete_account',
      accountId: id,
      studentId: hasOtherWithStu ? undefined : target?.studentId,
      email: hasOtherWithEmail ? undefined : target?.email,
    })

    return { success: true, message: 'Đã xóa tài khoản thành công!', syncPromise }
  }

  const login = (
    accountInput: string,
    passwordInput?: string,
    snapshot?: { accounts?: IssuedAccount[]; members?: RosterMember[]; deletedMemberCodes?: string[] } | null
  ) => {
    const combinedDelMembers = new Set<string>(deletedMemberCodesRef.current)
    if (Array.isArray(snapshot?.deletedMemberCodes)) {
      snapshot!.deletedMemberCodes.forEach((c) => {
        if (c) combinedDelMembers.add(c)
      })
    }

    const rawMemberList =
      snapshot?.members && snapshot.members.length > 0
        ? snapshot.members
        : cloudMembersRef.current.length > 0
          ? cloudMembersRef.current
          : INITIAL_MEMBERS

    const currentIssuedList =
      snapshot?.accounts && snapshot.accounts.length > 0
        ? snapshot.accounts
        : issuedAccountsRef.current.length > 0
          ? issuedAccountsRef.current
          : issuedAccounts

    const outcome = evaluateCredentialLogin({
      accountInput,
      passwordInput,
      issuedAccountsList: currentIssuedList,
      membersList: rawMemberList,
      deletedAccountIds: deletedAccountIdsRef.current,
      deletedMemberCodes: combinedDelMembers,
    })

    if (outcome.healedDeletedAccountIds) {
      deletedAccountIdsRef.current = new Set(outcome.healedDeletedAccountIds)
      try {
        localStorage.setItem('issac_deleted_account_ids', JSON.stringify(outcome.healedDeletedAccountIds))
      } catch {}
    }

    if (outcome.success && outcome.user) {
      setSyncActorHeaders(outcome.user)
      setCurrentUser(outcome.user)
      try {
        localStorage.setItem('issac_active_user', outcome.user.id)
        localStorage.setItem('issac_session_pw_ver', String(outcome.user.passwordVersion || 0))
      } catch {}
      invalidateSharedCloudSyncCache(null)
      notifySessionChanged(outcome.user)
    }

    return {
      success: outcome.success,
      user: outcome.user,
      message: outcome.message,
    }
  }

  const loginWithSync = async (accountInput: string, passwordInput?: string) => {
    // Ưu tiên xác thực trực tiếp qua Server API để mật khẩu mới nhất luôn kiểm trên Supabase (không dựa cache trình duyệt)
    if (typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            account: accountInput,
            password: passwordInput,
          }),
        })
        const json = await res.json().catch(() => null)
        if (json && typeof json.success === 'boolean') {
          if (Array.isArray(json.healedDeletedAccountIds)) {
            deletedAccountIdsRef.current = new Set(json.healedDeletedAccountIds)
            try {
              localStorage.setItem('issac_deleted_account_ids', JSON.stringify(json.healedDeletedAccountIds))
            } catch {}
          }
          if (json.success && json.user) {
            setSyncActorHeaders(json.user)
            setCurrentUser(json.user)
            try {
              localStorage.setItem('issac_active_user', json.user.id)
              localStorage.setItem('issac_session_pw_ver', String(json.user.passwordVersion || 0))
            } catch {}
            invalidateSharedCloudSyncCache(null)
            notifySessionChanged(json.user)
            await fetchCloudAccounts({ force: true })
          }
          return {
            success: json.success,
            user: json.user,
            message: json.message,
          }
        }
      } catch {
        // Fallback offline nếu không kết nối được máy chủ
      }
    }
    // Đồng bộ danh sách tài khoản mới nhất từ Cloud trước khi xác thực nếu đang dùng fallback offline
    const snapshot = await fetchCloudAccounts()
    return login(accountInput, passwordInput, snapshot)
  }

  const logout = () => {
    setSyncActorHeaders(null)
    try {
      localStorage.removeItem('issac_active_user')
      localStorage.removeItem('issac_session_pw_ver')
      const sanitizedLocal = sanitizeAccountsForViewer(issuedAccountsRef.current, false)
      issuedAccountsRef.current = sanitizedLocal
      setIssuedAccounts(sanitizedLocal)
      localStorage.setItem('issac_issued_accounts', JSON.stringify(sanitizedLocal))
    } catch {}
    invalidateSharedCloudSyncCache(null)
    setCurrentUser(null)
    notifySessionChanged(null)
  }

  const isBCN = isUserBCN(currentUser)
  const isHR =
    currentUser?.role === 'hr' ||
    (currentUser?.departmentCode === 'B03' &&
      currentUser?.role !== 'member' &&
      !currentUser?.roleTitle?.includes('Thành viên')) ||
    false
  const isDeptHead = currentUser?.role === 'dept_head' || false
  const hasLeadershipRole =
    currentUser?.role === 'bcn' ||
    currentUser?.role === 'admin' ||
    currentUser?.role === 'hr' ||
    currentUser?.role === 'dept_head'
  const isMember =
    currentUser?.role === 'member' ||
    (!hasLeadershipRole && Boolean(currentUser?.roleTitle?.includes('Thành viên'))) ||
    false
  const isCoreTeam = isUserCoreTeam(currentUser, cloudMembers)
  const isCoreBanNhanSu = isUserCoreBanNhanSu(currentUser, cloudMembers)
  const isCoreTruyenThong = isUserCoreTruyenThong(currentUser, cloudMembers)
  const canManageAccounts = canUserManageAccounts(currentUser)
  const canAddOrProposeScore = Boolean(canUserAddOrProposeScore(currentUser))
  const canViewFinance = canUserViewFinance(currentUser, cloudMembers)
  const canCreateFinanceCampaign = canUserCreateFinanceCampaign(currentUser, cloudMembers)
  const canApproveFinanceCampaign = canUserApproveFinanceCampaign(currentUser)
  const canViewMediaPlans = canUserViewMediaPlans(currentUser, cloudMembers)
  const canSubmitMediaPlan = canUserSubmitMediaPlan(currentUser, cloudMembers)
  const canApproveMediaPlan = canUserApproveMediaPlan(currentUser)

  const canScoreMember = useCallback(
    (targetMember: { department_code?: string; department_slug?: string; full_name?: string } | null) => {
      return canUserScoreMember(currentUser, targetMember)
    },
    [currentUser]
  )

  const getAllowedMembers = useCallback(
    (membersList: RosterMember[]) => {
      return getAllowedScoringMembers(currentUser, membersList)
    },
    [currentUser]
  )

  const isAuthenticated = Boolean(currentUser)

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        isAuthChecked,
        isAuthenticated,
        switchUser,
        login,
        loginWithSync,
        logout,
        issuedAccounts,
        createIssuedAccount,
        updateIssuedAccount,
        deleteIssuedAccount,
        refreshCloudAccounts: async () => {
          await fetchCloudAccounts()
        },
        cloudSyncError,
        isBCN,
        isHR,
        isDeptHead,
        isMember,
        isCoreTeam,
        isCoreBanNhanSu,
        isCoreTruyenThong,
        canManageAccounts,
        canAddOrProposeScore,
        canViewFinance,
        canCreateFinanceCampaign,
        canApproveFinanceCampaign,
        canViewMediaPlans,
        canSubmitMediaPlan,
        canApproveMediaPlan,
        canScoreMember,
        getAllowedMembers,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
