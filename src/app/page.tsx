'use client'

import React, { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Sidebar, type ActiveNavTab } from '@/components/layout/Sidebar'
import { Header } from '@/components/layout/Header'
import { DashboardView } from '@/components/views/DashboardView'
import { MembersView } from '@/components/views/MembersView'
import { HistoryView } from '@/components/views/HistoryView'
import { RulesView } from '@/components/views/RulesView'
import { StatsView } from '@/components/views/StatsView'
import { SettingsView } from '@/components/views/SettingsView'
import { CheckinView } from '@/components/views/CheckinView'
import { MemberProfileView } from '@/components/views/MemberProfileView'
import { AccountsView } from '@/components/views/AccountsView'
import FinanceView from '@/components/views/FinanceView'
import { SurveyView } from '@/components/views/SurveyView'
import { ScheduleView } from '@/components/views/ScheduleView'
import { MediaApprovalView } from '@/components/views/MediaApprovalView'
import { useClub } from '@/lib/context/ClubContext'
import { useAuth } from '@/lib/auth/AuthContext'
import {
  canUserManageAccounts,
  canUserViewFinance,
  canUserViewMediaPlans,
  isUserCoreTeam,
  isUserCoreTruyenThong,
} from '@/lib/auth/permissions'
import { getUnreadMediaNotificationsForUser, type MediaApprovalNotification } from '@/lib/mediaPlanData'
import { isEventLiveSession } from '@/lib/eventUtils'
import type { RosterMember } from '@/lib/clubData'
import { AlertCircle, CheckCircle2, RefreshCw, X } from 'lucide-react'

export default function AppHome() {
  const router = useRouter()
  const { currentUser, isAuthChecked, isBCN, isHR, cloudSyncError: authSyncError } = useAuth()
  const {
    proposals,
    disputes,
    activeEvent,
    members,
    mediaPlans,
    mediaNotifications,
    markMediaNotificationsRead,
    cloudSyncError,
    isCloudSyncing,
    refreshCloudSync,
  } = useClub()

  const isAccountManager = isBCN || canUserManageAccounts(currentUser)
  const isCoreUser = isUserCoreTeam(currentUser, members)
  const canAccessFinance = canUserViewFinance(currentUser, members)
  const canAccessMediaPlans = canUserViewMediaPlans(currentUser, members)
  const isCoreTT = isUserCoreTruyenThong(currentUser, members)
  const unreadMediaNotifications = isCoreTT
    ? getUnreadMediaNotificationsForUser(mediaNotifications, currentUser)
    : []
  const pendingMediaCount = isBCN
    ? mediaPlans.filter((m) => m.status === 'pending').length
    : 0

  const [activeTab, setActiveTab] = useState<ActiveNavTab>('dashboard')
  const [selectedMember, setSelectedMember] = useState<RosterMember | null>(null)
  const [globalSearch, setGlobalSearch] = useState<string>('')
  // Mặc định đóng trên màn hình điện thoại (< 1024px) để không che khuất nội dung
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false)
  const [floatingMediaToast, setFloatingMediaToast] = useState<MediaApprovalNotification | null>(null)
  const shownMediaToastIdsRef = React.useRef<Set<string>>(new Set())

  useEffect(() => {
    if (!isCoreTT || unreadMediaNotifications.length === 0 || activeTab === 'media-plans') {
      if (activeTab === 'media-plans' && floatingMediaToast) {
        setFloatingMediaToast(null)
      }
      return
    }
    const latestUnread = unreadMediaNotifications[0]
    if (latestUnread && !shownMediaToastIdsRef.current.has(latestUnread.id)) {
      shownMediaToastIdsRef.current.add(latestUnread.id)
      setFloatingMediaToast(latestUnread)
    }
  }, [isCoreTT, unreadMediaNotifications, activeTab, floatingMediaToast])

  // Auth Guard: Người chưa đăng nhập lập tức bị chuyển hướng về /login
  useEffect(() => {
    if (isAuthChecked && !currentUser) {
      router.replace('/login')
      const fallbackTimer = setTimeout(() => {
        if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
          window.location.replace('/login')
        }
      }, 600)
      return () => clearTimeout(fallbackTimer)
    }
  }, [isAuthChecked, currentUser, router])

  // Quyền hạn: Chỉ Ban Chủ nhiệm mới được vào tab accounts. Nếu là Ban Nhân sự / Tư vấn / Truyền thông -> tự động đưa về dashboard
  useEffect(() => {
    if (activeTab === 'accounts' && !isAccountManager) {
      setActiveTab('dashboard')
    }
  }, [activeTab, isAccountManager])

  // Quyền hạn: Chỉ Thành viên Core Team mới được vào tab core-survey. Nếu là thành viên thường -> tự động đưa về dashboard
  useEffect(() => {
    if (activeTab === 'core-survey' && !isCoreUser) {
      setActiveTab('dashboard')
    }
  }, [activeTab, isCoreUser])

  // Quyền hạn: Chỉ Ban Chủ nhiệm và Core Ban Nhân sự mới được xem tab finance
  useEffect(() => {
    if (activeTab === 'finance' && !canAccessFinance) {
      setActiveTab('dashboard')
    }
  }, [activeTab, canAccessFinance])

  // Quyền hạn: Chỉ Ban Chủ nhiệm và Core Ban Truyền thông mới được truy cập trang Duyệt kế hoạch TT
  useEffect(() => {
    if (activeTab === 'media-plans' && !canAccessMediaPlans) {
      setActiveTab('dashboard')
    }
  }, [activeTab, canAccessMediaPlans])

  // Đọc tab từ URL param hoặc khởi tạo
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search)
      const tabParam = params.get('tab') as ActiveNavTab | null
      if (
        tabParam &&
        [
          'dashboard',
          'members',
          'core-survey',
          'media-plans',
          'schedule',
          'checkin',
          'history',
          'rules',
          'stats',
          'finance',
          'accounts',
          'settings',
        ].includes(tabParam)
      ) {
        if (tabParam === 'accounts' && !isAccountManager) {
          setActiveTab('dashboard')
        } else if (tabParam === 'core-survey' && !isCoreUser) {
          setActiveTab('dashboard')
        } else if (tabParam === 'finance' && !canAccessFinance) {
          setActiveTab('dashboard')
        } else if (tabParam === 'media-plans' && !canAccessMediaPlans) {
          setActiveTab('dashboard')
        } else {
          setActiveTab(tabParam)
        }
      }
    }
  }, [isAccountManager, isCoreUser, canAccessFinance, canAccessMediaPlans])


  if (!isAuthChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAFBFC] dark:bg-[#0B1120]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 border-3 border-[#1351D8] border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400">Đang xác thực phiên đăng nhập CLB iSSAC...</p>
        </div>
      </div>
    )
  }

  if (!currentUser) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAFBFC] dark:bg-[#0B1120]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 border-3 border-[#1351D8] border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400">Đang chuyển hướng tới trang đăng nhập...</p>
        </div>
      </div>
    )
  }

  // Tính tổng số lượng mục cần duyệt / khiếu nại chờ xử lý thời gian thực (Real-time):
  // - Ban Chủ nhiệm: Số đề xuất chờ duyệt (pending_bcn) + Số khiếu nại chờ xử lý (pending_bcn hoặc pending_hr_review)
  // - Ban Nhân sự: Số khiếu nại chờ HR thẩm định (pending_hr_review)
  // - Thành viên: Số khiếu nại chưa giải quyết của chính mình
  const pendingCount = isBCN
    ? (proposals?.filter((p) => p.status === 'pending_bcn').length || 0) +
      (disputes?.filter((d) => d.status === 'pending_bcn' || d.status === 'pending_hr_review').length || 0)
    : isHR
    ? (disputes?.filter((d) => d.status === 'pending_hr_review').length || 0)
    : (disputes?.filter(
        (d) =>
          (d.status === 'pending_bcn' || d.status === 'pending_hr_review') &&
          d.memberCode === currentUser?.memberCode
      ).length || 0)

  const handleSelectTab = (tab: ActiveNavTab) => {
    setSelectedMember(null) // Reset member profile view when switching tabs
    setActiveTab(tab)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.searchParams.set('tab', tab)
      window.history.replaceState({}, '', url.toString())
      if (window.innerWidth < 1024) {
        setIsSidebarOpen(false)
      }
    }
  }

  const handleSelectMember = (member: RosterMember) => {
    setSelectedMember(member)
  }

  const handleBackFromMember = () => {
    setSelectedMember(null)
  }

  return (
    <div className="h-dvh flex flex-col bg-[#E7ECF1] dark:bg-[#0B1120] overflow-hidden transition-colors duration-200">
      {/* Top Header - Full Width spanning the top 100% */}
      <Header
        searchTerm={globalSearch}
        onSearchChange={setGlobalSearch}
        pendingCount={pendingCount}
        mediaNotifications={isCoreTT ? unreadMediaNotifications : undefined}
        pendingMediaCount={pendingMediaCount}
        onOpenSidebar={() => setIsSidebarOpen((prev) => !prev)}
        onHomeClick={() => handleSelectTab('dashboard')}
        onOpenMediaPlans={canAccessMediaPlans ? () => handleSelectTab('media-plans') : undefined}
        onMarkMediaNotificationsRead={
          canAccessMediaPlans ? (ids) => { void markMediaNotificationsRead(ids) } : undefined
        }
        onNotificationClick={() => {
          if (isBCN || isHR) {
            handleSelectTab('history')
          }
        }}
      />

      <div className="flex-1 min-h-0 overflow-y-auto relative">
        {/* Left Floating Menu & 9-Dots Button */}
        <Sidebar
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          pendingCount={pendingCount}
          hasActiveEvent={Boolean(isEventLiveSession(activeEvent))}
          isOpen={isSidebarOpen}
          onToggle={() => setIsSidebarOpen(!isSidebarOpen)}
        />

        {/* Main Content Area - Cân tâm hai bên trên mọi màn hình */}
        <main className="flex-1 py-4 sm:py-8 px-3 sm:px-6 md:px-10 lg:px-16 xl:px-20 pb-[max(1.25rem,env(safe-area-inset-bottom))] w-full min-w-0 overflow-x-hidden">
          {(cloudSyncError || authSyncError) && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/70 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200 shadow-2xs">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span className="font-semibold break-words">
                  {cloudSyncError || authSyncError}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void refreshCloudSync()}
                disabled={isCloudSyncing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[40px] rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-bold transition-colors cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCloudSyncing ? 'animate-spin' : ''}`} />
                <span>{isCloudSyncing ? 'Đang đồng bộ...' : 'Thử đồng bộ lại'}</span>
              </button>
            </div>
          )}
          {selectedMember ? (
            <MemberProfileView member={selectedMember} onBack={handleBackFromMember} />
          ) : activeTab === 'dashboard' ? (
            <DashboardView
              onViewAllMembers={() => setActiveTab('members')}
              onNavigateToCheckin={() => setActiveTab('checkin')}
              onNavigateToLeaderboard={() => setActiveTab('stats')}
            />
          ) : activeTab === 'members' ? (
            <MembersView onSelectMember={handleSelectMember} searchQuery={globalSearch} />
          ) : activeTab === 'core-survey' ? (
            isCoreUser ? (
              <SurveyView />
            ) : (
              <DashboardView
                onViewAllMembers={() => setActiveTab('members')}
                onNavigateToCheckin={() => setActiveTab('checkin')}
                onNavigateToLeaderboard={() => setActiveTab('stats')}
              />
            )
          ) : activeTab === 'media-plans' && canAccessMediaPlans ? (
            <MediaApprovalView />
          ) : activeTab === 'schedule' ? (
            <ScheduleView />
          ) : activeTab === 'checkin' ? (
            <CheckinView />
          ) : activeTab === 'history' ? (
            <HistoryView />
          ) : activeTab === 'rules' ? (
            <RulesView />
          ) : activeTab === 'stats' ? (
            <StatsView onSelectMember={handleSelectMember} />
          ) : activeTab === 'finance' && canAccessFinance ? (
            <FinanceView />
          ) : activeTab === 'accounts' && isAccountManager ? (
            <AccountsView />
          ) : (
            <SettingsView />
          )}
        </main>

        {/* Thông báo nổi real-time khi BCN vừa phê duyệt hoặc góp ý chỉnh sửa ấn phẩm cho Core Truyền thông */}
        {floatingMediaToast && isCoreTT && activeTab !== 'media-plans' && (
          <div
            className={`fixed bottom-4 right-4 left-4 sm:left-auto sm:w-[390px] z-50 rounded-2xl bg-white dark:bg-slate-900 border shadow-2xl p-4 animate-fadeIn ${
              floatingMediaToast.notificationType === 'needs_revision'
                ? 'border-amber-300 dark:border-amber-700'
                : 'border-emerald-300 dark:border-emerald-700'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-xl text-white flex items-center justify-center shrink-0 ${
                  floatingMediaToast.notificationType === 'needs_revision'
                    ? 'bg-amber-600'
                    : 'bg-emerald-600'
                }`}
              >
                {floatingMediaToast.notificationType === 'needs_revision' ? (
                  <AlertCircle className="w-5 h-5" />
                ) : (
                  <CheckCircle2 className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <p
                    className={`text-xs font-black uppercase tracking-wide ${
                      floatingMediaToast.notificationType === 'needs_revision'
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {floatingMediaToast.notificationType === 'needs_revision'
                      ? 'BCN góp ý cần chỉnh sửa!'
                      : 'BCN đã phê duyệt ấn phẩm!'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setFloatingMediaToast(null)}
                    className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    aria-label="Đóng thông báo"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs sm:text-sm font-bold text-[#061651] dark:text-white leading-snug">
                  &ldquo;{floatingMediaToast.mediaTitle}&rdquo;
                </p>
                {floatingMediaToast.notificationType === 'needs_revision' &&
                  floatingMediaToast.feedback && (
                    <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-200 break-words">
                      Feedback: {floatingMediaToast.feedback}
                    </p>
                  )}
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {floatingMediaToast.mediaType} • {floatingMediaToast.approvedBy} ({floatingMediaToast.approvedAt})
                </p>
                <div className="flex items-center gap-2 pt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setFloatingMediaToast(null)
                      handleSelectTab('media-plans')
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-xs font-bold transition cursor-pointer"
                  >
                    Xem trang Duyệt TT
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const id = floatingMediaToast.id
                      setFloatingMediaToast(null)
                      void markMediaNotificationsRead([id])
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                  >
                    Đã xem
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
