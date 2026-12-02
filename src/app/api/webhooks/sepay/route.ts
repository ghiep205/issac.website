import { connection, NextResponse } from 'next/server'
import {
  extractPaymentCode,
  getSePayConfig,
  verifySePayWebhookSignature,
} from '@/lib/finance/sepay'
import { FinancialStore } from '@/lib/finance/store'
import type { SePayWebhookPayload } from '@/types/finance'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function GET() {
  await connection()
  const config = getSePayConfig()
  const recentWebhookLogs = await FinancialStore.getWebhookLogs()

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
    if (apiKeyFromHeader && config.apiKey && config.apiKey !== 'demo_sepay_api_key') {
      if (apiKeyFromHeader !== config.apiKey) {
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
    } else if (config.webhookSecret && config.webhookSecret !== 'issac_sepay_webhook_secret_2026') {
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
      await FinancialStore.recordWebhookLog({
        receivedAt: new Date().toISOString(),
        httpStatus: 200,
        outcome: 'unmatched',
        transferType,
        transferAmount: receivedAmount,
        paymentCode: null,
        sepayId: payload.id,
        message: 'Giao dịch không chứa mã thanh toán iSSAC hợp lệ.',
      })
      return NextResponse.json(
        {
          success: true,
          message: 'Giao dịch không chứa mã thanh toán iSSAC hợp lệ. Chuyển đối soát thủ công.',
        },
        { status: 200, headers: NO_STORE_HEADERS }
      )
    }

    // 7. Find payment intent
    const intent = await FinancialStore.getPaymentIntentByCode(paymentCode)
    if (!intent) {
      // Record unmatched transaction into audit log for bookkeeping
      await FinancialStore.addAuditLogAndPersist({
        actor: 'SePay Webhook',
        actorRole: 'GATEWAY',
        action: 'GIAO_DỊCH_KHÔNG_KHỚP_MÃ',
        targetRecord: `SP-${payload.id}`,
        details: `Nhận ${receivedAmount.toLocaleString('vi-VN')}đ với nội dung "${payload.content || ''}" nhưng mã ${paymentCode} không có trong hệ thống.`,
      })

      await FinancialStore.recordWebhookLog({
        receivedAt: new Date().toISOString(),
        httpStatus: 200,
        outcome: 'unmatched',
        transferType,
        transferAmount: receivedAmount,
        paymentCode,
        sepayId: payload.id,
        message: `Không tìm thấy yêu cầu thanh toán với mã ${paymentCode}.`,
      })

      return NextResponse.json(
        {
          success: true,
          message: 'Không tìm thấy yêu cầu thanh toán tương ứng. Đã lưu nhật ký đối soát.',
        },
        { status: 200, headers: NO_STORE_HEADERS }
      )
    }

    // 8. Idempotency Check: if already confirmed, acknowledge without duplicate ledger entry
    if (intent.status === 'success') {
      await FinancialStore.recordWebhookLog({
        receivedAt: new Date().toISOString(),
        httpStatus: 200,
        outcome: 'duplicate',
        transferType,
        transferAmount: receivedAmount,
        paymentCode,
        sepayId: payload.id,
        message: `Giao dịch ${paymentCode} đã được xác nhận trước đó (Idempotent).`,
      })
      return NextResponse.json(
        {
          success: true,
          message: 'Giao dịch đã được ghi nhận thành công trước đó (Idempotent response).',
        },
        { status: 200, headers: NO_STORE_HEADERS }
      )
    }

    // 9. Exact amount verification
    const expectedAmount = Number(intent.amount)

    if (receivedAmount !== expectedAmount) {
      // Amount mismatch -> Route to manual reconciliation (disputed)
      intent.status = 'disputed'
      intent.sepayTransactionId = String(payload.id)
      intent.paidAmount = receivedAmount
      intent.disputeReason = `Sai lệch số tiền: Thực nhận ${receivedAmount.toLocaleString('vi-VN')}đ, dự kiến ${expectedAmount.toLocaleString('vi-VN')}đ`
      await FinancialStore.savePaymentIntent(intent)

      await FinancialStore.addAuditLogAndPersist({
        actor: 'SePay Webhook',
        actorRole: 'GATEWAY',
        action: 'LỆCH_SỐ_TIỀN_THANH_TOÁN',
        targetRecord: intent.id,
        details: `Thành viên ${intent.fullName} (${intent.studentId}) chuyển ${receivedAmount.toLocaleString('vi-VN')}đ thay vì ${expectedAmount.toLocaleString('vi-VN')}đ. Trạng thái: Cần đối soát.`,
      })

      await FinancialStore.recordWebhookLog({
        receivedAt: new Date().toISOString(),
        httpStatus: 200,
        outcome: 'disputed',
        transferType,
        transferAmount: receivedAmount,
        paymentCode,
        sepayId: payload.id,
        message: `Lệch số tiền: nhận ${receivedAmount}, dự kiến ${expectedAmount}.`,
      })

      return NextResponse.json(
        {
          success: true,
          message: 'Giao dịch sai lệch số tiền. Đã chuyển sang trạng thái chờ đối soát.',
        },
        { status: 200, headers: NO_STORE_HEADERS }
      )
    }

    // 10. Confirm payment intent
    intent.status = 'success'
    intent.sepayTransactionId = String(payload.id)
    intent.paidAmount = receivedAmount
    intent.paidAt = new Date().toISOString()
    await FinancialStore.savePaymentIntent(intent)

    // 11. Append-only ledger posting
    const ledgerEntry = await FinancialStore.addLedgerEntry({
      type: 'INCOME',
      category: 'fund_collection',
      categoryLabel: intent.campaignTitle,
      amount: receivedAmount,
      description: `${intent.campaignTitle} - ${intent.fullName} (${intent.studentId})`,
      memberCode: intent.memberCode,
      memberName: intent.fullName,
      campaignId: intent.campaignId,
      campaignTitle: intent.campaignTitle,
      paymentCode: intent.paymentCode,
      sepayTransactionId: `SP-${payload.id}`,
      status: 'confirmed',
      actor: 'SePay Webhook',
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
    })

    await FinancialStore.recordWebhookLog({
      receivedAt: new Date().toISOString(),
      httpStatus: 200,
      outcome: 'confirmed',
      transferType,
      transferAmount: receivedAmount,
      paymentCode,
      sepayId: payload.id,
      message: `Xác nhận thành công ${receivedAmount.toLocaleString('vi-VN')}đ -> ${ledgerEntry.id}`,
    })

    return NextResponse.json(
      {
        success: true,
        message: 'Thanh toán đã được xác nhận tự động và ghi vào sổ cái bất biến thành công.',
        ledgerId: ledgerEntry.id,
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

