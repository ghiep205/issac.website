'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpDown,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Filter,
  Image as ImageIcon,
  Images,
  Layers,
  Link2,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Trash2,
  Video,
  X,
} from 'lucide-react'
import { useAuth } from '@/lib/auth/AuthContext'
import {
  canUserApproveMediaPlan,
  canUserSubmitMediaPlan,
  canUserViewMediaPlans,
} from '@/lib/auth/permissions'
import { useClub } from '@/lib/context/ClubContext'
import {
  formatMediaDeadlineParts,
  getDefaultMediaDeadlineInput,
  getUnreadMediaNotificationsForUser,
  MEDIA_PLAN_TYPES,
  normalizeMediaLinkUrl,
  toVietnamDateTimeLocalValue,
  type MediaPlanItem,
  type MediaPlanType,
} from '@/lib/mediaPlanData'

type StatusFilter = 'all' | 'pending' | 'needs_revision' | 'approved' | 'overdue'
type TypeFilter = 'all' | MediaPlanType
type DeadlineSortOrder = 'asc' | 'desc' | 'default'

function getTypeVisualMeta(type: MediaPlanType) {
  switch (type) {
    case 'Thiết kế':
      return {
        icon: ImageIcon,
        boxClass:
          'bg-[#F0F9FF] text-[#0284C7] border-sky-200/80 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/70',
        pillClass:
          'bg-blue-50 text-blue-600 border border-blue-200/80 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/70',
      }
    case 'Bài viết':
      return {
        icon: FileText,
        boxClass:
          'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70',
        pillClass:
          'bg-amber-50 text-amber-700 border border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70',
      }
    case 'Video':
      return {
        icon: Video,
        boxClass:
          'bg-purple-50 text-purple-600 border-purple-200/80 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800/70',
        pillClass:
          'bg-indigo-50 text-indigo-600 border border-indigo-200/80 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/70',
      }
    case 'Album ảnh':
      return {
        icon: Images,
        boxClass:
          'bg-pink-50 text-pink-600 border-pink-200/80 dark:bg-pink-950/60 dark:text-pink-300 dark:border-pink-800/70',
        pillClass:
          'bg-pink-50 text-pink-600 border border-pink-200/80 dark:bg-pink-950/50 dark:text-pink-300 dark:border-pink-800/70',
      }
    default:
      return {
        icon: Layers,
        boxClass:
          'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
        pillClass:
          'bg-slate-50 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
      }
  }
}

export function MediaApprovalView() {
  const { currentUser } = useAuth()
  const {
    members,
    mediaPlans,
    mediaNotifications,
    submitMediaPlan,
    updateMediaPlan,
    deleteMediaPlan,
    approveMediaPlan,
    requestMediaRevision,
    unapproveMediaPlan,
    markMediaNotificationsRead,
  } = useClub()

  const canView = canUserViewMediaPlans(currentUser, members)
  const canSubmit = canUserSubmitMediaPlan(currentUser, members)
  const canApprove = canUserApproveMediaPlan(currentUser)

  const [selectedType, setSelectedType] = useState<TypeFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [deadlineSort, setDeadlineSort] = useState<DeadlineSortOrder>('asc')
  const [showNotifHistory, setShowNotifHistory] = useState(false)

  // Mascot tương tác chuẩn style CheckinView (ảnh 3)
  const [isMascotCheering, setIsMascotCheering] = useState(false)
  const [mascotMessageIdx, setMascotMessageIdx] = useState(0)
  const [showMascotBubble, setShowMascotBubble] = useState(false)
  const bubbleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mascotMessages = [
    'Truyền thông iSSAC bùng nổ!',
    'Đúng deadline, chuẩn nhận diện!',
    'BCN duyệt bài siêu tốc!',
    'Sản phẩm chất lượng cao!',
  ]
  const handleMascotClick = () => {
    setIsMascotCheering(true)
    setShowMascotBubble(true)
    setMascotMessageIdx((prev) => (prev + 1) % mascotMessages.length)
    setTimeout(() => setIsMascotCheering(false), 850)

    if (bubbleTimeoutRef.current) clearTimeout(bubbleTimeoutRef.current)
    bubbleTimeoutRef.current = setTimeout(() => {
      setShowMascotBubble(false)
    }, 2800)
  }

  useEffect(() => {
    return () => {
      if (bubbleTimeoutRef.current) clearTimeout(bubbleTimeoutRef.current)
    }
  }, [])

  // Modal Add / Edit (Core Truyền thông)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<MediaPlanItem | null>(null)
  const [formTitle, setFormTitle] = useState('')
  const [formType, setFormType] = useState<MediaPlanType>('Thiết kế')
  const [formLink, setFormLink] = useState('')
  const [formDeadline, setFormDeadline] = useState('')
  const [formError, setFormError] = useState('')
  const [isSubmittingForm, setIsSubmittingForm] = useState(false)

  // Modal BCN Feedback / Cần chỉnh sửa
  const [revisionItem, setRevisionItem] = useState<MediaPlanItem | null>(null)
  const [revisionFeedback, setRevisionFeedback] = useState('')
  const [revisionError, setRevisionError] = useState('')
  const [isSubmittingRevision, setIsSubmittingRevision] = useState(false)

  // Busy ID for approve/unapprove/delete actions
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null)

  // In-app Confirm Dialog (delete / unapprove)
  const [confirmState, setConfirmState] = useState<{
    mode: 'delete' | 'unapprove'
    item: MediaPlanItem
  } | null>(null)

  // Inline feedback banner
  const [actionFeedback, setActionFeedback] = useState<{
    type: 'success' | 'error'
    text: string
  } | null>(null)

  const showFeedback = (type: 'success' | 'error', text: string) => {
    setActionFeedback({ type, text })
    setTimeout(() => {
      setActionFeedback((cur) => (cur?.text === text ? null : cur))
    }, 5000)
  }

  const unreadNotifications = useMemo(
    () => getUnreadMediaNotificationsForUser(mediaNotifications, currentUser),
    [mediaNotifications, currentUser]
  )

  const counts = useMemo(() => {
    const total = mediaPlans.length
    let pending = 0
    let needsRevision = 0
    let approved = 0
    let overdue = 0
    const byType: Record<MediaPlanType, number> = {
      'Thiết kế': 0,
      'Bài viết': 0,
      'Video': 0,
      'Album ảnh': 0,
      'Khác': 0,
    }
    for (const item of mediaPlans) {
      if (item.status === 'approved') {
        approved += 1
      } else if (item.status === 'needs_revision') {
        needsRevision += 1
        if (formatMediaDeadlineParts(item.deadlineAt).isOverdue) {
          overdue += 1
        }
      } else {
        pending += 1
        if (formatMediaDeadlineParts(item.deadlineAt).isOverdue) {
          overdue += 1
        }
      }
      if (byType[item.type] !== undefined) {
        byType[item.type] += 1
      } else {
        byType['Khác'] += 1
      }
    }
    return { total, pending, needsRevision, approved, overdue, byType }
  }, [mediaPlans])

  const filteredPlans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = mediaPlans.filter((item) => {
      if (selectedType !== 'all' && item.type !== selectedType) return false
      if (statusFilter === 'pending' && item.status !== 'pending') return false
      if (statusFilter === 'needs_revision' && item.status !== 'needs_revision') return false
      if (statusFilter === 'approved' && item.status !== 'approved') return false
      if (
        statusFilter === 'overdue' &&
        (item.status === 'approved' || !formatMediaDeadlineParts(item.deadlineAt).isOverdue)
      ) {
        return false
      }
      if (q) {
        const titleMatch = item.title.toLowerCase().includes(q)
        const typeMatch = item.type.toLowerCase().includes(q)
        const authorMatch = (item.submittedByName || '').toLowerCase().includes(q)
        const fbMatch = (item.bcnFeedback || '').toLowerCase().includes(q)
        if (!titleMatch && !typeMatch && !authorMatch && !fbMatch) return false
      }
      return true
    })

    const sorted = [...list]
    if (deadlineSort === 'asc' || deadlineSort === 'desc') {
      sorted.sort((a, b) => {
        const msA = formatMediaDeadlineParts(a.deadlineAt).sortMs
        const msB = formatMediaDeadlineParts(b.deadlineAt).sortMs
        if (msA !== msB) {
          return deadlineSort === 'asc' ? msA - msB : msB - msA
        }
        return Number(b.createdAt || 0) - Number(a.createdAt || 0)
      })
    } else {
      sorted.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0))
    }
    return sorted
  }, [mediaPlans, searchQuery, selectedType, statusFilter, deadlineSort])

  const openAddModal = () => {
    if (!canSubmit) return
    setEditingItem(null)
    setFormTitle('')
    setFormType('Thiết kế')
    setFormLink('')
    setFormDeadline(getDefaultMediaDeadlineInput())
    setFormError('')
    setIsModalOpen(true)
  }

  const openEditModal = (item: MediaPlanItem) => {
    if (!canSubmit) return
    setEditingItem(item)
    setFormTitle(item.title)
    setFormType(item.type)
    setFormLink(item.linkUrl || '')
    setFormDeadline(toVietnamDateTimeLocalValue(item.deadlineAt))
    setFormError('')
    setIsModalOpen(true)
  }

  const closeModal = () => {
    if (isSubmittingForm) return
    setIsModalOpen(false)
    setEditingItem(null)
    setFormError('')
  }

  const openRevisionModal = (item: MediaPlanItem) => {
    if (!canApprove) return
    setRevisionItem(item)
    setRevisionFeedback(item.bcnFeedback || '')
    setRevisionError('')
  }

  const closeRevisionModal = () => {
    if (isSubmittingRevision) return
    setRevisionItem(null)
    setRevisionFeedback('')
    setRevisionError('')
  }

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit || isSubmittingForm) return

    const cleanTitle = formTitle.trim()
    if (!cleanTitle) {
      setFormError('Vui lòng nhập tên ấn phẩm.')
      return
    }
    const cleanLink = normalizeMediaLinkUrl(formLink)
    if (cleanLink === null) {
      setFormError('Liên kết ấn phẩm không hợp lệ. Vui lòng nhập URL hợp lệ dạng https://...')
      return
    }
    if (!formDeadline) {
      setFormError('Vui lòng chọn thời hạn cần duyệt trước (giờ Việt Nam).')
      return
    }

    setIsSubmittingForm(true)
    setFormError('')
    try {
      const res = editingItem
        ? await updateMediaPlan(editingItem.id, {
            title: cleanTitle,
            type: formType,
            linkUrl: cleanLink,
            deadlineAt: formDeadline,
          })
        : await submitMediaPlan({
            title: cleanTitle,
            type: formType,
            linkUrl: cleanLink,
            deadlineAt: formDeadline,
          })

      if (!res.success) {
        setFormError(res.message)
        return
      }
      setIsModalOpen(false)
      setEditingItem(null)
      showFeedback('success', res.message)
    } finally {
      setIsSubmittingForm(false)
    }
  }

  const handleSubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canApprove || !revisionItem || isSubmittingRevision) return
    const cleanFb = revisionFeedback.trim()
    if (!cleanFb) {
      setRevisionError('Vui lòng nhập nội dung feedback cần Core Truyền thông chỉnh sửa.')
      return
    }
    setIsSubmittingRevision(true)
    setRevisionError('')
    try {
      const res = await requestMediaRevision(revisionItem.id, cleanFb)
      if (!res.success) {
        setRevisionError(res.message)
        return
      }
      setRevisionItem(null)
      setRevisionFeedback('')
      showFeedback('success', res.message)
    } finally {
      setIsSubmittingRevision(false)
    }
  }

  const handleApproveDirect = async (item: MediaPlanItem) => {
    if (!canApprove || busyPlanId) return
    if (item.status !== 'approved') {
      setBusyPlanId(item.id)
      try {
        const res = await approveMediaPlan(item.id)
        showFeedback(res.success ? 'success' : 'error', res.message)
      } finally {
        setBusyPlanId(null)
      }
      return
    }
    setConfirmState({ mode: 'unapprove', item })
  }

  const handleConfirmAction = async () => {
    if (!confirmState || busyPlanId) return
    const { mode, item } = confirmState
    setBusyPlanId(item.id)
    setConfirmState(null)
    try {
      const res =
        mode === 'delete'
          ? await deleteMediaPlan(item.id)
          : await unapproveMediaPlan(item.id)
      showFeedback(res.success ? 'success' : 'error', res.message)
    } finally {
      setBusyPlanId(null)
    }
  }

  const toggleDeadlineSort = () => {
    setDeadlineSort((prev) => (prev === 'asc' ? 'desc' : 'asc'))
  }

  if (!canView) {
    return (
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-8 sm:p-12 text-center shadow-[0_2px_12px_rgba(0,0,0,0.04)] max-w-2xl mx-auto">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 flex items-center justify-center mb-4">
          <Lock className="w-7 h-7" />
        </div>
        <h2 className="text-lg sm:text-xl font-black text-[#061651] dark:text-white mb-2">
          Khu vực nội bộ • Không có quyền truy cập
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Trang <strong>Duyệt kế hoạch Truyền thông</strong> được phân quyền riêng nhằm đảm bảo tính công bằng:
          chỉ <strong>Core Ban Truyền thông</strong> được gửi bài duyệt và chỉ{' '}
          <strong>Ban Chủ nhiệm</strong> mới có quyền phê duyệt / góp ý chỉnh sửa.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* 1. HEADER TRANG CHUẨN NHẬN DIỆN DỰ ÁN CLB (Chuẩn style CheckinView) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-1">
        <div className="flex items-center gap-3 sm:gap-3.5 min-w-0">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-[28px] font-extrabold text-[#061651] dark:text-white tracking-tight leading-tight">
              Duyệt ấn phẩm &amp; kế hoạch truyền thông
            </h1>
            <p className="text-xs sm:text-[13px] text-[#64748B] dark:text-slate-400 mt-1 font-normal">
              {canSubmit
                ? 'Core Ban Truyền thông gửi ấn phẩm, nhận feedback cần chỉnh sửa hoặc thông báo phê duyệt từ Ban Chủ nhiệm.'
                : 'Ban Chủ nhiệm kiểm tra liên kết, gửi feedback cần chỉnh sửa hoặc phê duyệt ấn phẩm từ Core Ban Truyền thông.'}
            </p>
          </div>

          {/* Mascot tương tác kèm lời nhắc ngay cạnh tiêu đề */}
          <div
            onClick={handleMascotClick}
            className="relative group cursor-pointer inline-flex items-center shrink-0 select-none"
            title="Bấm vào tớ để xem lời nhắc nhé!"
          >
            <img
              src="/media-mascot.png"
              alt="iSSAC Media Mascot"
              className={`w-12 h-14 sm:w-14 sm:h-16 object-contain drop-shadow-[0_4px_12px_rgba(2,132,199,0.25)] transition-all duration-300 ${
                isMascotCheering
                  ? 'animate-mascot-pop drop-shadow-[0_8px_20px_rgba(2,132,199,0.45)]'
                  : 'animate-mascot-fly hover:scale-115 hover:rotate-3'
              }`}
            />
            <div
              className={`absolute left-full ml-2.5 sm:ml-3 top-1/2 -translate-y-1/2 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#0284C7] to-[#0369A1] text-white text-[11px] font-bold shadow-md whitespace-nowrap z-40 transition-all duration-200 hidden sm:flex items-center border border-white/25 pointer-events-none ${
                isMascotCheering || showMascotBubble
                  ? 'opacity-100 scale-105 translate-x-1 pointer-events-auto'
                  : 'opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5'
              }`}
            >
              <div className="absolute -left-1 top-1/2 -translate-y-1/2 w-2 h-2 bg-[#0284C7] rotate-45 border-l border-b border-white/25" />
              <span className="relative z-10 select-none tracking-tight">
                {mascotMessages[mascotMessageIdx]}
              </span>
            </div>
          </div>
        </div>

        {/* Cụm nút hành động góc phải */}
        {(mediaNotifications.length > 0 || canSubmit) && (
          <div className="flex items-center flex-wrap gap-2 sm:gap-2.5 flex-shrink-0 self-start lg:self-center">
            {mediaNotifications.length > 0 && (
              <button
                type="button"
                onClick={() => setShowNotifHistory((v) => !v)}
                className={`px-3.5 py-2.5 rounded-xl border font-bold text-xs sm:text-[13px] transition shadow-2xs hover:shadow-xs flex items-center gap-1.5 active:scale-95 cursor-pointer ${
                  showNotifHistory
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-white dark:bg-slate-800 hover:bg-slate-50 text-[#061651] dark:text-slate-100 border-slate-200/90 dark:border-slate-700 hover:border-slate-300'
                }`}
                title="Xem lịch sử phản hồi & phê duyệt"
              >
                <Bell className="w-4 h-4 text-slate-500 dark:text-slate-400 flex-shrink-0" />
                <span>Lịch sử duyệt ({mediaNotifications.length})</span>
              </button>
            )}

            {canSubmit && (
              <button
                type="button"
                onClick={openAddModal}
                className="px-4 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white font-bold text-xs sm:text-[13px] transition shadow-xs hover:shadow flex items-center gap-1.5 active:scale-95 cursor-pointer"
                title="Gửi ấn phẩm mới chờ Ban Chủ nhiệm duyệt"
              >
                <Plus className="w-4 h-4 stroke-[2.4] flex-shrink-0" />
                <span>Thêm ấn phẩm</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 2. BỐN THẺ CHỈ SỐ KPI PASTEL (Tổng = Chờ duyệt + Đã duyệt + Cần chỉnh sửa) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {/* Card 1: Tổng số ấn phẩm */}
        <div
          onClick={() => {
            setSelectedType('all')
            setStatusFilter('all')
          }}
          className="h-full p-3 sm:p-5 rounded-2xl bg-[#F0F9FF] dark:bg-sky-950/35 flex items-center justify-between gap-2 cursor-pointer transition-all duration-200 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.1)] sm:hover:-translate-y-0.5"
        >
          <div className="space-y-0.5 sm:space-y-1 min-w-0 flex-1">
            <span className="text-[11px] sm:text-[13px] font-medium text-slate-600 dark:text-slate-300 block leading-snug">
              Tổng số ấn phẩm
            </span>
            <span className="text-xl sm:text-[28px] font-black text-[#0284C7] dark:text-sky-400 block tracking-tight leading-none py-0.5">
              {counts.total}
            </span>
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-sky-300/70 bg-white/70 dark:bg-slate-800/80 flex items-center justify-center text-[#0284C7] shrink-0">
            <Layers className="w-4 h-4 sm:w-4.5 sm:h-4.5 stroke-[1.75]" />
          </div>
        </div>

        {/* Card 2: Đang chờ BCN duyệt */}
        <div
          onClick={() => setStatusFilter(statusFilter === 'pending' ? 'all' : 'pending')}
          className="h-full p-3 sm:p-5 rounded-2xl bg-[#FFFBEB] dark:bg-amber-950/35 flex items-center justify-between gap-2 cursor-pointer transition-all duration-200 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.1)] sm:hover:-translate-y-0.5"
        >
          <div className="space-y-0.5 sm:space-y-1 min-w-0 flex-1">
            <span className="text-[11px] sm:text-[13px] font-medium text-slate-600 dark:text-slate-300 block leading-snug">
              Đang chờ BCN duyệt
            </span>
            <span className="text-xl sm:text-[28px] font-black text-[#D97706] dark:text-amber-400 block tracking-tight leading-none py-0.5">
              {counts.pending}
            </span>
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-amber-300/70 bg-white/70 dark:bg-slate-800/80 flex items-center justify-center text-[#D97706] shrink-0">
            <Clock className="w-4 h-4 sm:w-4.5 sm:h-4.5 stroke-[1.75]" />
          </div>
        </div>

        {/* Card 3: Đã được phê duyệt */}
        <div
          onClick={() => setStatusFilter(statusFilter === 'approved' ? 'all' : 'approved')}
          className="h-full p-3 sm:p-5 rounded-2xl bg-[#F0FDF4] dark:bg-emerald-950/35 flex items-center justify-between gap-2 cursor-pointer transition-all duration-200 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.1)] sm:hover:-translate-y-0.5"
        >
          <div className="space-y-0.5 sm:space-y-1 min-w-0 flex-1">
            <span className="text-[11px] sm:text-[13px] font-medium text-slate-600 dark:text-slate-300 block leading-snug">
              Đã được phê duyệt
            </span>
            <span className="text-xl sm:text-[28px] font-black text-[#16A34A] dark:text-emerald-400 block tracking-tight leading-none py-0.5">
              {counts.approved}
            </span>
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-emerald-300/70 bg-white/70 dark:bg-slate-800/80 flex items-center justify-center text-[#16A34A] shrink-0">
            <CheckCircle2 className="w-4 h-4 sm:w-4.5 sm:h-4.5 stroke-[1.75]" />
          </div>
        </div>

        {/* Card 4: Cần chỉnh sửa (Feedback BCN) */}
        <div
          onClick={() =>
            setStatusFilter(statusFilter === 'needs_revision' ? 'all' : 'needs_revision')
          }
          className="h-full p-3 sm:p-5 rounded-2xl bg-[#FAF5FF] dark:bg-purple-950/35 flex items-center justify-between gap-2 cursor-pointer transition-all duration-200 shadow-[0_2px_8px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_14px_rgba(0,0,0,0.1)] sm:hover:-translate-y-0.5"
        >
          <div className="space-y-0.5 sm:space-y-1 min-w-0 flex-1">
            <span className="text-[11px] sm:text-[13px] font-medium text-slate-600 dark:text-slate-300 block leading-snug">
              Cần chỉnh sửa
            </span>
            <span className="text-xl sm:text-[28px] font-black text-[#9333EA] dark:text-purple-400 block tracking-tight leading-none py-0.5">
              {counts.needsRevision}
            </span>
          </div>
          <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full border border-purple-300/70 bg-white/70 dark:bg-slate-800/80 flex items-center justify-center text-[#9333EA] shrink-0">
            <MessageSquare className="w-4 h-4 sm:w-4.5 sm:h-4.5 stroke-[1.75]" />
          </div>
        </div>
      </div>

      {/* Thông báo thời gian thực cho Core Truyền thông khi BCN vừa phê duyệt hoặc góp ý chỉnh sửa */}
      {canSubmit && unreadNotifications.length > 0 && (
        <div className="rounded-2xl bg-gradient-to-r from-sky-50 via-emerald-50/70 to-amber-50/60 dark:from-slate-900 dark:via-emerald-950/30 dark:to-amber-950/30 border border-sky-200 dark:border-slate-700 p-4 sm:p-5 shadow-xs animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#0284C7] text-white flex items-center justify-center shrink-0 shadow-xs">
                <Bell className="w-4.5 h-4.5" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-black text-[#061651] dark:text-white">
                  Có {unreadNotifications.length} thông báo mới từ Ban Chủ nhiệm!
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                  Core Ban Truyền thông kiểm tra các ấn phẩm đã duyệt hoặc feedback cần chỉnh sửa ngay bên dưới.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void markMediaNotificationsRead()}
              className="self-start sm:self-center inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-[#061651] dark:text-white border border-slate-200 dark:border-slate-700 text-xs font-bold transition cursor-pointer shrink-0 shadow-2xs"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Đánh dấu đã đọc tất cả</span>
            </button>
          </div>

          <div className="space-y-2">
            {unreadNotifications.map((notif) => {
              const isRevision = notif.notificationType === 'needs_revision'
              const matchedItem = mediaPlans.find((m) => m.id === notif.mediaPlanId)
              return (
                <div
                  key={notif.id}
                  className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-white/95 dark:bg-slate-900/90 border ${
                    isRevision
                      ? 'border-amber-200/90 dark:border-amber-800/70'
                      : 'border-emerald-200/80 dark:border-emerald-800/60'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    {isRevision ? (
                      <AlertCircle className="w-4.5 h-4.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-[#061651] dark:text-white break-words">
                        <span
                          className={
                            isRevision
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-emerald-700 dark:text-emerald-300'
                          }
                        >
                          {isRevision ? 'Cần chỉnh sửa:' : 'Đã duyệt:'}
                        </span>{' '}
                        {notif.mediaTitle}{' '}
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 ml-1">
                          {notif.mediaType}
                        </span>
                      </p>
                      {notif.feedback && (
                        <p className="text-xs font-semibold text-amber-800 dark:text-amber-200 mt-0.5 break-words">
                          Feedback BCN: &ldquo;{notif.feedback}&rdquo;
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Phản hồi bởi <strong>{notif.approvedBy}</strong>
                        <span className="mx-1.5 text-slate-300 dark:text-slate-600">|</span>
                        {notif.approvedAt}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 pl-7 sm:pl-0">
                    {isRevision && matchedItem && (
                      <button
                        type="button"
                        onClick={() => openEditModal(matchedItem)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Sửa ngay</span>
                      </button>
                    )}
                    {notif.mediaLink && (
                      <a
                        href={notif.mediaLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/60 dark:hover:bg-sky-900/60 text-[#0284C7] dark:text-sky-300 text-xs font-bold transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Mở link</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void markMediaNotificationsRead([notif.id])}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                        isRevision
                          ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800'
                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Đã xem</span>
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {actionFeedback && (
        <div
          className={`px-4 py-3 rounded-2xl border flex items-center justify-between gap-3 text-xs sm:text-sm font-bold shadow-xs animate-fadeIn ${
            actionFeedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {actionFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            )}
            <span className="break-words">{actionFeedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition cursor-pointer shrink-0"
            aria-label="Đóng thông báo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Nhật ký phản hồi & phê duyệt */}
      {showNotifHistory && mediaNotifications.length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-[0_2px_12px_rgba(0,0,0,0.04)] p-4 sm:p-5 space-y-3 animate-fadeIn">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#061651] dark:text-slate-200">
              Lịch sử phê duyệt &amp; góp ý chỉnh sửa từ BCN
            </span>
            <button
              type="button"
              onClick={() => setShowNotifHistory(false)}
              className="text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
            >
              Thu gọn
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-60 overflow-y-auto pr-1">
            {mediaNotifications.map((notif) => {
              const isRevision = notif.notificationType === 'needs_revision'
              return (
                <div
                  key={notif.id}
                  className="flex items-start justify-between gap-2 px-3 py-2.5 rounded-xl bg-slate-50/80 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-[#061651] dark:text-white truncate">
                      <span
                        className={
                          isRevision ? 'text-amber-600 mr-1' : 'text-emerald-600 mr-1'
                        }
                      >
                        [{isRevision ? 'Cần sửa' : 'Đã duyệt'}]
                      </span>
                      {notif.mediaTitle}
                    </p>
                    {notif.feedback && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5 line-clamp-2">
                        FB: {notif.feedback}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {notif.approvedBy}
                      <span className="mx-1.5 text-slate-300 dark:text-slate-600">|</span>
                      {notif.approvedAt}
                    </p>
                  </div>
                  {notif.mediaLink && (
                    <a
                      href={notif.mediaLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#0284C7] dark:text-sky-400 hover:underline font-bold shrink-0 inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Link</span>
                    </a>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* 3. KHỐI CONTAINER TRẮNG LIỀN MẠCH (Đồng bộ 100% MembersView) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-[0_2px_12px_rgba(0,0,0,0.04)] p-3.5 sm:p-5 space-y-4">
        {/* Hàng 1: Subtabs theo Loại ấn phẩm + Counter bên phải */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar max-w-full pb-1 sm:pb-0">
            {[
              { id: 'all' as TypeFilter, label: 'Tất cả ấn phẩm', count: counts.total },
              ...MEDIA_PLAN_TYPES.map((t) => ({
                id: t as TypeFilter,
                label: t,
                count: counts.byType[t] || 0,
              })),
            ].map((tab) => {
              const isSelected = selectedType === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSelectedType(tab.id)}
                  className={`px-3 sm:px-3.5 py-2 min-h-[38px] rounded-full text-xs transition-all whitespace-nowrap flex items-center gap-1.5 flex-shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-[#0284C7] text-white font-bold shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-700 font-medium'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-200/90 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 font-medium whitespace-nowrap flex items-center gap-1 self-end sm:self-auto px-1">
            <span>Hiển thị:</span>
            <strong className="text-[#061651] dark:text-white font-bold">
              {filteredPlans.length}
            </strong>
            <span>/ {mediaPlans.length} ấn phẩm</span>
          </div>
        </div>

        {/* Hàng 2: Thanh tìm kiếm bo tròn dài & Chip Tiêu chí lọc */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 pt-1">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Tìm theo tên ấn phẩm, feedback, người gửi..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-8 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-full text-base sm:text-xs font-medium text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-[#0284C7] focus:ring-1 focus:ring-[#0284C7]/20 transition shadow-2xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="Xóa tìm kiếm"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 lg:pb-0 text-xs max-w-full">
            <span className="text-slate-500 dark:text-slate-400 font-bold text-[11px] whitespace-nowrap flex items-center gap-1 pr-1 shrink-0">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <span>Tiêu chí:</span>
            </span>
            {[
              { id: 'all' as StatusFilter, label: 'Tất cả' },
              {
                id: 'pending' as StatusFilter,
                label: `Chờ duyệt (${counts.pending})`,
                icon: Clock,
              },
              {
                id: 'needs_revision' as StatusFilter,
                label: `Cần chỉnh sửa (${counts.needsRevision})`,
                icon: MessageSquare,
              },
              {
                id: 'approved' as StatusFilter,
                label: `Đã duyệt (${counts.approved})`,
                icon: CheckCircle2,
              },
              {
                id: 'overdue' as StatusFilter,
                label: `Quá hạn (${counts.overdue})`,
                icon: AlertTriangle,
              },
            ].map((chip) => {
              const isSelected = statusFilter === chip.id
              const ChipIcon = chip.icon
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setStatusFilter(chip.id)}
                  className={`px-3 py-2 min-h-[38px] rounded-lg text-xs whitespace-nowrap transition-all inline-flex items-center gap-1.5 cursor-pointer shadow-2xs shrink-0 ${
                    isSelected
                      ? 'bg-[#0284C7] text-white font-bold'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 font-medium'
                  }`}
                >
                  {ChipIcon && (
                    <ChipIcon
                      className={`w-3.5 h-3.5 ${isSelected ? 'text-white' : 'text-slate-500'}`}
                    />
                  )}
                  <span>{chip.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Hàng 3: Mobile Card List (< md) */}
        <div className="md:hidden space-y-2.5">
          {filteredPlans.length === 0 ? (
            <div className="p-6 text-center rounded-xl border border-slate-200/90 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 space-y-2">
              <Search className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="font-semibold text-xs text-slate-500">
                {mediaPlans.length === 0
                  ? 'Chưa có ấn phẩm truyền thông nào cần duyệt'
                  : 'Không tìm thấy ấn phẩm phù hợp với bộ lọc'}
              </p>
              {mediaPlans.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('')
                    setSelectedType('all')
                    setStatusFilter('all')
                  }}
                  className="text-xs text-[#1351D8] font-semibold hover:underline cursor-pointer"
                >
                  Xóa toàn bộ bộ lọc
                </button>
              )}
            </div>
          ) : (
            filteredPlans.map((item, idx) => {
              const typeMeta = getTypeVisualMeta(item.type)
              const TypeIcon = typeMeta.icon
              const deadlineParts = formatMediaDeadlineParts(item.deadlineAt)
              const isApproved = item.status === 'approved'
              const isRevision = item.status === 'needs_revision'
              const isBusy = busyPlanId === item.id
              const sttText = String(idx + 1).padStart(2, '0')

              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800/70 shadow-2xs space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div
                        className={`w-9.5 h-9.5 rounded-full border flex items-center justify-center shrink-0 ${typeMeta.boxClass}`}
                      >
                        <TypeIcon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-[10px] font-bold text-slate-400">
                            #{sttText}
                          </span>
                          <span className="font-bold text-[#061651] dark:text-white text-sm leading-tight break-words">
                            {item.title}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Gửi bởi {item.submittedByName}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 border ${
                        isApproved
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200/90 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                          : isRevision
                          ? 'bg-purple-50 text-purple-700 border-purple-200/90 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800'
                          : 'bg-amber-50 text-amber-800 border-amber-200/90 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
                      }`}
                    >
                      {isApproved ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      ) : isRevision ? (
                        <MessageSquare className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-amber-600" />
                      )}
                      <span>
                        {isApproved ? 'Đã duyệt' : isRevision ? 'Cần chỉnh sửa' : 'Chờ duyệt'}
                      </span>
                    </span>
                  </div>

                  {item.bcnFeedback && (
                    <div
                      className={`px-3 py-2 rounded-xl border text-xs ${
                        isRevision
                          ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200/80 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                          : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <span className="font-bold block text-[11px]">
                        Feedback BCN ({item.feedbackByName || 'BCN'}):
                      </span>
                      <span className="break-words">{item.bcnFeedback}</span>
                    </div>
                  )}

                  <div className="flex items-center flex-wrap justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/70 text-xs">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-lg text-[11px] font-bold shadow-2xs ${typeMeta.pillClass}`}
                      >
                        {item.type}
                      </span>
                      <span className="text-[11px] text-slate-600 dark:text-slate-300 font-semibold inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-[#0284C7]" />
                        <span>
                          {deadlineParts.time} {deadlineParts.date}
                        </span>
                      </span>
                    </div>

                    {item.linkUrl ? (
                      <a
                        href={item.linkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-[#0284C7] dark:text-sky-400 hover:underline"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Mở link</span>
                      </a>
                    ) : canSubmit ? (
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        className="inline-flex items-center gap-1 font-bold text-[#0284C7] dark:text-sky-400 cursor-pointer"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        <span>Gắn link</span>
                      </button>
                    ) : (
                      <span className="text-slate-400 text-[11px]">Chưa gắn link</span>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-700/70">
                    {canSubmit && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditModal(item)}
                          className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40 hover:bg-amber-100 border border-amber-300/90 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>{isRevision ? 'Sửa & gửi lại' : 'Sửa'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmState({ mode: 'delete', item })}
                          className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/40 hover:bg-rose-100 border border-rose-300/90 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Xóa</span>
                        </button>
                      </>
                    )}

                    {canApprove && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openRevisionModal(item)}
                          className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-amber-800 dark:text-amber-300 bg-amber-50/80 hover:bg-amber-100 border border-amber-300/90 dark:bg-amber-950/40 dark:border-amber-800 cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>{isRevision ? 'Sửa FB' : 'Cần sửa (FB)'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApproveDirect(item)}
                          className={`flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold shadow-2xs transition cursor-pointer ${
                            isApproved
                              ? 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                              : 'bg-[#0284C7] hover:bg-[#0369A1] text-white'
                          }`}
                        >
                          <Check className="w-4 h-4" />
                          <span>
                            {isBusy ? 'Đang lưu...' : isApproved ? 'Hoàn duyệt' : 'Duyệt bài'}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* DESKTOP TABLE (Khớp 100% MembersView) */}
        <div className="rounded-xl overflow-hidden border border-slate-200/90 dark:border-slate-800 shadow-2xs">
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm text-slate-700 dark:text-slate-200 border-collapse">
              <thead className="bg-[#0284C7] text-xs font-bold text-white uppercase tracking-wider select-none shadow-xs">
                <tr className="divide-x divide-white/15">
                  <th className="py-3 px-3 w-[64px] text-center font-bold text-sky-100 whitespace-nowrap">
                    STT
                  </th>
                  <th className="py-3 px-4 min-w-[260px] font-bold text-white whitespace-nowrap">
                    TÊN ẤN PHẨM &amp; FEEDBACK
                  </th>
                  <th className="py-3 px-3 text-center w-[130px] font-bold text-white whitespace-nowrap">
                    LOẠI ẤN PHẨM
                  </th>
                  <th className="py-3 px-3 text-center w-[125px] font-bold text-white whitespace-nowrap">
                    LIÊN KẾT
                  </th>
                  <th className="py-3 px-3 text-center w-[150px] font-bold text-white whitespace-nowrap">
                    <button
                      type="button"
                      onClick={toggleDeadlineSort}
                      className="inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition cursor-pointer font-bold uppercase text-white"
                      title="Sắp xếp theo hạn cần duyệt"
                    >
                      <span>CẦN DUYỆT TRƯỚC</span>
                      <ArrowUpDown className="w-3.5 h-3.5 text-sky-100 shrink-0" />
                    </button>
                  </th>
                  <th className="py-3 px-3 text-center w-[155px] font-bold text-white whitespace-nowrap">
                    BCN DUYỆT
                  </th>
                  <th className="py-3 px-3 text-center w-[195px] font-bold text-sky-100 whitespace-nowrap">
                    THAO TÁC
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                {filteredPlans.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-slate-400">
                      <div className="space-y-2">
                        <Search className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto" />
                        <p className="font-semibold text-xs sm:text-sm">
                          {mediaPlans.length === 0
                            ? 'Chưa có ấn phẩm truyền thông nào cần duyệt'
                            : 'Không tìm thấy ấn phẩm phù hợp với bộ lọc'}
                        </p>
                        {mediaPlans.length === 0 && canSubmit ? (
                          <button
                            type="button"
                            onClick={openAddModal}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold shadow-xs transition cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Thêm ấn phẩm đầu tiên</span>
                          </button>
                        ) : mediaPlans.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSearchQuery('')
                              setSelectedType('all')
                              setStatusFilter('all')
                            }}
                            className="text-xs sm:text-sm text-[#1351D8] font-semibold hover:underline cursor-pointer"
                          >
                            Xóa toàn bộ bộ lọc
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredPlans.map((item, idx) => {
                    const typeMeta = getTypeVisualMeta(item.type)
                    const TypeIcon = typeMeta.icon
                    const deadlineParts = formatMediaDeadlineParts(item.deadlineAt)
                    const isApproved = item.status === 'approved'
                    const isRevision = item.status === 'needs_revision'
                    const isBusy = busyPlanId === item.id
                    const sttText = String(idx + 1).padStart(2, '0')

                    return (
                      <tr
                        key={item.id}
                        className="hover:bg-blue-50/25 dark:hover:bg-slate-800/50 transition-colors group divide-x divide-slate-100 dark:divide-slate-800"
                      >
                        {/* 1. STT */}
                        <td className="py-3 px-2.5 text-center font-mono text-xs font-medium text-slate-400 group-hover:text-[#061651] dark:group-hover:text-white align-middle tabular-nums">
                          #{sttText}
                        </td>

                        {/* 2. TÊN ẤN PHẨM & FEEDBACK */}
                        <td className="py-3 px-4 align-middle">
                          <div className="flex items-start gap-3 min-w-0">
                            <div
                              className={`w-9 h-9 rounded-full border font-bold flex items-center justify-center shrink-0 shadow-2xs mt-0.5 ${typeMeta.boxClass}`}
                            >
                              <TypeIcon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0 space-y-1">
                              <p className="font-bold text-[#061651] dark:text-white text-xs sm:text-[13.5px] group-hover:text-[#0284C7] dark:group-hover:text-sky-400 transition-colors leading-snug break-words">
                                {item.title}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-normal truncate">
                                Gửi bởi {item.submittedByName}
                                <span className="mx-1.5 text-slate-300 dark:text-slate-600">|</span>
                                {item.submittedAt}
                              </p>
                              {item.bcnFeedback && (
                                <div
                                  className={`mt-1 px-2.5 py-1.5 rounded-lg border text-[11px] leading-snug break-words ${
                                    isRevision
                                      ? 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-200/90 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                                      : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200/80 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  <span className="font-bold">
                                    Feedback ({item.feedbackByName || 'BCN'}):{' '}
                                  </span>
                                  <span>{item.bcnFeedback}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 3. LOẠI ẤN PHẨM */}
                        <td className="py-3 px-3 text-center align-middle">
                          <span
                            className={`inline-block px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap shadow-2xs ${typeMeta.pillClass}`}
                          >
                            {item.type}
                          </span>
                        </td>

                        {/* 4. LIÊN KẾT */}
                        <td className="py-3 px-3 text-center align-middle">
                          {item.linkUrl ? (
                            <a
                              href={item.linkUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F0F9FF] hover:bg-sky-100 dark:bg-sky-950/50 dark:hover:bg-sky-900/50 text-[#0284C7] dark:text-sky-300 border border-sky-200/80 dark:border-sky-800 text-xs font-bold transition shadow-2xs whitespace-nowrap"
                              title={item.linkUrl}
                            >
                              <Link2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Mở link</span>
                            </a>
                          ) : canSubmit ? (
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-sky-50 text-[#0284C7] border border-slate-200 text-xs font-bold transition cursor-pointer whitespace-nowrap"
                            >
                              <Link2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Gắn link</span>
                            </button>
                          ) : (
                            <span className="inline-block px-2.5 py-1 rounded-lg text-xs font-medium text-slate-400 bg-slate-50 dark:bg-slate-800 border border-slate-200/60 dark:border-slate-700 whitespace-nowrap">
                              Chưa gắn link
                            </span>
                          )}
                        </td>

                        {/* 5. CẦN DUYỆT TRƯỚC */}
                        <td className="py-3 px-3 text-center align-middle">
                          <div className="flex flex-col items-center justify-center gap-0.5 whitespace-nowrap">
                            <span className="text-xs sm:text-[13px] font-black text-[#061651] dark:text-white tabular-nums">
                              {deadlineParts.time}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                              {deadlineParts.date}
                            </span>
                            {!isApproved && deadlineParts.isOverdue && (
                              <span className="mt-0.5 inline-flex items-center gap-1 px-2 py-0.2 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                Quá hạn
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 6. BCN DUYỆT */}
                        <td className="py-3 px-3 text-center align-middle">
                          <div className="inline-flex flex-col items-center justify-center gap-0.5">
                            <span
                              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold border whitespace-nowrap shadow-2xs ${
                                isApproved
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200/90 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                  : isRevision
                                  ? 'bg-purple-50 text-purple-700 border-purple-200/90 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800'
                                  : 'bg-amber-50 text-amber-800 border-amber-200/90 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                              }`}
                            >
                              {isApproved ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              ) : isRevision ? (
                                <MessageSquare className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                              ) : (
                                <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              )}
                              <span>
                                {isApproved
                                  ? 'Đã duyệt'
                                  : isRevision
                                  ? 'Cần chỉnh sửa'
                                  : 'Chờ duyệt'}
                              </span>
                            </span>
                            {isApproved && item.approvedByName && (
                              <span className="text-[10px] font-semibold text-emerald-700/80 dark:text-emerald-300/80 max-w-[135px] truncate">
                                {item.approvedByName}
                              </span>
                            )}
                            {isRevision && item.feedbackByName && (
                              <span className="text-[10px] font-semibold text-purple-700/80 dark:text-purple-300/80 max-w-[135px] truncate">
                                {item.feedbackByName}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 7. THAO TÁC */}
                        <td className="py-3 px-3 text-center align-middle whitespace-nowrap">
                          {canSubmit ? (
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openEditModal(item)}
                                className="px-2.5 py-1 rounded-lg text-xs font-bold text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40 hover:bg-amber-100 border border-amber-300/90 dark:border-amber-800 transition shadow-2xs inline-flex items-center gap-1 cursor-pointer active:scale-95 disabled:opacity-50"
                                title={
                                  isRevision
                                    ? 'Chỉnh sửa theo feedback BCN và gửi duyệt lại'
                                    : 'Chỉnh sửa thông tin ấn phẩm'
                                }
                              >
                                <Pencil className="w-3 h-3" />
                                <span>{isRevision ? 'Sửa lại' : 'Sửa'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmState({ mode: 'delete', item })}
                                className="px-2.5 py-1 rounded-lg text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/40 hover:bg-rose-100 border border-rose-300/90 dark:border-rose-800 transition shadow-2xs inline-flex items-center gap-1 cursor-pointer active:scale-95 disabled:opacity-50"
                                title="Xóa ấn phẩm"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Xóa</span>
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openRevisionModal(item)}
                                className="px-2.5 py-1 rounded-lg text-xs font-bold text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40 hover:bg-amber-100 border border-amber-300/90 dark:border-amber-800 transition shadow-2xs inline-flex items-center gap-1 cursor-pointer active:scale-95 disabled:opacity-50"
                                title="Gửi feedback góp ý và chuyển ấn phẩm sang trạng thái Cần chỉnh sửa"
                              >
                                <MessageSquare className="w-3 h-3" />
                                <span>{isRevision ? 'Sửa FB' : 'Cần sửa'}</span>
                              </button>

                              {isApproved ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleApproveDirect(item)}
                                  className="px-2.5 py-1 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 border border-slate-200 dark:border-slate-700 transition shadow-2xs inline-flex items-center gap-1 cursor-pointer active:scale-95 disabled:opacity-50"
                                  title="Chuyển về trạng thái Chờ duyệt"
                                >
                                  <span>Hoàn duyệt</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleApproveDirect(item)}
                                  className="px-2.5 py-1 rounded-lg text-xs font-bold text-white bg-[#0284C7] hover:bg-[#0369A1] transition shadow-2xs inline-flex items-center gap-1 cursor-pointer active:scale-95 disabled:opacity-50"
                                  title="Phê duyệt ấn phẩm này"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>{isBusy ? 'Đang lưu...' : 'Duyệt'}</span>
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer Sync Indicator */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
          <span>
            Đang hiển thị <strong className="text-[#061651] dark:text-white">{filteredPlans.length}</strong> /{' '}
            {mediaPlans.length} ấn phẩm
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            <span>Đồng bộ thời gian thực giữa Ban Chủ nhiệm &amp; Core Truyền thông</span>
          </span>
        </div>
      </div>

      {/* Modal Thêm / Sửa ấn phẩm (Dành riêng cho Core Truyền thông) */}
      {isModalOpen && canSubmit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs animate-fadeIn"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal()
          }}
        >
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full border border-slate-100 dark:border-slate-800 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 sm:px-6 pt-5 pb-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <h3 className="text-lg font-black text-[#061651] dark:text-white tracking-tight">
                {editingItem ? 'Chỉnh sửa ấn phẩm' : 'Thêm ấn phẩm'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="w-8 h-8 rounded-full border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center transition cursor-pointer"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="p-5 sm:p-6 space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {editingItem?.bcnFeedback && (
                <div className="p-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 text-purple-900 dark:text-purple-200 text-xs space-y-1">
                  <span className="font-bold flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                    <span>Góp ý chỉnh sửa từ Ban Chủ nhiệm ({editingItem.feedbackByName || 'BCN'}):</span>
                  </span>
                  <p className="font-medium leading-relaxed break-words">{editingItem.bcnFeedback}</p>
                </div>
              )}

              {editingItem?.status === 'approved' && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Ấn phẩm này đã được duyệt. Nếu bạn chỉnh sửa nội dung hoặc liên kết, hệ thống sẽ tự chuyển lại trạng thái{' '}
                    <strong>Chờ duyệt</strong> để Ban Chủ nhiệm kiểm tra lại.
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white mb-1.5">
                  Tên ấn phẩm
                </label>
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="Nhập tên ấn phẩm"
                  className="w-full h-11 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/20 px-3.5 text-sm font-medium text-[#061651] dark:text-white placeholder:text-slate-400 outline-none transition"
                  required
                />
              </div>

              <div>
                <label className="block text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white mb-1.5">
                  Loại ấn phẩm
                </label>
                <select
                  value={formType}
                  onChange={(e) => setFormType(e.target.value as MediaPlanType)}
                  className="w-full h-11 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/20 px-3.5 text-sm font-medium text-[#061651] dark:text-white outline-none transition cursor-pointer"
                >
                  {MEDIA_PLAN_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white mb-1.5">
                  Liên kết ấn phẩm
                </label>
                <input
                  type="text"
                  value={formLink}
                  onChange={(e) => setFormLink(e.target.value)}
                  placeholder="https://..."
                  className="w-full h-11 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/20 px-3.5 text-sm font-medium text-[#061651] dark:text-white placeholder:text-slate-400 outline-none transition"
                />
              </div>

              <div>
                <label className="block text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white mb-1.5">
                  Cần duyệt trước (giờ Việt Nam)
                </label>
                <input
                  type="datetime-local"
                  value={formDeadline}
                  onChange={(e) => setFormDeadline(e.target.value)}
                  className="w-full h-11 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/20 px-3.5 text-sm font-medium text-[#061651] dark:text-white outline-none transition cursor-pointer"
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={isSubmittingForm}
                  className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-bold transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingForm}
                  className="h-10 px-5 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-60 text-white text-xs sm:text-sm font-bold shadow-xs transition active:scale-95 cursor-pointer"
                >
                  {isSubmittingForm
                    ? 'Đang gửi...'
                    : editingItem?.status === 'needs_revision'
                    ? 'Lưu & Gửi duyệt lại'
                    : editingItem
                    ? 'Lưu thay đổi'
                    : 'Thêm ấn phẩm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Yêu cầu chỉnh sửa & Nhập Feedback (Dành riêng cho Ban Chủ nhiệm) */}
      {revisionItem && canApprove && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs animate-fadeIn"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeRevisionModal()
          }}
        >
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full border border-slate-100 dark:border-slate-800 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="px-5 sm:px-6 pt-5 pb-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-black text-[#061651] dark:text-white tracking-tight truncate">
                  Gửi Feedback
                  <span className="mx-1.5 font-normal text-slate-300 dark:text-slate-600">|</span>
                  Yêu cầu chỉnh sửa
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  Ấn phẩm: <strong>{revisionItem.title}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={closeRevisionModal}
                className="w-8 h-8 rounded-full border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center transition cursor-pointer shrink-0"
                aria-label="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitRevision} className="p-5 sm:p-6 space-y-4">
              {revisionError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{revisionError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white mb-1.5">
                  Nội dung feedback cần chỉnh sửa <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={4}
                  value={revisionFeedback}
                  onChange={(e) => setRevisionFeedback(e.target.value)}
                  placeholder="Nhập rõ điểm cần hoàn thiện (VD: Điều chỉnh bố cục chữ, kiểm tra lỗi chính tả tiêu đề, bổ sung logo VNU-IS...)"
                  className="w-full rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/20 p-3 text-sm font-medium text-[#061651] dark:text-white placeholder:text-slate-400 outline-none transition resize-y"
                  required
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
                  Sau khi gửi, trạng thái ấn phẩm sẽ chuyển sang <strong>Cần chỉnh sửa</strong> và báo ngay cho Core Ban Truyền thông.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={closeRevisionModal}
                  disabled={isSubmittingRevision}
                  className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-700 dark:text-slate-200 text-xs sm:text-sm font-bold transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingRevision}
                  className="h-10 px-4 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs sm:text-sm font-bold shadow-xs transition active:scale-95 cursor-pointer"
                >
                  {isSubmittingRevision ? 'Đang gửi...' : 'Gửi Feedback & Cần chỉnh sửa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Modal cho Xóa (Core TT) hoặc Hoàn duyệt (BCN) */}
      {confirmState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmState(null)
          }}
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
            <div className="space-y-1.5">
              <h4 className="text-base font-black text-[#061651] dark:text-white">
                {confirmState.mode === 'delete'
                  ? 'Xác nhận xóa ấn phẩm?'
                  : 'Chuyển về trạng thái Chờ duyệt?'}
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {confirmState.mode === 'delete' ? (
                  <>
                    Ấn phẩm <strong>&ldquo;{confirmState.item.title}&rdquo;</strong> sẽ bị xóa khỏi
                    danh sách duyệt trên tất cả thiết bị.
                  </>
                ) : (
                  <>
                    Ấn phẩm <strong>&ldquo;{confirmState.item.title}&rdquo;</strong> đang ở trạng thái Đã duyệt. Bạn muốn hoàn lại trạng thái Chờ duyệt để kiểm tra lại?
                  </>
                )}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmState(null)}
                className="h-9 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmAction()}
                className={`h-9 px-4 rounded-xl text-xs font-bold text-white shadow-xs cursor-pointer ${
                  confirmState.mode === 'delete'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {confirmState.mode === 'delete' ? 'Xóa ấn phẩm' : 'Chuyển về Chờ duyệt'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
