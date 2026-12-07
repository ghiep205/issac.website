'use client'

import React, { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { createClient as createSupabaseBrowserClient } from '@/lib/supabase/client'
import { formatVietnamDateTimeWithSeconds } from '@/lib/vietnamTime'
import type { CampaignApprovalStatus } from '@/types/finance'
import {
  ShieldCheck,
  QrCode,
  CheckCircle2,
  Clock,
  AlertCircle,
  Copy,
  Upload,
  Download,
  RefreshCw,
  ArrowRight,
  Lock,
  User,
  CreditCard,
  Home,
} from 'lucide-react'

interface PageProps {
  params: Promise<{
    campaignSlug: string
  }>
}

interface PaymentStatusData {
  paymentCode: string
  campaignTitle: string
  fullName: string
  studentId: string
  amount: number
  status: 'pending' | 'confirming' | 'success' | 'expired' | 'disputed' | 'waived'
  expiresAt: string
  sepayTransactionId?: string | null
  paidAmount?: number | null
  paidAt?: string | null
  evidenceUploaded: boolean
  evidenceFileName?: string | null
  evidenceUploadedAt?: string | null
  ledgerBlock?: {
    id: string
    entryNumber: number
    currentHash: string
    previousHash: string
    timestamp: string
  } | null
}

export default function MemberPaymentPortalClient({
  campaignSlug = 'quy-thang-11-2026',
}: {
  campaignSlug?: string
}) {
  // Step 1: Form state
  const [fullName, setFullName] = useState('')
  const [studentId, setStudentId] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [isVerifying, setIsVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState<string | null>(null)
  const [verifySuccess, setVerifySuccess] = useState<string | null>(null)

  // Step 2 & 3: Active payment intent state
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3>(1)
  const [paymentData, setPaymentData] = useState<PaymentStatusData | null>(null)
  const [qrUrl, setQrUrl] = useState<string>('')
  const [bankInfo, setBankInfo] = useState<{
    accountNumber: string
    bankCode: string
    accountHolder: string
  } | null>(null)

  // Polling & Timer
  const [isCheckingStatus, setIsCheckingStatus] = useState(false)
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null)
  const [secondsRemaining, setSecondsRemaining] = useState<number>(900)
  const [copyNotice, setCopyNotice] = useState(false)

  // Evidence upload
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null)
  const [isUploadingEvidence, setIsUploadingEvidence] = useState(false)
  const [evidenceMessage, setEvidenceMessage] = useState<string | null>(null)
  const [evidenceError, setEvidenceError] = useState<string | null>(null)

  // Campaign metadata loaded dynamically from server (never stale/hardcoded!)
  const [campaignInfo, setCampaignInfo] = useState<{
    id: string
    slug: string
    title: string
    description?: string
    campaignType?: 'fund' | 'event'
    defaultAmount: number
    status: string
    approvalStatus?: CampaignApprovalStatus
    isFrozen?: boolean
  } | null>(null)
  const [isCampaignLoading, setIsCampaignLoading] = useState(true)
  const [campaignLoadError, setCampaignLoadError] = useState<string | null>(null)

  // Interactive mascot state matching Checkin portal banner
  const [isMascotCheering, setIsMascotCheering] = useState(false)
  const [mascotQuoteIdx, setMascotQuoteIdx] = useState(0)
  const [showMascotBubble, setShowMascotBubble] = useState(false)

  const paymentMascotQuotes = [
    'Quét VietQR là hệ thống SePay tự xác nhận ngay!',
    'Không cần đăng nhập, chỉ cần điền đúng 4 thông tin danh bạ!',
    'Chuyển đúng số tiền & nội dung để nhận biên lai Blockchain nhé!',
    'iSSAC Gen 3.0 minh bạch từng giao dịch theo thời gian thực!',
  ]

  const handleMascotClick = () => {
    setIsMascotCheering(true)
    setShowMascotBubble(true)
    setMascotQuoteIdx((prev) => (prev + 1) % paymentMascotQuotes.length)
    setTimeout(() => setIsMascotCheering(false), 850)
  }

  // Ref for receipt download
  const receiptRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    const loadCampaign = async () => {
      setIsCampaignLoading(true)
      setCampaignLoadError(null)
      try {
        const searchParams =
          typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
        const cid = searchParams?.get('cid') || ''
        const query = `slug=${encodeURIComponent(campaignSlug)}${
          cid ? `&cid=${encodeURIComponent(cid)}` : ''
        }`
        const res = await fetch(`/api/finance/campaigns?${query}`, { cache: 'no-store' })
        const json = await res.json()
        if (!active) return
        if (res.ok && json.success && json.data) {
          setCampaignInfo(json.data)
        } else {
          setCampaignLoadError(json.error || 'Chiến dịch hoặc sự kiện thu quỹ không tồn tại.')
        }
      } catch {
        if (active) setCampaignLoadError('Không thể tải thông tin chiến dịch từ máy chủ.')
      } finally {
        if (active) setIsCampaignLoading(false)
      }
    }
    void loadCampaign()
    return () => {
      active = false
    }
  }, [campaignSlug])

  // Step 1 Form Submission
  const handleVerifyAndGenerateQR = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsVerifying(true)
    setVerifyError(null)
    setVerifySuccess(null)

    try {
      // 1. Verify identity
      const verifyRes = await fetch('/api/finance/verify-member', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName,
          studentId,
          email,
          phone,
          campaignSlug,
          campaignId: campaignInfo?.id,
        }),
      })

      const verifyJson = await verifyRes.json()

      if (!verifyRes.ok || !verifyJson.success) {
        if (verifyJson.alreadyPaid) {
          setVerifyError(
            verifyJson.message ||
              `Bạn đã hoàn tất đóng quỹ cho chiến dịch này (${verifyJson.paidAt || 'Đã xác nhận'}). Không cần nộp lại.`
          )
        } else {
          setVerifyError(verifyJson.error || 'Thông tin xác minh không khớp với dữ liệu thành viên.')
        }
        setIsVerifying(false)
        return
      }

      setVerifySuccess('Thông tin hợp lệ – Đang tạo mã thanh toán riêng...')

      // 2. Generate or Resume Payment Intent
      const intentRes = await fetch('/api/finance/payment-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignSlug,
          campaignId: campaignInfo?.id,
          fullName,
          studentId,
          email,
          phone,
        }),
      })

      const intentJson = await intentRes.json()
      if (!intentRes.ok || !intentJson.success) {
        setVerifyError(intentJson.error || 'Lỗi khi khởi tạo mã thanh toán.')
        setIsVerifying(false)
        return
      }

      const intent = intentJson.intent
      setPaymentData({
        paymentCode: intent.paymentCode,
        campaignTitle: intent.campaignTitle,
        fullName: intent.fullName,
        studentId: intent.studentId,
        amount: intent.amount,
        status: intent.status,
        expiresAt: intent.expiresAt,
        evidenceUploaded: Boolean(intent.evidenceUrl),
      })
      setQrUrl(intent.qrUrl)
      if (intentJson.bankInfo) {
        setBankInfo(intentJson.bankInfo)
      }

      // Compute remaining seconds
      const expiryMs = new Date(intent.expiresAt).getTime()
      const nowMs = Date.now()
      setSecondsRemaining(Math.max(0, Math.floor((expiryMs - nowMs) / 1000)))

      if (intent.status === 'success') {
        setCurrentStep(3)
      } else {
        setCurrentStep(2)
      }
    } catch (err: any) {
      setVerifyError(err.message || 'Lỗi kết nối đến máy chủ xác minh.')
    } finally {
      setIsVerifying(false)
    }
  }

  // Real-time dual-channel confirmation in Step 2:
  // 1) Instant push via Supabase Realtime Broadcast (<200ms after webhook commits)
  // 2) Non-overlapping 1.5s background poll while visible (never overlaps or stalls concurrent users)
  useEffect(() => {
    if (currentStep !== 2 || !paymentData?.paymentCode || paymentData.status === 'expired') return

    let isSubscribed = true
    let inFlight = false
    let pollTimeoutId: ReturnType<typeof setTimeout> | null = null
    const targetCode = paymentData.paymentCode.toUpperCase()

    const checkStatus = async (options?: { live?: boolean }) => {
      if (!isSubscribed || inFlight) return
      inFlight = true
      try {
        const liveParam = options?.live === false ? '&live=0' : ''
        const res = await fetch(
          `/api/finance/payment-status?code=${encodeURIComponent(paymentData.paymentCode)}${liveParam}`,
          { cache: 'no-store' }
        )
        const json = await res.json()
        if (res.ok && json.success && isSubscribed) {
          const updated = json.data as PaymentStatusData
          setPaymentData(updated)
          if (updated.status === 'success') {
            setCurrentStep(3)
          }
        }
      } catch (err) {
        console.error('Polling error:', err)
      } finally {
        inFlight = false
      }
    }

    const scheduleNextPoll = () => {
      if (!isSubscribed) return
      if (pollTimeoutId) clearTimeout(pollTimeoutId)
      pollTimeoutId = setTimeout(async () => {
        if (!isSubscribed) return
        if (document.visibilityState === 'visible') {
          await checkStatus({ live: true })
        }
        scheduleNextPoll()
      }, 1500)
    }

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void checkStatus({ live: true })
      }
    }

    // Subscribe to Supabase Realtime Broadcast for instant sub-second webhook notification
    let supabaseChannel: ReturnType<ReturnType<typeof createSupabaseBrowserClient>['channel']> | null = null
    let supabaseClient: ReturnType<typeof createSupabaseBrowserClient> | null = null
    try {
      const supaUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
      if (supaUrl && !supaUrl.includes('placeholder.supabase.co')) {
        supabaseClient = createSupabaseBrowserClient()
        supabaseChannel = supabaseClient
          .channel('issac-finance-realtime')
          .on('broadcast', { event: 'finance_update' }, (msg: any) => {
            const evtCode = String(msg?.payload?.paymentCode || '').toUpperCase()
            if (evtCode && evtCode === targetCode) {
              // Confirm straight from Supabase DB without waiting on external SePay HTTP call
              void checkStatus({ live: false })
            }
          })
          .subscribe()
      }
    } catch {}

    // Quick initial DB check (live=0) in case payment was just confirmed prior to mounting Step 2
    void checkStatus({ live: false }).then(() => {
      scheduleNextPoll()
    })

    window.addEventListener('focus', handleVisibilityOrFocus)
    document.addEventListener('visibilitychange', handleVisibilityOrFocus)
    return () => {
      isSubscribed = false
      if (pollTimeoutId) clearTimeout(pollTimeoutId)
      window.removeEventListener('focus', handleVisibilityOrFocus)
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
      if (supabaseClient && supabaseChannel) {
        void supabaseClient.removeChannel(supabaseChannel)
      }
    }
  }, [currentStep, paymentData?.paymentCode])

  // Countdown timer: automatically triggers final verification & cancellation check at 00:00
  useEffect(() => {
    if (currentStep !== 2 || !paymentData?.paymentCode) return
    if (secondsRemaining <= 0) {
      if (paymentData.status === 'pending' || paymentData.status === 'confirming') {
        void (async () => {
          try {
            const res = await fetch(
              `/api/finance/payment-status?code=${encodeURIComponent(paymentData.paymentCode)}&sync=1`,
              { cache: 'no-store' }
            )
            const json = await res.json()
            if (res.ok && json.success) {
              const updated = json.data as PaymentStatusData
              setPaymentData(updated)
              if (updated.status === 'success') setCurrentStep(3)
            }
          } catch {}
        })()
      }
      return
    }
    const timer = setInterval(() => {
      setSecondsRemaining((prev) => Math.max(0, prev - 1))
    }, 1000)
    return () => clearInterval(timer)
  }, [currentStep, secondsRemaining, paymentData?.paymentCode, paymentData?.status])

  // Manual Check Button: "TÔI ĐÃ CHUYỂN KHOẢN"
  // Note: ONLY refreshes status, never marks success on its own!
  const handleManualCheck = async () => {
    if (!paymentData?.paymentCode) return
    setIsCheckingStatus(true)
    setStatusFeedback(null)
    try {
      const res = await fetch(
        `/api/finance/payment-status?code=${encodeURIComponent(paymentData.paymentCode)}&sync=1`,
        { cache: 'no-store' }
      )
      const json = await res.json()
      if (res.ok && json.success) {
        const updated = json.data as PaymentStatusData
        setPaymentData(updated)
        if (updated.status === 'success') {
          setCurrentStep(3)
        } else if (updated.status === 'disputed') {
          setStatusFeedback(
            `SePay đã nhận được ${(updated.paidAmount || 0).toLocaleString('vi-VN')} VNĐ nhưng lệch số tiền dự kiến (${updated.amount.toLocaleString('vi-VN')} VNĐ). Giao dịch đang chờ Ban Chủ nhiệm đối soát & điều chỉnh cộng vào sổ quỹ.`
          )
        } else if (updated.status === 'expired') {
          setStatusFeedback('Mã thanh toán đã hết hạn. Vui lòng tải lại trang để tạo mã mới.')
        } else {
          setStatusFeedback(
            'Chưa nhận được tín hiệu giao dịch từ SePay cho mã này. Hệ thống tiếp tục lắng nghe real-time và kiểm tra mỗi 1,5 giây.'
          )
        }
      }
    } catch (err) {
      console.error('Check status error:', err)
      setStatusFeedback('Không thể kiểm tra trạng thái lúc này. Vui lòng thử lại sau giây lát.')
    } finally {
      setIsCheckingStatus(false)
    }
  }

  // Copy transfer content
  const handleCopyCode = () => {
    if (!paymentData?.paymentCode) return
    navigator.clipboard.writeText(paymentData.paymentCode)
    setCopyNotice(true)
    setTimeout(() => setCopyNotice(false), 2500)
  }

  // Upload Screenshot Evidence
  const handleUploadEvidence = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!evidenceFile || !paymentData?.paymentCode) return

    setIsUploadingEvidence(true)
    setEvidenceError(null)
    setEvidenceMessage(null)

    const formData = new FormData()
    formData.append('paymentCode', paymentData.paymentCode)
    formData.append('file', evidenceFile)

    try {
      const res = await fetch('/api/finance/upload-evidence', {
        method: 'POST',
        body: formData,
      })
      const json = await res.json()
      if (res.ok && json.success) {
        setEvidenceMessage('Minh chứng thanh toán đã được lưu.')
        setPaymentData((prev) =>
          prev
            ? {
                ...prev,
                evidenceUploaded: true,
                evidenceFileName: json.fileName,
                evidenceUploadedAt: json.uploadedAt,
              }
            : null
        )
      } else {
        setEvidenceError(json.error || 'Tải minh chứng thất bại.')
      }
    } catch (err: any) {
      setEvidenceError(err.message || 'Lỗi khi tải minh chứng lên máy chủ.')
    } finally {
      setIsUploadingEvidence(false)
    }
  }

  // Print/Download Receipt
  const handleDownloadReceipt = () => {
    window.print()
  }

  const formatCountdown = (secs: number) => {
    const m = Math.floor(secs / 60)
    const s = secs % 60
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  }

  return (
    <div className="min-h-screen bg-[#E7ECF1] text-slate-800 antialiased font-sans pb-16">
      {/* Top Header matching main app Header.tsx */}
      <header className="h-14 sm:h-15 bg-white border-b border-slate-200/80 shadow-2xs sticky top-0 z-30">
        <div className="max-w-7xl mx-auto h-full px-3 sm:px-6 md:px-10 flex items-center justify-between gap-3">
          <Link
            href="/"
            className="flex items-center gap-2 hover:opacity-90 transition shrink-0"
            title="Câu Lạc Bộ Đại Sứ Sinh Viên (VNU-IS Ambassadors Club)"
          >
            <div className="flex items-center gap-1.5 sm:hidden">
              <img
                src="/logo-badge.png"
                alt="iSSAC Logo"
                className="h-8 w-8 object-contain"
              />
              <span className="font-black text-sm text-[#0B1E48] tracking-tight">iSSAC</span>
            </div>
            <img
              src="/club-ambassadors-logo.png"
              alt="CÂU LẠC BỘ ĐẠI SỨ SINH VIÊN - BRIDGE TO SUCCESS - VNU-IS AMBASSADORS CLUB"
              className="hidden sm:block h-8 sm:h-9 w-auto object-contain"
            />
          </Link>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-slate-600 bg-slate-100 px-3 py-1.5 rounded-full border border-slate-200/80">
              <Lock className="w-3.5 h-3.5 text-[#16A34A]" />
              <span className="font-semibold text-slate-700 hidden xs:inline">
                Mã hóa an toàn • SePay Gateway
              </span>
              <span className="font-semibold text-slate-700 xs:hidden">SePay Gateway</span>
            </div>
            <Link
              href="/"
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-[#061651] border border-slate-200/90 hover:border-slate-300 font-bold text-xs transition shadow-2xs flex items-center gap-1.5 shrink-0"
            >
              <Home className="w-3.5 h-3.5 text-[#0284C7]" />
              <span className="hidden sm:inline">Trang chủ</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Container matching Checkin & MembersView */}
      <main className="max-w-7xl mx-auto px-3 sm:px-6 md:px-10 pt-5 sm:pt-6 space-y-5">
        {/* Hero Info Banner matching Checkin Portal with Campaign Amount Box */}
        <div className="relative rounded-3xl overflow-hidden bg-gradient-to-r from-[#061651] via-[#0B2559] to-[#0284C7] p-6 sm:p-7 text-white shadow-xl shadow-[#0284C7]/10 border border-white/10">
          {/* Ambient background glow decoration */}
          <div className="absolute inset-0 overflow-hidden rounded-3xl pointer-events-none">
            <div className="absolute -right-16 -top-16 w-64 h-64 rounded-full bg-sky-400/20 blur-3xl" />
            <div className="absolute right-1/3 -bottom-16 w-56 h-56 rounded-full bg-amber-400/10 blur-3xl" />
          </div>

          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-xs font-bold text-sky-100 backdrop-blur-md border border-white/20">
                <ShieldCheck className="w-4 h-4 text-emerald-300" />
                <span>
                  {campaignInfo?.campaignType === 'event' ||
                  campaignSlug.startsWith('su-kien-')
                    ? 'Cổng Thanh Toán Sự Kiện CLB'
                    : 'Cổng Đóng Quỹ Thành Viên'}
                </span>
              </div>

              <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white leading-tight">
                {isCampaignLoading
                  ? 'Đang tải thông tin chiến dịch...'
                  : campaignInfo?.title || 'Chiến dịch thu quỹ iSSAC'}
              </h1>

              <p className="text-xs sm:text-[13px] text-sky-100/90 leading-relaxed">
                {campaignInfo?.description ? (
                  campaignInfo.description
                ) : (
                  <>
                    Dành cho thành viên iSSAC – Không cần tài khoản riêng. Xác minh{' '}
                    <strong>4 thông tin danh bạ</strong> để tạo mã VietQR riêng và nhận xác nhận
                    SePay tự động ngay khi chuyển khoản thành công.
                  </>
                )}
              </p>
            </div>

            <div className="flex items-center gap-4 shrink-0 self-start md:self-auto">
              {/* Interactive Mascot Chibi matching Checkin Portal */}
              <div
                onClick={handleMascotClick}
                className="relative group cursor-pointer flex items-center shrink-0 select-none"
                title="Bấm vào tớ nhé!"
              >
                <img
                  src="/payment-chibi-mascot.png"
                  alt="iSSAC Mascot"
                  className={`h-20 sm:h-24 w-auto object-contain bg-transparent border-0 select-none pointer-events-none drop-shadow-[0_4px_12px_rgba(0,0,0,0.3)] transition-all duration-300 ${
                    isMascotCheering
                      ? 'animate-mascot-pop drop-shadow-[0_8px_20px_rgba(2,132,199,0.5)]'
                      : 'animate-mascot-fly group-hover:scale-110 group-hover:rotate-3'
                  }`}
                />

                {/* Speech bubble stays strictly inside viewport on mobile (top-centered) and shifted left on desktop */}
                <div
                  className={`absolute bottom-full mb-2.5 left-1/2 -translate-x-1/2 md:bottom-auto md:mb-0 md:top-1/2 md:-translate-y-1/2 md:left-auto md:translate-x-0 md:right-full md:mr-3.5 w-[200px] sm:w-[235px] px-3.5 py-2 rounded-2xl bg-white text-[#061651] text-xs font-bold shadow-lg z-40 transition-all duration-200 border border-slate-100 ${
                    isMascotCheering || showMascotBubble
                      ? 'opacity-100 scale-100 pointer-events-auto'
                      : 'opacity-0 scale-95 pointer-events-none group-hover:opacity-100 group-hover:scale-100'
                  }`}
                >
                  <div className="md:hidden absolute -bottom-1.5 left-1/2 -translate-x-1/2 w-3 h-3 bg-white rotate-45 border-r border-b border-slate-100" />
                  <div className="hidden md:block absolute -right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 bg-white rotate-45 border-r border-t border-slate-100" />
                  <span className="block leading-snug text-center">
                    {paymentMascotQuotes[mascotQuoteIdx]}
                  </span>
                </div>
              </div>

              {/* Campaign Required Amount Box replacing Members Count */}
              <div className="px-4 sm:px-5 py-3.5 rounded-2xl bg-white/10 border border-white/20 backdrop-blur-md text-center shadow-inner min-w-[140px] sm:min-w-[155px]">
                <div className="text-xl sm:text-2xl font-black text-[#FFCD38] whitespace-nowrap">
                  {campaignInfo
                    ? `${campaignInfo.defaultAmount.toLocaleString('vi-VN')}đ`
                    : '...'}
                </div>
                <div className="text-[10px] text-sky-100 uppercase tracking-wider font-bold mt-0.5 whitespace-nowrap">
                  {campaignInfo?.campaignType === 'event' ||
                  campaignSlug.startsWith('su-kien-')
                    ? 'Phí cần đóng lần này'
                    : 'Số tiền phải đóng'}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 4 Pastel KPI Cards matching MembersView */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {/* Card 1: Sky */}
          <div className="h-full p-3 sm:p-5 rounded-2xl bg-[#F0F9FF] flex items-center justify-between gap-2 border border-slate-200/70 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] transition">
            <div className="space-y-0.5 min-w-0 flex-1">
              <span className="text-[11px] sm:text-xs font-medium text-slate-600 block leading-tight">
                {campaignInfo?.campaignType === 'event' ? 'Phí tham dự sự kiện' : 'Mức thu chiến dịch'}
              </span>
              <span className="text-[15px] min-[380px]:text-lg sm:text-[26px] font-black text-[#0284C7] block tracking-tight leading-tight py-0.5 break-words">
                {campaignInfo ? `${campaignInfo.defaultAmount.toLocaleString('vi-VN')}đ` : '...'}
              </span>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-sky-300/70 bg-white/70 flex items-center justify-center text-[#0284C7] shrink-0">
              <CreditCard className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
          </div>

          {/* Card 2: Amber */}
          <div className="h-full p-3 sm:p-5 rounded-2xl bg-[#FFFBEB] flex items-center justify-between gap-2 border border-slate-200/70 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] transition">
            <div className="space-y-0.5 min-w-0 flex-1">
              <span className="text-[11px] sm:text-xs font-medium text-slate-600 block leading-tight">
                Xác minh thông tin
              </span>
              <span className="text-lg sm:text-[26px] font-black text-[#D97706] block tracking-tight leading-none py-0.5">
                4 bước
              </span>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-amber-300/70 bg-white/70 flex items-center justify-center text-[#D97706] shrink-0">
              <User className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
          </div>

          {/* Card 3: Green */}
          <div className="h-full p-3 sm:p-5 rounded-2xl bg-[#F0FDF4] flex items-center justify-between gap-2 border border-slate-200/70 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] transition">
            <div className="space-y-0.5 min-w-0 flex-1">
              <span className="text-[11px] sm:text-xs font-medium text-slate-600 block leading-tight">
                Cổng đối soát
              </span>
              <span className="text-lg sm:text-[26px] font-black text-[#16A34A] block tracking-tight leading-none py-0.5">
                Tự động
              </span>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-emerald-300/70 bg-white/70 flex items-center justify-center text-[#16A34A] shrink-0">
              <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
          </div>

          {/* Card 4: Purple */}
          <div className="h-full p-3 sm:p-5 rounded-2xl bg-[#FAF5FF] flex items-center justify-between gap-2 border border-slate-200/70 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] transition">
            <div className="space-y-0.5 min-w-0 flex-1">
              <span className="text-[11px] sm:text-xs font-medium text-slate-600 block leading-tight">
                Chuẩn mã QR
              </span>
              <span className="text-lg sm:text-[26px] font-black text-[#9333EA] block tracking-tight leading-none py-0.5">
                VietQR
              </span>
            </div>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-purple-300/70 bg-white/70 flex items-center justify-center text-[#9333EA] shrink-0">
              <QrCode className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
          </div>
        </div>

        {/* Main White Surface Card matching MembersView container */}
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-[0_2px_12px_rgba(0,0,0,0.04)] overflow-hidden">
          {/* Pill Step Progress Strip */}
          <div className="px-4 sm:px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              {[
                { step: 1, label: '1. Xác minh danh tính' },
                { step: 2, label: '2. Quét mã VietQR' },
                { step: 3, label: '3. Hoàn tất & Biên lai' },
              ].map((item) => {
                const isActive = currentStep === item.step
                const isCompleted = currentStep > item.step
                return (
                  <span
                    key={item.step}
                    className={`px-3.5 py-1.5 rounded-full text-xs flex items-center gap-1.5 transition shrink-0 ${
                      isActive
                        ? 'bg-[#0284C7] text-white font-bold shadow-xs'
                        : isCompleted
                        ? 'bg-[#F0FDF4] text-[#16A34A] border border-emerald-200 font-bold'
                        : 'bg-slate-100 text-slate-500 font-medium'
                    }`}
                  >
                    {isCompleted && <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>{item.label}</span>
                  </span>
                )
              })}
            </div>

            <span className="text-xs text-slate-500 font-medium">
              Bước <strong className="text-[#061651]">{currentStep}</strong> / 3
            </span>
          </div>

          <div className="p-4 sm:p-8">
            {/* ======================================================== */}
            {/* STEP 1: VERIFY IDENTITY                                  */}
            {/* ======================================================== */}
            {currentStep === 1 && (
              <div className="max-w-3xl mx-auto">
                <div className="flex items-center gap-3.5 mb-6 pb-4 border-b border-slate-100">
                  <div className="w-10 h-10 rounded-full border border-sky-300/70 bg-[#F0F9FF] text-[#0284C7] flex items-center justify-center font-black text-base shrink-0">
                    1
                  </div>
                  <div>
                    <h2 className="text-lg font-extrabold text-[#061651]">
                      Xác minh danh tính thành viên
                    </h2>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Nhập chính xác thông tin bạn đã đăng ký với Ban Nhân sự iSSAC để nhận mã QR riêng. Không cần đăng nhập tài khoản.
                    </p>
                  </div>
                </div>

                {campaignLoadError && (
                  <div className="mb-5 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-start space-x-3">
                    <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                    <span>{campaignLoadError}</span>
                  </div>
                )}

                {campaignInfo && campaignInfo.approvalStatus === 'pending_bcn' && (
                  <div className="mb-5 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-sm flex items-start space-x-3">
                    <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                    <span>
                      Chiến dịch / sự kiện thu quỹ này đang chờ Ban Chủ nhiệm phê duyệt cuối trước khi mở cổng thanh toán.
                    </span>
                  </div>
                )}

                {campaignInfo &&
                  campaignInfo.approvalStatus !== 'pending_bcn' &&
                  (campaignInfo.approvalStatus === 'rejected' ||
                    campaignInfo.status === 'closed' ||
                    campaignInfo.isFrozen) && (
                    <div className="mb-5 p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-sm flex items-start space-x-3">
                      <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                      <span>Chiến dịch này hiện đang tạm đóng hoặc đã kết thúc.</span>
                    </div>
                  )}

                {verifyError && (
                  <div className="mb-5 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-start space-x-3">
                    <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                    <span>{verifyError}</span>
                  </div>
                )}

                {verifySuccess && (
                  <div className="mb-5 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm flex items-start space-x-3">
                    <CheckCircle2 className="w-5 h-5 flex-shrink-0 mt-0.5" />
                    <span>{verifySuccess}</span>
                  </div>
                )}

                <form onSubmit={handleVerifyAndGenerateQR} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-[#061651] uppercase tracking-wider mb-1.5">
                        1. Họ và tên thành viên <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Ví dụ: Giang Lê Hiệp"
                        className="w-full px-4 py-2.5 rounded-xl bg-slate-50/70 border border-slate-200/90 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-[#0284C7] text-base sm:text-sm text-slate-800 transition"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-[#061651] uppercase tracking-wider mb-1.5">
                        2. Mã số sinh viên (MSSV) <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={studentId}
                        onChange={(e) => setStudentId(e.target.value)}
                        placeholder="Ví dụ: 23070691"
                        className="w-full px-4 py-2.5 rounded-xl bg-slate-50/70 border border-slate-200/90 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-[#0284C7] text-base sm:text-sm text-slate-800 uppercase transition"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-[#061651] uppercase tracking-wider mb-1.5">
                        3. Địa chỉ Email <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="email@vnuis.edu.vn"
                        className="w-full px-4 py-2.5 rounded-xl bg-slate-50/70 border border-slate-200/90 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-[#0284C7] text-base sm:text-sm text-slate-800 transition"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-[#061651] uppercase tracking-wider mb-1.5">
                        4. Số điện thoại đăng ký <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="0374140705"
                        className="w-full px-4 py-2.5 rounded-xl bg-slate-50/70 border border-slate-200/90 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-500/20 focus:border-[#0284C7] text-base sm:text-sm text-slate-800 transition"
                      />
                    </div>
                  </div>

                  <div className="pt-3">
                    <button
                      type="submit"
                      disabled={isVerifying}
                      className="w-full bg-[#0284C7] hover:bg-[#0369A1] active:scale-[0.99] text-white font-bold py-3.5 px-6 rounded-xl shadow-xs hover:shadow transition flex items-center justify-center gap-2 text-sm disabled:opacity-50"
                    >
                      {isVerifying ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Đang xác minh dữ liệu...</span>
                        </>
                      ) : (
                        <>
                          <span>Xác minh &amp; Tạo mã VietQR thanh toán</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  </div>

                  <div className="text-center pt-1">
                    <p className="text-[11px] text-slate-400">
                      Thông tin được đối soát tự động với danh sách thành viên nội bộ iSSAC. Chúng tôi không chia sẻ thông tin này cho bên thứ ba.
                    </p>
                  </div>
                </form>
              </div>
            )}

            {/* ======================================================== */}
            {/* STEP 2: VIETQR PAYMENT INTERFACE                         */}
            {/* ======================================================== */}
            {currentStep === 2 && paymentData && (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-5 border-b border-slate-100 gap-4">
                  <div>
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#D97706] bg-[#FFFBEB] border border-amber-200/80 px-3 py-1 rounded-full mb-2">
                      <Clock className="w-3.5 h-3.5" />
                      <span>MÃ THANH TOÁN ĐÃ ĐƯỢC TẠO</span>
                    </div>
                    <h2 className="text-xl font-extrabold text-[#061651]">
                      {paymentData.campaignTitle}
                    </h2>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Thành viên: <strong className="text-[#061651]">{paymentData.fullName}</strong> (MSSV: {paymentData.studentId})
                    </p>
                  </div>

                  <div className="bg-[#FFFBEB] px-4 py-2.5 rounded-2xl border border-amber-200/80 flex sm:block items-center justify-between gap-3 w-full sm:w-auto sm:text-right shrink-0">
                    <div className="text-[11px] font-semibold text-slate-500">Thời gian giữ mã:</div>
                    <div className="text-xl sm:text-2xl font-mono font-black text-rose-600 leading-tight">
                      {formatCountdown(secondsRemaining)}
                    </div>
                  </div>
                </div>

                {/* QR & Bank Details Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* VietQR Dynamic Image */}
                  <div className="lg:col-span-5 flex flex-col items-center justify-center p-4 sm:p-6 bg-[#F0F9FF]/60 rounded-2xl border border-sky-200/70">
                    <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-slate-200/90 relative">
                      <img
                        src={qrUrl}
                        alt="VietQR SePay"
                        className="w-48 h-48 sm:w-64 sm:h-64 object-contain rounded-lg"
                      />
                      <div className="absolute top-3 left-3 bg-[#0284C7] px-2.5 py-0.5 rounded-full text-[10px] font-bold text-white shadow-xs">
                        VietQR • SePay Auto
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 mt-4 text-center max-w-xs leading-relaxed">
                      Quét mã bằng app ngân hàng bất kỳ để tự động điền số tiền và nội dung chuyển khoản.
                    </p>
                  </div>

                  {/* Bank Information Details styled cleanly with MembersView Table Header */}
                  <div className="lg:col-span-7 space-y-4">
                    <div className="rounded-xl overflow-hidden border border-slate-200/90 shadow-2xs">
                      <div className="bg-[#0284C7] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-white">
                        <span className="text-xs font-bold uppercase tracking-wider">
                          Thông tin chuyển khoản thụ hưởng
                        </span>
                        <span className="text-[11px] font-semibold bg-white/20 px-2.5 py-0.5 rounded-full">
                          Tự động đối soát
                        </span>
                      </div>

                      <div className="divide-y divide-slate-100 bg-white text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-1.5 px-4 py-3.5 bg-[#F0F9FF]/70">
                          <span className="text-xs font-bold text-[#0284C7] uppercase tracking-wide">
                            Số tiền cần nộp
                          </span>
                          <span className="text-xl sm:text-2xl font-black text-[#061651]">
                            {paymentData.amount.toLocaleString('vi-VN')} VNĐ
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 px-4 py-3">
                          <span className="text-xs text-slate-500">Ngân hàng thụ hưởng</span>
                          <span className="font-bold text-[#061651] text-right">
                            {bankInfo?.bankCode || 'MBBank (Quân đội)'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 px-4 py-3">
                          <span className="text-xs text-slate-500">Số tài khoản</span>
                          <span className="font-mono font-extrabold text-[#061651] text-base break-all">
                            {bankInfo?.accountNumber || '0374140705'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 px-4 py-3">
                          <span className="text-xs text-slate-500">Chủ tài khoản</span>
                          <span className="font-bold text-[#061651] uppercase text-right">
                            {bankInfo?.accountHolder || 'GIANG LE HIEP'}
                          </span>
                        </div>

                        <div className="px-4 py-3.5 bg-[#F0F9FF]">
                          <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5">
                            <span className="text-[11px] font-bold text-[#0284C7] uppercase tracking-wider">
                              Nội dung chuyển khoản (Bắt buộc)
                            </span>
                            {copyNotice && (
                              <span className="text-xs text-[#16A34A] font-bold">Đã sao chép!</span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-black text-base sm:text-lg text-[#061651] tracking-wider break-all">
                              {paymentData.paymentCode}
                            </span>
                            <button
                              type="button"
                              onClick={handleCopyCode}
                              className="px-3.5 py-1.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold flex items-center gap-1.5 transition shadow-xs shrink-0"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              <span>Sao chép</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      {paymentData.status === 'disputed' && (
                        <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-amber-200 text-amber-800 text-xs flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                          <span>
                            SePay đã ghi nhận khoản chuyển{' '}
                            <strong>{(paymentData.paidAmount || 0).toLocaleString('vi-VN')} VNĐ</strong> (khác mức{' '}
                            {paymentData.amount.toLocaleString('vi-VN')} VNĐ). Đang chờ Ban Chủ nhiệm đối soát &amp; điều chỉnh cộng vào quỹ.
                          </span>
                        </div>
                      )}
                      {paymentData.status === 'expired' && (
                        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          <span>
                            Giao dịch đã tự động hủy do hết thời gian giữ mã (15 phút) mà chưa nhận được chuyển khoản. Vui lòng tạo mã QR mới nếu bạn vẫn muốn thanh toán.
                          </span>
                        </div>
                      )}
                      {statusFeedback && paymentData.status === 'pending' && (
                        <div className="p-3 rounded-xl bg-[#F0F9FF] border border-sky-200 text-[#0284C7] font-medium text-xs text-center">
                          {statusFeedback}
                        </div>
                      )}
                      {paymentData.status === 'expired' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setPaymentData(null)
                            setStatusFeedback(null)
                            setVerifyError(null)
                            setVerifySuccess(null)
                            setCurrentStep(1)
                          }}
                          className="w-full bg-[#0284C7] hover:bg-[#0369A1] active:scale-[0.99] text-white font-bold py-3.5 px-4 rounded-xl shadow-xs hover:shadow transition flex items-center justify-center gap-2 text-sm"
                        >
                          <RefreshCw className="w-4 h-4" />
                          <span>Tạo lại mã VietQR mới</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleManualCheck}
                          disabled={isCheckingStatus}
                          className="w-full bg-[#0284C7] hover:bg-[#0369A1] active:scale-[0.99] text-white font-bold py-3.5 px-4 rounded-xl shadow-xs hover:shadow transition flex items-center justify-center gap-2 text-sm disabled:opacity-60"
                        >
                          <RefreshCw className={`w-4 h-4 ${isCheckingStatus ? 'animate-spin' : ''}`} />
                          <span>{isCheckingStatus ? 'Đang kiểm tra giao dịch...' : 'TÔI ĐÃ CHUYỂN KHOẢN'}</span>
                        </button>
                      )}
                      <p className="text-[11px] text-slate-400 text-center">
                        Hệ thống tự động nhận tín hiệu SePay Real-time &amp; kiểm tra mỗi 1,5 giây, báo ngay khi nhận được tiền.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ======================================================== */}
            {/* STEP 3: SUCCESS CONFIRMATION & RECEIPT                   */}
            {/* ======================================================== */}
            {currentStep === 3 && paymentData && (
              <div className="space-y-6">
                {/* Success Header & Receipt */}
                <div ref={receiptRef} className="space-y-5">
                  <div className="p-6 rounded-2xl bg-[#F0FDF4] border border-emerald-200/80 text-center">
                    <div className="w-14 h-14 rounded-full bg-white border border-emerald-300/80 text-[#16A34A] flex items-center justify-center mx-auto mb-3 shadow-2xs">
                      <CheckCircle2 className="w-8 h-8" />
                    </div>
                    <span className="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-bold tracking-wider text-[#16A34A] uppercase bg-white border border-emerald-200">
                      Đã nhận được tiền qua SePay
                    </span>
                    <h2 className="text-2xl sm:text-[26px] font-extrabold text-[#061651] mt-2.5">
                      THANH TOÁN THÀNH CÔNG!
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 mt-1">
                      Hệ thống đã nhận được{' '}
                      <strong className="text-[#16A34A]">
                        {(paymentData.paidAmount || paymentData.amount).toLocaleString('vi-VN')} VNĐ
                      </strong>{' '}
                      và tự động ghi nhận vào quỹ CLB iSSAC.
                    </p>
                  </div>

                  {/* Receipt Details Table Card matching MembersView */}
                  <div className="rounded-xl overflow-hidden border border-slate-200/90 shadow-2xs">
                    <div className="bg-[#0284C7] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-white">
                      <span className="text-xs font-bold uppercase tracking-wider">
                        Biên lai xác nhận thanh toán điện tử
                      </span>
                      <span className="text-[11px] font-semibold bg-white/20 px-2.5 py-0.5 rounded-full">
                        Đã quyết toán hợp lệ
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y divide-slate-100 bg-white text-sm">
                      <div className="p-4 sm:border-r border-slate-100">
                        <div className="text-xs text-slate-400">Họ và tên thành viên</div>
                        <div className="font-bold text-[#061651] text-base mt-0.5">{paymentData.fullName}</div>
                      </div>

                      <div className="p-4">
                        <div className="text-xs text-slate-400">Mã số sinh viên</div>
                        <div className="font-mono font-bold text-[#061651] text-base mt-0.5">{paymentData.studentId}</div>
                      </div>

                      <div className="p-4 sm:border-r border-slate-100">
                        <div className="text-xs text-slate-400">Khoản thu / Chiến dịch</div>
                        <div className="font-semibold text-slate-800 mt-0.5">{paymentData.campaignTitle}</div>
                      </div>

                      <div className="p-4">
                        <div className="text-xs text-slate-400">Số tiền đã nhận</div>
                        <div className="font-black text-[#16A34A] text-lg mt-0.5">
                          {(paymentData.paidAmount || paymentData.amount).toLocaleString('vi-VN')} VNĐ
                        </div>
                      </div>

                      <div className="p-4 sm:border-r border-slate-100">
                        <div className="text-xs text-slate-400">Mã tham chiếu thanh toán</div>
                        <div className="font-mono font-bold text-[#0284C7] mt-0.5">{paymentData.paymentCode}</div>
                      </div>

                      <div className="p-4">
                        <div className="text-xs text-slate-400">Mã giao dịch SePay</div>
                        <div className="font-mono font-semibold text-slate-700 mt-0.5">
                          {paymentData.sepayTransactionId || 'SP-VERIFIED'}
                        </div>
                      </div>

                      <div className="p-4 sm:col-span-2">
                        <div className="text-xs text-slate-400">Thời gian ghi nhận</div>
                        <div className="font-medium text-slate-800 mt-0.5">
                          {formatVietnamDateTimeWithSeconds(paymentData.paidAt || undefined)}
                        </div>
                      </div>
                    </div>
                  </div>

                  {paymentData.ledgerBlock && (
                    <div className="p-4 rounded-xl bg-[#F0FDF4] border border-emerald-200/80 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-emerald-800">
                        <span className="flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-[#16A34A]" />
                          <span>Chứng thực Chuỗi khối Bất biến (Blockchain SHA-256)</span>
                        </span>
                        <span className="font-mono text-[11px] bg-white px-2.5 py-0.5 rounded-full border border-emerald-200 text-[#061651]">
                          Khối #{paymentData.ledgerBlock.entryNumber} • {paymentData.ledgerBlock.id}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-600 break-all">
                        Hash: {paymentData.ledgerBlock.currentHash}
                      </div>
                      <div className="text-[11px] text-[#16A34A] font-medium">
                        Giao dịch đã niêm phong mật mã nối chuỗi vào Sổ cái — không ai có thể chỉnh sửa hoặc xóa.
                      </div>
                    </div>
                  )}

                  {/* Receipt Action Buttons */}
                  <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={handleDownloadReceipt}
                      className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-[#061651] border border-slate-200/90 hover:border-slate-300 text-xs font-bold flex items-center justify-center gap-2 transition shadow-2xs"
                    >
                      <Download className="w-4 h-4 text-[#0284C7]" />
                      <span>In / Lưu biên lai đóng quỹ</span>
                    </button>

                    <div className="text-xs text-slate-500">
                      Trạng thái: <span className="font-bold text-[#16A34A]">Đã quyết toán hợp lệ</span>
                    </div>
                  </div>
                </div>

                {/* Supporting Evidence Upload Card */}
                <div className="p-5 sm:p-6 rounded-2xl bg-slate-50/70 border border-slate-200/80">
                  <div className="flex items-center gap-3 mb-4">
                    <div className="w-9 h-9 rounded-full border border-sky-300/70 bg-white text-[#0284C7] flex items-center justify-center shrink-0">
                      <Upload className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm sm:text-base font-bold text-[#061651]">
                        Đính kèm minh chứng thanh toán (Tùy chọn)
                      </h3>
                      <p className="text-xs text-[#64748B]">
                        Tải lên ảnh chụp màn hình chuyển khoản để ban quản trị đối soát dễ dàng hơn.
                      </p>
                    </div>
                  </div>

                  {paymentData.evidenceUploaded ? (
                    <div className="p-4 rounded-xl bg-[#F0FDF4] border border-emerald-200 text-emerald-800 text-sm flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-5 h-5 text-[#16A34A] shrink-0" />
                        <span>
                          Minh chứng thanh toán đã được lưu:{' '}
                          <strong>{paymentData.evidenceFileName || 'Ảnh giao dịch'}</strong>
                        </span>
                      </div>
                      <span className="text-xs text-[#16A34A] font-bold">Đã ghi nhận</span>
                    </div>
                  ) : (
                    <form onSubmit={handleUploadEvidence} className="space-y-3">
                      {evidenceError && (
                        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                          {evidenceError}
                        </div>
                      )}

                      {evidenceMessage && (
                        <div className="p-3 rounded-xl bg-[#F0FDF4] border border-emerald-200 text-[#16A34A] text-xs font-semibold">
                          {evidenceMessage}
                        </div>
                      )}

                      <div className="flex flex-col sm:flex-row items-center gap-3">
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/jpg,application/pdf"
                          onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)}
                          className="block w-full text-xs text-slate-600 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-[#F0F9FF] file:text-[#0284C7] hover:file:bg-sky-100 transition"
                        />

                        <button
                          type="submit"
                          disabled={!evidenceFile || isUploadingEvidence}
                          className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold text-xs flex items-center justify-center gap-2 transition shadow-xs disabled:opacity-50 shrink-0"
                        >
                          {isUploadingEvidence ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Đang tải...</span>
                            </>
                          ) : (
                            <>
                              <Upload className="w-3.5 h-3.5" />
                              <span>Gửi minh chứng</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Hỗ trợ định dạng PNG, JPG, JPEG hoặc PDF. Tối đa 5MB.
                      </p>
                    </form>
                  )}
                </div>

                <div className="text-center pt-1">
                  <Link
                    href="/"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0284C7] hover:text-[#0369A1] hover:underline"
                  >
                    <span>← Trở về Trang chủ iSSAC</span>
                  </Link>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  )
}

