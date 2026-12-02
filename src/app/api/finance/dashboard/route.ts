import { connection, NextResponse } from 'next/server'
import { FinancialStore } from '@/lib/finance/store'

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
}

export async function GET() {
  await connection()
  try {
    const [stats, ledger, campaigns, expenses, auditLogs] = await Promise.all([
      FinancialStore.getDashboardStats(),
      FinancialStore.getLedgerEntries(),
      FinancialStore.getCampaigns(),
      FinancialStore.getExpenses(),
      FinancialStore.getAuditLogs(),
    ])

    return NextResponse.json(
      {
        success: true,
        data: {
          stats,
          ledger,
          campaigns,
          expenses,
          auditLogs,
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
