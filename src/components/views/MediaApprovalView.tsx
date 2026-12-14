'use client'

import React, { useMemo, useState } from 'react'
import {
  ArrowUpDown,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Images,
  Layers,
  Link2,
  Lock,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Video,
  X,
  AlertCircle,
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

type FilterTab = 'all' | 'pending' | 'approved'
type DeadlineSortOrder = 'asc' | 'desc' | 'default'

function getTypeVisualMeta(type: MediaPlanType) {
  switch (type) {
    case 'Thiết kế':
      return {
        icon: ImageIcon,
        boxClass:
          'bg-sky-50 text-[#0284C7] border-sky-200/80 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/70',
      }
    case 'Bài viết':
      return {
        icon: FileText,
        boxClass:
          'bg-amber-50 text-amber-600 border-amber-200/80 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70',
      }
    case 'Video':
      return {
        icon: Video,
        boxClass:
          'bg-violet-50 text-violet-600 border-violet-200/80 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800/70',
      }
    case 'Album ảnh':
      return {
        icon: Images,
        boxClass:
          'bg-teal-50 text-teal-600 border-teal-200/80 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800/70',
      }
    default:
      return {
        icon: Layers,
        boxClass:
          'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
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
    unapproveMediaPlan,
    markMediaNotificationsRead,
  } = useClub()

  const canView = canUserViewMediaPlans(currentUser, members)
  const canSubmit = canUserSubmitMediaPlan(currentUser, members)
  const canApprove = canUserApproveMediaPlan(currentUser)

  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<FilterTab>('all')
  const [deadlineSort, setDeadlineSort] = useState<DeadlineSortOrder>('asc')
  const [showNotifHistory, setShowNotifHistory] = useState(false)

  // Modal Add / Edit
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<MediaPlanItem | null>(null)
  const [formTitle, setFormTitle] = useState('')
  const [formType, setFormType] = useState<MediaPlanType>('Thiết kế')
  const [formLink, setFormLink] = useState('')
  const [formDeadline, setFormDeadline] = useState('')
  const [formError, setFormError] = useState('')
  const [isSubmittingForm, setIsSubmittingForm] = useState(false)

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
    const pending = mediaPlans.filter((m) => m.status === 'pending').length
    const approved = mediaPlans.filter((m) => m.status === 'approved').length
    return { total, pending, approved }
  }, [mediaPlans])

  const filteredPlans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = mediaPlans.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (q) {
        const titleMatch = item.title.toLowerCase().includes(q)
        const typeMatch = item.type.toLowerCase().includes(q)
        const authorMatch = (item.submittedByName || '').toLowerCase().includes(q)
        if (!titleMatch && !typeMatch && !authorMatch) return false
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
  }, [mediaPlans, searchQuery, statusFilter, deadlineSort])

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

  const handleToggleApproval = async (item: MediaPlanItem) => {
    if (!canApprove || busyPlanId) return
    if (item.status === 'pending') {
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
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-8 sm:p-12 text-center shadow-sm max-w-2xl mx-auto">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 flex items-center justify-center mb-4">
          <Lock className="w-7 h-7" />
        </div>
        <h2 className="text-lg sm:text-xl font-black text-[#061651] dark:text-white mb-2">
          Khu vực nội bộ • Không có quyền truy cập
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Trang <strong>Duyệt kế hoạch Truyền thông</strong> được phân quyền riêng nhằm đảm bảo tính công bằng:
          chỉ <strong>Core Ban Truyền thông</strong> được gửi bài duyệt và chỉ{' '}
          <strong>Ban Chủ nhiệm</strong> mới có quyền phê duyệt.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-4 sm:space-y-5 max-w-[1440px] mx-auto">
      {/* Thông báo thời gian thực cho Core Truyền thông khi BCN vừa phê duyệt ấn phẩm */}
      {canSubmit && unreadNotifications.length > 0 && (
        <div className="rounded-2xl bg-gradient-to-r from-emerald-50 via-teal-50/80 to-sky-50/70 dark:from-emerald-950/50 dark:via-teal-950/40 dark:to-slate-900 border border-emerald-200 dark:border-emerald-800/80 p-4 sm:p-5 shadow-xs animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                <Bell className="w-4.5 h-4.5" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-black text-emerald-900 dark:text-emerald-200">
                  Có {unreadNotifications.length} ấn phẩm vừa được Ban Chủ nhiệm phê duyệt!
                </h3>
                <p className="text-xs text-emerald-700/90 dark:text-emerald-300/80 font-medium">
                  Core Ban Truyền thông có thể kiểm tra chi tiết từng ấn phẩm đã duyệt ngay bên dưới.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void markMediaNotificationsRead()}
              className="self-start sm:self-center inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 text-emerald-800 dark:text-emerald-200 border border-emerald-300/80 dark:border-emerald-700 text-xs font-bold transition cursor-pointer shrink-0 shadow-2xs"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Đánh dấu đã đọc tất cả</span>
            </button>
          </div>

          <div className="space-y-2">
            {unreadNotifications.map((notif) => (
              <div
                key={notif.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-white/95 dark:bg-slate-900/90 border border-emerald-200/75 dark:border-emerald-800/60"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-bold text-[#061651] dark:text-white break-words">
                      <span className="text-emerald-700 dark:text-emerald-300">Đã duyệt:</span>{' '}
                      {notif.mediaTitle}{' '}
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 ml-1">
                        {notif.mediaType}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Phê duyệt bởi <strong>{notif.approvedBy}</strong> • {notif.approvedAt}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 pl-7 sm:pl-0">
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
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-bold border border-emerald-200 dark:border-emerald-800 transition cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Đã xem</span>
                  </button>
                </div>
              </div>
            ))}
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

      {/* Main White Card Container (khớp style ảnh mẫu & hệ thống iSSAC) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-[0_2px_12px_rgba(0,0,0,0.06),0_1px_3px_rgba(0,0,0,0.04)] p-4 sm:p-6 md:p-7 space-y-5">
        {/* Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-black text-[#061651] dark:text-white tracking-tight">
                Duyệt ấn phẩm truyền thông
              </h1>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#F0F9FF] dark:bg-sky-950/60 text-[#0284C7] dark:text-sky-300 border border-sky-200/70 dark:border-sky-800">
                Quản lý truyền thông
              </span>
            </div>
            <p className="text-xs text-[#64748B] dark:text-slate-400 font-medium">
              {canSubmit
                ? 'Core Ban Truyền thông gửi và cập nhật bài đăng/ấn phẩm • Sau khi Ban Chủ nhiệm duyệt sẽ tự động báo về Core TT.'
                : 'Ban Chủ nhiệm kiểm tra liên kết và phê duyệt ấn phẩm do Core Ban Truyền thông gửi lên.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {mediaNotifications.length > 0 && (
              <button
                type="button"
                onClick={() => setShowNotifHistory((v) => !v)}
                className={`inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  showNotifHistory
                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700'
                }`}
              >
                <Bell className="w-3.5 h-3.5" />
                <span>Đã duyệt ({mediaNotifications.length})</span>
              </button>
            )}

            {canSubmit ? (
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs sm:text-sm font-bold shadow-sm hover:shadow transition active:scale-95 cursor-pointer"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>Thêm ấn phẩm</span>
              </button>
            ) : (
              <span
                className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200/80 dark:border-amber-800/80 text-xs font-bold"
                title="Chỉ Core Ban Truyền thông mới có quyền thêm/gửi bài duyệt. Ban Chủ nhiệm giữ quyền phê duyệt công bằng."
              >
                <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Ban Chủ nhiệm • Quyền phê duyệt</span>
              </span>
            )}
          </div>
        </div>

        {/* Nhật ký thông báo ấn phẩm đã được duyệt (xem lại bất kỳ lúc nào) */}
        {showNotifHistory && mediaNotifications.length > 0 && (
          <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/70 p-3.5 sm:p-4 space-y-2.5 animate-fadeIn">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Nhật ký ấn phẩm đã được BCN phê duyệt</span>
              </span>
              <button
                type="button"
                onClick={() => setShowNotifHistory(false)}
                className="text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
              >
                Thu gọn
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
              {mediaNotifications.map((notif) => (
                <div
                  key={notif.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-700/70 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-[#061651] dark:text-white truncate">
                      {notif.mediaTitle}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {notif.mediaType} • {notif.approvedBy} duyệt lúc {notif.approvedAt}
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
              ))}
            </div>
          </div>
        )}

        {/* Toolbar: Search Input & Status Filter Pills */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative w-full lg:max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm kiếm tên ấn phẩm..."
              className="w-full h-10 rounded-full sm:rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200/90 dark:border-slate-700 hover:border-slate-300 focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 pl-10 pr-9 text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 outline-none transition shadow-2xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                aria-label="Xóa tìm kiếm"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                statusFilter === 'all'
                  ? 'bg-[#0284C7] text-white border-[#0284C7] shadow-xs'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750'
              }`}
            >
              <span>Tất cả</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[11px] font-black leading-none ${
                  statusFilter === 'all'
                    ? 'bg-white/25 text-white'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {counts.total}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                statusFilter === 'pending'
                  ? 'bg-[#0284C7] text-white border-[#0284C7] shadow-xs'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-rose-50/60 dark:hover:bg-rose-950/20'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  statusFilter === 'pending' ? 'bg-rose-300' : 'bg-rose-500'
                }`}
              />
              <span>Chờ duyệt</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[11px] font-black leading-none ${
                  statusFilter === 'pending'
                    ? 'bg-white/25 text-white'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {counts.pending}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter('approved')}
              className={`inline-flex items-center gap-2 h-9 px-3.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                statusFilter === 'approved'
                  ? 'bg-[#0284C7] text-white border-[#0284C7] shadow-xs'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-emerald-50/60 dark:hover:bg-emerald-950/20'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  statusFilter === 'approved' ? 'bg-emerald-300' : 'bg-emerald-500'
                }`}
              />
              <span>Đã duyệt</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[11px] font-black leading-none ${
                  statusFilter === 'approved'
                    ? 'bg-white/25 text-white'
                    : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {counts.approved}
              </span>
            </button>
          </div>
        </div>

        {/* Empty State */}
        {filteredPlans.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/30 py-12 px-4 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200/80 dark:border-sky-800 text-[#0284C7] dark:text-sky-400 flex items-center justify-center">
              <ImageIcon className="w-6 h-6" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <p className="text-sm sm:text-base font-black text-[#061651] dark:text-white">
                {mediaPlans.length === 0
                  ? 'Chưa có ấn phẩm truyền thông nào cần duyệt'
                  : 'Không tìm thấy ấn phẩm phù hợp với bộ lọc'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {mediaPlans.length === 0
                  ? canSubmit
                    ? 'Bấm "+ Thêm ấn phẩm" ở góc phải trên để gửi bài viết, thiết kế, video hoặc album ảnh lên Ban Chủ nhiệm duyệt.'
                    : 'Khi Core Ban Truyền thông gửi ấn phẩm mới, danh sách sẽ hiển thị ngay lập tức tại đây để Ban Chủ nhiệm phê duyệt.'
                  : 'Hãy thử đổi từ khóa tìm kiếm hoặc chọn bộ lọc Tất cả.'}
              </p>
            </div>
            {mediaPlans.length === 0 && canSubmit && (
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold shadow-xs transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Thêm ấn phẩm đầu tiên</span>
              </button>
            )}
          </div>
        ) : (
          <>
            {/* DESKTOP TABLE (khớp style ảnh mẫu với header xanh dương bo góc & màu nền theo trạng thái) */}
            <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#0284C7] dark:bg-[#0369A1] text-white text-[11px] font-extrabold uppercase tracking-wider">
                    <th className="py-3.5 px-4 text-center w-14">STT</th>
                    <th className="py-3.5 px-4">TÊN ẤN PHẨM</th>
                    <th className="py-3.5 px-4 text-center w-36">LIÊN KẾT</th>
                    <th className="py-3.5 px-4 text-center w-40">
                      <button
                        type="button"
                        onClick={toggleDeadlineSort}
                        className="inline-flex items-center gap-1.5 hover:opacity-90 transition cursor-pointer uppercase font-extrabold tracking-wider"
                        title="Sắp xếp theo hạn cần duyệt"
                      >
                        <span>CẦN DUYỆT TRƯỚC</span>
                        <ArrowUpDown className="w-3.5 h-3.5 opacity-90" />
                      </button>
                    </th>
                    <th className="py-3.5 px-4 text-center w-36">BCN DUYỆT</th>
                    <th className="py-3.5 px-4 text-center w-44">THAO TÁC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 text-sm">
                  {filteredPlans.map((item, idx) => {
                    const typeMeta = getTypeVisualMeta(item.type)
                    const TypeIcon = typeMeta.icon
                    const deadlineParts = formatMediaDeadlineParts(item.deadlineAt)
                    const isApproved = item.status === 'approved'
                    const isBusy = busyPlanId === item.id
                    const sttText = String(idx + 1).padStart(2, '0')

                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors ${
                          isApproved
                            ? 'bg-emerald-50/70 hover:bg-emerald-50 dark:bg-emerald-950/20 dark:hover:bg-emerald-950/35'
                            : 'bg-rose-50/55 hover:bg-rose-50/90 dark:bg-rose-950/15 dark:hover:bg-rose-950/30'
                        }`}
                      >
                        {/* STT */}
                        <td className="py-3.5 px-4 text-center font-bold text-slate-600 dark:text-slate-300 tabular-nums">
                          {sttText}
                        </td>

                        {/* TÊN ẤN PHẨM */}
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`w-9.5 h-9.5 rounded-xl border flex items-center justify-center shrink-0 shadow-2xs ${typeMeta.boxClass}`}
                            >
                              <TypeIcon className="w-4.5 h-4.5" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-[#061651] dark:text-white leading-snug break-words">
                                {item.title}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5 flex flex-wrap items-center gap-x-1.5">
                                <span>{item.type}</span>
                                <span className="text-slate-300 dark:text-slate-600">•</span>
                                <span>Gửi bởi {item.submittedByName}</span>
                              </p>
                            </div>
                          </div>
                        </td>

                        {/* LIÊN KẾT */}
                        <td className="py-3.5 px-4 text-center">
                          {item.linkUrl ? (
                            <a
                              href={item.linkUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0284C7] dark:text-sky-400 hover:text-[#0369A1] hover:underline transition"
                              title={item.linkUrl}
                            >
                              <Link2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Mở link</span>
                            </a>
                          ) : canSubmit ? (
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0284C7] dark:text-sky-400 hover:underline cursor-pointer"
                            >
                              <Link2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Gắn link</span>
                            </button>
                          ) : (
                            <span className="text-xs font-medium text-slate-400 dark:text-slate-500">
                              Chưa gắn link
                            </span>
                          )}
                        </td>

                        {/* CẦN DUYỆT TRƯỚC */}
                        <td className="py-3.5 px-4 text-center">
                          <div className="inline-flex flex-col items-center">
                            <span className="text-xs font-extrabold text-[#061651] dark:text-white tabular-nums">
                              {deadlineParts.time}
                            </span>
                            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                              {deadlineParts.date}
                            </span>
                            {!isApproved && deadlineParts.isOverdue && (
                              <span className="mt-0.5 px-1.5 py-0.2 rounded text-[10px] font-black bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300">
                                Quá hạn
                              </span>
                            )}
                          </div>
                        </td>

                        {/* BCN DUYỆT */}
                        <td className="py-3.5 px-4 text-center">
                          {canApprove ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleApproval(item)}
                              className="inline-flex flex-col items-center gap-1 group cursor-pointer disabled:opacity-60 transition active:scale-95"
                              title={
                                isApproved
                                  ? `Đã duyệt bởi ${item.approvedByName || 'BCN'} (${item.approvedAt || ''}). Bấm để chuyển về Chờ duyệt.`
                                  : 'Bấm để Ban Chủ nhiệm phê duyệt ấn phẩm này ngay'
                              }
                            >
                              {isApproved ? (
                                <span className="w-6 h-6 rounded-md bg-emerald-600 group-hover:bg-emerald-700 text-white flex items-center justify-center shadow-2xs transition">
                                  <Check className="w-4 h-4 stroke-[2.8]" />
                                </span>
                              ) : (
                                <span className="w-6 h-6 rounded-md bg-white dark:bg-slate-800 border-2 border-rose-400 group-hover:border-[#0284C7] group-hover:bg-sky-50 flex items-center justify-center shadow-2xs transition" />
                              )}
                              <span
                                className={`text-[11px] font-bold ${
                                  isApproved
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400 group-hover:text-[#0284C7]'
                                }`}
                              >
                                {isBusy ? 'Đang lưu...' : isApproved ? 'Đã duyệt' : 'Chờ duyệt'}
                              </span>
                            </button>
                          ) : (
                            <div
                              className="inline-flex flex-col items-center gap-1 select-none"
                              title="Chỉ Ban Chủ nhiệm mới có quyền phê duyệt để đảm bảo công bằng"
                            >
                              {isApproved ? (
                                <span className="w-6 h-6 rounded-md bg-emerald-600 text-white flex items-center justify-center shadow-2xs">
                                  <Check className="w-4 h-4 stroke-[2.8]" />
                                </span>
                              ) : (
                                <span className="w-6 h-6 rounded-md bg-white/80 dark:bg-slate-800 border-2 border-rose-300 dark:border-rose-700 flex items-center justify-center" />
                              )}
                              <span
                                className={`text-[11px] font-bold ${
                                  isApproved
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {isApproved ? 'Đã duyệt' : 'Chờ duyệt'}
                              </span>
                              {isApproved && item.approvedByName && (
                                <span className="text-[10px] text-emerald-700/80 dark:text-emerald-300/80 font-medium max-w-[120px] truncate">
                                  {item.approvedByName}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* THAO TÁC */}
                        <td className="py-3.5 px-4 text-center">
                          {canSubmit ? (
                            <div className="inline-flex items-center justify-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => openEditModal(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-900/50 text-amber-700 dark:text-amber-300 border border-amber-200/90 dark:border-amber-800 text-xs font-bold transition active:scale-95 cursor-pointer disabled:opacity-50"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Sửa</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmState({ mode: 'delete', item })}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 border border-rose-200/90 dark:border-rose-800 text-xs font-bold transition active:scale-95 cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Xóa</span>
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center justify-center">
                              {isApproved ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/80 dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800 text-[11px] font-bold">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>{item.approvedAt || 'Đã duyệt'}</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleToggleApproval(item)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs transition active:scale-95 cursor-pointer disabled:opacity-50"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Duyệt bài</span>
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* MOBILE CARD LIST (< md) */}
            <div className="md:hidden space-y-3">
              {filteredPlans.map((item, idx) => {
                const typeMeta = getTypeVisualMeta(item.type)
                const TypeIcon = typeMeta.icon
                const deadlineParts = formatMediaDeadlineParts(item.deadlineAt)
                const isApproved = item.status === 'approved'
                const isBusy = busyPlanId === item.id
                const sttText = String(idx + 1).padStart(2, '0')

                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border p-3.5 space-y-3 transition-colors ${
                      isApproved
                        ? 'bg-emerald-50/70 border-emerald-200/80 dark:bg-emerald-950/25 dark:border-emerald-800/70'
                        : 'bg-rose-50/55 border-rose-200/80 dark:bg-rose-950/20 dark:border-rose-800/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${typeMeta.boxClass}`}
                        >
                          <TypeIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[11px] font-black text-slate-500 dark:text-slate-400">
                              #{sttText}
                            </span>
                            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                              {item.type}
                            </span>
                          </div>
                          <p className="text-sm font-black text-[#061651] dark:text-white leading-snug break-words mt-0.5">
                            {item.title}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Gửi bởi {item.submittedByName}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 border ${
                          isApproved
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-900/60 dark:text-emerald-200 dark:border-emerald-700'
                            : 'bg-white text-rose-600 border-rose-300 dark:bg-slate-800 dark:text-rose-300 dark:border-rose-700'
                        }`}
                      >
                        {isApproved ? (
                          <Check className="w-3 h-3 stroke-[2.5]" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        <span>{isApproved ? 'Đã duyệt' : 'Chờ duyệt'}</span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-black/5 dark:border-white/5 text-xs">
                      <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-semibold">
                        <Calendar className="w-3.5 h-3.5 text-[#0284C7]" />
                        <span>
                          Hạn: <strong>{deadlineParts.time}</strong> {deadlineParts.date}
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
                        <span className="text-slate-400">Chưa gắn link</span>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      {canSubmit && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditModal(item)}
                            className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 text-xs font-bold cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Sửa</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmState({ mode: 'delete', item })}
                            className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Xóa</span>
                          </button>
                        </>
                      )}

                      {canApprove && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleApproval(item)}
                          className={`w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold shadow-xs transition cursor-pointer ${
                            isApproved
                              ? 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700'
                              : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          }`}
                        >
                          <Check className="w-4 h-4" />
                          <span>
                            {isBusy
                              ? 'Đang lưu...'
                              : isApproved
                              ? 'Hoàn về Chờ duyệt'
                              : 'Ban Chủ nhiệm Duyệt bài'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </>
        )}

        {/* Table Footer Count */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
          <span>
            Hiển thị {filteredPlans.length} / {mediaPlans.length} ấn phẩm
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

              {editingItem?.status === 'approved' && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Ấn phẩm này đã được duyệt. Nếu bạn chỉnh sửa nội dung hoặc liên kết, hệ thống sẽ tự chuyển lại trạng thái <strong>Chờ duyệt</strong> để Ban Chủ nhiệm kiểm tra lại.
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
                    : editingItem
                    ? 'Lưu thay đổi'
                    : 'Thêm ấn phẩm'}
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
                    Ấn phẩm <strong>&ldquo;{confirmState.item.title}&rdquo;</strong> đang ở trạng thái Đã duyệt. Bạn muốn hoàn lại trạng thái Chờ duyệt để Core Truyền thông chỉnh sửa/kiểm tra lại?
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
