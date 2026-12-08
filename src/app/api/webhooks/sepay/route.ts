import { after, connection, NextResponse } from 'next/server'
import {
  extractPaymentCode,
  getSePayConfig,
  verifySePayWebhookSignature,
} from '@/lib/finance/sepay'
import { getLastSePayApiSyncStatus } from '@/lib/finance/sepaySync'
import { broadcastFinanceRealtimeEvent, FinancialStore } from '@/lib/finance/store'
import type { SePayWebhookPayload } from '@/types/finance'

function runAfterWebhookResponse(task: () => Promise<void>): void {
  try {
    after(task)
  } catch {
    void task()
  }
}

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function GET() {
  await connection()
  const config = getSePayConfig()
  const [recentWebhookLogs, apiSyncStatus] = await Promise.all([
    FinancialStore.getWebhookLogs(),
    getLastSePayApiSyncStatus(),
  ])

  return NextResponse.json(
    {
      status: 'active',
      service: 'iSSAC SePay Webhook Service',
      message:
        'Cổng webhook SePay đang hoạt động bình thường. Vui lòng gửi dữ liệu bằng phương thức POST từ SePay gateway.',
      storageMode: FinancialStore.isSupabasePersistent() ? 'supabase' : 'memory',
      sepayApiKeyConfigured: Boolean(config.apiKey && config.apiKey !== 'demo_sepay_api_key'),
      webhookSecretConfigured: Boolean(
        config.webhookSecret && config.webhookSecret !== 'issac_sepay_webhook_secret_2026'
      ),
      bankAccountConfigured: config.bankAccount,
      bankCodeConfigured: config.bankCode,
      apiSyncStatus,
      recentWebhookLogsCount: recentWebhookLogs.length,
      recentWebhookLogs,
      timestamp: new Date().toISOString(),
    },
    { headers: NO_STORE_HEADERS }
  )
}

export async function POST(request: Request) {
  try {
    // 1. Read raw body as text for HMAC verification
    const rawBody = await request.text()

    if (!rawBody) {
      await FinancialStore.recordWebhookLog({
        receivedAt: new Date().toISOString(),
        httpStatus: 400,
        outcome: 'bad_request',
        message: 'Empty body',
      })
      return NextResponse.json(
        { success: false, error: 'Empty body' },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    // 2. Read headers
    const authHeader = (request.headers.get('authorization') || '').trim()
    const authLower = authHeader.toLowerCase()
    const apiKeyFromHeader = authLower.startsWith('apikey ')
      ? authHeader.slice(7).trim()
      : authLower.startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : null

    const signature =
      request.headers.get('x-sepay-signature') ||
      request.headers.get('X-SePay-Signature') ||
      null

    const timestamp =
      request.headers.get('x-sepay-timestamp') ||
      request.headers.get('X-SePay-Timestamp') ||
      null

    const config = getSePayConfig()

    // 3. Authentication / Signature verification
    const hasCustomWebhookSecret = Boolean(
      config.webhookSecret && config.webhookSecret !== 'issac_sepay_webhook_secret_2026'
    )
    const hasCustomApiKey = Boolean(config.apiKey && config.apiKey !== 'demo_sepay_api_key')
    if (apiKeyFromHeader && (hasCustomApiKey || hasCustomWebhookSecret)) {
      const validKeys = new Set<string>()
      if (hasCustomApiKey) validKeys.add(config.apiKey)
      if (hasCustomWebhookSecret) validKeys.add(config.webhookSecret)
      if (!validKeys.has(apiKeyFromHeader)) {
        await FinancialStore.recordWebhookLog({
          receivedAt: new Date().toISOString(),
          httpStatus: 401,
          outcome: 'unauthorized',
          message: 'Invalid SePay API Key in Authorization header',
        })
        return NextResponse.json(
          { success: false, error: 'Invalid SePay API Key' },
          { status: 401, headers: NO_STORE_HEADERS }
        )
      }
    } else if (hasCustomWebhookSecret) {
      const sigCheck = verifySePayWebhookSignature({
        rawBody,
        signature,
        timestamp,
        secret: config.webhookSecret,
      })

      if (!sigCheck.isValid) {
        await FinancialStore.recordWebhookLog({
          receivedAt: new Date().toISOString(),
          httpStatus: 401,
          outcome: 'unauthorized',
          message: sigCheck.reason || 'Invalid HMAC signature',
        })
        return NextResponse.json(
          { success: false, error: sigCheck.reason || 'Invalid HMAC signature' },
          { status: 401, headers: NO_STORE_HEADERS }
        )
      }
    }

    // 4. Parse payload
    let payload: SePayWebhookPayload
    try {
      payload = JSON.parse(rawBody)
    } catch {
      await FinancialStore.recordWebhookLog({
        receivedAt: new Date().toISOString(),
        httpStatus: 400,
        outcome: 'bad_request',
        message: 'Invalid JSON body',
      })
      return NextResponse.json(
        { success: false, error: 'Invalid JSON body' },
        { status: 400, headers: NO_STORE_HEADERS }
      )
    }

    const transferType = String(payload.transferType || '').toLowerCase()
    const receivedAmount = Number(payload.transferAmount) || 0

    // 5. Transfer direction: must be incoming money ("in")
    if (transferType !== 'in') {
      await FinancialStore.recordWebhookLog({
        receivedAt: new Date().toISOString(),
        httpStatus: 200,
        outcome: 'ignored_outgoing',
        transferType,
        transferAmount: receivedAmount,
        sepayId: payload.id,
        message: 'Bỏ qua giao dịch tiền ra (transferType != in)',
      })
      return NextResponse.json(
        { success: true, message: 'Bỏ qua giao dịch tiền ra (transferType != in)' },
        { status: 200, headers: NO_STORE_HEADERS }
      )
    }

    // 6. Match payment code
    // Prioritize extracting exact ISSAC code from code/content/description before raw payload.code fallback
    const paymentCode =
      extractPaymentCode(payload.code || '') ||
      extractPaymentCode(payload.content || '') ||
      extractPaymentCode(payload.description || '') ||
      payload.code?.trim().toUpperCase() ||
      null

    if (!paymentCode) {
      await FinancialStore.recordUnmatchedSePayTransactionsBatch([
        {
          sepayId: payload.id,
          amount: receivedAmount,
          content: payload.content || payload.description || '',
          extractedCode: null,
          transactionDate: payload.transactionDate || new Date().toISOString(),
          accountNumber: payload.accountNumber,
          referenceNumber: payload.referenceCode,
          sourceLabel: 'SePay Webhook',
          reason: 'Chuyển khoản không chứa mã thanh toán ISSAC hợp lệ',
        },
      ])
      runAfterWebhookResponse(async () => {
        await Promise.allSettled([
          FinancialStore.recordWebhookLog({
            receivedAt: new Date().toISOString(),
            httpStatus: 200,
            outcome: 'unmatched',
            transferType,
            transferAmount: receivedAmount,
            paymentCode: null,
            sepayId: payload.id,
            message: 'Giao dịch không chứa mã thanh toán iSSAC hợp lệ. Đã lưu hàng đợi đối soát.',
          }),
          broadcastFinanceRealtimeEvent({ type: 'ledger_updated' }),
        ])
      })
      return NextResponse.json(
        {
          success: true,
          message: 'Giao dịch không chứa mã thanh toán iSSAC hợp lệ. Đã chuyển hàng đợi đối soát thủ công.',
        },
        { status: 200, headers: NO_STORE_HEADERS }
      )
    }

    // 7-11. Process atomically via shared FinancialStore processor
    const result = await FinancialStore.processIncomingSePayPayment({
      sepayId: payload.id,
      paymentCode,
      transferAmount: receivedAmount,
      content: payload.content || payload.description || '',
      transactionDate: payload.transactionDate,
      sourceLabel: 'SePay Webhook',
      fromApiPull: false,
    })

    if (result.outcome === 'unmatched') {
      await FinancialStore.recordUnmatchedSePayTransactionsBatch([
        {
          sepayId: payload.id,
          amount: receivedAmount,
          content: payload.content || payload.description || '',
          extractedCode: paymentCode,
          transactionDate: payload.transactionDate || new Date().toISOString(),
          accountNumber: payload.accountNumber,
          referenceNumber: payload.referenceCode,
          sourceLabel: 'SePay Webhook',
          reason: result.message,
        },
      ])
    }

    // Non-blocking diagnostic logging + instant Supabase Realtime push after webhook response
    runAfterWebhookResponse(async () => {
      const sideEffects: Promise<void>[] = [
        FinancialStore.recordWebhookLog({
          receivedAt: new Date().toISOString(),
          httpStatus: 200,
          outcome: result.outcome,
          transferType,
          transferAmount: receivedAmount,
          paymentCode,
          sepayId: payload.id,
          message:
            result.outcome === 'confirmed' && result.ledgerEntry
              ? `Xác nhận thành công ${receivedAmount.toLocaleString('vi-VN')}đ -> ${result.ledgerEntry.id}`
              : result.message,
        }),
      ]

      if (
        result.outcome === 'confirmed' ||
        result.outcome === 'disputed' ||
        result.outcome === 'unmatched' ||
        result.intent?.status === 'success'
      ) {
        sideEffects.push(
          broadcastFinanceRealtimeEvent({
            type: result.outcome === 'unmatched' ? 'ledger_updated' : 'payment_updated',
            paymentCode,
            status: result.intent?.status || (result.outcome === 'confirmed' ? 'success' : 'disputed'),
            campaignId: result.intent?.campaignId,
          })
        )
      }

      await Promise.allSettled(sideEffects)
    })

    return NextResponse.json(
      {
        success: true,
        message: result.message,
        ...(result.ledgerEntry ? { ledgerId: result.ledgerEntry.id } : {}),
      },
      { status: 200, headers: NO_STORE_HEADERS }
    )
  } catch (error: any) {
    console.error('Error handling SePay webhook:', error)
    await FinancialStore.recordWebhookLog({
      receivedAt: new Date().toISOString(),
      httpStatus: 500,
      outcome: 'error',
      message: error?.message || 'Internal Server Error',
    })
    return NextResponse.json(
      { success: false, error: error.message || 'Internal Server Error' },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}

