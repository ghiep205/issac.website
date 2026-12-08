import { connection, NextResponse } from 'next/server'
import { getSePayConfig } from '@/lib/finance/sepay'
import { syncRecentSePayTransactions } from '@/lib/finance/sepaySync'
import { extractFinanceActorFromHeaders, resolveFinanceActorPermissions } from '@/lib/finance/rbac'
import { FinancialStore } from '@/lib/finance/store'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function GET(request: Request) {
  await connection()
  try {
    const actor = extractFinanceActorFromHeaders(request.headers)
    if (actor) {
      const perms = resolveFinanceActorPermissions(actor)
      if (!perms.canViewFinance) {
        return NextResponse.json(
          {
            success: false,
            error: 'Chỉ Ban Chủ nhiệm và Core Ban Nhân sự mới có quyền xem Sổ cái & Quỹ CLB.',
          },
          { status: 403, headers: NO_STORE_HEADERS }
        )
      }
    }
    // Sync latest SePay transactions automatically (throttled & bounded so admin polling never hangs)
    const apiSyncStatus = await syncRecentSePayTransactions({ maxWaitMs: 2200 })

    // Auto-cancel/expire any pending/confirming intents whose countdown elapsed without receiving payment
    await FinancialStore.expireStalePaymentIntents()

    const [
      stats,
      ledger,
      campaigns,
      expenses,
      auditLogs,
      intents,
      unmatchedTransactions,
      webhookLogs,
      integrityAudit,
    ] = await Promise.all([
      FinancialStore.getDashboardStats(),
      FinancialStore.getLedgerEntries(),
      FinancialStore.getCampaigns(),
      FinancialStore.getExpenses(),
      FinancialStore.getAuditLogs(),
      FinancialStore.getPaymentIntentSummaries(),
      FinancialStore.getUnmatchedTransactions(),
      FinancialStore.getWebhookLogs(),
      FinancialStore.verifyLedgerIntegrity(),
    ])

    const sepayConfig = getSePayConfig()

    return NextResponse.json(
      {
        success: true,
        data: {
          stats,
          ledger,
          campaigns,
          expenses,
          auditLogs,
          intents,
          unmatchedTransactions,
          webhookLogs,
          integrityAudit,
          sepayStatus: {
            storageMode: FinancialStore.isSupabasePersistent() ? 'supabase' : 'memory',
            bankAccount: sepayConfig.bankAccount,
            bankCode: sepayConfig.bankCode,
            accountHolder: sepayConfig.accountHolder,
            apiKeyConfigured: Boolean(
              sepayConfig.apiKey && sepayConfig.apiKey !== 'demo_sepay_api_key'
            ),
            webhookSecretConfigured: Boolean(
              sepayConfig.webhookSecret &&
                sepayConfig.webhookSecret !== 'issac_sepay_webhook_secret_2026'
            ),
            apiSyncStatus,
          },
        },
      },
      { headers: NO_STORE_HEADERS }
    )
  } catch (error: any) {
    console.error('Error fetching finance dashboard data:', error)
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi tải dữ liệu tài chính' },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
