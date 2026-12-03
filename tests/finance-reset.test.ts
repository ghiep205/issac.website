import { describe, expect, it } from 'vitest'
import { GENESIS_HASH } from '../src/lib/finance/hashChain'
import { FinancialStore, mergeFinanceStates } from '../src/lib/finance/store'
import { POST as resetRoutePost } from '../src/app/api/finance/reset/route'

describe('Finance Data Reset & Real-Time Clean Start', () => {
  it('honors higher resetEpoch in mergeFinanceStates without resurrecting stale local data', () => {
    const staleLocal = {
      campaigns: [
        {
          id: 'camp-old',
          slug: 'old-fund',
          title: 'Old Campaign',
          description: 'Old',
          defaultAmount: 2000,
          startDate: '2026-12-01T00:00:00.000Z',
          endDate: '2026-12-31T00:00:00.000Z',
          targetCount: 43,
          status: 'active' as const,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          createdBy: 'Admin',
        },
      ],
      intents: [],
      ledger: [],
      expenses: [],
      evidence: [],
      auditLogs: [],
      deletedIntentIds: ['old-deleted-intent'],
      resetEpoch: 0,
    }

    const wipedCloud = {
      campaigns: [],
      intents: [],
      ledger: [],
      expenses: [],
      evidence: [],
      auditLogs: [],
      deletedIntentIds: [],
      resetEpoch: 1796286500000,
    }

    const mergedFromCloud = mergeFinanceStates(wipedCloud, staleLocal)
    expect(mergedFromCloud.resetEpoch).toBe(1796286500000)
    expect(mergedFromCloud.campaigns).toHaveLength(0)
    expect(mergedFromCloud.deletedIntentIds).toHaveLength(0)

    const mergedFromLocalReset = mergeFinanceStates(staleLocal, wipedCloud)
    expect(mergedFromLocalReset.resetEpoch).toBe(1796286500000)
    expect(mergedFromLocalReset.campaigns).toHaveLength(0)
  })

  it('rejects /api/finance/reset without confirm: true and resets to 0đ when confirmed', async () => {
    const badRes = await resetRoutePost(
      new Request('http://localhost/api/finance/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    )
    expect(badRes.status).toBe(400)

    const okRes = await resetRoutePost(
      new Request('http://localhost/api/finance/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true, actor: 'Chủ nhiệm Test' }),
      })
    )
    expect(okRes.status).toBe(200)
    const okJson = await okRes.json()
    expect(okJson.success).toBe(true)
    expect(okJson.data.stats.balance).toBe(0)
    expect(okJson.data.stats.totalIncome).toBe(0)
    expect(okJson.data.stats.totalExpense).toBe(0)
    expect(okJson.data.stats.totalTransactions).toBe(0)
    expect(okJson.data.stats.activeCampaignsCount).toBe(0)

    expect(await FinancialStore.getCampaigns()).toHaveLength(0)
    expect(await FinancialStore.getLedgerEntries()).toHaveLength(0)
    expect(await FinancialStore.getExpenses()).toHaveLength(0)
    expect(await FinancialStore.getAuditLogs()).toHaveLength(0)
    expect(await FinancialStore.getPaymentIntentSummaries()).toHaveLength(0)

    const emptyIntegrity = await FinancialStore.verifyLedgerIntegrity()
    expect(emptyIntegrity.valid).toBe(true)
    expect(emptyIntegrity.totalEntries).toBe(0)
  })

  it('starts clean at BT-00001 for manual starting balance and real-time SePay campaign after reset', async () => {
    await FinancialStore.resetAllFinanceData('Chủ nhiệm CLB')

    const startingBalance = await FinancialStore.addManualLedgerAdjustment({
      direction: 'increase',
      amount: 5500000,
      reason: 'Số dư quỹ CLB thực tế đầu kỳ',
      actor: 'Giang Lê Hiệp (Chủ nhiệm CLB)',
    })

    expect(startingBalance.id).toBe('BT-00001')
    expect(startingBalance.entryNumber).toBe(1)
    expect(startingBalance.previousHash).toBe(GENESIS_HASH)

    const campaign = await FinancialStore.createCampaign({
      slug: 'quy-hoat-dong-thang-12',
      title: 'Quỹ Hoạt Động Tháng 12',
      defaultAmount: 50000,
      description: 'Đóng quỹ thực tế',
      campaignType: 'fund',
      startDate: '2026-12-03T00:00:00.000Z',
      endDate: '2026-12-31T23:59:59.000Z',
      targetCount: 43,
      status: 'active',
      createdBy: 'Ban Chủ nhiệm',
    })

    const paymentCode = 'ISSACLIVE0001'
    await FinancialStore.createPaymentIntentWithAudit(
      {
        id: 'PI-RESET-LIVE-01',
        campaignId: campaign.id,
        campaignSlug: campaign.slug,
        campaignTitle: campaign.title,
        memberCode: 'TV-002',
        fullName: 'Giang Lê Hiệp',
        studentId: '23070691',
        email: 'glhiep@vnuis.edu.vn',
        phone: '0374140705',
        amount: 50000,
        paymentCode,
        qrUrl: 'https://vietqr.app/img?test',
        status: 'pending',
        expiresAt: '2026-12-03T19:00:00.000Z',
        createdAt: '2026-12-03T18:00:00.000Z',
        updatedAt: '2026-12-03T18:00:00.000Z',
      },
      {
        actor: 'Giang Lê Hiệp',
        actorRole: 'Thành viên',
        action: 'CREATE_PAYMENT_INTENT',
        targetRecord: paymentCode,
        details: 'Khởi tạo QR thanh toán quỹ sau reset',
      }
    )

    const webhookResult = await FinancialStore.processIncomingSePayPayment({
      sepayId: 'SP-RESET-LIVE-01',
      paymentCode,
      transferAmount: 50000,
      content: `Chuyen khoan ${paymentCode}`,
      transactionDate: '2026-12-03 18:05:00',
    })

    expect(webhookResult.outcome).toBe('confirmed')

    const entries = await FinancialStore.getLedgerEntries()
    expect(entries).toHaveLength(2)
    expect(entries[1].id).toBe('BT-00002')
    expect(entries[1].previousHash).toBe(entries[0].currentHash)

    const stats = await FinancialStore.getDashboardStats()
    expect(stats.totalIncome).toBe(5550000)
    expect(stats.totalExpense).toBe(0)
    expect(stats.balance).toBe(5550000)
    expect(stats.activeCampaignsCount).toBe(1)
    expect(stats.paidMembersCount).toBe(1)

    const integrity = await FinancialStore.verifyLedgerIntegrity()
    expect(integrity.valid).toBe(true)
    expect(integrity.totalEntries).toBe(2)
  })
})
