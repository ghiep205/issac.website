import { createClient as createSupabaseBrowserClient } from '@/lib/supabase/client'

export interface RealtimeSyncEventInfo {
  source: 'broadcast' | 'postgres' | 'resume' | 'reconnect'
  action?: string
  senderId?: string
  updatedAt?: string
}

export type RealtimeSyncListener = (info?: RealtimeSyncEventInfo) => void

const CLIENT_TAB_ID =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `tab-${crypto.randomUUID()}`
    : `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`

export function getRealtimeClientId(): string {
  return CLIENT_TAB_ID
}

export interface SyncActorDescriptor {
  id?: string
  name?: string
  email?: string
  role?: string
  roleTitle?: string
  departmentCode?: string
  memberCode?: string
  isCore?: boolean
  passwordVersion?: number
}

const SYNC_ACTOR_STORAGE_KEY = 'issac_sync_actor_headers_v1'
let currentSyncActorHeaders: Record<string, string> = {}

/**
 * Cập nhật header định danh tài khoản hiện hành cho mọi request `/api/db/sync`
 * trên toàn ứng dụng và lưu snapshot để tránh race condition khi child effect chạy trước AuthContext.
 */
export function setSyncActorHeaders(actor: SyncActorDescriptor | null | undefined): void {
  if (!actor || (!actor.id && !actor.role && !actor.memberCode)) {
    currentSyncActorHeaders = {}
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(SYNC_ACTOR_STORAGE_KEY)
      } catch {}
    }
    return
  }

  const nextHeaders: Record<string, string> = {}
  if (actor.id) nextHeaders['x-issac-user-id'] = String(actor.id)
  if (actor.role) nextHeaders['x-issac-role'] = String(actor.role)
  if (actor.departmentCode) nextHeaders['x-issac-dept'] = String(actor.departmentCode)
  if (actor.isCore !== undefined) nextHeaders['x-issac-core'] = String(Boolean(actor.isCore))
  if (actor.roleTitle) nextHeaders['x-issac-title'] = encodeURIComponent(String(actor.roleTitle))
  if (actor.memberCode) nextHeaders['x-issac-member-code'] = String(actor.memberCode)
  if (actor.passwordVersion) nextHeaders['x-issac-pw-ver'] = String(actor.passwordVersion)
  if (actor.name || actor.email) {
    nextHeaders['x-issac-username'] = encodeURIComponent(String(actor.email || actor.name || ''))
  }
  currentSyncActorHeaders = nextHeaders
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(SYNC_ACTOR_STORAGE_KEY, JSON.stringify(nextHeaders))
    } catch {}
  }
}

export function getSyncActorHeaders(): Record<string, string> {
  if (Object.keys(currentSyncActorHeaders).length > 0) {
    return { ...currentSyncActorHeaders }
  }
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem(SYNC_ACTOR_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          currentSyncActorHeaders = parsed as Record<string, string>
          return { ...currentSyncActorHeaders }
        }
      }
    } catch {}
  }
  return {}
}

const listeners = new Set<RealtimeSyncListener>()
let activeClient: ReturnType<typeof createSupabaseBrowserClient> | null = null
let activeChannel: ReturnType<ReturnType<typeof createSupabaseBrowserClient>['channel']> | null = null
let debounceTimer: ReturnType<typeof setTimeout> | null = null
let pendingEventInfo: RealtimeSyncEventInfo | undefined = undefined
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let reconnectAttempt = 0
let wasDisconnected = false
let lifecycleBound = false
let isSubscribedHealthy = false

export interface SharedCloudSyncResult {
  ok: boolean
  status: number
  data: Record<string, any> | null
}

let sharedCloudVersion: string | null = null
let inFlightForceSync: Promise<SharedCloudSyncResult> | null = null
let inFlightConditionalSync: Promise<SharedCloudSyncResult> | null = null
let lastFullSyncSnapshot: { fetchedAt: number; result: SharedCloudSyncResult } | null = null

export function isRealtimeChannelHealthy(): boolean {
  return isSubscribedHealthy
}

export function invalidateSharedCloudSyncCache(nextCloudVersion?: string | null): void {
  lastFullSyncSnapshot = null
  if (nextCloudVersion === null) {
    sharedCloudVersion = null
  } else if (nextCloudVersion) {
    sharedCloudVersion = String(nextCloudVersion)
  }
}

export function getKnownCloudSyncVersion(): string | null {
  return sharedCloudVersion
}

/**
 * Gộp các lượt gọi `GET /api/db/sync` xảy ra cùng lúc (AuthContext, ClubContext, ScheduleView)
 * thành duy nhất 1 HTTP request, đồng thời hỗ trợ conditional polling (?v=) để tránh tải 200KB vô ích.
 */
export async function fetchSharedCloudSyncSnapshot(options?: {
  force?: boolean
  includeActorHeaders?: boolean
  timeoutMs?: number
}): Promise<SharedCloudSyncResult> {
  const force = Boolean(options?.force)
  const includeActorHeaders = options?.includeActorHeaders !== false
  const timeoutMs = options?.timeoutMs ?? 12000

  if (inFlightForceSync) {
    return inFlightForceSync
  }
  if (!force && inFlightConditionalSync) {
    return inFlightConditionalSync
  }
  if (!force && lastFullSyncSnapshot && Date.now() - lastFullSyncSnapshot.fetchedAt < 2500) {
    return lastFullSyncSnapshot.result
  }

  const useConditional = !force && Boolean(sharedCloudVersion)
  const executeFetch = async (): Promise<SharedCloudSyncResult> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
    try {
      const ts = Date.now()
      const query = useConditional && sharedCloudVersion
        ? `?_ts=${ts}&v=${encodeURIComponent(sharedCloudVersion)}`
        : `?_ts=${ts}&force=1`
      const headers: Record<string, string> = {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
        'x-issac-client-id': CLIENT_TAB_ID,
        ...(includeActorHeaders ? getSyncActorHeaders() : {}),
      }
      const res = await fetch(`/api/db/sync${query}`, {
        cache: 'no-store',
        headers,
        ...(controller ? { signal: controller.signal } : {}),
      })
      if (!res.ok) {
        return { ok: false, status: res.status, data: null }
      }
      const json = await res.json().catch(() => null)
      if (!json || typeof json !== 'object') {
        return { ok: false, status: res.status, data: null }
      }
      if (json.cloudVersion) {
        sharedCloudVersion = String(json.cloudVersion)
      }
      const result: SharedCloudSyncResult = { ok: true, status: res.status, data: json }
      if (!json.unchanged) {
        lastFullSyncSnapshot = { fetchedAt: Date.now(), result }
      } else if (lastFullSyncSnapshot) {
        lastFullSyncSnapshot = { fetchedAt: Date.now(), result: lastFullSyncSnapshot.result }
      }
      return result
    } catch {
      return { ok: false, status: 0, data: null }
    } finally {
      if (timeoutId) clearTimeout(timeoutId)
    }
  }

  if (useConditional) {
    const promise = executeFetch().finally(() => {
      if (inFlightConditionalSync === promise) {
        inFlightConditionalSync = null
      }
    })
    inFlightConditionalSync = promise
    return promise
  }

  const promise = executeFetch().finally(() => {
    if (inFlightForceSync === promise) {
      inFlightForceSync = null
    }
  })
  inFlightForceSync = promise
  return promise
}

function notifyAllListenersDebounced(delayMs = 100, info?: RealtimeSyncEventInfo) {
  invalidateSharedCloudSyncCache()
  if (info) {
    if (!pendingEventInfo || info.source === 'broadcast') {
      pendingEventInfo = info
    }
  }
  if (debounceTimer) clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    const dispatchedInfo = pendingEventInfo
    pendingEventInfo = undefined
    listeners.forEach((fn) => {
      try {
        fn(dispatchedInfo)
      } catch {}
    })
  }, delayMs)
}

function cleanupChannelReferenceOnly() {
  if (activeClient && activeChannel) {
    const client = activeClient
    const channel = activeChannel
    activeChannel = null
    isSubscribedHealthy = false
    try {
      void client.removeChannel(channel)
    } catch {}
  } else {
    activeChannel = null
    isSubscribedHealthy = false
  }
}

function scheduleReconnect() {
  if (typeof window === 'undefined' || reconnectTimer || listeners.size === 0) return
  const delayMs = Math.min(5000, 500 * Math.pow(2, reconnectAttempt))
  reconnectAttempt = Math.min(reconnectAttempt + 1, 3)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    if (listeners.size === 0) return
    cleanupChannelReferenceOnly()
    ensureRealtimeChannel()
  }, delayMs)
}

function bindLifecycleRecoveryListeners() {
  if (typeof window === 'undefined' || lifecycleBound) return
  lifecycleBound = true

  const handleResume = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    if (!isSubscribedHealthy || !activeChannel) {
      reconnectAttempt = 0
      cleanupChannelReferenceOnly()
      ensureRealtimeChannel()
    }
    notifyAllListenersDebounced(80, { source: 'resume' })
  }

  window.addEventListener('online', handleResume)
  window.addEventListener('pageshow', handleResume)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleResume)
  }
}

function ensureRealtimeChannel() {
  if (typeof window === 'undefined') return
  bindLifecycleRecoveryListeners()
  if (activeChannel) return
  try {
    const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
    if (!supaUrl || supaUrl.includes('placeholder.supabase.co')) return
    activeClient = activeClient || createSupabaseBrowserClient()
    const channel = activeClient
      .channel('issac-club-realtime')
      .on('broadcast', { event: 'club_sync' }, (msg: any) => {
        const payload = msg?.payload || msg
        if (payload?.senderId && payload.senderId === CLIENT_TAB_ID) {
          return
        }
        notifyAllListenersDebounced(80, {
          source: 'broadcast',
          action: payload?.action,
          senderId: payload?.senderId,
        })
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'settings' },
        (pgPayload: any) => {
          notifyAllListenersDebounced(120, {
            source: 'postgres',
            updatedAt: pgPayload?.new?.updated_at,
          })
        }
      )

    activeChannel = channel
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        reconnectAttempt = 0
        isSubscribedHealthy = true
        if (reconnectTimer) {
          clearTimeout(reconnectTimer)
          reconnectTimer = null
        }
        if (wasDisconnected) {
          wasDisconnected = false
          notifyAllListenersDebounced(60, { source: 'reconnect' })
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        isSubscribedHealthy = false
        wasDisconnected = true
        if (activeChannel === channel) {
          cleanupChannelReferenceOnly()
          scheduleReconnect()
        }
      }
    })
  } catch {
    isSubscribedHealthy = false
    wasDisconnected = true
    scheduleReconnect()
  }
}

function teardownRealtimeChannelIfIdle() {
  if (listeners.size > 0) return
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (activeClient && activeChannel) {
    const client = activeClient
    const channel = activeChannel
    activeChannel = null
    activeClient = null
    isSubscribedHealthy = false
    try {
      void client.removeChannel(channel)
    } catch {}
  } else {
    activeChannel = null
    activeClient = null
    isSubscribedHealthy = false
  }
}

/**
 * Shared reference-counted listener for Supabase Realtime `issac-club-realtime` (`club_sync`)
 * and `postgres_changes` on `public.settings`, with automatic backoff reconnect on sleep/network drops.
 */
export function subscribeClubRealtime(listener: RealtimeSyncListener): () => void {
  listeners.add(listener)
  ensureRealtimeChannel()
  return () => {
    listeners.delete(listener)
    teardownRealtimeChannelIfIdle()
  }
}

/**
 * Phát tín hiệu đồng bộ tức thời ngay sau khi DB xác nhận ghi thành công:
 * vừa qua BroadcastChannel (0ms giữa các tab) vừa trực tiếp qua WebSocket Supabase Realtime sang mọi thiết bị khác.
 */
export function emitRealtimeSyncSignal(action?: string): void {
  if (typeof window === 'undefined') return
  invalidateSharedCloudSyncCache()
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const bc = new BroadcastChannel('issac_realtime_bus')
      bc.postMessage({ type: 'SYNC_TRIGGER', action: action || 'sync', senderId: CLIENT_TAB_ID })
      bc.close()
    } catch {}
  }
  if (activeChannel && isSubscribedHealthy) {
    try {
      void activeChannel.send({
        type: 'broadcast',
        event: 'club_sync',
        payload: {
          action: action || 'sync',
          senderId: CLIENT_TAB_ID,
          ts: Date.now(),
        },
      })
    } catch {}
  }
}

/**
 * Parses numeric epochs, ISO timestamps, and Vietnamese date formats (`HH:mm DD/MM/YYYY`, `DD/MM/YYYY HH:mm`, `DD/MM/YYYY`).
 */
export function parseFlexibleTimestampMs(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val
  if (typeof val !== 'string') return 0
  const trimmed = val.trim()
  if (!trimmed) return 0

  const asNum = Number(trimmed)
  if (Number.isFinite(asNum) && asNum > 1000000000) return asNum

  // Match "HH:mm DD/MM/YYYY" or "HH:mm:ss DD/MM/YYYY"
  const timeFirst = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s+(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (timeFirst) {
    const [, hh, mm, ss = '00', dd, mo, yyyy] = timeFirst
    const iso = `${yyyy}-${mo.padStart(2, '0')}-${dd.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm.padStart(2, '0')}:${ss.padStart(2, '0')}+07:00`
    const parsed = Date.parse(iso)
    if (Number.isFinite(parsed)) return parsed
  }

  // Match "DD/MM/YYYY HH:mm" or "DD/MM/YYYY HH:mm:ss" or "DD/MM/YYYY"
  const dateFirst = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)
  if (dateFirst) {
    const [, dd, mo, yyyy, hh = '00', mm = '00', ss = '00'] = dateFirst
    const iso = `${yyyy}-${mo.padStart(2, '0')}-${dd.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm.padStart(2, '0')}:${ss.padStart(2, '0')}+07:00`
    const parsed = Date.parse(iso)
    if (Number.isFinite(parsed)) return parsed
  }

  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Reconciles client tombstone IDs with authoritative Cloud tombstones when Cloud DB is authoritative
 * and there are no conflicting unsynced local add/delete operations.
 */
export function reconcileTombstonesWithCloud(params: {
  cloudDeletedCodes?: string[]
  localDeletedCodes: Iterable<string>
  canTrustCloudTruth: boolean
  pendingAddCodes?: Iterable<string>
  pendingDeleteCodes?: Iterable<string>
}): Set<string> {
  const {
    cloudDeletedCodes,
    localDeletedCodes,
    canTrustCloudTruth,
    pendingAddCodes = [],
    pendingDeleteCodes = [],
  } = params

  const result = new Set<string>()
  if (canTrustCloudTruth && Array.isArray(cloudDeletedCodes)) {
    for (const c of cloudDeletedCodes) {
      if (c) result.add(String(c))
    }
  } else {
    for (const c of localDeletedCodes) {
      if (c) result.add(String(c))
    }
    if (Array.isArray(cloudDeletedCodes)) {
      for (const c of cloudDeletedCodes) {
        if (c) result.add(String(c))
      }
    }
  }

  for (const d of pendingDeleteCodes) {
    if (d) result.add(String(d))
  }
  for (const a of pendingAddCodes) {
    if (a) result.delete(String(a))
  }

  return result
}
