import crypto from 'crypto'
import { describe, expect, it } from 'vitest'
import {
  GENESIS_HASH,
  calculateEntryHash,
  verifyLedgerIntegrity,
} from '../src/lib/finance/hashChain'
import {
  extractPaymentCode,
  generatePaymentCode,
  generateVietQrUrl,
  verifySePayWebhookSignature,
} from '../src/lib/finance/sepay'
import {
  FinancialStore,
  mergeFinanceStates,
  normalizeCampaignSlug,
} from '../src/lib/finance/store'
import { normalizeSePayTransaction } from '../src/lib/finance/sepaySync'
import {
  normalizeEmail,
  normalizePhoneNumber,
  normalizeStudentId,
  normalizeVietnameseString,
  verifyClubMemberIdentity,
} from '../src/lib/finance/verifyMember'
import type { FinancialLedgerEntry } from '../src/types/finance'

describe('1. Member Identity Verification (4 Required Fields)', () => {
  it('normalizes Vietnamese Unicode NFC, phone numbers, emails, and MSSV', () => {
    expect(normalizeVietnameseString('  Giang   Lê   Hiệp  ')).toBe('giang lê hiệp')
    expect(normalizePhoneNumber('+84374140705')).toBe('0374140705')
    expect(normalizePhoneNumber('037-414-0705')).toBe('0374140705')
    expect(normalizeEmail('  GLHIEP@VNUIS.EDU.VN  ')).toBe('glhiep@vnuis.edu.vn')
    expect(normalizeStudentId('  23070691  ')).toBe('23070691')
  })

  it('verifies valid official member Giang Lê Hiệp successfully', () => {
    const result = verifyClubMemberIdentity({
      fullName: 'Giang Lê Hiệp',
      studentId: '23070691',
      email: 'glhiep@vnuis.edu.vn',
      phone: '0374140705',
    })

    expect(result.isValid).toBe(true)
    expect(result.member?.fullName).toBe('Giang Lê Hiệp')
    expect(result.member?.studentId).toBe('23070691')
  })

  it('rejects verification if any of the 4 fields is missing or mismatched', () => {
    // Wrong phone number
    const wrongPhone = verifyClubMemberIdentity({
      fullName: 'Giang Lê Hiệp',
      studentId: '23070691',
      email: 'glhiep@vnuis.edu.vn',
      phone: '0999999999',
    })
    expect(wrongPhone.isValid).toBe(false)
    expect(wrongPhone.errorMessage).toContain('không khớp với danh sách thành viên')

    // Wrong email
    const wrongEmail = verifyClubMemberIdentity({
      fullName: 'Giang Lê Hiệp',
      studentId: '23070691',
      email: 'attacker@gmail.com',
      phone: '0374140705',
    })
    expect(wrongEmail.isValid).toBe(false)

    // Missing field
    const missingField = verifyClubMemberIdentity({
      fullName: 'Giang Lê Hiệp',
      studentId: '',
      email: 'glhiep@vnuis.edu.vn',
      phone: '0374140705',
    })
    expect(missingField.isValid).toBe(false)
  })
})

describe('2. VietQR & Cryptographic Payment Code', () => {
  it('generates random single-use reference codes starting with ISSAC', () => {
    const code1 = generatePaymentCode()
    const code2 = generatePaymentCode()

    expect(code1).toMatch(/^ISSAC[2-9A-Z]{8}$/)
    expect(code2).toMatch(/^ISSAC[2-9A-Z]{8}$/)
    expect(code1).not.toBe(code2)
  })

  it('builds valid dynamic VietQR URL with SePay format', () => {
    const qrUrl = generateVietQrUrl({
      bankAccount: '0374140705',
      bankCode: 'MB',
      amount: 100000,
      paymentCode: 'ISSAC8F3K9P2A',
    })

    expect(qrUrl).toBe(
      'https://vietqr.app/img?acc=0374140705&bank=MB&amount=100000&des=ISSAC8F3K9P2A&template=compact'
    )
  })

  it('extracts payment code accurately from transfer descriptions', () => {
    const memo = 'IBFT MBVCB.091234.GLHIEP chuyen tien quy ISSAC8F3K9P2A xong nhe'
    const code = extractPaymentCode(memo)
    expect(code).toBe('ISSAC8F3K9P2A')
  })
})

describe('3. SePay Webhook HMAC-SHA256 & Replay Protection', () => {
  const secret = 'test_sepay_secret_key_123'

  it('verifies valid HMAC signature and fresh timestamp', () => {
    const rawBody = JSON.stringify({
      id: 998877,
      transferType: 'in',
      transferAmount: 100000,
      content: 'Dong quy ISSAC8F3K9P2A',
    })
    const timestamp = Date.now().toString()
    const signature = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}.${rawBody}`)
      .digest('hex')

    const result = verifySePayWebhookSignature({
      rawBody,
      signature,
      timestamp,
      secret,
    })

    expect(result.isValid).toBe(true)
  })

  it('rejects tampered body or invalid signature', () => {
    const rawBody = JSON.stringify({ transferAmount: 100000 })
    const timestamp = Date.now().toString()
    const signature = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}.${rawBody}`)
      .digest('hex')

    // Tampered body
    const tamperedBody = JSON.stringify({ transferAmount: 1000000 })
    const result = verifySePayWebhookSignature({
      rawBody: tamperedBody,
      signature,
      timestamp,
      secret,
    })

    expect(result.isValid).toBe(false)
  })

  it('rejects replay attack with stale timestamp (> 10 mins)', () => {
    const rawBody = JSON.stringify({ transferAmount: 100000 })
    const staleTimestamp = (Date.now() - 15 * 60 * 1000).toString() // 15 mins ago
    const signature = crypto
      .createHmac('sha256', secret)
      .update(`${staleTimestamp}.${rawBody}`)
      .digest('hex')

    const result = verifySePayWebhookSignature({
      rawBody,
      signature,
      timestamp: staleTimestamp,
      secret,
    })

    expect(result.isValid).toBe(false)
    expect(result.reason).toContain('tấn công phát lại')
  })
})

describe('4. Append-Only Financial Ledger & Cryptographic Hash Chaining', () => {
  it('builds a cryptographically chained ledger and passes full integrity audit', async () => {
    const entries = await FinancialStore.getLedgerEntries()
    expect(entries.length).toBeGreaterThanOrEqual(5)

    const audit = verifyLedgerIntegrity(entries)
    expect(audit.valid).toBe(true)
    expect(entries[0].previousHash).toBe(GENESIS_HASH)
  })

  it('detects tampering immediately if any historical ledger entry is altered', async () => {
    const entries = await FinancialStore.getLedgerEntries()
    const tamperedEntries: FinancialLedgerEntry[] = JSON.parse(JSON.stringify(entries))

    // Attacker tampers row #2 amount
    tamperedEntries[1].amount = 99999999

    const audit = verifyLedgerIntegrity(tamperedEntries)
    expect(audit.valid).toBe(false)
    expect(audit.reason).toContain('Dữ liệu bị can thiệp tại bản ghi #2')
  })

  it('supports non-destructive adjustment entry without deleting or editing old records', async () => {
    const initialCount = (await FinancialStore.getLedgerEntries()).length

    const adjustment = await FinancialStore.addAdjustmentEntry({
      referenceEntryId: 'BT-00128',
      reason: 'Điều chỉnh phân loại theo quyết định BCN',
      adjustmentAmount: 0,
      type: 'ADJUSTMENT',
      category: 'reversal',
      actor: 'Giang Lê Hiệp (BCN)',
    })

    expect(adjustment.id).toBeDefined()
    expect(adjustment.referenceEntryId).toBe('BT-00128')
    expect(adjustment.status).toBe('adjusted')

    const newEntries = await FinancialStore.getLedgerEntries()
    expect(newEntries.length).toBe(initialCount + 1)

    const audit = verifyLedgerIntegrity(newEntries)
    expect(audit.valid).toBe(true)
  })
})

describe('5. Segregation of Duties in Expense Management', () => {
  it('blocks creator from approving their own expense request', async () => {
    const expense = await FinancialStore.createExpenseRequest({
      category: 'materials',
      categoryLabel: 'Chi vật tư sự kiện',
      amount: 500000,
      reason: 'Mua văn phòng phẩm cho workshop',
      description: 'Bút, sổ tay và tài liệu in',
      recipient: 'Nhà sách Tiền Phong',
      creatorId: '23070691',
      creatorName: 'Giang Lê Hiệp',
      creatorRole: 'Phó chủ nhiệm',
    })

    // Same person attempts to approve
    await expect(
      FinancialStore.approveExpenseRequest({
        expenseId: expense.id,
        approverId: '23070691', // Same ID as creator!
        approverName: 'Giang Lê Hiệp',
        approverRole: 'Phó chủ nhiệm',
      })
    ).rejects.toThrow('phân tách nhiệm vụ')
  })

  it('allows approval by an independent authorized approver and automatically creates EXPENSE ledger entry', async () => {
    const expense = await FinancialStore.createExpenseRequest({
      category: 'food_drink',
      categoryLabel: 'Teambuilding',
      amount: 300000,
      reason: 'Teabreak sinh hoạt',
      description: 'Bánh ngọt và trà hoa quả',
      recipient: 'Tiệm bánh Tous Les Jours',
      creatorId: '25070407',
      creatorName: 'Vũ Đình Hải',
      creatorRole: 'Phó ban',
    })

    // Independent approver
    const approvedExpense = await FinancialStore.approveExpenseRequest({
      expenseId: expense.id,
      approverId: '22073125', // Different person
      approverName: 'Nguyễn Trịnh Minh Trang',
      approverRole: 'Phó chủ nhiệm',
    })

    expect(approvedExpense.status).toBe('approved')
    expect(approvedExpense.ledgerEntryId).toBeDefined()

    // Verify ledger integrity after auto-posting
    const entries = await FinancialStore.getLedgerEntries()
    const audit = verifyLedgerIntegrity(entries)
    expect(audit.valid).toBe(true)
  })
})

describe('6. SePay Real-Time Code Extraction & Cloud State Merge', () => {
  it('extracts exact 8-char ISSAC code even when banks append trace tokens without spaces', () => {
    expect(extractPaymentCode('MBVCB.123456.ISSAC7BH99SP9.CT tu 0374')).toBe('ISSAC7BH99SP9')
    expect(extractPaymentCode('ISSAC7BH99SP9-Ma giao dich Trace123')).toBe('ISSAC7BH99SP9')
    expect(extractPaymentCode('ISSAC7BH99SP9FT2633500123')).toBe('ISSAC7BH99SP9')
  })

  it('merges cloud and local finance states without overwriting new campaigns, paid intents, or ledger entries', () => {
    const cloud = {
      campaigns: [
        {
          id: 'camp-1',
          slug: 'quy',
          title: 'Quy 1',
          description: '',
          defaultAmount: 2000,
          startDate: '2026-12-01T00:00:00Z',
          endDate: '2026-12-31T00:00:00Z',
          targetCount: 47,
          status: 'active' as const,
          isFrozen: false,
          createdBy: 'Admin',
          createdAt: '2026-12-01T10:00:00Z',
          updatedAt: '2026-12-01T10:00:00Z',
        },
      ],
      intents: [
        {
          id: 'PI-1',
          campaignId: 'camp-1',
          campaignSlug: 'quy',
          campaignTitle: 'Quy 1',
          memberCode: 'TV-002',
          fullName: 'Giang Le Hiep',
          studentId: '23070691',
          email: 'glhiep@vnuis.edu.vn',
          phone: '0374140705',
          amount: 2000,
          paymentCode: 'ISSAC7BH99SP9',
          qrUrl: 'https://vietqr.app/test',
          status: 'pending' as const,
          expiresAt: '2026-12-01T12:15:00Z',
          createdAt: '2026-12-01T12:00:00Z',
          updatedAt: '2026-12-01T12:00:00Z',
        },
        {
          id: 'PI-2',
          campaignId: 'camp-1',
          campaignSlug: 'quy',
          campaignTitle: 'Quy 1',
          memberCode: 'TV-005',
          fullName: 'Vu Dinh Hai',
          studentId: '25070407',
          email: 'hai@vnuis.edu.vn',
          phone: '0911111111',
          amount: 2000,
          paymentCode: 'ISSAC9D4L2M8E',
          qrUrl: 'https://vietqr.app/test2',
          status: 'pending' as const,
          expiresAt: '2026-12-01T12:20:00Z',
          createdAt: '2026-12-01T12:05:00Z',
          updatedAt: '2026-12-01T12:05:00Z',
        },
      ],
      ledger: [],
      expenses: [],
      evidence: [],
      auditLogs: [],
    }

    // Stale local state only knows PI-1, which webhook just confirmed as success
    const local = {
      campaigns: [],
      intents: [
        {
          ...cloud.intents[0],
          status: 'success' as const,
          paidAmount: 2000,
          sepayTransactionId: '998877',
          updatedAt: '2026-12-01T12:01:00Z',
        },
      ],
      ledger: [],
      expenses: [],
      evidence: [],
      auditLogs: [],
    }

    const merged = mergeFinanceStates(cloud, local)
    expect(merged.campaigns.map((c) => c.id)).toContain('camp-1')
    expect(merged.intents).toHaveLength(2)
    expect(merged.intents.find((i) => i.id === 'PI-1')?.status).toBe('success')
    expect(merged.intents.find((i) => i.id === 'PI-2')?.paymentCode).toBe('ISSAC9D4L2M8E')

    // Even if cloud later writes stale 'pending' PI-1 while local has 'success', 'success' wins
    const reverseMerged = mergeFinanceStates(
      { ...cloud, intents: [cloud.intents[0]] },
      merged
    )
    expect(reverseMerged.intents.find((i) => i.id === 'PI-1')?.status).toBe('success')
  })
})

describe('7. Ledger Adjustment & Disputed SePay Reconciliation', () => {
  it('adds manual increase/decrease ledger adjustment, updates club balance, and keeps hash chain intact', async () => {
    const beforeStats = await FinancialStore.getDashboardStats()

    const incEntry = await FinancialStore.addManualLedgerAdjustment({
      direction: 'increase',
      amount: 50000,
      reason: 'Bổ sung thu quỹ sau đối soát',
      memberCode: 'TV-002',
      memberName: 'Giang Lê Hiệp',
      actor: 'Giang Lê Hiệp (BCN)',
    })

    expect(incEntry.type).toBe('INCOME')
    expect(incEntry.status).toBe('adjusted')

    const afterIncStats = await FinancialStore.getDashboardStats()
    expect(afterIncStats.totalIncome).toBe(beforeStats.totalIncome + 50000)
    expect(afterIncStats.balance).toBe(beforeStats.balance + 50000)
    expect(afterIncStats.totalTransactions).toBe(beforeStats.totalTransactions + 1)

    const decEntry = await FinancialStore.addManualLedgerAdjustment({
      direction: 'decrease',
      amount: 20000,
      reason: 'Hoàn nhầm khoản chuyển thừa',
      actor: 'Giang Lê Hiệp (BCN)',
    })

    expect(decEntry.type).toBe('EXPENSE')
    expect(decEntry.status).toBe('adjusted')

    const afterDecStats = await FinancialStore.getDashboardStats()
    expect(afterDecStats.totalExpense).toBe(beforeStats.totalExpense + 20000)
    expect(afterDecStats.balance).toBe(beforeStats.balance + 30000)

    const audit = await FinancialStore.verifyLedgerIntegrity()
    expect(audit.valid).toBe(true)
  })

  it('reconciles a disputed SePay payment intent into paid member list, posts INCOME to ledger, and increases balance', async () => {
    const code = 'ISSACRECON99'
    await FinancialStore.savePaymentIntent({
      id: 'PI-DISPUTED-1',
      campaignId: 'camp-nov-2026',
      campaignSlug: 'quy-thang-11-2026',
      campaignTitle: 'Quỹ sinh hoạt tháng 11/2026',
      memberCode: 'TV-009',
      fullName: 'Thành Viên Đối Soát',
      studentId: '23079999',
      email: 'test@vnuis.edu.vn',
      phone: '0370009999',
      amount: 100000,
      paymentCode: code,
      qrUrl: 'https://vietqr.app/test',
      status: 'disputed',
      paidAmount: 2000,
      sepayTransactionId: 'SP-991122',
      disputeReason: 'Sai lệch số tiền',
      expiresAt: '2026-12-31T23:59:59Z',
      createdAt: '2026-12-01T10:00:00Z',
      updatedAt: '2026-12-01T10:05:00Z',
    })

    const beforeStats = await FinancialStore.getDashboardStats()
    const { intent, ledgerEntry } = await FinancialStore.reconcilePaymentIntent({
      intentId: 'PI-DISPUTED-1',
      adjustedAmount: 2000,
      reason: 'Chấp nhận số tiền test 2.000đ',
      actor: 'Giang Lê Hiệp (BCN)',
    })

    expect(intent.status).toBe('success')
    expect(intent.paidAmount).toBe(2000)
    expect(ledgerEntry.type).toBe('INCOME')
    expect(ledgerEntry.status).toBe('adjusted')
    expect(ledgerEntry.amount).toBe(2000)
    expect(ledgerEntry.paymentCode).toBe(code)

    const afterStats = await FinancialStore.getDashboardStats()
    expect(afterStats.totalIncome).toBe(beforeStats.totalIncome + 2000)
    expect(afterStats.balance).toBe(beforeStats.balance + 2000)
    expect(afterStats.paidMembersCount).toBe(beforeStats.paidMembersCount + 1)
    expect(afterStats.pendingReconciliationCount).toBe(beforeStats.pendingReconciliationCount - 1)

    const summaries = await FinancialStore.getPaymentIntentSummaries()
    const matchedSummary = summaries.find((s) => s.paymentCode === code)
    expect(matchedSummary?.status).toBe('success')
    expect(matchedSummary?.paidAmount).toBe(2000)
  })
})

describe('8. Unified SePay Real-Time Processor, Blockchain Link & API v1/v2 Normalization', () => {
  it('normalizes both SePay UserAPI v1 and v2 transaction payloads cleanly', () => {
    const v1 = normalizeSePayTransaction({
      id: '49682',
      bank_brand_name: 'MB',
      account_number: '1472058888',
      transaction_date: '2026-12-02 09:30:00',
      amount_out: '0.00',
      amount_in: '2000.00',
      transaction_content: 'ISSACABC23456 chuyen quy',
      reference_number: 'FT26336',
      code: null,
    })
    expect(v1?.id).toBe('49682')
    expect(v1?.transferType).toBe('in')
    expect(v1?.amount).toBe(2000)
    expect(v1?.content).toContain('ISSACABC23456')

    const v2 = normalizeSePayTransaction({
      id: 'uuid-tx-222',
      transfer_type: 'in',
      amount_in: 5000,
      amount_out: 0,
      transaction_content: 'ISSACXYZ89234',
      transaction_date: '2026-12-02 09:35:00',
      account_number: '1472058888',
    })
    expect(v2?.id).toBe('uuid-tx-222')
    expect(v2?.transferType).toBe('in')
    expect(v2?.amount).toBe(5000)
  })

  it('atomically confirms matching SePay transfer, chains SHA-256 ledger block, and blocks duplicate replays', async () => {
    const code = 'ISSACLIVE8899'
    await FinancialStore.savePaymentIntent({
      id: 'PI-LIVE-8899',
      campaignId: 'camp-nov-2026',
      campaignSlug: 'quy-thang-11-2026',
      campaignTitle: 'Quỹ sinh hoạt tháng 11/2026',
      memberCode: 'TV-002',
      fullName: 'Giang Lê Hiệp',
      studentId: '23070691',
      email: 'glhiep@vnuis.edu.vn',
      phone: '0374140705',
      amount: 2000,
      paymentCode: code,
      qrUrl: 'https://vietqr.app/test-live',
      status: 'pending',
      expiresAt: '2026-12-31T23:59:59Z',
      createdAt: '2026-12-02T02:00:00Z',
      updatedAt: '2026-12-02T02:00:00Z',
    })

    const beforeStats = await FinancialStore.getDashboardStats()

    const first = await FinancialStore.processIncomingSePayPayment({
      sepayId: 'SP-889911',
      paymentCode: code,
      transferAmount: 2000,
      content: `Chuyen tien ${code}`,
      sourceLabel: 'SePay API Real-time',
      fromApiPull: true,
    })

    expect(first.outcome).toBe('confirmed')
    expect(first.intent?.status).toBe('success')
    expect(first.ledgerEntry?.type).toBe('INCOME')
    expect(first.ledgerEntry?.paymentCode).toBe(code)
    expect(first.ledgerEntry?.currentHash).toMatch(/^[0-9a-f]{64}$/)

    // Ledger lookup returns exact blockchain block
    const block = await FinancialStore.getLedgerEntryByPaymentCode(code)
    expect(block?.id).toBe(first.ledgerEntry?.id)
    expect(block?.currentHash).toBe(first.ledgerEntry?.currentHash)

    // Repeat call is strictly idempotent
    const replay = await FinancialStore.processIncomingSePayPayment({
      sepayId: 'SP-889911',
      paymentCode: code,
      transferAmount: 2000,
      content: `Chuyen tien ${code}`,
      sourceLabel: 'SePay API Real-time',
      fromApiPull: true,
    })
    expect(replay.outcome).toBe('duplicate')

    const afterStats = await FinancialStore.getDashboardStats()
    expect(afterStats.totalIncome).toBe(beforeStats.totalIncome + 2000)
    expect(afterStats.balance).toBe(beforeStats.balance + 2000)

    const audit = await FinancialStore.verifyLedgerIntegrity()
    expect(audit.valid).toBe(true)
  })
})

describe('9. Unique Campaign Slugs, Event Categorization & Cross-Campaign Payment Isolation', () => {
  it('normalizes Vietnamese campaign titles and deduplicates slugs cleanly', async () => {
    expect(normalizeCampaignSlug('Phí sự kiện: Gala Tháng 12')).toBe('phi-su-kien-gala-thang-12')
    expect(normalizeCampaignSlug('/dong-quy/su-kien-gala/')).toBe('su-kien-gala')

    const c1 = await FinancialStore.createCampaign({
      slug: 'Quỹ tháng 12',
      title: 'Quỹ tháng 12',
      defaultAmount: 2000,
      startDate: '2026-12-01T00:00:00Z',
      endDate: '2026-12-31T23:59:59Z',
      targetCount: 47,
      status: 'active',
      createdBy: 'Admin',
    })
    expect(c1.slug).toBe('quy-thang-12')
    expect(c1.campaignType).toBe('fund')

    const c2 = await FinancialStore.createCampaign({
      slug: 'quy-thang-12',
      title: 'Phí sự kiện Gala tháng 12',
      campaignType: 'event',
      eventId: 'evt-gala-12',
      defaultAmount: 50000,
      startDate: '2026-12-01T00:00:00Z',
      endDate: '2026-12-31T23:59:59Z',
      targetCount: 47,
      status: 'active',
      createdBy: 'Admin',
    })
    expect(c2.slug).toBe('quy-thang-12-2')
    expect(c2.campaignType).toBe('event')
    expect(c2.eventId).toBe('evt-gala-12')

    const fetchedC2 = await FinancialStore.getCampaignBySlug(c2.slug, c2.id)
    expect(fetchedC2?.id).toBe(c2.id)
    expect(fetchedC2?.defaultAmount).toBe(50000)

    // Paying for c1 does NOT mark c2 as alreadyPaid for the same studentId!
    await FinancialStore.savePaymentIntent({
      id: 'PI-ISO-C1',
      campaignId: c1.id,
      campaignSlug: c1.slug,
      campaignTitle: c1.title,
      memberCode: 'TV-002',
      fullName: 'Giang Lê Hiệp',
      studentId: '23070691',
      email: 'glhiep@vnuis.edu.vn',
      phone: '0374140705',
      amount: c1.defaultAmount,
      paymentCode: 'ISSACISO1111',
      qrUrl: 'https://vietqr.app/c1',
      status: 'success',
      expiresAt: '2026-12-31T23:59:59Z',
      createdAt: '2026-12-02T01:00:00Z',
      updatedAt: '2026-12-02T01:00:00Z',
    })

    const paidForC1 = await FinancialStore.getSuccessIntentForMember(c1.id, '23070691')
    const paidForC2 = await FinancialStore.getSuccessIntentForMember(c2.id, '23070691')
    expect(paidForC1?.id).toBe('PI-ISO-C1')
    expect(paidForC2).toBeNull()
  })
})

describe('10. High-Concurrency Real-Time Confirmation, Batching & Zero Drop Merge', () => {
  it('processes concurrent batch confirmations atomically and returns payment+block in single read', async () => {
    const codeA = 'ISSACCONC1111'
    const codeB = 'ISSACCONC2222'

    await FinancialStore.createPaymentIntentWithAudit(
      {
        id: 'PI-CONC-1',
        campaignId: 'camp-nov-2026',
        campaignSlug: 'quy-thang-11-2026',
        campaignTitle: 'Quỹ sinh hoạt tháng 11/2026',
        memberCode: 'TV-002',
        fullName: 'Giang Lê Hiệp',
        studentId: '23070691',
        email: 'glhiep@vnuis.edu.vn',
        phone: '0374140705',
        amount: 2000,
        paymentCode: codeA,
        qrUrl: 'https://vietqr.app/a',
        status: 'pending',
        expiresAt: '2026-12-31T23:59:59Z',
        createdAt: '2026-12-02T03:00:00Z',
        updatedAt: '2026-12-02T03:00:00Z',
      },
      {
        actor: 'Giang Lê Hiệp (23070691)',
        actorRole: 'MEMBER',
        action: 'TẠO_MÃ_THANH_TOÁN',
        targetRecord: codeA,
        details: 'Single-write createPaymentIntentWithAudit test',
      }
    )

    await FinancialStore.createPaymentIntentWithAudit(
      {
        id: 'PI-CONC-2',
        campaignId: 'camp-nov-2026',
        campaignSlug: 'quy-thang-11-2026',
        campaignTitle: 'Quỹ sinh hoạt tháng 11/2026',
        memberCode: 'TV-005',
        fullName: 'Vũ Đình Hải',
        studentId: '25070407',
        email: 'hai@vnuis.edu.vn',
        phone: '0911111111',
        amount: 3000,
        paymentCode: codeB,
        qrUrl: 'https://vietqr.app/b',
        status: 'pending',
        expiresAt: '2026-12-31T23:59:59Z',
        createdAt: '2026-12-02T03:00:01Z',
        updatedAt: '2026-12-02T03:00:01Z',
      },
      {
        actor: 'Vũ Đình Hải (25070407)',
        actorRole: 'MEMBER',
        action: 'TẠO_MÃ_THANH_TOÁN',
        targetRecord: codeB,
        details: 'Single-write createPaymentIntentWithAudit test',
      }
    )

    const beforeStats = await FinancialStore.getDashboardStats()

    const outcomes = await FinancialStore.processIncomingSePayPaymentsBatch([
      {
        sepayId: 'SP-BATCH-1',
        paymentCode: codeA,
        transferAmount: 2000,
        content: codeA,
        sourceLabel: 'SePay API Real-time',
        fromApiPull: true,
      },
      {
        sepayId: 'SP-BATCH-2',
        paymentCode: codeB,
        transferAmount: 3000,
        content: codeB,
        sourceLabel: 'SePay API Real-time',
        fromApiPull: true,
      },
    ])

    expect(outcomes).toHaveLength(2)
    expect(outcomes[0].outcome).toBe('confirmed')
    expect(outcomes[1].outcome).toBe('confirmed')
    expect(outcomes[0].ledgerEntry?.id).not.toBe(outcomes[1].ledgerEntry?.id)

    const statusA = await FinancialStore.getPaymentStatusWithBlock(codeA, { fresh: true })
    const statusB = await FinancialStore.getPaymentStatusWithBlock(codeB, { fresh: true })
    expect(statusA.intent?.status).toBe('success')
    expect(statusA.ledgerEntry?.currentHash).toBe(outcomes[0].ledgerEntry?.currentHash)
    expect(statusB.intent?.status).toBe('success')
    expect(statusB.ledgerEntry?.currentHash).toBe(outcomes[1].ledgerEntry?.currentHash)

    const afterStats = await FinancialStore.getDashboardStats()
    expect(afterStats.totalIncome).toBe(beforeStats.totalIncome + 5000)

    const audit = await FinancialStore.verifyLedgerIntegrity()
    expect(audit.valid).toBe(true)
  })

  it('preserves both concurrent payments in mergeFinanceStates even when provisional ledger IDs collide across instances', async () => {
    const baseLedger = await FinancialStore.getLedgerEntries()
    const last = baseLedger[baseLedger.length - 1]
    const nextNum = baseLedger.length + 1
    const collidingId = `BT-${String(127 + nextNum).padStart(5, '0')}`

    const baseEntryCloud = {
      id: collidingId,
      entryNumber: nextNum,
      type: 'INCOME' as const,
      category: 'fund_collection' as const,
      categoryLabel: 'Quỹ CLB',
      amount: 2000,
      description: 'Instance 1 Member X',
      paymentCode: 'ISSACINST1111',
      sepayTransactionId: 'SP-INST-1',
      status: 'confirmed' as const,
      actor: 'SePay Webhook',
      timestamp: '2026-12-02 08:00:00',
    }
    const cloudEntry = {
      ...baseEntryCloud,
      previousHash: last.currentHash,
      currentHash: calculateEntryHash(last.currentHash, baseEntryCloud),
    }

    const baseEntryLocal = {
      id: collidingId,
      entryNumber: nextNum,
      type: 'INCOME' as const,
      category: 'fund_collection' as const,
      categoryLabel: 'Quỹ CLB',
      amount: 4000,
      description: 'Instance 2 Member Y',
      paymentCode: 'ISSACINST2222',
      sepayTransactionId: 'SP-INST-2',
      status: 'confirmed' as const,
      actor: 'SePay Webhook',
      timestamp: '2026-12-02 08:00:01',
    }
    const localEntry = {
      ...baseEntryLocal,
      previousHash: last.currentHash,
      currentHash: calculateEntryHash(last.currentHash, baseEntryLocal),
    }

    const merged = mergeFinanceStates(
      {
        campaigns: [],
        intents: [],
        ledger: [...baseLedger, cloudEntry],
        expenses: [],
        evidence: [],
        auditLogs: [],
      },
      {
        campaigns: [],
        intents: [],
        ledger: [...baseLedger, localEntry],
        expenses: [],
        evidence: [],
        auditLogs: [],
      }
    )

    // Both concurrent payments MUST survive with distinct re-chained hashes
    expect(merged.ledger.length).toBe(baseLedger.length + 2)
    expect(merged.ledger.some((e) => e.paymentCode === 'ISSACINST1111')).toBe(true)
    expect(merged.ledger.some((e) => e.paymentCode === 'ISSACINST2222')).toBe(true)
    expect(verifyLedgerIntegrity(merged.ledger).valid).toBe(true)
  })
})

describe('11. Auto-Expiry & Safe Deletion of Unpaid Intents', () => {
  it('auto-expires stale pending intents without disturbing fresh active ones', async () => {
    const expiredCode = 'ISSACEXP9901'
    const freshCode = 'ISSACACT9902'

    await FinancialStore.savePaymentIntent({
      id: 'PI-EXP-9901',
      campaignId: 'camp-nov-2026',
      campaignSlug: 'quy-thang-11-2026',
      campaignTitle: 'Quỹ sinh hoạt tháng 11/2026',
      memberCode: 'TV-005',
      fullName: 'Vũ Đình Hải',
      studentId: '25070407',
      email: 'hai@vnuis.edu.vn',
      phone: '0911111111',
      amount: 2000,
      paymentCode: expiredCode,
      qrUrl: 'https://vietqr.app/exp',
      status: 'pending',
      expiresAt: '2026-12-01T10:00:00Z',
      createdAt: '2026-12-01T09:45:00Z',
      updatedAt: '2026-12-01T09:45:00Z',
    })

    await FinancialStore.savePaymentIntent({
      id: 'PI-ACT-9902',
      campaignId: 'camp-nov-2026',
      campaignSlug: 'quy-thang-11-2026',
      campaignTitle: 'Quỹ sinh hoạt tháng 11/2026',
      memberCode: 'TV-006',
      fullName: 'Lâm Thị Bình Dương',
      studentId: '25070345',
      email: 'duong@vnuis.edu.vn',
      phone: '0922222222',
      amount: 2000,
      paymentCode: freshCode,
      qrUrl: 'https://vietqr.app/act',
      status: 'pending',
      expiresAt: '2026-12-02T12:00:00Z',
      createdAt: '2026-12-02T11:45:00Z',
      updatedAt: '2026-12-02T11:45:00Z',
    })

    const count = await FinancialStore.expireStalePaymentIntents('2026-12-02T11:50:00Z')
    expect(count).toBeGreaterThanOrEqual(1)

    const expiredAfter = await FinancialStore.getPaymentIntentByCode(expiredCode)
    const freshAfter = await FinancialStore.getPaymentIntentByCode(freshCode)
    expect(expiredAfter?.status).toBe('expired')
    expect(freshAfter?.status).toBe('pending')
  })

  it('allows deleting unpaid pending intents while strictly protecting confirmed ledger transactions', async () => {
    const delCode = 'ISSACDEL7711'
    await FinancialStore.savePaymentIntent({
      id: 'PI-DEL-7711',
      campaignId: 'camp-nov-2026',
      campaignSlug: 'quy-thang-11-2026',
      campaignTitle: 'Quỹ sinh hoạt tháng 11/2026',
      memberCode: 'TV-003',
      fullName: 'Ngô Phương Hoa',
      studentId: '23070448',
      email: 'hoa@vnuis.edu.vn',
      phone: '0933333333',
      amount: 2000,
      paymentCode: delCode,
      qrUrl: 'https://vietqr.app/del',
      status: 'pending',
      expiresAt: '2026-12-31T23:59:59Z',
      createdAt: '2026-12-02T10:00:00Z',
      updatedAt: '2026-12-02T10:00:00Z',
    })

    const deleted = await FinancialStore.deleteUnpaidPaymentIntent('PI-DEL-7711', 'Admin Test')
    expect(deleted.paymentCode).toBe(delCode)

    const lookup = await FinancialStore.getPaymentIntentByCode(delCode)
    expect(lookup).toBeNull()

    // Ensure mergeFinanceStates respects tombstone and never resurrects deleted pending intent
    const mergedAfterDelete = mergeFinanceStates(
      {
        campaigns: [],
        intents: [],
        ledger: [],
        expenses: [],
        evidence: [],
        auditLogs: [],
        deletedIntentIds: ['PI-DEL-7711'],
      },
      {
        campaigns: [],
        intents: [deleted],
        ledger: [],
        expenses: [],
        evidence: [],
        auditLogs: [],
        deletedIntentIds: [],
      }
    )
    expect(mergedAfterDelete.intents.some((p) => p.id === 'PI-DEL-7711')).toBe(false)

    // Strictly reject deleting already confirmed/paid transaction
    await expect(
      FinancialStore.deleteUnpaidPaymentIntent('ISSACCONC1111', 'Admin Test')
    ).rejects.toThrow('Không thể xóa giao dịch')
  })
})

describe('12. Unmatched & Direct SePay Transfer Capture + Reconciliation', () => {
  it('extracts spaced/hyphenated ISSAC payment codes while ignoring ordinary words like ISSAC CHUYEN KHOAN', () => {
    expect(extractPaymentCode('MBVCB ISSAC 8F3K9P2A dong quy')).toBe('ISSAC8F3K9P2A')
    expect(extractPaymentCode('CK ISSAC-9D4L2M8E')).toBe('ISSAC9D4L2M8E')
    expect(extractPaymentCode('ISSAC CHUYEN KHOAN QUY')).toBeNull()
  })

  it('captures unmatched SePay transfers, avoids dropping reused codes with new sepayId, and reconciles into ledger & member tracking', async () => {
    const preEntries = await FinancialStore.getLedgerEntries()
    const baseCount = preEntries.length
    const reusedCode = 'ISSACREUSE88'

    await FinancialStore.savePaymentIntent({
      id: 'PI-REUSE-A',
      campaignId: 'camp-nov-2026',
      campaignSlug: 'quy-thang-11-2026',
      campaignTitle: 'Quỹ sinh hoạt tháng 11/2026',
      memberCode: 'TV-002',
      fullName: 'Giang Lê Hiệp',
      studentId: '23070691',
      email: 'glhiep@vnuis.edu.vn',
      phone: '0374140705',
      amount: 80000,
      paymentCode: reusedCode,
      qrUrl: 'https://vietqr.app/reuse',
      status: 'pending',
      expiresAt: '2026-12-31T23:59:59Z',
      createdAt: '2026-12-08T01:00:00Z',
      updatedAt: '2026-12-08T01:00:00Z',
    })

    // First real bank transfer matches cleanly
    const first = await FinancialStore.processIncomingSePayPayment({
      sepayId: '991001',
      paymentCode: reusedCode,
      transferAmount: 80000,
      content: `Chuyen khoan ${reusedCode}`,
      transactionDate: '2026-12-08 10:00:00',
    })
    expect(first.outcome).toBe('confirmed')

    // Second transfer reusing the SAME code with a BRAND-NEW sepayId MUST NOT be swallowed as duplicate
    const second = await FinancialStore.processIncomingSePayPayment({
      sepayId: '991002',
      paymentCode: reusedCode,
      transferAmount: 80000,
      content: `Chuyen khoan nham ma ${reusedCode}`,
      transactionDate: '2026-12-08 11:10:00',
    })
    expect(second.outcome).toBe('unmatched')

    // Direct transfer without code (991003) + reused transfer (991002) enter unmatched queue
    const added = await FinancialStore.recordUnmatchedSePayTransactionsBatch([
      {
        sepayId: '991003',
        amount: 80000,
        content: '24070752 Phung Thi Thu Hien dong quy CLB',
        extractedCode: null,
        transactionDate: '2026-12-08 11:12:00',
        sourceLabel: 'SePay API Real-time',
        reason: 'Chuyển khoản không kèm mã thanh toán ISSAC hợp lệ',
      },
      {
        sepayId: '991002',
        amount: 80000,
        content: `Chuyen khoan nham ma ${reusedCode}`,
        extractedCode: reusedCode,
        transactionDate: '2026-12-08 11:10:00',
        sourceLabel: 'SePay API Real-time',
        reason: 'Mã đã sử dụng trước đó',
      },
    ])
    expect(added).toBe(2)

    const unmatched = await FinancialStore.getUnmatchedTransactions()
    expect(unmatched.some((u) => u.sepayId === '991003')).toBe(true)
    expect(unmatched.some((u) => u.sepayId === '991002')).toBe(true)

    // BCN reconciles 991003 to member & campaign -> appends hash-chained ledger + marks intent success
    const rec = await FinancialStore.reconcileUnmatchedTransaction({
      sepayId: '991003',
      campaignId: 'camp-nov-2026',
      memberCode: 'TV-010',
      fullName: 'Phùng Thị Thu Hiền',
      studentId: '24070752',
      amount: 80000,
      reason: 'Đối soát chuyển khoản trực tiếp',
      actor: 'Giang Lê Hiệp (BCN)',
    })
    expect(rec.ledgerEntry.sepayTransactionId).toBe('SP-991003')
    expect(rec.ledgerEntry.campaignId).toBe('camp-nov-2026')
    expect(rec.intent?.status).toBe('success')

    const ledgerAfter = await FinancialStore.getLedgerEntries()
    expect(ledgerAfter.length).toBe(baseCount + 2)
    expect(verifyLedgerIntegrity(ledgerAfter).valid).toBe(true)
    expect((await FinancialStore.getUnmatchedTransactions()).some((u) => u.sepayId === '991003')).toBe(
      false
    )

    // Dismiss 991002 so personal/ignored transfers stay suppressed across merges
    await FinancialStore.dismissUnmatchedTransaction({ sepayId: '991002', actor: 'BCN' })
    expect((await FinancialStore.getUnmatchedTransactions()).some((u) => u.sepayId === '991002')).toBe(
      false
    )
    const mergedAfterDismiss = mergeFinanceStates(
      {
        campaigns: [],
        intents: [],
        ledger: [],
        expenses: [],
        evidence: [],
        auditLogs: [],
        dismissedSepayIds: ['991002', 'SP-991002'],
      },
      {
        campaigns: [],
        intents: [],
        ledger: [],
        expenses: [],
        evidence: [],
        auditLogs: [],
        unmatchedTransactions: unmatched,
        dismissedSepayIds: [],
      }
    )
    expect(mergedAfterDismiss.unmatchedTransactions?.some((u) => u.sepayId === '991002')).toBe(false)
  })

  it('preserves cloud campaigns, ledger, and intents when a cold-start empty local state tries to merge unmatched transfers', () => {
    const cloudState = {
      campaigns: [
        {
          id: 'camp-live-1',
          slug: 'thu-quy-1',
          title: 'Thu quỹ kì 1',
          description: 'Test',
          defaultAmount: 80000,
          startDate: '2026-12-07T00:00:00Z',
          endDate: '2027-01-06T00:00:00Z',
          targetCount: 47,
          status: 'active' as const,
          isFrozen: false,
          createdBy: 'Admin',
          createdAt: '2026-12-07T15:15:45Z',
          updatedAt: '2026-12-07T15:15:45Z',
        },
      ],
      intents: [],
      ledger: [
        {
          id: 'BT-00001',
          entryNumber: 1,
          type: 'INCOME' as const,
          category: 'fund_collection' as const,
          categoryLabel: 'Thu quỹ',
          amount: 80000,
          description: 'Thu quỹ',
          status: 'confirmed' as const,
          actor: 'SePay',
          timestamp: '2026-12-08 10:00:00',
          previousHash: '0'.repeat(64),
          currentHash: 'a'.repeat(64),
        },
      ],
      expenses: [],
      evidence: [],
      auditLogs: [],
      resetEpoch: 0,
    }

    const coldEmptyLocalWithUnmatched = {
      campaigns: [],
      intents: [],
      ledger: [],
      expenses: [],
      evidence: [],
      auditLogs: [],
      unmatchedTransactions: [
        {
          id: 'UNMATCH-105821560',
          sepayId: '105821560',
          sepayTransactionId: 'SP-105821560',
          amount: 80000,
          content: 'ISSACF6A7J2MY',
          extractedCode: 'ISSACF6A7J2MY',
          transactionDate: '2026-12-08 11:14:00',
          sourceLabel: 'SePay API Real-time',
          reason: 'Chưa khớp',
          detectedAt: '2026-12-08T04:35:00Z',
        },
      ],
      resetEpoch: 0,
    }

    const merged = mergeFinanceStates(cloudState, coldEmptyLocalWithUnmatched)
    expect(merged.campaigns).toHaveLength(1)
    expect(merged.ledger).toHaveLength(1)
    expect(merged.unmatchedTransactions).toHaveLength(1)
  })
})

