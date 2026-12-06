import { createClient as createSupabaseBrowserClient } from '@/lib/supabase/client'

export type RealtimeSyncListener = () => void

const listeners = new Set<RealtimeSyncListener>()
let activeClient: ReturnType<typeof createSupabaseBrowserClient> | null = null
let activeChannel: ReturnType<ReturnType<typeof createSupabaseBrowserClient>['channel']> | null = null
let debounceTimer: ReturnType<typeof setTimeout> | null = null

function ensureRealtimeChannel() {
  if (typeof window === 'undefined' || activeChannel) return
  try {
    const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
    if (!supaUrl || supaUrl.includes('placeholder.supabase.co')) return
    activeClient = createSupabaseBrowserClient()
    activeChannel = activeClient
      .channel('issac-club-realtime')
      .on('broadcast', { event: 'club_sync' }, () => {
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => {
          listeners.forEach((fn) => {
            try {
              fn()
            } catch {}
          })
        }, 120)
      })
      .subscribe()
  } catch {}
}

function teardownRealtimeChannelIfIdle() {
  if (listeners.size > 0) return
  if (debounceTimer) {
    clearTimeout(debounceTimer)
    debounceTimer = null
  }
  if (activeClient && activeChannel) {
    const client = activeClient
    const channel = activeChannel
    activeChannel = null
    activeClient = null
    try {
      void client.removeChannel(channel)
    } catch {}
  }
}

/**
 * Shared reference-counted listener for Supabase Realtime `issac-club-realtime` (`club_sync`).
 * Prevents multiple contexts in the same tab from removing each other's channel subscription.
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
