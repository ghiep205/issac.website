'use client'

import React, { useState, useEffect, Suspense } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { useClub } from '@/lib/context/ClubContext'
import { Header } from '@/components/layout/Header'
import {
  Calendar,
  Clock,
  MapPin,
  CheckCircle2,
  AlertCircle,
  QrCode,
  Users,
  Search,
  Sparkles,
  Ticket,
  ChevronRight,
  Award,
  RefreshCw,
  ExternalLink,
  Laptop,
  Flame,
  Zap,
  Info,
  UserCheck,
  UserPlus,
  ShieldCheck,
  ShieldAlert,
  Lock,
  Unlock,
  Key,
  Smartphone,
  Check,
  XCircle,
  ArrowLeft,
  Copy,
  Home,
  X,
} from 'lucide-react'
import { QrTicketPass } from '@/components/checkin/QrTicketPass'
import { type RosterMember, getMemberAvatarUrl } from '@/lib/clubData'
import {
  getEventRegistrationStatus,
  getEventTicketAndCheckinStatus,
  isEventFinalizedOrExpired,
  isEventLiveSession,
  isEventPastDate,
  sortEventsByLifecycle,
} from '@/lib/eventUtils'

function CheckinContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const urlEventId = searchParams.get('event')
  const urlTab = searchParams.get('tab')

  const {
    members,
    events,
    activeEvent,
    activeEventId,
    registerForEvent,
    unregisterFromEvent,
    memberSelfCheckin,
  } = useClub()

  // 3 tab dành cho thành viên không có tài khoản:
  // 'register': Đăng ký trước các sự kiện/workshop sắp tới của CLB (Ưu tiên số 1)
  // 'live_checkin': Điểm danh trực tiếp tại hội trường
  // 'lookup': Tra cứu điểm thi đua và hồ sơ cá nhân nhanh bằng MSSV/Họ tên
  const [activeTab, setActiveTab] = useState<'register' | 'live_checkin' | 'lookup'>(
    urlTab === 'live_checkin' ? 'live_checkin' : urlTab === 'lookup' ? 'lookup' : 'register'
  )

  // Sự kiện đang chọn để check-in hoặc đăng ký
  const [selectedEventId, setSelectedEventId] = useState<string>(
    urlEventId || activeEventId || activeEvent?.id || ''
  )

  // Phương thức điểm danh tại hội trường:
  // 'qr_pass': Hiện mã QR vé cá nhân để Core Team quét nhận ngay (Khuyên dùng)
  // 'pin_form': Tự nhập mã PIN máy chiếu hội trường
  const [checkinMethod, setCheckinMethod] = useState<'qr_pass' | 'pin_form'>('qr_pass')

  // Form check-in tại hội trường & Cơ chế Chống Điểm Danh Hộ
  const [checkinMemberCode, setCheckinMemberCode] = useState<string>(members[0]?.member_code || '')
  const [pinInput, setPinInput] = useState<string>('')
  const [phoneLastDigits, setPhoneLastDigits] = useState<string>('')
  const [checkinResult, setCheckinResult] = useState<{
    success: boolean
    message: string
    timestamp?: string
    member?: any
    event?: any
    isRegistered?: boolean
  } | null>(null)
  const [submittingCheckin, setSubmittingCheckin] = useState(false)

  // Khóa thiết bị (1 điện thoại = 1 thành viên)
  const [deviceLockedMember, setDeviceLockedMember] = useState<{
    memberCode: string
    memberName: string
    timestamp: string
  } | null>(null)

  // Chế độ Kiosk Công Cộng (Bàn đón tiếp của Ban Nhân sự)
  const [isKioskMode, setIsKioskMode] = useState<boolean>(false)
  const [showKioskUnlockModal, setShowKioskUnlockModal] = useState<boolean>(false)
  const [kioskSupervisorPin, setKioskSupervisorPin] = useState<string>('')
  const [kioskError, setKioskError] = useState<string>('')

  // Trạng thái Mascot tương tác iSSAC
  const [isMascotCheering, setIsMascotCheering] = useState<boolean>(false)
  const [mascotQuoteIdx, setMascotQuoteIdx] = useState<number>(0)
  const [showMascotBubble, setShowMascotBubble] = useState<boolean>(false)

  const checkinMascotQuotes = [
    'Chào bạn! Nhớ điểm danh đúng giờ nhé!',
    'Nhập MSSV để đăng ký giữ chỗ sự kiện nào!',
    'iSSAC Gen 3.0 luôn sẵn sàng cùng bạn!',
    'Điểm danh thành công là có ngay điểm thi đua!',
  ]

  const handleMascotClick = () => {
    setIsMascotCheering(true)
    setShowMascotBubble(true)
    setMascotQuoteIdx((prev) => (prev + 1) % checkinMascotQuotes.length)
    setTimeout(() => setIsMascotCheering(false), 850)
  }

  // Form đăng ký trước sự kiện: Xác thực danh tính qua MSSV để chống đăng ký nhầm
  const [verifiedRegMember, setVerifiedRegMember] = useState<RosterMember | null>(null)
  const [regMemberCode, setRegMemberCode] = useState<string>('')
  const [mssvInput, setMssvInput] = useState<string>('')
  const [mssvError, setMssvError] = useState<string | null>(null)
  const [targetConfirmMember, setTargetConfirmMember] = useState<RosterMember | null>(null)
  const [regFeedback, setRegFeedback] = useState<{
    type: 'success' | 'error'
    message: string
  } | null>(null)

  // Tự động khôi phục danh tính thành viên đã xác thực từ localStorage
  useEffect(() => {
    if (typeof window !== 'undefined' && members.length > 0) {
      try {
        const savedCode = localStorage.getItem('issac_verified_member_code')
        if (savedCode) {
          const found = members.find(
            (m) =>
              m.member_code === savedCode ||
              (m.student_id && m.student_id === savedCode)
          )
          if (found) {
            setVerifiedRegMember(found)
            setRegMemberCode(found.member_code)
            setCheckinMemberCode(found.member_code)
            setSelectedLookupMember(found.member_code)
          }
        }
      } catch (err) {
        console.error(err)
      }
    }
  }, [members])

  // Xác thực Mã sinh viên (MSSV) cho phần đăng ký sự kiện
  const handleVerifyMssv = () => {
    const clean = mssvInput.trim().toLowerCase()
    if (!clean) {
      setMssvError('Vui lòng nhập Mã sinh viên (MSSV) của bạn!')
      return
    }
    const found = members.find(
      (m) =>
        (m.student_id && m.student_id.trim().toLowerCase() === clean) ||
        m.member_code.trim().toLowerCase() === clean
    )
    if (!found) {
      setMssvError(
        `Không tìm thấy MSSV "${mssvInput.trim()}" trong danh sách thành viên CLB. Vui lòng kiểm tra lại chính xác MSSV của bạn.`
      )
      setTargetConfirmMember(null)
      return
    }
    setMssvError(null)
    setTargetConfirmMember(found)
  }

  // Xác nhận danh tính thành viên chính chủ
  const handleConfirmIdentity = (member: RosterMember) => {
    setVerifiedRegMember(member)
    setRegMemberCode(member.member_code)
    setCheckinMemberCode(member.member_code)
    setSelectedLookupMember(member.member_code)
    setTargetConfirmMember(null)
    setMssvInput('')
    setMssvError(null)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('issac_verified_member_code', member.member_code)
      } catch (err) {
        console.error(err)
      }
    }
    setRegFeedback({
      type: 'success',
      message: `Đã xác thực chính chủ: ${member.full_name} (${member.department_name} - MSSV: ${member.student_id || member.member_code}).`,
    })
  }

  // Hủy/Đổi danh tính đã xác thực
  const handleClearVerifiedMember = () => {
    setVerifiedRegMember(null)
    setRegMemberCode('')
    setCheckinMemberCode('')
    setSelectedLookupMember('')
    setLookupQuery('')
    setMssvInput('')
    setMssvError(null)
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('issac_verified_member_code')
      } catch (err) {
        console.error(err)
      }
    }
    setRegFeedback({
      type: 'success',
      message: 'Đã hủy phiên danh tính hiện tại. Bạn hãy nhập MSSV mới để xác thực.',
    })
  }

  // Tra cứu điểm thành viên (Không mặc định chọn người đầu tiên để tránh nhầm lẫn)
  const [lookupQuery, setLookupQuery] = useState<string>('')
  const [selectedLookupMember, setSelectedLookupMember] = useState<string>('')

  // Đồng bộ real-time thông tin thành viên đã xác thực khi ClubContext cập nhật từ Cloud
  useEffect(() => {
    if (!verifiedRegMember || members.length === 0) return
    const latest = members.find((m) => m.member_code === verifiedRegMember.member_code)
    if (
      latest &&
      (latest.current_score !== verifiedRegMember.current_score ||
        latest.full_name !== verifiedRegMember.full_name ||
        latest.department_name !== verifiedRegMember.department_name ||
        latest.avatar_url !== verifiedRegMember.avatar_url ||
        latest.absent_count_t02 !== verifiedRegMember.absent_count_t02 ||
        latest.is_core !== verifiedRegMember.is_core)
    ) {
      setVerifiedRegMember(latest)
    }
  }, [members, verifiedRegMember])

  const sortedEvents = sortEventsByLifecycle(events)
  const openRegistrationEvents = sortedEvents.filter((e) => !isEventFinalizedOrExpired(e))
  const endedEvents = sortedEvents.filter((e) => isEventFinalizedOrExpired(e))
  const linkedExpiredEvent = urlEventId
    ? endedEvents.find((e) => e.id === urlEventId) || null
    : null
  const fallbackOpenEvent =
    (activeEvent && isEventLiveSession(activeEvent) ? activeEvent : null) ||
    openRegistrationEvents[0] ||
    null

  // Đồng bộ URL params nếu có (hoặc chọn phiên đang mở mặc định)
  useEffect(() => {
    if (urlEventId && events.some((e) => e.id === urlEventId)) {
      setSelectedEventId(urlEventId)
    } else if (!urlEventId && !selectedEventId && fallbackOpenEvent) {
      setSelectedEventId(fallbackOpenEvent.id)
    }
  }, [urlEventId, events, selectedEventId, fallbackOpenEvent])

  // Tuyệt đối không đọc PIN từ URL và tự động xóa param 'pin' nếu người dùng truy cập từ link cũ
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.search.includes('pin=')) {
      try {
        const url = new URL(window.location.href)
        url.searchParams.delete('pin')
        window.history.replaceState({}, '', url.pathname + (url.search ? url.search : ''))
      } catch {}
    }
  }, [])

  const currentEvent =
    (selectedEventId ? events.find((e) => e.id === selectedEventId) : null) ||
    fallbackOpenEvent ||
    activeEvent ||
    null
  const currentEventTicketStatus = getEventTicketAndCheckinStatus(currentEvent)
  const currentCheckinMember = members.find((m) => m.member_code === checkinMemberCode)
  const currentLookupMember =
    (selectedLookupMember ? members.find((m) => m.member_code === selectedLookupMember) : null) ||
    verifiedRegMember ||
    null

  // Đọc trạng thái khóa thiết bị từ localStorage
  useEffect(() => {
    if (typeof window !== 'undefined' && currentEvent) {
      try {
        const savedLock = localStorage.getItem(`issac_device_lock_${currentEvent.id}`)
        if (savedLock) {
          setDeviceLockedMember(JSON.parse(savedLock))
        } else {
          setDeviceLockedMember(null)
        }
      } catch (err) {
        console.error(err)
      }
    }
  }, [currentEvent?.id])

  // Xử lý điểm danh tại hội trường (có kiểm tra chống gian lận đa lớp)
  const handleCheckinSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!currentEvent) {
      alert('Không tìm thấy sự kiện điểm danh!')
      return
    }

    const liveTicketGate = getEventTicketAndCheckinStatus(currentEvent)
    if (liveTicketGate.closed) {
      setCheckinResult({
        success: false,
        message: liveTicketGate.message,
        event: currentEvent,
      })
      return
    }

    if (!verifiedRegMember) {
      alert('Vui lòng nhập MSSV và bấm "Xác thực" danh tính thành viên của bạn trước khi điểm danh!')
      return
    }

    // 1. Kiểm tra khóa thiết bị (Ngăn điểm danh hộ nhiều người trên cùng 1 điện thoại)
    if (deviceLockedMember && !isKioskMode) {
      alert(
        `⚠️ CẢNH BÁO CHỐNG ĐIỂM DANH HỘ: Thiết bị này đã hoàn tất điểm danh cho bạn "${deviceLockedMember.memberName}". Mỗi thiết bị cá nhân chỉ được điểm danh cho 1 thành viên. Nếu đây là máy tính tại bàn lễ tân của Ban Nhân sự, vui lòng bấm "Mở khóa Kiosk Công Cộng".`
      )
      return
    }

    // 2. Kiểm tra mã PIN máy chiếu
    if (!pinInput.trim()) {
      alert('Vui lòng nhập mã PIN máy chiếu (4 số)!')
      return
    }

    // 3. Kiểm tra 4 số cuối SĐT cá nhân
    const cleanPhoneDigits = phoneLastDigits.trim()
    if (!cleanPhoneDigits || cleanPhoneDigits.length !== 4) {
      alert('Vui lòng nhập chính xác 4 số cuối Số điện thoại cá nhân đã đăng ký trong hồ sơ CLB để xác thực!')
      return
    }

    setSubmittingCheckin(true)
    setTimeout(() => {
      const targetCode = verifiedRegMember.member_code
      const res = memberSelfCheckin(
        currentEvent.id,
        targetCode,
        pinInput.trim(),
        cleanPhoneDigits,
        isKioskMode ? 'kiosk' : 'personal'
      )
      setSubmittingCheckin(false)

      if (res.success) {
        const lockInfo = {
          memberCode: verifiedRegMember.member_code,
          memberName: verifiedRegMember.full_name,
          timestamp: new Date().toLocaleTimeString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh',
            hour: '2-digit',
            minute: '2-digit',
          }),
        }

        // Nếu là thiết bị cá nhân, khóa cứng thiết bị cho sự kiện này
        if (!isKioskMode) {
          try {
            localStorage.setItem(`issac_device_lock_${currentEvent.id}`, JSON.stringify(lockInfo))
            setDeviceLockedMember(lockInfo)
          } catch (err) {
            console.error(err)
          }
        }

        const isMemberRegistered = Boolean(
          currentEvent?.registeredMemberCodes?.includes(verifiedRegMember.member_code)
        )

        setCheckinResult({
          success: true,
          message: res.message,
          timestamp: lockInfo.timestamp,
          member: verifiedRegMember,
          event: currentEvent,
          isRegistered: isMemberRegistered,
        })
      } else {
        setCheckinResult({
          success: false,
          message: res.message,
        })
      }
    }, 400)
  }

  // Mở khóa chế độ Kiosk công cộng dành cho Ban Nhân sự
  const handleUnlockKiosk = (e: React.FormEvent) => {
    e.preventDefault()
    // Mã giám sát chuẩn: issac2025 hoặc 8888
    if (kioskSupervisorPin.trim() === 'issac2025' || kioskSupervisorPin.trim() === '8888') {
      setIsKioskMode(true)
      setShowKioskUnlockModal(false)
      setKioskSupervisorPin('')
      setKioskError('')
      setCheckinResult(null)
      alert(
        '✓ Đã mở khóa thành công Chế độ Kiosk Công Cộng! Thiết bị này hiện có thể sử dụng tại bàn lễ tân để các thành viên lần lượt điểm danh dưới sự giám sát của Ban Nhân sự.'
      )
    } else {
      setKioskError('Mã giám sát không chính xác! (Mã của Ban Nhân sự: issac2025 hoặc 8888)')
    }
  }

  // Xử lý đăng ký trước sự kiện
  const handleRegisterEvent = (eventId: string, memberCode: string) => {
    const res = registerForEvent(eventId, memberCode)
    if (res.success) {
      setRegFeedback({ type: 'success', message: res.message })
    } else {
      setRegFeedback({ type: 'error', message: res.message })
    }
    setTimeout(() => setRegFeedback(null), 5000)
  }

  // Xử lý hủy đăng ký trước sự kiện
  const handleUnregisterEvent = (eventId: string, memberCode: string) => {
    const res = unregisterFromEvent(eventId, memberCode)
    if (res.success) {
      setRegFeedback({ type: 'success', message: res.message })
    } else {
      setRegFeedback({ type: 'error', message: res.message })
    }
    setTimeout(() => setRegFeedback(null), 5000)
  }

  // Lọc thành viên trong phần tra cứu điểm
  const filteredLookupMembers = members.filter((m) => {
    if (!lookupQuery.trim()) return true
    const q = lookupQuery.toLowerCase()
    return (
      m.full_name.toLowerCase().includes(q) ||
      m.member_code.toLowerCase().includes(q) ||
      (m.student_id && m.student_id.toLowerCase().includes(q)) ||
      m.department_name.toLowerCase().includes(q)
    )
  })

  const selectedCheckinMember = members.find((m) => m.member_code === checkinMemberCode) || members[0]
  const isAlreadyCheckedIn = Boolean(
    verifiedRegMember && (
      currentEvent?.records?.[verifiedRegMember.member_code]?.status === 'present_on_time' ||
      currentEvent?.records?.[verifiedRegMember.member_code]?.status === 'late'
    )
  )

  return (
    <div className="min-h-dvh bg-[#FAFBFC] dark:bg-[#0B1120] text-slate-800 dark:text-slate-100 antialiased flex flex-col transition-colors duration-200 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {/* Top Header - Full Width spanning the top identical to Main Club App */}
      <Header
        searchTerm={lookupQuery}
        onSearchChange={(val) => {
          setLookupQuery(val)
          if (val.trim() && activeTab !== 'lookup') {
            setActiveTab('lookup')
          }
        }}
        pendingCount={0}
        onHomeClick={() => router.push('/')}
        onNotificationClick={() => router.push('/?tab=history')}
      />

      {/* Sub-navbar with Breadcrumbs & Quick Link back to Admin */}
      <div className="bg-white dark:bg-[#111827] border-b border-slate-200/90 dark:border-slate-800 px-3 sm:px-8 lg:px-12 py-2.5 shadow-2xs">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <Link
              href="/"
              className="text-slate-500 dark:text-slate-400 hover:text-[#0284C7] dark:hover:text-sky-400 flex items-center gap-1 font-semibold transition"
            >
              <Home className="w-3.5 h-3.5" />
              <span>Trang chủ</span>
            </Link>
            <span className="text-slate-300 dark:text-slate-700">/</span>
            <span className="font-bold text-[#061651] dark:text-slate-100">Cổng Điểm Danh &amp; Đăng Ký Thành Viên CLB</span>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] dark:text-sky-300 border border-sky-200/80 dark:border-sky-800">
              Tự phục vụ
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/login"
              className="flex items-center justify-center gap-1.5 px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-bold text-[#0284C7] dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100/80 dark:hover:bg-sky-900/60 border border-sky-200/80 dark:border-sky-800 shadow-2xs transition active:scale-95 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Đăng Nhập BCN / HR</span>
            </Link>
            <Link
              href="/"
              className="flex items-center justify-center gap-1.5 px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200/90 dark:border-slate-700 shadow-2xs transition active:scale-95 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Vào Trang Quản Trị CLB</span>
            </Link>
          </div>
        </div>
      </div>

      <main className="flex-1 py-4 sm:py-8 px-3 sm:px-6 lg:px-8 max-w-6xl mx-auto w-full space-y-5 sm:space-y-6">
        {/* Banner giới thiệu cơ chế không cần tài khoản - Đồng bộ với DashboardView */}
        <div className="relative rounded-3xl bg-gradient-to-r from-[#061651] via-[#0B2559] to-[#0284C7] p-4 sm:p-7 text-white shadow-xl shadow-[#0284C7]/10 border border-white/10">
          {/* Ambient background glow decoration */}
          <div className="absolute inset-0 overflow-hidden rounded-3xl pointer-events-none">
            <div className="absolute -right-16 -top-16 w-64 h-64 rounded-full bg-sky-400/20 blur-3xl" />
            <div className="absolute right-1/3 -bottom-16 w-56 h-56 rounded-full bg-amber-400/10 blur-3xl" />
          </div>

          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2 max-w-2xl">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-xs font-bold text-sky-100 backdrop-blur-md border border-white/20">
                <ShieldCheck className="w-4 h-4 text-emerald-300" />
                <span>Không Cần Đăng Nhập Mật Khẩu</span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white leading-tight">
                Đăng Ký Sự Kiện &amp; Điểm Danh Dành Riêng Cho Thành Viên CLB
              </h2>
              <p className="text-xs sm:text-[13px] text-sky-100/90 leading-relaxed">
                Thành viên không cần tài khoản riêng. Dễ dàng đăng ký giữ chỗ trước các sự kiện/workshop sắp tới của CLB, hoặc nhập <strong>Họ tên / MSSV</strong> và <strong>Mã PIN 4 số</strong> hiển thị trên máy chiếu hội trường để điểm danh trực tiếp.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between sm:justify-start gap-3 sm:gap-4 shrink-0">
              {/* Mascot Chibi hoạt động năng động có bubble tooltip tương tác */}
              <div
                onClick={handleMascotClick}
                className="relative group cursor-pointer flex items-center shrink-0 select-none"
                title="Bấm vào tớ nhé!"
              >
                <img
                  src="/checkin-chibi-mascot.png"
                  alt="iSSAC Mascot"
                  className={`w-16 h-16 sm:w-20 sm:h-20 object-contain drop-shadow-[0_4px_12px_rgba(0,0,0,0.25)] transition-all duration-300 ${
                    isMascotCheering
                      ? 'animate-mascot-pop drop-shadow-[0_8px_20px_rgba(2,132,199,0.5)]'
                      : 'animate-mascot-fly hover:scale-115 hover:rotate-3'
                  }`}
                />

                {/* Bubble tooltip nằm ở trên mascot, co gọn trong khung mobile */}
                <div
                  className={`absolute bottom-full mb-3 left-0 right-auto w-max max-w-[200px] sm:max-w-[280px] px-3.5 py-2 rounded-2xl bg-white text-[#061651] text-xs font-bold shadow-xl z-40 transition-all duration-200 border border-slate-100 ${
                    isMascotCheering || showMascotBubble
                      ? 'opacity-100 scale-100 pointer-events-auto'
                      : 'opacity-0 scale-95 pointer-events-none group-hover:opacity-100 group-hover:scale-100'
                  }`}
                >
                  <div className="absolute -bottom-1.5 left-6 sm:left-8 w-3 h-3 bg-white rotate-45 border-r border-b border-slate-100" />
                  <span className="block leading-tight text-center">{checkinMascotQuotes[mascotQuoteIdx]}</span>
                </div>
              </div>

              <div className="px-4 sm:px-5 py-3 sm:py-3.5 flex-1 sm:flex-none rounded-2xl bg-white/10 border border-white/20 backdrop-blur-md text-center shadow-inner">
                <div className="text-2xl font-black text-[#FFCD38]">
                  {members.length}
                </div>
                <div className="text-[10px] text-sky-100 uppercase tracking-wider font-bold mt-0.5">
                  Thành viên chính thức
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Navigation Tabs chuẩn phong cách Pill Tabs đồng bộ dự án - Cân đối trải đều 3 cột */}
        <div className="flex sm:grid sm:grid-cols-3 gap-2 sm:gap-3.5 w-full overflow-x-auto no-scrollbar pb-0.5">
          {[
            {
              id: 'register' as const,
              label: '1. Đăng Ký Sự Kiện Trước',
              mobileLabel: '1. Đăng ký',
              icon: Ticket,
              badge: events.filter((e) => !e.isFinalized).length || events.length,
            },
            {
              id: 'live_checkin' as const,
              label: '2. Điểm Danh Hội Trường',
              mobileLabel: '2. Điểm danh',
              icon: QrCode,
              badge: activeEvent ? 'LIVE' : 'Mở',
            },
            {
              id: 'lookup' as const,
              label: '3. Tra Cứu Điểm Cá Nhân',
              mobileLabel: '3. Tra cứu',
              icon: Award,
              badge: `${members.length} TV`,
            },
          ].map((tab) => {
            const isSelected = activeTab === tab.id
            const TabIcon = tab.icon
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id)
                  if (tab.id === 'live_checkin') setCheckinResult(null)
                }}
                className={`min-w-[132px] sm:min-w-0 shrink-0 sm:shrink sm:w-full py-2.5 sm:py-3.5 px-3 sm:px-4 min-h-[42px] rounded-full text-xs sm:text-sm font-bold transition-all whitespace-nowrap flex items-center justify-center gap-1.5 sm:gap-2.5 cursor-pointer shadow-2xs border ${
                  isSelected
                    ? 'bg-[#0284C7] text-white border-[#0284C7] shadow-md shadow-[#0284C7]/20 font-bold'
                    : 'bg-slate-100/90 text-slate-700 border-slate-200/70 hover:bg-slate-200/80 font-medium'
                }`}
              >
                <TabIcon className={`w-4 h-4 shrink-0 ${isSelected ? 'text-white' : 'text-slate-500'}`} />
                <span className="hidden md:inline">{tab.label}</span>
                <span className="md:hidden">{tab.mobileLabel}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold shrink-0 ${
                    isSelected ? 'bg-white/20 text-white' : 'bg-slate-200/90 text-slate-700'
                  }`}
                >
                  {tab.badge}
                </span>
              </button>
            )
          })}
        </div>

        {/* Feedback Alert for Registration */}
        {regFeedback && (
          <div
            className={`p-4 rounded-2xl border flex items-center justify-between text-xs font-semibold shadow-sm animate-in fade-in duration-200 ${
              regFeedback.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {regFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{regFeedback.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setRegFeedback(null)}
              className="text-slate-400 hover:text-slate-600 text-xs cursor-pointer ml-3"
            >
              Đóng
            </button>
          </div>
        )}

        {/* ========================================================= */}
        {/* TAB 1: ĐĂNG KÝ TRƯỚC SỰ KIỆN / WORKSHOP (PRE-REGISTRATION) */}
        {/* ========================================================= */}
        {activeTab === 'register' && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl p-4 sm:p-7 border border-slate-200/90 shadow-2xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#0284C7] to-[#0369A1] text-white flex items-center justify-center font-bold shadow-xs shadow-[#0284C7]/25 shrink-0">
                    <Ticket className="w-5 h-5 stroke-[2.2]" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-black text-[#061651] tracking-tight">
                      Cổng Đăng Ký Sự Kiện &amp; Workshop Sắp Tới
                    </h3>
                    <p className="text-xs text-slate-500 font-medium">
                      Xác thực bằng Mã sinh viên (MSSV) để tránh đăng ký nhầm lẫn và giữ chỗ chính chủ
                    </p>
                  </div>
                </div>

                {/* Khu vực hiển thị danh tính đã xác thực hoặc ô nhập MSSV nhanh */}
                {verifiedRegMember ? (
                  <div className="flex items-center gap-2.5 p-2 px-3 rounded-2xl bg-sky-50/80 border border-sky-200/80 max-w-sm w-full shadow-2xs">
                    {verifiedRegMember.avatar_url || getMemberAvatarUrl(verifiedRegMember) ? (
                      <img
                        src={(verifiedRegMember.avatar_url || getMemberAvatarUrl(verifiedRegMember))!}
                        alt={verifiedRegMember.full_name}
                        className="w-8 h-8 rounded-xl object-cover border border-sky-200 shrink-0 shadow-xs"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-xl bg-[#061651] text-white font-black text-xs flex items-center justify-center shrink-0">
                        {verifiedRegMember.full_name.charAt(0)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-extrabold text-xs text-[#061651] truncate">
                          {verifiedRegMember.full_name}
                        </span>
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-white text-[#0284C7] border border-sky-200 shrink-0">
                          {verifiedRegMember.department_name}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 font-medium truncate">
                        MSSV: <strong>{verifiedRegMember.student_id || verifiedRegMember.member_code}</strong>
                        {verifiedRegMember.class_name ? ` - ${verifiedRegMember.class_name}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleClearVerifiedMember}
                      className="text-[11px] font-bold text-slate-500 hover:text-rose-600 px-2 py-1 rounded-lg hover:bg-white transition cursor-pointer shrink-0"
                      title="Đổi sang MSSV khác"
                    >
                      Đổi MSSV
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col min-[420px]:flex-row items-stretch min-[420px]:items-center gap-2 max-w-sm w-full">
                    <input
                      id="reg-mssv-input-header"
                      type="text"
                      value={mssvInput}
                      onChange={(e) => {
                        setMssvInput(e.target.value)
                        setMssvError(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleVerifyMssv()
                        }
                      }}
                      placeholder="Nhập MSSV (VD: 24310069)..."
                      className="w-full bg-slate-50/80 hover:bg-white focus:bg-white border border-slate-200/90 focus:border-[#0284C7] focus:ring-4 focus:ring-[#0284C7]/10 rounded-xl px-3.5 py-2.5 min-h-[42px] text-base sm:text-xs font-bold text-[#061651] placeholder:text-slate-400 placeholder:font-normal focus:outline-none transition shadow-2xs"
                    />
                    <button
                      type="button"
                      onClick={handleVerifyMssv}
                      className="px-4 py-2.5 min-h-[42px] rounded-xl text-xs font-bold text-white bg-gradient-to-r from-[#0284C7] to-[#0369A1] hover:from-[#0369A1] hover:to-[#075985] transition shadow-xs active:scale-95 cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-center"
                    >
                      Xác thực
                    </button>
                  </div>
                )}
              </div>

              {/* Thông báo hướng dẫn nếu chưa xác thực MSSV */}
              {!verifiedRegMember && (
                <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/75 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                  <div className="space-y-0.5">
                    <h4 className="text-xs font-bold text-[#061651] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#0284C7]" />
                      <span>Xác thực danh tính bằng Mã sinh viên (MSSV)</span>
                    </h4>
                    <p className="text-[11.5px] text-slate-500 font-medium">
                      Để đảm bảo khách quan và tránh nhầm lẫn khi đăng ký, vui lòng nhập chính xác MSSV của bạn để hệ thống xác nhận Ban và Họ tên.
                    </p>
                  </div>

                  {mssvError && (
                    <div className="p-2 px-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-semibold flex items-center gap-1.5 shrink-0">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{mssvError}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Cảnh báo rõ ràng nếu truy cập link Zalo cũ của sự kiện đã hết ngày / chốt sổ */}
              {linkedExpiredEvent && (
                <div className="p-4 rounded-2xl bg-rose-50/90 border border-rose-200 flex items-start gap-3 text-xs text-rose-900 shadow-2xs">
                  <Lock className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-extrabold text-rose-950">
                      Sự kiện &quot;{linkedExpiredEvent.title}&quot; ({linkedExpiredEvent.date}) đã hết hạn
                    </p>
                    <p className="text-[11.5px] leading-relaxed text-rose-800">
                      {linkedExpiredEvent.isFinalized
                        ? 'Sự kiện này đã chốt sổ điểm danh. Không cần phải đăng ký nữa và hệ thống đã ngừng cấp vé tham dự.'
                        : 'Sự kiện này đã qua ngày tổ chức. Không cần phải đăng ký nữa và không thể đăng ký lấy vé QR thêm.'}
                    </p>
                  </div>
                </div>
              )}

              {/* Danh sách các sự kiện đang mở đăng ký */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {openRegistrationEvents.length === 0 ? (
                  <div className="col-span-full py-12 text-center text-slate-400 space-y-2">
                    <Ticket className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="font-bold text-xs text-slate-600">
                      Hiện chưa có sự kiện hoặc workshop nào đang mở đăng ký
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {endedEvents.length > 0
                        ? 'Các sự kiện trước đó đã hết ngày tổ chức nên không cần đăng ký nữa và đã ngừng cấp vé.'
                        : 'Các sự kiện sắp tới sẽ hiển thị tại đây khi Ban Tổ chức công bố.'}
                    </p>
                  </div>
                ) : (
                openRegistrationEvents.map((evt) => {
                  const registeredList = evt.registeredMemberCodes || []
                  const isUserRegistered = verifiedRegMember
                    ? registeredList.includes(verifiedRegMember.member_code)
                    : false
                  const remainingSeats = Math.max(0, (evt.maxAttendees || 50) - registeredList.length)
                  const regGate = getEventRegistrationStatus(evt, { checkCapacity: true })

                  return (
                    <div
                      key={evt.id}
                      className={`p-4 sm:p-6 rounded-2xl border transition-all duration-200 space-y-4 shadow-2xs flex flex-col justify-between ${
                        isUserRegistered
                          ? 'bg-emerald-50/40 border-emerald-300 ring-1 ring-emerald-300/40'
                          : 'bg-white border-slate-200/90 hover:border-slate-300'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="px-3 py-1 rounded-full text-[10px] font-bold bg-sky-50 text-[#0284C7] border border-sky-200/80">
                            {evt.category === 'workshop'
                              ? 'Workshop chuyên đề'
                              : evt.category === 'teambuilding'
                              ? 'Teambuilding'
                              : 'Sinh hoạt định kỳ'}
                          </span>
                          <span
                            className={`px-3 py-1 rounded-full text-[10px] font-bold border ${
                              isUserRegistered
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                : regGate.code === 'registration_disabled'
                                ? 'bg-slate-100 text-slate-600 border-slate-200'
                                : regGate.code === 'full'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200/80'
                            }`}
                          >
                            {isUserRegistered
                              ? 'Đã giữ chỗ'
                              : regGate.code === 'registration_disabled'
                              ? 'Không cần ĐK trước'
                              : regGate.code === 'full'
                              ? 'Đã đủ chỗ'
                              : `Còn ${remainingSeats} chỗ`}
                          </span>
                        </div>

                        <h4 className="text-base font-black text-[#061651] leading-tight">
                          {evt.title}
                        </h4>
                        <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                          {evt.description}
                        </p>

                        <div className="pt-2 space-y-1.5 text-xs text-slate-500">
                          <div className="flex items-center gap-2 font-semibold text-slate-700">
                            <Calendar className="w-3.5 h-3.5 text-[#0284C7]" />
                            <span>{evt.date} ({evt.startTime} - {evt.endTime})</span>
                          </div>
                          <div className="flex items-center gap-2 text-slate-600">
                            <MapPin className="w-3.5 h-3.5 text-[#0284C7]" />
                            <span className="truncate">{evt.location}</span>
                          </div>
                          <div className="text-emerald-700 font-bold text-xs">
                            <span>+{evt.pointBonus || 2} Điểm thi đua khi tham gia</span>
                          </div>
                        </div>
                      </div>

                      {/* Hiển thị Vé Điểm Danh QR Cá Nhân nếu đã đăng ký */}
                      {isUserRegistered && verifiedRegMember ? (
                        <div className="pt-2">
                          <QrTicketPass
                            event={evt}
                            member={verifiedRegMember}
                            onUnregister={() => handleUnregisterEvent(evt.id, verifiedRegMember.member_code)}
                          />
                        </div>
                      ) : (
                        /* Hành động Đăng ký nếu chưa tham gia */
                        <div className="pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
                          <div className="text-xs text-slate-500">
                            Đã đăng ký: <strong>{registeredList.length}/{evt.maxAttendees || 50}</strong>
                          </div>

                          {regGate.closed ? (
                            <span className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-500 bg-slate-100 border border-slate-200 flex items-center gap-1.5">
                              <Lock className="w-3.5 h-3.5 text-slate-400" />
                              <span>{regGate.code === 'full' ? 'Đã hết chỗ' : 'Đóng đăng ký'}</span>
                            </span>
                          ) : verifiedRegMember ? (
                            <button
                              type="button"
                              onClick={() => handleRegisterEvent(evt.id, verifiedRegMember.member_code)}
                              className="w-full min-[420px]:w-auto justify-center px-4 py-2 min-h-[40px] rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 shadow-2xs shadow-emerald-600/20 transition-all active:scale-95 cursor-pointer flex items-center gap-1.5"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Đăng ký tham gia ngay</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                const input = document.getElementById('reg-mssv-input-header')
                                input?.focus()
                                input?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                                setMssvError('Vui lòng nhập MSSV của bạn ở trên để xác nhận Ban & Họ tên trước khi đăng ký!')
                              }}
                              className="px-4 py-2 rounded-xl text-xs font-bold text-[#061651] bg-sky-50 hover:bg-sky-100 border border-sky-200/80 transition-all cursor-pointer flex items-center gap-1.5"
                            >
                              <UserCheck className="w-3.5 h-3.5 text-[#0284C7]" />
                              <span>Nhập MSSV để đăng ký</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                }))}
              </div>

              {/* Danh sách sự kiện đã hết ngày / kết thúc (Chỉ xem, khóa đăng ký và cấp vé QR) */}
              {endedEvents.length > 0 && (
                <div className="pt-4 border-t border-slate-100 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-slate-400" />
                      <span>Sự kiện đã kết thúc / Hết hạn đăng ký ({endedEvents.length})</span>
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Các sự kiện đã qua ngày tổ chức không thể đăng ký hay lấy vé mới
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                    {endedEvents.map((evt) => {
                      const isHighlighted = linkedExpiredEvent?.id === evt.id
                      return (
                        <div
                          key={evt.id}
                          className={`p-4 rounded-2xl border space-y-2 text-xs ${
                            isHighlighted
                              ? 'bg-rose-50/50 border-rose-300 ring-1 ring-rose-200'
                              : 'bg-slate-50/80 border-slate-200/80 opacity-85'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="font-bold text-slate-700 leading-snug">{evt.title}</span>
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
                              {evt.isFinalized ? 'Đã chốt sổ' : 'Hết ngày • Đóng vé'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                            <span className="flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-slate-400" />
                              {evt.date} ({evt.startTime} - {evt.endTime})
                            </span>
                            <span className="flex items-center gap-1 truncate">
                              <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate">{evt.location}</span>
                            </span>
                          </div>
                          <div className="pt-1.5 border-t border-slate-200/60 flex items-center justify-between text-[11px] text-slate-400">
                            <span>Đã ghi nhận: {(evt.registeredMemberCodes || []).length} thành viên</span>
                            <span className="font-semibold text-slate-500 flex items-center gap-1">
                              <Lock className="w-3 h-3" />
                              Ngừng ĐK &amp; cấp vé QR
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* TAB 2: ĐIỂM DANH HỘI TRƯỜNG BẰNG MÃ PIN (LIVE CHECK-IN) */}
        {/* ========================================================= */}
        {activeTab === 'live_checkin' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Cột trái: Thông tin buổi sinh hoạt / Sự kiện đang chiếu */}
            <div className="lg:col-span-5 bg-white rounded-2xl p-4 sm:p-6 border border-slate-200/90 shadow-2xs space-y-5">
              <div className="flex items-center justify-between pb-3.5 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      currentEvent && !currentEventTicketStatus.closed
                        ? 'bg-emerald-500 animate-pulse'
                        : 'bg-slate-400'
                    }`}
                  />
                  <span className="text-xs font-black text-slate-700 uppercase tracking-wider">
                    {currentEvent && !currentEventTicketStatus.closed
                      ? 'Phiên Điểm Danh Đang Mở'
                      : 'Phiên Điểm Danh Đã Đóng'}
                  </span>
                </div>
                {currentEvent && !currentEventTicketStatus.closed ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200/80">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                    <span>ĐANG CHIẾU</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black bg-rose-50 text-rose-700 border border-rose-200/80">
                    <Lock className="w-3 h-3" />
                    <span>{currentEvent?.isFinalized ? 'ĐÃ CHỐT SỔ' : 'ĐÃ HẾT NGÀY'}</span>
                  </span>
                )}
              </div>

              {/* Selector nếu có nhiều sự kiện */}
              {events.length > 1 && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Chọn sự kiện đang tham gia:
                  </label>
                  <select
                    suppressHydrationWarning
                    value={currentEvent?.id || selectedEventId}
                    onChange={(e) => setSelectedEventId(e.target.value)}
                    className="w-full bg-slate-50/70 border border-slate-200/90 rounded-xl px-3 py-2.5 min-h-[42px] text-base sm:text-xs font-bold text-slate-800 focus:bg-white focus:outline-none focus:border-[#0284C7] transition shadow-2xs cursor-pointer"
                  >
                    {sortedEvents.map((e) => (
                      <option key={e.id} value={e.id} suppressHydrationWarning>
                        {e.title} ({e.date})
                        {e.isFinalized ? ' [Đã chốt sổ]' : isEventPastDate(e) ? ' [Đã hết ngày]' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {currentEvent ? (
                <div className="space-y-4">
                  <div>
                    <h3 className="text-base sm:text-lg font-black text-[#061651] leading-snug tracking-tight">
                      {currentEvent.title}
                    </h3>
                    <p className="text-xs text-slate-600 leading-relaxed font-normal mt-1.5">
                      {currentEvent.description}
                    </p>
                  </div>

                  <div className="p-4 bg-slate-50/80 rounded-2xl border border-slate-200/80 space-y-2.5 text-xs">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-xl bg-sky-100 text-[#0284C7] flex items-center justify-center shrink-0 shadow-2xs">
                        <Calendar className="w-4 h-4" />
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Thời gian</span>
                        <span className="font-bold text-slate-800">{currentEvent.date} ({currentEvent.startTime} - {currentEvent.endTime})</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 pt-2 border-t border-slate-200/60">
                      <div className="w-8 h-8 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center shrink-0 shadow-2xs">
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Địa điểm</span>
                        <span className="font-semibold text-slate-700">{currentEvent.location}</span>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 bg-gradient-to-r from-blue-50/90 to-indigo-50/60 border border-sky-200/80 rounded-2xl text-xs text-blue-950 space-y-1.5 shadow-2xs">
                    <div className="flex items-center gap-2 font-bold text-[#061651]">
                      <div className="w-6 h-6 rounded-lg bg-[#0284C7] text-white flex items-center justify-center shadow-xs">
                        <Sparkles className="w-3.5 h-3.5" />
                      </div>
                      <span className="text-xs font-black">Mức điểm cộng nhận được:</span>
                    </div>
                    <p className="text-[11.5px] text-blue-900 leading-relaxed pl-0 sm:pl-8">
                      Điểm danh đúng giờ được cộng <span className="inline-block px-1.5 py-0.5 rounded-md bg-white border border-sky-200 text-[#0284C7] font-black font-mono shadow-2xs">+{currentEvent.pointBonus || 1} điểm thi đua</span> trực tiếp vào hồ sơ tháng sau khi BCN chốt buổi.
                    </p>
                  </div>

                  {/* Cảnh báo Quy chế Chống Điểm Danh Hộ */}
                  <div className="p-4 bg-amber-50/90 border border-amber-200/90 rounded-2xl text-xs text-amber-950 space-y-2 shadow-2xs">
                    <div className="flex items-center gap-2 font-bold text-amber-950">
                      <div className="w-6 h-6 rounded-lg bg-amber-500 text-white flex items-center justify-center shadow-xs">
                        <ShieldAlert className="w-3.5 h-3.5" />
                      </div>
                      <span className="text-xs font-black">Quy chế Chống Điểm Danh Hộ (Điều T01)</span>
                    </div>
                    <p className="text-[11.5px] text-amber-900/90 leading-relaxed pl-0 sm:pl-8">
                      Nghiêm cấm mọi hành vi điểm danh hộ hoặc nhờ điểm danh hộ. Hệ thống kích hoạt <strong>Khóa cứng thiết bị cá nhân (1 máy = 1 người)</strong> kết hợp <strong>xác thực 4 số cuối SĐT</strong>. Vi phạm sẽ bị trừ 10 điểm thi đua và xử lý kỷ luật trước toàn CLB.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-8 text-center text-slate-400 space-y-2">
                  <Calendar className="w-10 h-10 mx-auto text-slate-300" />
                  <p className="font-bold text-xs text-slate-600">Hiện chưa có phiên điểm danh nào đang mở</p>
                  <p className="text-[11px] text-slate-400">Vui lòng kiểm tra lại sau khi buổi họp hoặc sự kiện bắt đầu.</p>
                </div>
              )}
            </div>

            {/* Cột phải: Form tự điểm danh & Màn hình Chống Điểm Danh Hộ */}
            <div className="lg:col-span-7 bg-white rounded-2xl p-6 sm:p-7 border border-slate-200/90 shadow-2xs space-y-5">
              {!currentEvent ? (
                <div className="py-12 text-center text-slate-400 space-y-3">
                  <div className="w-14 h-14 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-center mx-auto text-slate-400">
                    <Clock className="w-7 h-7" />
                  </div>
                  <h3 className="text-base font-bold text-slate-800">Cổng điểm danh đang đóng</h3>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                    Ban Tổ chức chưa phát động phiên điểm danh nào. Hãy kết nối vào máy chiếu tại hội trường khi buổi sinh hoạt bắt đầu.
                  </p>
                </div>
              ) : currentEventTicketStatus.closed ? (
                <div className="py-10 text-center space-y-4">
                  <div className="w-14 h-14 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center mx-auto text-rose-500">
                    <Lock className="w-7 h-7" />
                  </div>
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-rose-50 text-rose-700 border border-rose-200">
                      {currentEvent.isFinalized ? 'ĐÃ CHỐT SỔ ĐIỂM DANH' : 'ĐÃ HẾT NGÀY TỔ CHỨC'}
                    </span>
                    <h3 className="text-base sm:text-lg font-black text-[#061651]">
                      Không thể lấy vé QR hoặc điểm danh mới
                    </h3>
                    <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                      {currentEventTicketStatus.message}
                    </p>
                  </div>
                  <div className="pt-1 flex flex-col sm:flex-row items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('register')}
                      className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-bold bg-[#0284C7] text-white hover:bg-[#0369A1] shadow-xs transition cursor-pointer"
                    >
                      Xem sự kiện đang mở đăng ký
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('lookup')}
                      className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200/70 border border-slate-200 transition cursor-pointer"
                    >
                      Tra cứu điểm thi đua
                    </button>
                  </div>
                </div>
              ) : (
              <>
              {/* TRƯỜNG HỢP 1: Thiết bị đã điểm danh và bị khóa (Chống điểm danh hộ trên 1 điện thoại) */}
              {deviceLockedMember && !isKioskMode && !checkinResult ? (
                <div className="text-center py-6 space-y-5 animate-in zoom-in-95 duration-200">
                  <div className="w-16 h-16 rounded-2xl bg-sky-50 text-[#0284C7] border border-sky-200 flex items-center justify-center mx-auto shadow-sm">
                    <Lock className="w-8 h-8" />
                  </div>

                  <div className="space-y-1.5">
                    <span className="px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-sky-100 text-blue-900 border border-sky-200">
                      Thiết bị cá nhân đã khóa xác thực
                    </span>
                    <h3 className="text-xl font-black text-[#061651]">
                      Bạn Đã Hoàn Tất Điểm Danh!
                    </h3>
                    <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                      Hệ thống đã ghi nhận sự hiện diện của bạn cho sự kiện này. Để chống gian lận và điểm danh hộ, <strong>mỗi thiết bị chỉ được điểm danh cho 1 thành viên</strong>.
                    </p>
                  </div>

                  {/* Thông tin thành viên đã điểm danh trên máy này */}
                  <div className="p-4 rounded-2xl bg-slate-50/90 border border-slate-200/90 text-xs text-left space-y-2.5 max-w-sm mx-auto shadow-2xs">
                    <div className="flex justify-between items-center pb-2 border-b border-slate-200/60">
                      <span className="text-slate-500 font-medium">Thành viên:</span>
                      <span className="font-bold text-slate-900">{deviceLockedMember.memberName}</span>
                    </div>
                    <div className="flex justify-between items-center pb-2 border-b border-slate-200/60">
                      <span className="text-slate-500 font-medium">Thời gian:</span>
                      <span className="font-bold text-emerald-600">{deviceLockedMember.timestamp} (Đúng giờ)</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-500 font-medium">Trạng thái thiết bị:</span>
                      <span className="font-bold text-blue-700 bg-sky-50 px-2 py-0.5 rounded border border-sky-200/60 flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Đã khóa bảo vệ chính chủ
                      </span>
                    </div>
                  </div>

                  <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setActiveTab('lookup')}
                      className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-bold bg-[#0284C7] text-white hover:bg-[#0369A1] shadow-sm transition active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <Award className="w-3.5 h-3.5" />
                      <span>Tra cứu điểm thi đua cá nhân</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowKioskUnlockModal(true)}
                      className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 border border-slate-200/80 transition cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <Key className="w-3.5 h-3.5 text-amber-600" />
                      <span>Mở khóa Kiosk (Dành cho Ban Nhân sự)</span>
                    </button>
                  </div>
                </div>
              ) : checkinResult?.success ? (
                /* TRƯỜNG HỢP 2: Màn hình thông báo điểm danh vừa thành công */
                <div className="text-center py-6 space-y-4 animate-in zoom-in-95 duration-200">
                  <div className="w-16 h-16 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200/80 flex items-center justify-center mx-auto shadow-sm">
                    <CheckCircle2 className="w-10 h-10" />
                  </div>

                  <div>
                    <span className="px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider bg-emerald-100 text-emerald-800">
                      Điểm danh thành công
                    </span>
                    <h3 className="text-xl font-black text-[#061651] mt-2">
                      Ghi Nhận Sự Hiện Diện!
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                      {isKioskMode
                        ? 'Đã cập nhật dữ liệu qua Kiosk Lễ tân có giám sát của Ban Nhân sự.'
                        : 'Thiết bị cá nhân đã được khóa an toàn để bảo vệ quyền lợi chính chủ.'}
                    </p>
                  </div>

                  {/* Thông tin xác nhận */}
                  <div className="p-4 rounded-2xl bg-slate-50/90 border border-slate-200/90 text-xs text-left space-y-2.5 max-w-sm mx-auto shadow-2xs">
                    <div className="flex justify-between items-center pb-2 border-b border-slate-200/60">
                      <span className="text-slate-500 font-medium">Thành viên:</span>
                      <span className="font-bold text-slate-900">{checkinResult.member?.full_name}</span>
                    </div>
                    <div className="flex justify-between items-center pb-2 border-b border-slate-200/60">
                      <span className="text-slate-500 font-medium">Ban trực thuộc:</span>
                      <span className="font-bold text-[#0284C7]">{checkinResult.member?.department_name}</span>
                    </div>
                    <div className="flex justify-between items-center pb-2 border-b border-slate-200/60">
                      <span className="text-slate-500 font-medium">Trạng thái đăng ký:</span>
                      {checkinResult.isRegistered ? (
                        <span className="font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 flex items-center gap-1 text-[11px]">
                          <Ticket className="w-3 h-3 text-emerald-600" />
                          Đã giữ chỗ trước
                        </span>
                      ) : (
                        <span className="font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 text-[11px]">
                          Chưa đăng ký trước
                        </span>
                      )}
                    </div>
                    <div className="flex justify-between items-center pb-2 border-b border-slate-200/60">
                      <span className="text-slate-500 font-medium">Giờ điểm danh:</span>
                      <span className="font-bold text-emerald-600">{checkinResult.timestamp} (Đúng giờ)</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-500 font-medium">Dự kiến cộng:</span>
                      {checkinResult.isRegistered ? (
                        <span className="font-black text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200/80">
                          +{checkinResult.event?.pointBonus || 1} Điểm thi đua
                        </span>
                      ) : (
                        <span className="font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 text-[11px]">
                          0 Điểm (Chưa ĐK trước)
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2">
                    {isKioskMode ? (
                      <button
                        type="button"
                        onClick={() => {
                          setCheckinResult(null)
                          setPinInput('')
                          setPhoneLastDigits('')
                        }}
                        className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-bold bg-[#0284C7] text-white hover:bg-[#0369A1] shadow-sm transition active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <UserPlus className="w-4 h-4" />
                        <span>Điểm danh thành viên tiếp theo (Kiosk)</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setActiveTab('lookup')}
                          className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-bold bg-[#0284C7] text-white hover:bg-[#0369A1] shadow-sm transition active:scale-95 cursor-pointer"
                        >
                          Xem Bảng Điểm Thi Đua
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowKioskUnlockModal(true)}
                          className="w-full sm:w-auto px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 border border-slate-200/80 transition cursor-pointer"
                        >
                          Mở khóa Kiosk bàn lễ tân
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                /* TRƯỜNG HỢP 3: Lựa chọn Quét mã QR nhận ngay hoặc Tự nhập mã PIN */
                <div className="space-y-5">
                  {/* Card Header & Switcher */}
                  <div className="space-y-3 pb-3.5 border-b border-slate-100">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-sky-50 text-[#0284C7] border border-sky-200/80 flex items-center justify-center font-bold shadow-2xs">
                          <UserCheck className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-sm sm:text-base font-black text-[#061651]">
                            Xác Thực Thành Viên &amp; Điểm Danh
                          </h3>
                          <p className="text-[11px] text-slate-500 font-medium">
                            Đưa mã QR cho Core Team quét hoặc tự nhập mã PIN máy chiếu
                          </p>
                        </div>
                      </div>
                      {isKioskMode ? (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                          <Unlock className="w-3.5 h-3.5 text-amber-700" />
                          <span>KIOSK LỄ TÂN</span>
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-sky-50 text-[#0284C7] border border-sky-200/80">
                          {checkinMethod === 'qr_pass' ? 'Quét QR 1-Giây' : '3 Bước xác thực'}
                        </span>
                      )}
                    </div>

                    {/* Switcher: Mã QR vs Nhập mã PIN (Style Pill Tabs) */}
                    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                      <button
                        type="button"
                        onClick={() => setCheckinMethod('qr_pass')}
                        className={`px-4 py-2 min-h-[40px] rounded-full text-xs transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5 ${
                          checkinMethod === 'qr_pass'
                            ? 'bg-[#0284C7] text-white shadow-xs font-bold'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 font-medium'
                        }`}
                      >
                        <QrCode className="w-3.5 h-3.5 shrink-0" />
                        <span>Mã QR cá nhân (Quét nhận ngay)</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            checkinMethod === 'qr_pass' ? 'bg-white/20 text-white' : 'bg-slate-200/90 text-slate-600'
                          }`}
                        >
                          Nhanh
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCheckinMethod('pin_form')}
                        className={`px-4 py-2 min-h-[40px] rounded-full text-xs transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5 ${
                          checkinMethod === 'pin_form'
                            ? 'bg-[#0284C7] text-white shadow-xs font-bold'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200/80 font-medium'
                        }`}
                      >
                        <Key className="w-3.5 h-3.5 shrink-0" />
                        <span>Nhập mã PIN máy chiếu</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            checkinMethod === 'pin_form' ? 'bg-white/20 text-white' : 'bg-slate-200/90 text-slate-600'
                          }`}
                        >
                          4 số
                        </span>
                      </button>
                    </div>
                  </div>

                  {isKioskMode && (
                    <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 flex items-center justify-between shadow-2xs">
                      <div className="flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-amber-700 shrink-0" />
                        <span className="text-[11.5px] font-semibold">
                          Chế độ Kiosk Công Cộng đang mở. Các thành viên có thể lần lượt tự nhập thông tin tại bàn đón tiếp.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsKioskMode(false)}
                        className="text-[11px] font-bold text-amber-900 underline hover:no-underline shrink-0 ml-2 cursor-pointer"
                      >
                        Khóa lại
                      </button>
                    </div>
                  )}

                  {checkinResult && !checkinResult.success && (
                    <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-700 flex items-center gap-2 animate-in fade-in duration-200 shadow-2xs">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{checkinResult.message}</span>
                    </div>
                  )}

                  {/* PHƯƠNG THỨC 1: HIỆN MÃ QR VÉ ĐIỂM DANH ĐỂ CORE TEAM QUÉT NHẬN NGAY */}
                  {checkinMethod === 'qr_pass' && (
                    <div className="space-y-4 animate-in fade-in duration-200">
                      {/* Khu vực danh tính chính chủ: Nếu đã xác thực MSSV thì hiện thông tin + vé QR, nếu chưa thì yêu cầu nhập MSSV */}
                      {verifiedRegMember ? (
                        <div className="space-y-3.5">
                          {/* Thanh thông tin thành viên đã xác thực chính chủ */}
                          <div className="flex items-center justify-between p-3.5 rounded-2xl bg-gradient-to-r from-blue-50/90 via-indigo-50/50 to-white border border-sky-200/80 shadow-2xs">
                            <div className="flex items-center gap-3 min-w-0">
                              {verifiedRegMember.avatar_url || getMemberAvatarUrl(verifiedRegMember) ? (
                                <img
                                  src={(verifiedRegMember.avatar_url || getMemberAvatarUrl(verifiedRegMember))!}
                                  alt={verifiedRegMember.full_name}
                                  className="w-10 h-10 rounded-xl object-cover border border-slate-200 shrink-0 shadow-xs"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-xl bg-[#061651] text-white font-black text-sm flex items-center justify-center shrink-0 shadow-xs">
                                  {verifiedRegMember.full_name.charAt(0)}
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-extrabold text-xs sm:text-sm text-slate-900 truncate">
                                    {verifiedRegMember.full_name}
                                  </span>
                                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-sky-100 text-[#0284C7] border border-sky-200 shrink-0">
                                    {verifiedRegMember.department_name}
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 shrink-0">
                                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                    Chính chủ
                                  </span>
                                </div>
                                <p className="text-[11px] text-slate-500 font-medium truncate mt-0.5">
                                  MSSV: <strong className="text-slate-800">{verifiedRegMember.student_id || verifiedRegMember.member_code}</strong>
                                  {verifiedRegMember.class_name ? ` - Lớp ${verifiedRegMember.class_name}` : ''}
                                  {verifiedRegMember.position ? ` - ${verifiedRegMember.position}` : ''}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={handleClearVerifiedMember}
                              className="text-xs font-bold text-slate-500 hover:text-rose-600 px-2.5 py-1.5 rounded-xl hover:bg-white border border-transparent hover:border-slate-200 transition cursor-pointer shrink-0 ml-2"
                              title="Đổi sang MSSV khác"
                            >
                              Đổi MSSV
                            </button>
                          </div>

                          {/* Hiển thị Vé QR Check-in Điểm Danh Tức Thì của thành viên chính chủ */}
                          {currentEvent && (
                            <QrTicketPass event={currentEvent} member={verifiedRegMember} />
                          )}
                        </div>
                      ) : (
                        <div className="p-5 rounded-2xl bg-gradient-to-br from-blue-50/70 via-white to-slate-50 border border-sky-200/80 shadow-2xs space-y-3.5">
                          <div>
                            <label className="block text-xs font-bold text-slate-800 mb-1.5">
                              Nhập Mã sinh viên (MSSV) của bạn để lấy mã QR cá nhân: <span className="text-rose-500">*</span>
                            </label>
                            <div className="flex flex-col min-[460px]:flex-row items-stretch min-[460px]:items-center gap-2">
                              <input
                                id="checkin-qr-mssv-input"
                                type="text"
                                value={mssvInput}
                                onChange={(e) => {
                                  setMssvInput(e.target.value)
                                  setMssvError(null)
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault()
                                    handleVerifyMssv()
                                  }
                                }}
                                placeholder="Nhập MSSV (VD: 24310069)..."
                                className="w-full bg-white border border-slate-200/90 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100 rounded-xl px-4 py-2.5 min-h-[42px] text-base sm:text-xs font-bold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none transition shadow-2xs"
                              />
                              <button
                                type="button"
                                onClick={handleVerifyMssv}
                                className="px-5 py-2.5 min-h-[42px] rounded-xl text-xs font-bold text-white bg-[#061651] hover:bg-[#0284C7] transition shadow-2xs active:scale-95 cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-center"
                              >
                                Xác thực &amp; Lấy vé QR
                              </button>
                            </div>
                          </div>

                          {mssvError && (
                            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-700 flex items-center gap-2 shadow-2xs animate-in fade-in duration-200">
                              <AlertCircle className="w-4 h-4 shrink-0" />
                              <span>{mssvError}</span>
                            </div>
                          )}

                          <div className="p-4 rounded-xl bg-slate-100/70 border border-slate-200/80 text-xs text-slate-600 space-y-1.5">
                            <p className="font-bold text-slate-800 flex items-center gap-1.5">
                              <ShieldCheck className="w-4 h-4 text-[#0284C7]" />
                              <span>Tránh nhầm lẫn vé QR &amp; bảo vệ quyền lợi cá nhân</span>
                            </p>
                            <p className="text-[11.5px] leading-relaxed text-slate-500">
                              Mỗi thành viên sở hữu một mã QR điểm danh gắn liền với MSSV trong danh sách thành viên CLB. Nhập MSSV của bạn để hiện mã QR chính chủ, tránh nhầm lẫn với bạn khác.
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="p-3.5 bg-emerald-50/80 border border-emerald-200 rounded-2xl text-xs text-emerald-950 space-y-1 shadow-2xs">
                        <div className="flex items-center gap-2 font-bold text-emerald-900">
                          <span>⚡ Quét Phát Nhận Ngay (Khuyên dùng)</span>
                        </div>
                        <p className="text-[11px] text-emerald-800/90 leading-relaxed">
                          Bạn chỉ cần giơ màn hình mã QR này vào trước camera máy quét của Core Team / Ban Tổ chức tại bàn đón tiếp. Hệ thống sẽ nhận diện tự động trong 0.5s và ghi nhận có mặt ngay mà không cần nhập số hay mật mã!
                        </p>
                      </div>
                    </div>
                  )}

                  {/* PHƯƠNG THỨC 2: TỰ NHẬP MÃ PIN MÁY CHIẾU (KHÔNG ĐIỀN SẴN/GỢI Ý) */}
                  {checkinMethod === 'pin_form' && (
                    <form onSubmit={handleCheckinSubmit} className="space-y-4 animate-in fade-in duration-200">
                      {/* Bước 1: Xác thực danh tính thành viên bằng MSSV */}
                      {verifiedRegMember ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <label className="block text-xs font-bold text-slate-800">
                              <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-100 text-[#0284C7] text-[11px] font-black mr-1.5">1</span>
                              Thành viên điểm danh:
                            </label>
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              Đã xác thực chính chủ
                            </span>
                          </div>
                          <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200/90 shadow-2xs">
                            <div className="flex items-center gap-2.5 min-w-0">
                              {verifiedRegMember.avatar_url || getMemberAvatarUrl(verifiedRegMember) ? (
                                <img
                                  src={(verifiedRegMember.avatar_url || getMemberAvatarUrl(verifiedRegMember))!}
                                  alt={verifiedRegMember.full_name}
                                  className="w-8 h-8 rounded-xl object-cover border border-slate-200 shrink-0 shadow-xs"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-xl bg-[#061651] text-white font-black text-xs flex items-center justify-center shrink-0">
                                  {verifiedRegMember.full_name.charAt(0)}
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-extrabold text-xs text-slate-900 truncate">
                                    {verifiedRegMember.full_name}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-100 text-[#0284C7]">
                                    {verifiedRegMember.department_name}
                                  </span>
                                </div>
                                <span className="text-[11px] text-slate-500 font-medium block">
                                  MSSV: <strong className="text-slate-800">{verifiedRegMember.student_id || verifiedRegMember.member_code}</strong>
                                </span>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={handleClearVerifiedMember}
                              className="text-[11px] font-bold text-slate-500 hover:text-rose-600 px-2 py-1 rounded-lg hover:bg-white border border-transparent hover:border-slate-200 transition cursor-pointer shrink-0 ml-2"
                              title="Đổi sang MSSV khác"
                            >
                              Đổi MSSV
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <label className="block text-xs font-bold text-slate-800">
                            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-100 text-[#0284C7] text-[11px] font-black mr-1.5">1</span>
                            Nhập Mã sinh viên (MSSV) của bạn: <span className="text-rose-500">*</span>
                          </label>
                          <div className="flex flex-col min-[420px]:flex-row items-stretch min-[420px]:items-center gap-2">
                            <input
                              id="checkin-pin-mssv-input"
                              type="text"
                              value={mssvInput}
                              onChange={(e) => {
                                setMssvInput(e.target.value)
                                setMssvError(null)
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  handleVerifyMssv()
                                }
                              }}
                              placeholder="Nhập MSSV (VD: 24310069)..."
                              className="w-full bg-slate-50/80 hover:bg-white focus:bg-white border border-slate-200/90 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100 rounded-xl px-3.5 py-2.5 min-h-[42px] text-base sm:text-xs font-bold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none transition shadow-2xs"
                            />
                            <button
                              type="button"
                              onClick={handleVerifyMssv}
                              className="px-4 py-2.5 min-h-[42px] rounded-xl text-xs font-bold text-white bg-[#061651] hover:bg-[#0284C7] transition shadow-2xs active:scale-95 cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-center"
                            >
                              Xác thực
                            </button>
                          </div>
                          {mssvError && (
                            <div className="p-2 px-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-semibold flex items-center gap-1.5 mt-1">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>{mssvError}</span>
                            </div>
                          )}
                          <span className="block text-[11px] text-slate-400 pl-1">
                            (Nhập MSSV để xác minh chính chủ trong danh sách thành viên CLB, tránh điểm danh nhầm người).
                          </span>
                        </div>
                      )}

                      {/* Thông báo nếu đã điểm danh */}
                      {isAlreadyCheckedIn && (
                        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-bold text-emerald-800 flex items-center gap-2 shadow-2xs animate-in fade-in duration-200">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Bạn đã được ghi nhận có mặt trong sự kiện này!</span>
                        </div>
                      )}

                      {/* Bước 2: Nhập mã PIN dự phòng do BTC đọc khi không quét được QR */}
                      <div className="space-y-1.5">
                        <label className="block text-xs font-bold text-slate-800">
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-100 text-[#0284C7] text-[11px] font-black mr-1.5">2</span>
                          Mã PIN dự phòng (4 số do BTC đọc): <span className="text-rose-500">*</span>
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            maxLength={4}
                            required
                            placeholder="•••• (BTC đọc mã để nhập)"
                            value={pinInput}
                            onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                            className="w-full bg-slate-50/80 hover:bg-white focus:bg-white border border-slate-200/90 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100 rounded-xl px-4 py-2.5 text-center tracking-[0.3em] font-mono text-xl font-black text-[#0284C7] transition shadow-2xs placeholder:tracking-normal placeholder:font-sans placeholder:text-xs placeholder:font-medium placeholder:text-slate-400"
                          />
                        </div>
                        <span className="block text-[11px] text-slate-500 mt-1 text-center font-medium">
                          Phương thức dự phòng: Khi không quét được mã QR, Ban Tổ Chức sẽ trực tiếp đọc mã PIN để bạn nhập xác thực.
                        </span>
                      </div>

                      {/* Bước 3: Xác thực 4 số cuối Số điện thoại cá nhân (Chống điểm danh hộ) */}
                      <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/80 space-y-2.5 shadow-2xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="block text-xs font-bold text-slate-800">
                            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-sky-100 text-[#0284C7] text-[11px] font-black mr-1.5">3</span>
                            Xác thực 4 số cuối Số điện thoại của bạn: <span className="text-rose-500">*</span>
                          </label>
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#0284C7] bg-sky-50 px-2.5 py-0.5 rounded-full border border-sky-200/60 shadow-2xs">
                            <ShieldCheck className="w-3 h-3 text-[#0284C7]" />
                            Chống điểm danh hộ
                          </span>
                        </div>
                        <div className="relative max-w-xs mx-auto">
                          <input
                            type="password"
                            maxLength={4}
                            required
                            autoComplete="off"
                            placeholder="Nhập 4 số cuối SĐT..."
                            value={phoneLastDigits}
                            onChange={(e) => setPhoneLastDigits(e.target.value.replace(/\D/g, ''))}
                            className="w-full bg-white border border-slate-200/90 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100 rounded-xl px-4 py-2.5 text-center tracking-[0.35em] font-mono text-base font-black text-[#061651] transition shadow-2xs placeholder:tracking-normal placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:text-slate-400"
                          />
                        </div>
                        <p className="text-[11px] text-slate-500 text-center leading-relaxed">
                          Nhập 4 số cuối SĐT đã đăng ký trong hồ sơ CLB để xác minh chính chủ. Người ở nhà không thể điểm danh hộ nếu không có thông tin xác thực này.
                        </p>
                      </div>

                      <button
                        type="submit"
                        disabled={submittingCheckin || isAlreadyCheckedIn}
                        className={`w-full py-3.5 rounded-xl text-xs sm:text-sm font-bold shadow-md transition-all active:scale-[0.98] flex items-center justify-center gap-2 ${
                          isAlreadyCheckedIn
                            ? 'bg-emerald-600 text-white cursor-default'
                            : 'bg-gradient-to-r from-[#061651] via-[#0284C7] to-[#1E62F4] hover:brightness-110 text-white shadow-[#0284C7]/20 cursor-pointer'
                        }`}
                      >
                        {isAlreadyCheckedIn ? (
                          <>
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Đã Điểm Danh Thành Công</span>
                          </>
                        ) : submittingCheckin ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            <span>Đang xác thực bảo mật &amp; điểm danh...</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-4 h-4" />
                            <span>Xác Nhận Hiện Diện (Chống Gian Lận)</span>
                          </>
                        )}
                      </button>
                    </form>
                  )}
                </div>
              )}
              </>
              )}
            </div>
          </div>
        )}

        {/* Modal Xác Nhận Danh Tính Khi Nhập MSSV (Dùng chung cho cả Đăng ký và Điểm danh) */}
        {targetConfirmMember && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#061651]/60 backdrop-blur-xs animate-fadeIn">
            <div className="bg-white rounded-3xl p-4 sm:p-7 max-w-md w-full max-h-[92dvh] overflow-y-auto border border-slate-200 shadow-2xl relative space-y-4">
              {/* Header */}
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="min-w-0">
                  <span className="text-[10px] font-black uppercase tracking-wider text-[#0284C7] bg-sky-50 border border-sky-200/60 px-2.5 py-0.5 rounded-md inline-block mb-1">
                    Xác thực thành viên CLB
                  </span>
                  <h3 className="text-base sm:text-lg font-black text-[#061651]">
                    Xác Nhận Danh Tính Của Bạn
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setTargetConfirmMember(null)}
                  aria-label="Đóng"
                  className="w-10 h-10 -mr-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Chi tiết thành viên tìm thấy */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3">
                <div className="flex items-center gap-3">
                  {targetConfirmMember.avatar_url || getMemberAvatarUrl(targetConfirmMember) ? (
                    <img
                      src={(targetConfirmMember.avatar_url || getMemberAvatarUrl(targetConfirmMember))!}
                      alt={targetConfirmMember.full_name}
                      className="w-12 h-12 rounded-2xl object-cover border border-slate-200 shrink-0 shadow-xs"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-2xl bg-[#061651] text-white font-black text-base flex items-center justify-center shadow-xs shrink-0">
                      {targetConfirmMember.full_name.charAt(0)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <h4 className="font-black text-sm sm:text-base text-slate-900 truncate">
                      {targetConfirmMember.full_name}
                    </h4>
                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span className="px-2 py-0.5 rounded text-[10.5px] font-bold bg-sky-100 text-[#0284C7] border border-sky-200">
                        {targetConfirmMember.department_name}
                      </span>
                      {targetConfirmMember.position && (
                        <span className="text-xs text-slate-500 font-medium">
                          - {targetConfirmMember.position}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200/60 grid grid-cols-1 min-[380px]:grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-[10.5px] text-slate-400 font-medium block">Mã sinh viên (MSSV):</span>
                    <span className="font-extrabold text-slate-800">
                      {targetConfirmMember.student_id || targetConfirmMember.member_code}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10.5px] text-slate-400 font-medium block">Lớp / Chi đoàn:</span>
                    <span className="font-extrabold text-slate-800">
                      {targetConfirmMember.class_name || 'Đại sứ sinh viên'}
                    </span>
                  </div>
                </div>
              </div>

              <p className="text-xs text-slate-600 font-medium text-center leading-relaxed">
                Vui lòng xác nhận bạn đúng là thành viên trên để hệ thống ghi nhận chính xác và khách quan.
              </p>

              {/* Nút hành động */}
              <div className="flex flex-col-reverse min-[400px]:flex-row items-stretch min-[400px]:items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setTargetConfirmMember(null)}
                  className="flex-1 min-h-[44px] py-2.5 rounded-xl border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-50 transition cursor-pointer"
                >
                  Không phải tôi
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmIdentity(targetConfirmMember)}
                  className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-[#061651] hover:bg-[#0284C7] text-white font-bold text-xs shadow-md transition active:scale-95 cursor-pointer text-center"
                >
                  Xác nhận là tôi
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal Mở Khóa Chế Độ Kiosk Công Cộng (Dành riêng cho Ban Nhân Sự) */}
        {showKioskUnlockModal && (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
            <div className="bg-white rounded-2xl max-w-md w-full max-h-[92dvh] overflow-y-auto p-4 sm:p-6 border border-slate-200 shadow-2xl space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2 text-[#061651] min-w-0">
                  <Key className="w-5 h-5 text-amber-600 shrink-0" />
                  <h3 className="text-base font-black">Mở Khóa Kiosk Lễ Tân</h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowKioskUnlockModal(false)
                    setKioskError('')
                    setKioskSupervisorPin('')
                  }}
                  aria-label="Đóng"
                  className="w-10 h-10 -mr-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 text-lg leading-none flex items-center justify-center cursor-pointer shrink-0 transition"
                >
                  ✕
                </button>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                Chế độ Kiosk cho phép <strong>thiết bị công cộng đặt tại bàn đón tiếp</strong> điểm danh cho nhiều thành viên liên tiếp dưới sự giám sát trực tiếp của Ban Nhân sự.
              </p>

              {kioskError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{kioskError}</span>
                </div>
              )}

              <form onSubmit={handleUnlockKiosk} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nhập mã giám sát của Ban Nhân sự (HR PIN):
                  </label>
                  <input
                    type="password"
                    required
                    placeholder="Nhập mã giám sát (Ví dụ: issac2025)"
                    value={kioskSupervisorPin}
                    onChange={(e) => setKioskSupervisorPin(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200/90 rounded-xl px-4 py-2.5 min-h-[42px] text-base sm:text-xs font-mono font-bold text-slate-800 focus:bg-white focus:outline-none focus:border-[#0284C7]"
                  />
                  <span className="block text-[11px] text-slate-400 mt-1">
                    Mã mặc định hệ thống: <code>issac2025</code> hoặc <code>8888</code>
                  </span>
                </div>

                <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowKioskUnlockModal(false)
                      setKioskError('')
                      setKioskSupervisorPin('')
                    }}
                    className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                  >
                    Hủy bỏ
                  </button>
                  <button
                    type="submit"
                    className="w-full sm:w-auto min-h-[42px] px-5 py-2 rounded-xl text-xs font-bold bg-[#0284C7] text-white hover:bg-[#0369A1] transition shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Xác Nhận Mở Kiosk</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}


        {/* ========================================================= */}
        {/* TAB 3: TRA CỨU ĐIỂM THI ĐUA & SỔ CÁI CÁ NHÂN (LOOKUP) */}
        {/* ========================================================= */}
        {activeTab === 'lookup' && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl p-4 sm:p-7 border border-slate-200/90 shadow-2xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-sky-50 text-[#0284C7] flex items-center justify-center border border-sky-200/80 font-bold shadow-2xs">
                    <Award className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-[#061651]">
                      Tra Cứu Điểm Thi Đua &amp; Sổ Cái Cá Nhân
                    </h3>
                    <p className="text-xs text-slate-500 font-medium">
                      Nhập MSSV hoặc Họ tên để xem kết quả điểm và lịch sử ghi nhận
                    </p>
                  </div>
                </div>

                {/* Ô tìm kiếm nhanh thành viên */}
                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Tìm tên, MSSV, ban..."
                    value={lookupQuery}
                    onChange={(e) => setLookupQuery(e.target.value)}
                    className="w-full bg-slate-50/80 hover:bg-white focus:bg-white border border-slate-200/90 rounded-full pl-9 pr-4 py-2.5 min-h-[42px] text-base sm:text-xs text-slate-800 focus:outline-none focus:border-[#0284C7] shadow-2xs transition"
                  />
                </div>
              </div>

              {/* Kết quả tìm kiếm khi nhập từ khóa tra cứu */}
              {lookupQuery.trim() ? (
                <div className="p-4 sm:p-5 bg-sky-50/50 rounded-2xl border border-sky-200/80 space-y-3 animate-in fade-in duration-200">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Search className="w-3.5 h-3.5 text-[#0284C7]" />
                      <span>Kết quả tìm kiếm cho &ldquo;{lookupQuery.trim()}&rdquo; ({filteredLookupMembers.length} thành viên):</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setLookupQuery('')}
                      className="text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Đóng tìm kiếm
                    </button>
                  </div>

                  {filteredLookupMembers.length === 0 ? (
                    <p className="text-xs text-slate-500 italic py-2">
                      Không tìm thấy thành viên nào phù hợp với từ khóa này.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-80 overflow-y-auto pr-1">
                      {filteredLookupMembers.map((m) => {
                        const isSelected = currentLookupMember?.member_code === m.member_code
                        return (
                          <button
                            key={m.member_code}
                            type="button"
                            onClick={() => {
                              setSelectedLookupMember(m.member_code)
                              setLookupQuery('')
                            }}
                            className={`flex items-center justify-between p-3 rounded-xl border text-left transition cursor-pointer ${
                              isSelected
                                ? 'bg-sky-100/70 border-[#0284C7] shadow-2xs'
                                : 'bg-white border-slate-200/90 hover:border-blue-300 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {m.avatar_url || getMemberAvatarUrl(m) ? (
                                <img
                                  src={(m.avatar_url || getMemberAvatarUrl(m))!}
                                  alt={m.full_name}
                                  className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-lg bg-[#061651] text-white font-black text-xs flex items-center justify-center shrink-0">
                                  {m.full_name.charAt(0)}
                                </div>
                              )}
                              <div className="min-w-0">
                                <span className="font-extrabold text-xs text-slate-900 truncate block">
                                  {m.full_name}
                                </span>
                                <span className="text-[10.5px] text-slate-500 truncate block">
                                  {m.department_name} - MSSV: {m.student_id || m.member_code}
                                </span>
                              </div>
                            </div>
                            <div className="text-right shrink-0 ml-2">
                              <span className="text-xs font-black text-[#0284C7] block">{m.current_score}đ</span>
                              <span className="text-[10px] font-bold text-slate-400 block">#{m.rank_in_club || 1}</span>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              ) : currentLookupMember ? (
                /* Thẻ hiển thị điểm cá nhân của thành viên */
                <div className="space-y-4 animate-in fade-in duration-200">
                  {/* Thanh thông tin xác thực danh tính */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 p-3.5 rounded-2xl bg-gradient-to-r from-blue-50/90 via-indigo-50/40 to-white border border-sky-200/80 shadow-2xs">
                    <div className="flex items-center gap-3 min-w-0">
                      {currentLookupMember.avatar_url || getMemberAvatarUrl(currentLookupMember) ? (
                        <img
                          src={(currentLookupMember.avatar_url || getMemberAvatarUrl(currentLookupMember))!}
                          alt={currentLookupMember.full_name}
                          className="w-10 h-10 rounded-xl object-cover border border-slate-200 shrink-0 shadow-xs"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-xl bg-[#061651] text-white font-black text-sm flex items-center justify-center shrink-0 shadow-xs">
                          {currentLookupMember.full_name.charAt(0)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-extrabold text-xs sm:text-sm text-slate-900 truncate">
                            {currentLookupMember.full_name}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-sky-100 text-[#0284C7] border border-sky-200 shrink-0">
                            {currentLookupMember.department_name}
                          </span>
                          {currentLookupMember.member_code === verifiedRegMember?.member_code ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 shrink-0">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              Hồ sơ chính chủ của bạn
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 bg-sky-50 px-2 py-0.5 rounded-full border border-sky-200 shrink-0">
                              Kết quả tra cứu
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 font-medium truncate mt-0.5">
                          MSSV: <strong className="text-slate-800">{currentLookupMember.student_id || currentLookupMember.member_code}</strong>
                          {currentLookupMember.class_name ? ` - Lớp ${currentLookupMember.class_name}` : ''}
                          {currentLookupMember.position ? ` - ${currentLookupMember.position}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 ml-2">
                      {currentLookupMember.member_code !== verifiedRegMember?.member_code && verifiedRegMember && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedLookupMember(verifiedRegMember.member_code)
                            setLookupQuery('')
                          }}
                          className="text-xs font-bold text-[#0284C7] hover:text-[#061651] px-2.5 py-1.5 rounded-xl hover:bg-sky-50 border border-sky-200 transition cursor-pointer"
                        >
                          Về điểm của tôi
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedLookupMember('')
                          handleClearVerifiedMember()
                        }}
                        className="text-xs font-bold text-slate-500 hover:text-rose-600 px-2.5 py-1.5 rounded-xl hover:bg-white border border-transparent hover:border-slate-200 transition cursor-pointer"
                        title="Đổi sang MSSV khác"
                      >
                        Đổi MSSV
                      </button>
                    </div>
                  </div>

                  {/* Chi tiết bảng điểm thi đua */}
                  <div className="p-6 rounded-2xl bg-gradient-to-br from-slate-50 to-blue-50/30 border border-slate-200/90 space-y-5 shadow-2xs">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200/70">
                      <div className="flex items-center gap-3.5">
                        {currentLookupMember.avatar_url || getMemberAvatarUrl(currentLookupMember) ? (
                          <img
                            src={(currentLookupMember.avatar_url || getMemberAvatarUrl(currentLookupMember))!}
                            alt={currentLookupMember.full_name}
                            className="w-14 h-14 rounded-2xl object-cover border border-slate-200 shrink-0 shadow-sm"
                          />
                        ) : (
                          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#061651] to-[#0284C7] text-white font-black flex items-center justify-center text-lg shadow-sm shrink-0">
                            {currentLookupMember.full_name.charAt(0)}
                          </div>
                        )}
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-lg font-black text-[#061651]">
                              {currentLookupMember.full_name}
                            </h4>
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-[#0284C7] border border-sky-200/70">
                              {currentLookupMember.department_name}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 font-mono mt-1">
                            MSSV: {currentLookupMember.student_id || '-'} | Lớp: {currentLookupMember.class_name || '-'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-4">
                        <div className="text-right">
                          <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                            Điểm thi đua hiện tại
                          </span>
                          <span className="text-2xl sm:text-3xl font-black text-[#0284C7]">
                            {currentLookupMember.current_score}đ
                          </span>
                        </div>
                        <div className="text-right pl-4 border-l border-slate-200">
                          <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                            Xếp hạng CLB
                          </span>
                          <span className="text-2xl sm:text-3xl font-black text-[#061651]">
                            #{currentLookupMember.rank_in_club || 1}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div className="p-3.5 bg-white rounded-xl border border-slate-200/80 shadow-2xs">
                        <span className="text-[11px] text-slate-500 block">Vắng T02 không phép:</span>
                        <span className="font-bold text-rose-600 text-sm mt-0.5 block">
                          {currentLookupMember.absent_count_t02 || 0} lần
                        </span>
                      </div>
                      <div className="p-3.5 bg-white rounded-xl border border-slate-200/80 shadow-2xs">
                        <span className="text-[11px] text-slate-500 block">Vai trò CLB:</span>
                        <span className="font-bold text-slate-800 text-sm truncate mt-0.5 block">
                          {currentLookupMember.position || 'Thành viên'}
                        </span>
                      </div>
                      <div className="p-3.5 bg-white rounded-xl border border-slate-200/80 shadow-2xs">
                        <span className="text-[11px] text-slate-500 block">Khởi đầu chu kỳ:</span>
                        <span className="font-bold text-slate-800 text-sm mt-0.5 block">60 điểm</span>
                      </div>
                      <div className="p-3.5 bg-white rounded-xl border border-slate-200/80 shadow-2xs">
                        <span className="text-[11px] text-slate-500 block">Trạng thái:</span>
                        <span className="font-bold text-emerald-600 text-sm mt-0.5 block">Đang hoạt động</span>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-sky-50/60 border border-sky-200/70 text-xs text-slate-600 space-y-1">
                      <p className="font-bold text-[#061651] flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-[#0284C7]" />
                        <span>Quy chế tính điểm thi đua CLB Đại sứ sinh viên (iSSAC)</span>
                      </p>
                      <p className="text-[11px] leading-relaxed text-slate-500">
                        Mỗi thành viên khởi đầu chu kỳ với 60 điểm chuẩn. Điểm danh đúng giờ được cộng +1 điểm thi đua mỗi sự kiện (áp dụng khi đã đăng ký giữ chỗ trước tại Tab 1). Vắng không phép hoặc vi phạm quy chế sẽ bị trừ điểm theo biểu quyết của BCN.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                /* Form nhập MSSV tra cứu điểm khi chưa xác thực */
                <div className="p-4 sm:p-6 rounded-2xl bg-gradient-to-br from-blue-50/80 via-white to-slate-50 border border-sky-200/80 shadow-2xs space-y-4 animate-in fade-in duration-200">
                  <div>
                    <label className="block text-xs font-bold text-slate-800 mb-1.5">
                      Nhập Mã sinh viên (MSSV) của bạn để tra cứu điểm thi đua: <span className="text-rose-500">*</span>
                    </label>
                    <div className="flex flex-col min-[420px]:flex-row items-stretch min-[420px]:items-center gap-2">
                      <input
                        id="lookup-mssv-input"
                        type="text"
                        value={mssvInput}
                        onChange={(e) => {
                          setMssvInput(e.target.value)
                          setMssvError(null)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            handleVerifyMssv()
                          }
                        }}
                        placeholder="Nhập MSSV (VD: 24310069)..."
                        className="w-full bg-white border border-slate-200/90 focus:border-[#0284C7] focus:ring-2 focus:ring-sky-100 rounded-xl px-4 py-2.5 min-h-[42px] text-base sm:text-xs font-bold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none transition shadow-2xs"
                      />
                      <button
                        type="button"
                        onClick={handleVerifyMssv}
                        className="px-5 py-2.5 min-h-[42px] rounded-xl text-xs font-bold text-white bg-[#061651] hover:bg-[#0284C7] transition shadow-2xs active:scale-95 cursor-pointer whitespace-nowrap shrink-0 flex items-center justify-center"
                      >
                        Tra cứu điểm
                      </button>
                    </div>
                  </div>

                  {mssvError && (
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-700 flex items-center gap-2 shadow-2xs animate-in fade-in duration-200">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{mssvError}</span>
                    </div>
                  )}

                  <div className="p-4 rounded-xl bg-slate-100/70 border border-slate-200/80 text-xs text-slate-600 space-y-1.5">
                    <p className="font-bold text-slate-800 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#0284C7]" />
                      <span>Bảo mật kết quả &amp; Tránh nhầm lẫn bảng điểm</span>
                    </p>
                    <p className="text-[11.5px] leading-relaxed text-slate-500">
                      Hệ thống đối soát trực tiếp MSSV của bạn trong danh sách thành viên CLB để hiển thị chính xác kết quả điểm thi đua, xếp hạng và lịch sử của chính bạn, tuyệt đối không bị chọn nhầm sang bảng điểm của người khác.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  )
}

export default function CheckinPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-xs text-slate-500">Đang tải Cổng Thành Viên...</div>}>
      <CheckinContent />
    </Suspense>
  )
}
