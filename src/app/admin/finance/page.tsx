'use client'

import React, { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Header } from '@/components/layout/Header'
import { Sidebar, type ActiveNavTab } from '@/components/layout/Sidebar'
import FinanceView from '@/components/views/FinanceView'
import { useAuth } from '@/lib/auth/AuthContext'
import { canUserViewFinance } from '@/lib/auth/permissions'
import { useClub } from '@/lib/context/ClubContext'
import { Lock } from 'lucide-react'
import { isEventLiveSession } from '@/lib/eventUtils'

export default function AdminFinancePage() {
  const router = useRouter()
  const { currentUser, isAuthChecked } = useAuth()
  const { members, proposals, disputes, activeEvent } = useClub()

  const canAccessFinance = canUserViewFinance(currentUser, members)

  const [activeTab, setActiveTab] = useState<ActiveNavTab>('finance')
  const [globalSearch, setGlobalSearch] = useState<string>('')
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false)

  useEffect(() => {
    if (isAuthChecked && !currentUser) {
      router.replace('/login')
    }
  }, [isAuthChecked, currentUser, router])

  if (!isAuthChecked || !currentUser) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#E8EDF3] dark:bg-[#0B1120]">
        <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  const pendingProposalsCount = (proposals || []).filter((p) => p.status === 'pending_bcn').length
  const pendingDisputesCount = (disputes || []).filter(
    (d) => d.status === 'pending_bcn' || d.status === 'pending_hr_review'
  ).length

  const handleSelectTab = (tab: ActiveNavTab) => {
    if (tab === 'finance' && canAccessFinance) {
      setActiveTab('finance')
    } else {
      router.push(`/?tab=${tab}`)
    }
  }

  return (
    <div className="h-dvh flex flex-col bg-[#E8EDF3] dark:bg-[#0B1120] text-slate-800 dark:text-slate-100 font-sans antialiased overflow-hidden transition-colors duration-200">
      <Header
        searchTerm={globalSearch}
        onSearchChange={setGlobalSearch}
        pendingCount={pendingProposalsCount + pendingDisputesCount}
        onOpenSidebar={() => setIsSidebarOpen((prev) => !prev)}
        onHomeClick={() => router.push('/')}
        onNotificationClick={() => router.push('/?tab=history')}
      />

      <div className="flex-1 min-h-0 overflow-y-auto relative">
        {/* Sidebar Navigation */}
        <Sidebar
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          pendingCount={pendingProposalsCount + pendingDisputesCount}
          hasActiveEvent={Boolean(isEventLiveSession(activeEvent))}
          isOpen={isSidebarOpen}
          onToggle={() => setIsSidebarOpen(!isSidebarOpen)}
        />

        {/* Main Content Area */}
        <main className="flex-1 py-4 sm:py-8 px-3 sm:px-6 md:px-10 lg:px-16 xl:px-20 pb-[max(1.25rem,env(safe-area-inset-bottom))] w-full min-w-0 overflow-x-hidden">
          {canAccessFinance ? (
            <FinanceView />
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-700 p-6 sm:p-12 text-center max-w-lg mx-auto my-8 sm:my-12 shadow-sm space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border border-amber-200/90 dark:border-amber-800 flex items-center justify-center mx-auto shadow-2xs">
                <Lock className="w-8 h-8 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="space-y-2">
                <h2 className="text-lg sm:text-xl font-black text-[#061651] dark:text-white">
                  Không có quyền truy cập Sổ cái &amp; Quỹ
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                  Chức năng Sổ quỹ &amp; Kiểm toán giao dịch chỉ dành cho Ban Chủ nhiệm và Core Ban Nhân sự. Các ban khác chỉ thực hiện đóng quỹ qua cổng VietQR của chiến dịch.
                </p>
              </div>
              <button
                type="button"
                onClick={() => router.replace('/')}
                className="px-5 py-2.5 min-h-[44px] bg-[#0284C7] hover:bg-[#0369A1] text-white rounded-xl text-xs font-bold cursor-pointer transition-colors"
              >
                Về Trang chủ
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
