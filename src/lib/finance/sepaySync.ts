import { extractPaymentCode, getSePayConfig } from './sepay'
import { broadcastFinanceRealtimeEvent, FinancialStore, type SePayWebhookDiagnosticLog } from './store'
import { createAdminClient } from '@/lib/supabase/admin'

export interface SePayApiSyncStatus {
  lastPullAt: string | null
  httpStatus: number | null
  endpointUsed: string | null
  transactionsFetched: number
  matchedCount: number
  error: string | null
}

export interface NormalizedSePayApiTx {
  id: string
  transferType: 'in' | 'out'
  amount: number
  content: string
  code: string | null
  referenceNumber: string
  transactionDate: string
  accountNumber: string
}

const SEPAY_API_SYNC_STATUS_KEY = 'issac_sepay_api_sync_status_v1'
const COOLDOWN_MS = 1200
const SEPAY_FETCH_TIMEOUT_MS = 2200

type SePayEndpointKey = 'v1_scoped' | 'v1_unscoped' | 'v2'

declare global {
  // eslint-disable-next-line no-var
  var __ISSAC_SEPAY_API_COOLDOWN_UNTIL__: number | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_SEPAY_API_STATUS__: SePayApiSyncStatus | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_SEPAY_API_INFLIGHT__: Promise<SePayApiSyncStatus> | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_SEPAY_STATUS_SAVED_AT__: number | undefined
  // eslint-disable-next-line no-var
  var __ISSAC_SEPAY_WORKING_ENDPOINT__: SePayEndpointKey | undefined
}

export function normalizeSePayTransaction(raw: any): NormalizedSePayApiTx | null {
  if (!raw || typeof raw !== 'object') return null

  const amountIn = Math.round(Number(raw.amount_in ?? raw.transferAmount ?? 0))
  const amountOut = Math.round(Number(raw.amount_out ?? 0))
  const rawType = String(raw.transfer_type ?? raw.transferType ?? '').toLowerCase()

  const transferType: 'in' | 'out' =
    rawType === 'out' || (amountIn <= 0 && amountOut > 0) ? 'out' : 'in'
  const amount = transferType === 'in' ? amountIn : amountOut

  if (!Number.isFinite(amount) || amount <= 0) return null

  const id = String(raw.id ?? raw.reference_number ?? raw.referenceCode ?? '')
  if (!id) return null

  return {
    id,
    transferType,
    amount,
    content: String(raw.transaction_content ?? raw.content ?? raw.description ?? ''),
    code: raw.code ? String(raw.code) : null,
    referenceNumber: String(raw.reference_number ?? raw.referenceCode ?? ''),
    transactionDate: String(raw.transaction_date ?? raw.transactionDate ?? ''),
    accountNumber: String(raw.account_number ?? raw.accountNumber ?? ''),
  }
}

async function fetchTransactionsFromEndpoint(
  url: string,
  apiKey: string
): Promise<{
  ok: boolean
  status: number
  endpoint: string
  transactions: NormalizedSePayApiTx[]
  error?: string
}> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(SEPAY_FETCH_TIMEOUT_MS),
    })

    const text = await res.text()
    let json: any = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {}

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        endpoint: url,
        transactions: [],
        error: json?.error || json?.message || `HTTP ${res.status}`,
      }
    }

    const rawList = Array.isArray(json?.transactions)
      ? json.transactions
      : Array.isArray(json?.data)
      ? json.data
      : []

    const normalized = rawList
      .map((item: any) => normalizeSePayTransaction(item))
      .filter((item: NormalizedSePayApiTx | null): item is NormalizedSePayApiTx => item !== null)

    return {
      ok: true,
      status: res.status,
      endpoint: url,
      transactions: normalized,
    }
  } catch (err: any) {
    return {
      ok: false,
      status: 0,
      endpoint: url,
      transactions: [],
      error: err?.message || 'Network timeout calling SePay API',
    }
  }
}

async function persistApiSyncStatus(status: SePayApiSyncStatus, forceSave: boolean): Promise<void> {
  global.__ISSAC_SEPAY_API_STATUS__ = status
  const now = Date.now()
  if (!forceSave && now - (global.__ISSAC_SEPAY_STATUS_SAVED_AT__ || 0) < 30000) {
    return
  }
  if (!FinancialStore.isSupabasePersistent()) return
  try {
    global.__ISSAC_SEPAY_STATUS_SAVED_AT__ = now
    const supabase = createAdminClient()
    await supabase.from('settings').upsert(
      {
        key: SEPAY_API_SYNC_STATUS_KEY,
        value: JSON.stringify(status),
        description: 'Latest SePay UserAPI transaction polling diagnostic status',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    )
  } catch {}
}

export async function getLastSePayApiSyncStatus(): Promise<SePayApiSyncStatus> {
  if (global.__ISSAC_SEPAY_API_STATUS__) {
    return global.__ISSAC_SEPAY_API_STATUS__
  }
  if (FinancialStore.isSupabasePersistent()) {
    try {
      const supabase = createAdminClient()
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', SEPAY_API_SYNC_STATUS_KEY)
        .maybeSingle()
      if (data?.value) {
        const parsed = JSON.parse(data.value) as SePayApiSyncStatus
        global.__ISSAC_SEPAY_API_STATUS__ = parsed
        return parsed
      }
    } catch {}
  }
  return {
    lastPullAt: null,
    httpStatus: null,
    endpointUsed: null,
    transactionsFetched: 0,
    matchedCount: 0,
    error: null,
  }
}

function buildCandidateEndpoints(bankAccount?: string): Array<{ key: SePayEndpointKey; url: string }> {
  const candidates: Array<{ key: SePayEndpointKey; url: string }> = []
  if (bankAccount) {
    candidates.push({
      key: 'v1_scoped',
      url: `https://my.sepay.vn/userapi/transactions/list?account_number=${encodeURIComponent(bankAccount)}&limit=25`,
    })
  }
  candidates.push({
    key: 'v1_unscoped',
    url: 'https://my.sepay.vn/userapi/transactions/list?limit=25',
  })
  candidates.push({
    key: 'v2',
    url: 'https://userapi.sepay.vn/v2/transactions?per_page=25&transfer_type=in',
  })
  return candidates
}

async function waitWithBudget<T>(
  promise: Promise<T>,
  maxWaitMs: number | undefined,
  fallbackFn: () => Promise<T>
): Promise<T> {
  if (!maxWaitMs || maxWaitMs <= 0) {
    return await promise
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => {
          void fallbackFn().then(resolve)
        }, maxWaitMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Pulls recent bank transactions directly from SePay UserAPI using `SEPAY_API_KEY`,
 * matches incoming transfers containing `ISSAC...` codes against non-success intents,
 * and posts confirmed payments in a single atomic lock + batched cloud write + Realtime push.
 */
export async function syncRecentSePayTransactions(options?: {
  force?: boolean
  maxWaitMs?: number
}): Promise<SePayApiSyncStatus> {
  const force = Boolean(options?.force)
  const maxWaitMs = options?.maxWaitMs

  if (typeof process === 'undefined' || process.env.VITEST || process.env.NODE_ENV === 'test') {
    return await getLastSePayApiSyncStatus()
  }

  const config = getSePayConfig()
  if (!config.apiKey || config.apiKey === 'demo_sepay_api_key') {
    return {
      lastPullAt: null,
      httpStatus: null,
      endpointUsed: null,
      transactionsFetched: 0,
      matchedCount: 0,
      error: 'SEPAY_API_KEY chưa được cấu hình',
    }
  }

  const now = Date.now()
  if (!force && now < (global.__ISSAC_SEPAY_API_COOLDOWN_UNTIL__ || 0)) {
    if (global.__ISSAC_SEPAY_API_INFLIGHT__) {
      return await waitWithBudget(
        global.__ISSAC_SEPAY_API_INFLIGHT__,
        maxWaitMs,
        getLastSePayApiSyncStatus
      )
    }
    return await getLastSePayApiSyncStatus()
  }

  if (global.__ISSAC_SEPAY_API_INFLIGHT__) {
    return await waitWithBudget(
      global.__ISSAC_SEPAY_API_INFLIGHT__,
      maxWaitMs,
      getLastSePayApiSyncStatus
    )
  }

  const runPromise = (async (): Promise<SePayApiSyncStatus> => {
    global.__ISSAC_SEPAY_API_COOLDOWN_UNTIL__ = Date.now() + COOLDOWN_MS

    const candidates = buildCandidateEndpoints(config.bankAccount)
    const cachedKey = global.__ISSAC_SEPAY_WORKING_ENDPOINT__
    const cachedCandidate = cachedKey ? candidates.find((c) => c.key === cachedKey) : undefined

    let chosenResult:
      | {
          key: SePayEndpointKey
          ok: boolean
          status: number
          endpoint: string
          transactions: NormalizedSePayApiTx[]
          error?: string
        }
      | null = null

    // Fast path: 1 single HTTP call to known-working SePay endpoint
    if (cachedCandidate) {
      const res = await fetchTransactionsFromEndpoint(cachedCandidate.url, config.apiKey)
      if (res.ok) {
        chosenResult = { key: cachedCandidate.key, ...res }
      } else {
        global.__ISSAC_SEPAY_WORKING_ENDPOINT__ = undefined
      }
    }

    // Parallel probe across endpoints only on cold start or when cached endpoint failed
    if (!chosenResult) {
      const settled = await Promise.all(
        candidates.map(async (c) => ({
          key: c.key,
          ...(await fetchTransactionsFromEndpoint(c.url, config.apiKey)),
        }))
      )
      chosenResult =
        settled.find((r) => r.ok && r.transactions.length > 0) ||
        settled.find((r) => r.ok) ||
        settled[0]
      if (chosenResult?.ok) {
        global.__ISSAC_SEPAY_WORKING_ENDPOINT__ = chosenResult.key
      }
    }

    const result = chosenResult!
    let matchedCount = 0

    if (result.ok && result.transactions.length > 0) {
      const intents = await FinancialStore.getPaymentIntentSummaries()
      const nonSuccessCodes = new Set(
        intents.filter((p) => p.status !== 'success').map((p) => p.paymentCode.toUpperCase())
      )

      const matchedBatch: Array<{
        sepayId: string | number
        paymentCode: string
        transferAmount: number
        content?: string
        transactionDate?: string
        sourceLabel?: string
        fromApiPull?: boolean
      }> = []
      const seenBatchCodes = new Set<string>()

      for (const tx of result.transactions) {
        if (tx.transferType !== 'in') continue

        const extracted =
          extractPaymentCode(tx.code || '') ||
          extractPaymentCode(tx.content) ||
          extractPaymentCode(tx.referenceNumber)
        if (!extracted) continue
        if (!nonSuccessCodes.has(extracted) || seenBatchCodes.has(extracted)) continue

        seenBatchCodes.add(extracted)
        matchedBatch.push({
          sepayId: tx.id,
          paymentCode: extracted,
          transferAmount: tx.amount,
          content: tx.content,
          transactionDate: tx.transactionDate,
          sourceLabel: 'SePay API Real-time',
          fromApiPull: true,
        })
      }

      if (matchedBatch.length > 0) {
        const batchOutcomes = await FinancialStore.processIncomingSePayPaymentsBatch(matchedBatch)
        const diagnosticLogs: SePayWebhookDiagnosticLog[] = []
        const updatedCodes: Array<{ paymentCode: string; status: string; campaignId?: string }> = []

        for (const proc of batchOutcomes) {
          if (proc.outcome === 'confirmed' || proc.outcome === 'disputed') {
            matchedCount += 1
            updatedCodes.push({
              paymentCode: proc.paymentCode,
              status: proc.intent?.status || (proc.outcome === 'confirmed' ? 'success' : 'disputed'),
              campaignId: proc.intent?.campaignId,
            })
            diagnosticLogs.push({
              receivedAt: new Date().toISOString(),
              httpStatus: 200,
              outcome: proc.outcome,
              transferType: 'in',
              transferAmount: proc.transferAmount,
              paymentCode: proc.paymentCode,
              sepayId: proc.sepayId,
              message: `[SePay API Sync] ${proc.message}`,
            })
          }
        }

        const sideEffects: Promise<void>[] = []
        if (diagnosticLogs.length > 0) {
          sideEffects.push(FinancialStore.recordWebhookLogsBatch(diagnosticLogs))
        }
        for (const evt of updatedCodes) {
          sideEffects.push(
            broadcastFinanceRealtimeEvent({
              type: 'payment_updated',
              paymentCode: evt.paymentCode,
              status: evt.status,
              campaignId: evt.campaignId,
            })
          )
        }
        if (sideEffects.length > 0) {
          await Promise.allSettled(sideEffects)
        }
      }
    }

    const endpointLabel = result.endpoint.includes('v2/transactions')
      ? 'userapi.sepay.vn/v2'
      : 'my.sepay.vn/userapi/v1'

    const syncStatus: SePayApiSyncStatus = {
      lastPullAt: new Date().toISOString(),
      httpStatus: result.status,
      endpointUsed: endpointLabel,
      transactionsFetched: result.transactions.length,
      matchedCount,
      error: result.ok ? null : result.error || `HTTP ${result.status}`,
    }

    await persistApiSyncStatus(
      syncStatus,
      force || matchedCount > 0 || Boolean(syncStatus.error)
    )
    return syncStatus
  })()

  global.__ISSAC_SEPAY_API_INFLIGHT__ = runPromise
  try {
    return await waitWithBudget(runPromise, maxWaitMs, getLastSePayApiSyncStatus)
  } finally {
    void runPromise.finally(() => {
      if (global.__ISSAC_SEPAY_API_INFLIGHT__ === runPromise) {
        global.__ISSAC_SEPAY_API_INFLIGHT__ = undefined
      }
    })
  }
}
