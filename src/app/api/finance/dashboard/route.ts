import { connection, NextResponse } from 'next/server'
import { getSePayConfig } from '@/lib/finance/sepay'
import { FinancialStore } from '@/lib/finance/store'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function GET() {
  await connection()
  try {
    const [stats, ledger, campaigns, expenses, auditLogs, intents, webhookLogs] = await Promise.all([
      FinancialStore.getDashboardStats(),
      FinancialStore.getLedgerEntries(),
      FinancialStore.getCampaigns(),
      FinancialStore.getExpenses(),
      FinancialStore.getAuditLogs(),
      FinancialStore.getPaymentIntentSummaries(),
      FinancialStore.getWebhookLogs(),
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
          webhookLogs,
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
