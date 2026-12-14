'use client'

import React, { useState, useEffect, useRef } from 'react'
import {
  LayoutGrid,
  Users,
  QrCode,
  Clock,
  BookOpen,
  Trophy,
  Settings,
  KeyRound,
  Award,
  Calendar,
  ClipboardCheck,
  Coins,
  Megaphone,
  X,
} from 'lucide-react'
import { useAuth } from '@/lib/auth/AuthContext'
import {
  canUserManageAccounts,
  canUserViewFinance,
  canUserViewMediaPlans,
  isUserCoreTeam,
  isUserCoreTruyenThong,
} from '@/lib/auth/permissions'
import { getUnreadMediaNotificationsForUser } from '@/lib/mediaPlanData'
import { useClub } from '@/lib/context/ClubContext'
import { useLanguage } from '@/lib/context/LanguageContext'

export type ActiveNavTab =
  | 'dashboard'
  | 'members'
  | 'core-survey'
  | 'media-plans'
  | 'schedule'
  | 'checkin'
  | 'history'
  | 'rules'
  | 'stats'
  | 'finance'
  | 'accounts'
  | 'settings'

export interface SidebarProps {
  activeTab: ActiveNavTab
  onSelectTab: (tab: ActiveNavTab) => void
  pendingCount?: number
  hasActiveEvent?: boolean
  isOpen?: boolean
  onToggle?: () => void
}

// 7 themes: Default is Vibrant Royal Blue (#1351D8) matching user's Image 2
export const SIDEBAR_THEMES = [
  {
    id: 'blue',
    name: 'Xanh Royal (Mặc định)',
    circleBg: '#1351D8',
    headerBg: '#1351D8',
    activeText: '#1351D8',
    headerText: 'text-blue-200/90',
  },
  {
    id: 'navy',
    name: 'Xanh Navy ĐHQG',
    circleBg: '#1E293B',
    headerBg: '#1E293B',
    activeText: '#1E293B',
    headerText: 'text-slate-300/90',
  },
  {
    id: 'purple',
    name: 'Tím Violet',
    circleBg: '#7C3AED',
    headerBg: '#7C3AED',
    activeText: '#7C3AED',
    headerText: 'text-purple-200/90',
  },
  {
    id: 'royal',
    name: 'Xanh Chàm Slate',
    circleBg: '#4F46E5',
    headerBg: '#4F46E5',
    activeText: '#4F46E5',
    headerText: 'text-indigo-200/90',
  },
  {
    id: 'red',
    name: 'Đỏ Nhiệt Huyết',
    circleBg: '#DC2626',
    headerBg: '#DC2626',
    activeText: '#DC2626',
    headerText: 'text-red-200/90',
  },
  {
    id: 'cyan',
    name: 'Xanh Ngọc Aqua',
    circleBg: '#0891B2',
    headerBg: '#0891B2',
    activeText: '#0891B2',
    headerText: 'text-cyan-100/90',
  },
  {
    id: 'white',
    name: 'Trắng Tinh Khôi',
    circleBg: '#FFFFFF',
    circleBorder: 'border border-slate-300',
    headerBg: '#FFFFFF',
    activeText: '#1351D8',
    headerText: 'text-slate-500',
    isLight: true,
  },
]

export function Sidebar({
  activeTab,
  onSelectTab,
  pendingCount = 0,
  hasActiveEvent = true,
  isOpen = false,
  onToggle,
}: SidebarProps) {
  const { currentUser, isBCN, isHR, canManageAccounts } = useAuth()
  const { members, proposals, disputes, mediaPlans, mediaNotifications } = useClub()
  const { t } = useLanguage()

  // Chỉ Ban Chủ nhiệm mới có quyền quản trị và xem Cấp tài khoản Ban
  const isAccountManager = isBCN || canManageAccounts || canUserManageAccounts(currentUser)

  // Chỉ thành viên Core Team (Ban Chủ nhiệm, Trưởng/Phó ban hoặc thành viên có cờ is_core) mới thấy tab Khảo sát Core Team
  // Thành viên thường (kể cả thành viên Ban Nhân sự) KHÔNG được thấy tab này!
  const isCoreUser = isUserCoreTeam(currentUser, members)

  // Chỉ Ban Chủ nhiệm và Core Ban Nhân sự mới có quyền xem Sổ cái & Quỹ CLB
  const canViewFinance = canUserViewFinance(currentUser, members)

  // Chỉ Ban Chủ nhiệm và Core Ban Truyền thông mới có quyền truy cập trang Duyệt kế hoạch TT
  const canViewMediaPlans = canUserViewMediaPlans(currentUser, members)
  const isCoreTT = isUserCoreTruyenThong(currentUser, members)

  const mediaBadgeCount = isBCN
    ? mediaPlans?.filter((m) => m.status === 'pending').length || 0
    : isCoreTT
    ? getUnreadMediaNotificationsForUser(mediaNotifications || [], currentUser).length
    : 0
  const displayMediaBadge = mediaBadgeCount > 0 ? mediaBadgeCount : undefined

  // Theme state: defaults to Royal Blue (#1451D8)
  const [themeId, setThemeId] = useState<string>('blue')
  const menuRef = useRef<HTMLDivElement>(null)

  // Load saved theme if any
  useEffect(() => {
    const saved = localStorage.getItem('issac_sidebar_theme')
    if (saved && SIDEBAR_THEMES.some((t) => t.id === saved)) {
      setThemeId(saved)
    }
  }, [])

  const handleSelectTheme = (id: string) => {
    setThemeId(id)
    localStorage.setItem('issac_sidebar_theme', id)
  }

  const currentTheme =
    SIDEBAR_THEMES.find((t) => t.id === themeId) || SIDEBAR_THEMES[0]

  // Tính số lượng mục cần duyệt / xử lý theo thời gian thực (Real-time):
  // - Ban Chủ nhiệm: Số đề xuất chờ duyệt (pending_bcn) + Số khiếu nại chờ xử lý (pending_bcn hoặc pending_hr_review)
  // - Ban Nhân sự: Số khiếu nại chờ HR thẩm định (pending_hr_review)
  // - Thành viên: Số khiếu nại chưa giải quyết của chính mình
  const calculatedPendingCount = isBCN
    ? (proposals?.filter((p) => p.status === 'pending_bcn').length || 0) +
      (disputes?.filter((d) => d.status === 'pending_bcn' || d.status === 'pending_hr_review').length || 0)
    : isHR
    ? (disputes?.filter((d) => d.status === 'pending_hr_review').length || 0)
    : (disputes?.filter(
        (d) =>
          (d.status === 'pending_bcn' || d.status === 'pending_hr_review') &&
          d.memberCode === currentUser?.memberCode
      ).length || 0)

  const effectivePendingCount =
    typeof pendingCount === 'number' && pendingCount >= 0
      ? pendingCount
      : calculatedPendingCount

  // Chỉ hiển thị huy hiệu số màu đỏ khi có mục cần duyệt thực tế (> 0). Nếu 0 thì ẩn hoàn toàn (undefined)
  const displayPendingBadge = effectivePendingCount > 0 ? effectivePendingCount : undefined

  // Section 1: QUẢN TRỊ & ĐIỂM SỐ
  const section1Items: Array<{
    id: ActiveNavTab
    label: string
    icon: React.ElementType
    badge?: string | number
    badgeType?: 'live' | 'counter' | 'pill'
  }> = [
    {
      id: 'dashboard',
      label: t('nav.dashboard'),
      icon: LayoutGrid,
    },
    {
      id: 'members',
      label: t('nav.members'),
      icon: Users,
    },
    ...(isCoreUser
      ? [
          {
            id: 'core-survey' as ActiveNavTab,
            label: t('nav.core_survey', 'Khảo sát Core Team'),
            icon: Award,
          },
        ]
      : []),
    ...(canViewMediaPlans
      ? [
          {
            id: 'media-plans' as ActiveNavTab,
            label: t('nav.media_plans', 'Duyệt kế hoạch TT'),
            icon: Megaphone,
            badge: displayMediaBadge,
            badgeType: 'counter' as const,
          },
        ]
      : []),
    {
      id: 'schedule',
      label: t('nav.schedule', 'Lịch hoạt động'),
      icon: Calendar,
    },
    {
      id: 'checkin',
      label: t('nav.checkin'),
      icon: QrCode,
      badge: hasActiveEvent ? 'LIVE' : undefined,
      badgeType: 'live',
    },
    {
      id: 'history',
      label: t('nav.history'),
      icon: Clock,
      badge: displayPendingBadge,
      badgeType: 'counter',
    },
    {
      id: 'rules',
      label: t('nav.rules'),
      icon: BookOpen,
    },
  ]

  // Section 2: CÔNG CỤ & HỆ THỐNG
  // Chỉ hiển thị tab "Cấp tài khoản Ban" duy nhất cho tài khoản Ban Chủ nhiệm
  const section2Items: Array<{
    id: ActiveNavTab
    label: string
    icon: React.ElementType
    badge?: string | number
    badgeType?: 'live' | 'counter' | 'pill'
  }> = [
    {
      id: 'stats',
      label: t('nav.leaderboard'),
      icon: Trophy,
      badge: `TOP ${members.length}`,
      badgeType: 'pill',
    },
    ...(canViewFinance
      ? [
          {
            id: 'finance' as ActiveNavTab,
            label: 'Sổ quỹ & Tài chính',
            icon: Coins,
            badge: 'MỚI',
            badgeType: 'pill' as const,
          },
        ]
      : []),
    ...(isAccountManager
      ? [
          {
            id: 'accounts' as ActiveNavTab,
            label: t('nav.accounts'),
            icon: KeyRound,
            badge: 'BCN',
            badgeType: 'pill' as const,
          },
        ]
      : []),
    {
      id: 'settings',
      label: t('nav.settings'),
      icon: Settings,
    },
  ]

  // 9-Dots Grid Icon
  const NineDotsIcon = ({ className = 'w-5 h-5' }: { className?: string }) => (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor">
      <rect x="2.5" y="2.5" width="4.8" height="4.8" rx="1.5" />
      <rect x="9.6" y="2.5" width="4.8" height="4.8" rx="1.5" />
      <rect x="16.7" y="2.5" width="4.8" height="4.8" rx="1.5" />
      <rect x="2.5" y="9.6" width="4.8" height="4.8" rx="1.5" />
      <rect x="9.6" y="9.6" width="4.8" height="4.8" rx="1.5" />
      <rect x="16.7" y="9.6" width="4.8" height="4.8" rx="1.5" />
      <rect x="2.5" y="16.7" width="4.8" height="4.8" rx="1.5" />
      <rect x="9.6" y="16.7" width="4.8" height="4.8" rx="1.5" />
      <rect x="16.7" y="16.7" width="4.8" height="4.8" rx="1.5" />
    </svg>
  )

  // STATE 1: COLLAPSED
  // Desktop (<sm ẩn vì đã có nút menu tích hợp trong Header để giải phóng toàn bộ bề rộng mobile)
  if (!isOpen) {
    return (
      <div className="hidden sm:block fixed left-0 top-[74px] z-30 select-none">
        <button
          type="button"
          onClick={onToggle}
          className="w-10 h-10 rounded-r-xl rounded-l-none bg-[#EFF6FF] dark:bg-slate-800 border border-l-0 border-blue-200/90 dark:border-slate-700 hover:bg-[#DBEAFE] dark:hover:bg-slate-700 hover:border-blue-300 dark:hover:border-slate-600 shadow-md hover:shadow-lg flex items-center justify-center cursor-pointer transition-all active:scale-95 group text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400"
          title="Mở thanh điều hướng (Menu 9 chấm)"
        >
          <NineDotsIcon className="w-5 h-5 text-slate-600 dark:text-slate-300 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors" />
        </button>
      </div>
    )
  }

  // STATE 2: EXPANDED
  return (
    <>
      {/* Click-outside backdrop to dismiss */}
      <div
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-2xs sm:bg-transparent"
        onClick={onToggle}
        aria-hidden="true"
      />

      {/* Floating Menu Drawer */}
      <div
        ref={menuRef}
        className="fixed left-0 top-[calc(3.5rem+env(safe-area-inset-top))] sm:top-[74px] z-50 select-none animate-fadeIn max-h-[calc(100dvh-4rem-env(safe-area-inset-top))] sm:max-h-[calc(100dvh-80px)]"
      >
        <div className="relative">
          {/* Launcher button on desktop */}
          <button
            type="button"
            onClick={onToggle}
            className="hidden sm:flex absolute -right-12 top-2 w-10 h-10 rounded-xl bg-[#EFF6FF] dark:bg-slate-800 border border-blue-200/90 dark:border-slate-700 hover:bg-[#DBEAFE] dark:hover:bg-slate-700 hover:border-blue-300 dark:hover:border-slate-600 shadow-md hover:shadow-lg items-center justify-center cursor-pointer transition-all active:scale-95 z-50 group text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400"
            title="Thu gọn thanh điều hướng (Menu 9 chấm)"
          >
            <NineDotsIcon className="w-5 h-5 text-slate-600 dark:text-slate-300 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors" />
          </button>

          {/* Main Container */}
          <div
            className="w-[272px] max-w-[calc(100vw-24px)] sm:w-72 rounded-r-2xl shadow-2xl overflow-y-auto max-h-[calc(100dvh-4.5rem-env(safe-area-inset-top))] sm:max-h-[calc(100dvh-85px)] pb-[env(safe-area-inset-bottom)] border-r border-b border-black/15 transition-colors duration-200 flex flex-col justify-between"
            style={{ backgroundColor: currentTheme.headerBg }}
          >
            {/* Mobile drawer header close bar */}
            <div className="sm:hidden flex items-center justify-between px-3.5 pt-2.5 pb-1">
              <span className={`text-[11px] font-black uppercase tracking-wider ${currentTheme.headerText}`}>
                Điều hướng nhanh
              </span>
              <button
                type="button"
                onClick={onToggle}
                className={`w-9 h-9 rounded-lg flex items-center justify-center transition ${
                  currentTheme.isLight
                    ? 'text-slate-600 hover:bg-slate-100'
                    : 'text-white/90 hover:bg-white/15'
                }`}
                aria-label="Đóng thanh điều hướng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {/* Navigation Items */}
            <div className="p-2.5 sm:p-3 space-y-3">
              {/* SECTION 1: QUẢN TRỊ & ĐIỂM SỐ */}
              <div>
                <div className="px-2.5 pt-0.5 pb-1.5">
                  <span
                    className={`text-[11px] font-extrabold tracking-wider uppercase ${currentTheme.headerText}`}
                  >
                    {t('nav.management')}
                  </span>
                </div>

                <nav className="space-y-1">
                  {section1Items.map((item) => {
                    const Icon = item.icon
                    const isActive = activeTab === item.id

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectTab(item.id)
                          onToggle?.()
                        }}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 min-h-[44px] rounded-xl transition-all duration-150 cursor-pointer text-left ${
                          isActive
                            ? 'bg-white shadow-xs font-bold'
                            : currentTheme.isLight
                            ? 'text-slate-700 hover:bg-slate-100 font-medium'
                            : 'text-white/95 hover:text-white hover:bg-white/10 font-medium'
                        }`}
                        style={
                          isActive
                            ? { color: currentTheme.activeText }
                            : undefined
                        }
                      >
                        <div className="flex items-center gap-3 min-w-0 pr-2.5">
                          <Icon
                            className="w-4.5 h-4.5 shrink-0"
                            style={
                              isActive
                                ? { color: currentTheme.activeText }
                                : undefined
                            }
                          />
                          <span className="truncate text-[14px] font-semibold tracking-tight">
                            {item.label}
                          </span>
                        </div>

                        {/* Badges: Bo tròn tròn (rounded-full) với hiệu ứng nhấp nháy cho LIVE */}
                        {item.badge !== undefined && (
                          item.badgeType === 'live' ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#00897B] text-white text-[10px] font-black tracking-wider shadow-xs shrink-0 select-none">
                              <span className="relative flex h-1.5 w-1.5 shrink-0">
                                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-85" />
                                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-white" />
                              </span>
                              <span>LIVE</span>
                            </span>
                          ) : (
                            <span
                              className={`text-[10.5px] font-bold rounded-full shrink-0 ${
                                item.badgeType === 'counter'
                                  ? 'bg-[#EF4444] text-white w-5.5 h-5.5 flex items-center justify-center text-[11px] font-black shadow-xs'
                                  : isActive
                                  ? 'bg-blue-100 text-blue-800 px-2.5 py-0.5 font-bold'
                                  : 'bg-white/20 text-white px-2.5 py-0.5'
                              }`}
                            >
                              {item.badge}
                            </span>
                          )
                        )}
                      </button>
                    )
                  })}
                </nav>
              </div>

              {/* SECTION 2: CÔNG CỤ & HỆ THỐNG */}
              <div>
                <div className="px-2.5 pt-1 pb-1.5">
                  <span
                    className={`text-[11px] font-extrabold tracking-wider uppercase ${currentTheme.headerText}`}
                  >
                    {t('nav.overview')}
                  </span>
                </div>

                <nav className="space-y-1">
                  {section2Items.map((item) => {
                    const Icon = item.icon
                    const isActive = activeTab === item.id

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectTab(item.id)
                          onToggle?.()
                        }}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 min-h-[44px] rounded-xl transition-all duration-150 cursor-pointer text-left ${
                          isActive
                            ? 'bg-white shadow-xs font-bold'
                            : currentTheme.isLight
                            ? 'text-slate-700 hover:bg-slate-100 font-medium'
                            : 'text-white/95 hover:text-white hover:bg-white/10 font-medium'
                        }`}
                        style={
                          isActive
                            ? { color: currentTheme.activeText }
                            : undefined
                        }
                      >
                        <div className="flex items-center gap-3 min-w-0 pr-2.5">
                          <Icon
                            className="w-4.5 h-4.5 shrink-0"
                            style={
                              isActive
                                ? { color: currentTheme.activeText }
                                : undefined
                            }
                          />
                          <span className="truncate text-[14px] font-semibold tracking-tight">
                            {item.label}
                          </span>
                        </div>

                        {/* Badges: Bo tròn tròn (rounded-full) */}
                        {item.badge !== undefined && (
                          <span
                            className={`text-[10.5px] font-bold rounded-full shrink-0 ${
                              isActive
                                ? 'bg-blue-100 text-blue-800 px-2.5 py-0.5 font-bold'
                                : 'bg-white/20 text-white px-2.5 py-0.5'
                            }`}
                          >
                            {item.badge}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </nav>
              </div>
            </div>

            {/* BOTTOM THEME COLOR PALETTE */}
            <div className="bg-white dark:bg-slate-900 py-2 px-3 shrink-0 border-t border-slate-200/80 dark:border-slate-800 shadow-2xs">
              <div className="flex items-center justify-center flex-wrap gap-1 sm:gap-1.5">
                {SIDEBAR_THEMES.map((palette) => {
                  const isSelected = palette.id === themeId
                  return (
                    <button
                      key={palette.id}
                      type="button"
                      onClick={() => handleSelectTheme(palette.id)}
                      className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer shrink-0"
                      title={`Đổi màu: ${palette.name}`}
                      aria-label={`Chọn màu ${palette.name}`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full transition-all duration-150 block ${
                          palette.circleBorder || ''
                        } ${
                          isSelected
                            ? 'ring-2 ring-blue-500 ring-offset-2 ring-offset-white dark:ring-offset-slate-900 shadow-xs scale-110'
                            : 'opacity-90'
                        }`}
                        style={{ backgroundColor: palette.circleBg }}
                      />
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
