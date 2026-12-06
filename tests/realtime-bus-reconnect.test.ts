import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

type SubscribeCallback = (status: string) => void

let registeredChannelStatusCb: SubscribeCallback | null = null
let registeredPostgresChangesCb: (() => void) | null = null
let registeredBroadcastCb: (() => void) | null = null
let channelCreationCount = 0
const removeChannelSpy = vi.fn().mockResolvedValue('ok')

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    removeChannel: removeChannelSpy,
    channel: () => {
      channelCreationCount += 1
      const ch: any = {
        on: (kind: string, _filter: any, cb: any) => {
          if (kind === 'broadcast') registeredBroadcastCb = cb
          if (kind === 'postgres_changes') registeredPostgresChangesCb = cb
          return ch
        },
        subscribe: (cb: SubscribeCallback) => {
          registeredChannelStatusCb = cb
          cb('SUBSCRIBED')
          return ch
        },
      }
      return ch
    },
  }),
}))

describe('Supabase Realtime Bus Resiliency, Postgres Changes & Actor Headers', () => {
  const originalWindow = (globalThis as any).window
  const originalDocument = (globalThis as any).document
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

  beforeEach(() => {
    vi.useFakeTimers()
    channelCreationCount = 0
    registeredChannelStatusCb = null
    registeredPostgresChangesCb = null
    registeredBroadcastCb = null
    removeChannelSpy.mockClear()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test-project.supabase.co'

    const windowListeners = new Map<string, Set<() => void>>()
    const docListeners = new Map<string, Set<() => void>>()

    ;(globalThis as any).window = {
      addEventListener: (evt: string, fn: () => void) => {
        if (!windowListeners.has(evt)) windowListeners.set(evt, new Set())
        windowListeners.get(evt)!.add(fn)
      },
      removeEventListener: (evt: string, fn: () => void) => {
        windowListeners.get(evt)?.delete(fn)
      },
      __dispatch: (evt: string) => {
        windowListeners.get(evt)?.forEach((fn) => fn())
      },
    }
    ;(globalThis as any).document = {
      visibilityState: 'visible',
      addEventListener: (evt: string, fn: () => void) => {
        if (!docListeners.has(evt)) docListeners.set(evt, new Set())
        docListeners.get(evt)!.add(fn)
      },
      removeEventListener: (evt: string, fn: () => void) => {
        docListeners.get(evt)?.delete(fn)
      },
      __dispatch: (evt: string) => {
        docListeners.get(evt)?.forEach((fn) => fn())
      },
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    ;(globalThis as any).window = originalWindow
    ;(globalThis as any).document = originalDocument
    process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl
  })

  it('subscribes to postgres_changes + broadcast, auto-reconnects on CHANNEL_ERROR/CLOSED, and resumes on network online', async () => {
    vi.resetModules()
    const {
      subscribeClubRealtime,
      setSyncActorHeaders,
      getSyncActorHeaders,
    } = await import('@/lib/supabase/realtimeBus')

    setSyncActorHeaders({
      id: 'user-bcn',
      name: 'Nguyễn Thị Hồng Hân',
      role: 'bcn',
      departmentCode: 'B04',
      memberCode: 'STAFF-001',
      isCore: true,
    })
    const hdrs = getSyncActorHeaders()
    expect(hdrs['x-issac-user-id']).toBe('user-bcn')
    expect(hdrs['x-issac-role']).toBe('bcn')
    expect(hdrs['x-issac-member-code']).toBe('STAFF-001')

    setSyncActorHeaders(null)
    expect(getSyncActorHeaders()).toEqual({})

    const listener = vi.fn()
    const unsub = subscribeClubRealtime(listener)
    expect(channelCreationCount).toBe(1)

    // 1. Triggers on broadcast event
    registeredBroadcastCb?.()
    vi.advanceTimersByTime(150)
    expect(listener).toHaveBeenCalledTimes(1)

    // 2. Triggers directly on postgres_changes DB event (even if httpSend broadcast is skipped)
    registeredPostgresChangesCb?.()
    vi.advanceTimersByTime(150)
    expect(listener).toHaveBeenCalledTimes(2)

    // 3. Simulate mobile Wi-Fi <-> 4G drop (CHANNEL_ERROR) -> auto backoff reconnect -> catches up upon SUBSCRIBED
    registeredChannelStatusCb?.('CHANNEL_ERROR')
    expect(removeChannelSpy).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1100)
    expect(channelCreationCount).toBe(2)
    vi.advanceTimersByTime(150)
    expect(listener).toHaveBeenCalledTimes(3)

    // 4. Simulate browser coming back online -> proactively triggers sync catch-up
    ;(globalThis as any).window.__dispatch('online')
    vi.advanceTimersByTime(150)
    expect(listener).toHaveBeenCalledTimes(4)

    unsub()
  })
})
