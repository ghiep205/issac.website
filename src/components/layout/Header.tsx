'use client'

import React, { useState, useRef, useEffect } from 'react'
import { useAuth } from '@/lib/auth/AuthContext'
import { useLanguage } from '@/lib/context/LanguageContext'
import { ThemeSwitch } from './ThemeSwitch'
import {
  Search,
  Bell,
  Home,
  ChevronDown,
  User,
  Smartphone,
  ExternalLink,
  Crown,
  Lock,
  LogOut,
  X,
  LayoutGrid,
  CheckCircle2,
  Check,
  Megaphone,
  AlertCircle,
  ExternalLink as ExternalIcon,
} from 'lucide-react'
import type { MediaApprovalNotification } from '@/lib/mediaPlanData'

interface HeaderProps {
  searchTerm: string
  onSearchChange: (val: string) => void
  pendingCount?: number
  mediaNotifications?: MediaApprovalNotification[]
  pendingMediaCount?: number
  onNotificationClick?: () => void
  onOpenMediaPlans?: () => void
  onMarkMediaNotificationsRead?: (ids?: string[]) => void
  onHomeClick?: () => void
  onOpenSidebar?: () => void
}

export function Header({
  searchTerm,
  onSearchChange,
  pendingCount = 0,
  mediaNotifications,
  pendingMediaCount = 0,
  onNotificationClick,
  onOpenMediaPlans,
  onMarkMediaNotificationsRead,
  onHomeClick,
  onOpenSidebar,
}: HeaderProps) {
  const { currentUser, isBCN, isHR, logout } = useAuth()
  const { language, setLanguage, t } = useLanguage()
  const [roleDropdownOpen, setRoleDropdownOpen] = useState(false)
  const [notifDropdownOpen, setNotifDropdownOpen] = useState(false)
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false)
  const roleDropdownRef = useRef<HTMLDivElement>(null)
  const notifDropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (roleDropdownRef.current && !roleDropdownRef.current.contains(event.target as Node)) {
        setRoleDropdownOpen(false)
      }
      if (notifDropdownRef.current && !notifDropdownRef.current.contains(event.target as Node)) {
        setNotifDropdownOpen(false)
      }
    }
    if (roleDropdownOpen || notifDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [roleDropdownOpen, notifDropdownOpen])

  const unreadMediaList = Array.isArray(mediaNotifications) ? mediaNotifications : []
  const totalNotifCount = pendingCount + unreadMediaList.length + pendingMediaCount
  const badgeDisplay = totalNotifCount > 0 ? totalNotifCount : 0
  const hasMediaNotifUI = Boolean(onOpenMediaPlans && (unreadMediaList.length > 0 || pendingMediaCount > 0 || (!isBCN && !isHR)))

  // Tên rút gọn cho màn hình điện thoại (VD: "GIANG LÊ HIỆP" -> "HIỆP")
  const shortName = currentUser?.name
    ? currentUser.name.trim().split(' ').slice(-1)[0]
    : ''

  return (
    <header className="w-full shrink-0 min-h-14 pt-[env(safe-area-inset-top)] sm:h-15 bg-white dark:bg-[#1E293B] border-b border-slate-200/90 dark:border-slate-800 px-3 sm:px-6 md:px-10 lg:px-16 xl:px-20 flex items-center justify-between sticky top-0 z-40 select-none shadow-2xs transition-colors duration-200">
      {/* Khi mở ô tìm kiếm trên mobile: Hiển thị thanh search toàn phần */}
      {isMobileSearchOpen ? (
        <div className="flex items-center gap-2 w-full py-2 animate-fadeIn sm:hidden">
          <div className="relative flex-1">
            <input
              type="text"
              autoFocus
              value={searchTerm}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Tìm kiếm thành viên, sự kiện..."
              className="w-full h-10 rounded-full bg-slate-50 dark:bg-slate-900 border border-blue-500 focus:bg-white dark:focus:bg-slate-900 pl-9 pr-10 text-base text-slate-800 dark:text-slate-100 placeholder:text-slate-400 outline-none shadow-xs"
            />
            <Search className="w-4 h-4 text-blue-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            {searchTerm && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute right-1 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 w-8 h-8 flex items-center justify-center rounded-full"
                aria-label="Xóa từ khóa tìm kiếm"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setIsMobileSearchOpen(false)}
            className="text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-blue-600 px-3 min-h-[40px] rounded-lg active:bg-slate-100 dark:active:bg-slate-800 transition shrink-0"
          >
            Đóng
          </button>
        </div>
      ) : (
        <>
          {/* LEFT: Mobile Sidebar Trigger + Logo + Pill Search Bar */}
          <div className="flex items-center gap-1.5 sm:gap-6 min-w-0">
            {onOpenSidebar && (
              <button
                type="button"
                onClick={onOpenSidebar}
                className="sm:hidden w-10 h-10 -ml-1.5 rounded-xl bg-[#EFF6FF] dark:bg-slate-800 border border-blue-200/80 dark:border-slate-700 text-[#061651] dark:text-slate-200 hover:bg-[#DBEAFE] dark:hover:bg-slate-700 flex items-center justify-center shrink-0 transition active:scale-95 cursor-pointer"
                title="Mở menu điều hướng"
                aria-label="Mở menu điều hướng"
              >
                <LayoutGrid className="w-4.5 h-4.5 text-[#1351D8] dark:text-sky-400" />
              </button>
            )}
            {/* Logo CLB: Badge icon trên mobile, Full logo trên tablet/desktop */}
            <button
              type="button"
              onClick={onHomeClick}
              className="flex items-center gap-1.5 hover:opacity-90 transition focus:outline-none shrink-0 cursor-pointer"
              title="Câu Lạc Bộ Đại Sứ Sinh Viên (VNU-IS Ambassadors Club)"
            >
              {/* Mobile: Huy hiệu badge tròn + chữ iSSAC tinh gọn */}
              <div className="flex items-center gap-1.5 sm:hidden">
                <img
                  src="/logo-badge.png"
                  alt="iSSAC Logo"
                  className="h-8 w-8 object-contain"
                />
                <span className="font-black text-sm text-[#0B1E48] dark:text-white tracking-tight">
                  iSSAC
                </span>
              </div>

              {/* Tablet & Desktop: Logo đầy đủ */}
              <img
                src="/club-ambassadors-logo.png"
                alt="CÂU LẠC BỘ ĐẠI SỨ SINH VIÊN - BRIDGE TO SUCCESS - VNU-IS AMBASSADORS CLUB"
                className="hidden sm:block h-8 sm:h-9 w-auto object-contain dark:brightness-110"
              />
            </button>

            {/* Desktop Pill Search Bar (Ẩn trên mobile để dành cho nút search icon) */}
            <div className="hidden sm:block relative w-44 sm:w-56 md:w-72 lg:w-80">
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={t('header.search_placeholder')}
                className="w-full h-8 sm:h-9 rounded-full bg-white dark:bg-slate-800/90 border border-slate-200/90 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-900/40 pl-4 pr-9 text-xs sm:text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none transition shadow-2xs"
              />
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>

          {/* RIGHT: Search icon (mobile) + Flags + Theme Switch + Home + News + User Profile */}
          <div className="flex items-center gap-1 sm:gap-4 md:gap-5 shrink-0">
            {/* Mobile Search Trigger Button */}
            <button
              type="button"
              onClick={() => setIsMobileSearchOpen(true)}
              className="sm:hidden w-9 h-9 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-full transition cursor-pointer"
              title="Tìm kiếm"
              aria-label="Tìm kiếm"
            >
              <Search className="w-4 h-4" />
            </button>

            {/* Language Flags & Theme Switch trên Mobile */}
            <div className="sm:hidden flex items-center gap-1">
              <button
                type="button"
                onClick={() => setLanguage(language === 'vi' ? 'en' : 'vi')}
                className="w-9 h-9 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer flex items-center justify-center"
                title={`Đang chọn: ${language === 'vi' ? 'Tiếng Việt' : 'English'}. Bấm để chuyển đổi.`}
                aria-label="Đổi ngôn ngữ"
              >
                <img
                  src={language === 'vi' ? '/flag-vn.svg' : '/flag-uk.svg'}
                  alt={language === 'vi' ? 'Vietnam Flag' : 'UK Flag'}
                  className="w-5 h-3.5 object-cover rounded-[2px] border border-slate-200 dark:border-slate-700 shadow-2xs block"
                />
              </button>
              <div className="px-0.5 flex items-center justify-center">
                <ThemeSwitch size="sm" />
              </div>
            </div>

            {/* Desktop: Cụm Cờ Ngôn Ngữ + Theme Switch Cân Giữa + Vạch Phân Cách */}
            <div className="hidden sm:flex items-center">
              {/* Cả 2 cờ Việt Nam và UK */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLanguage('vi')}
                  className={`p-1 rounded-md border transition-all duration-150 cursor-pointer flex items-center justify-center ${
                    language === 'vi'
                      ? 'bg-white dark:bg-slate-800 border-slate-200/90 dark:border-slate-700/80 shadow-xs'
                      : 'border-transparent opacity-50 hover:opacity-100 hover:bg-slate-100/60 dark:hover:bg-slate-800/50'
                  }`}
                  title="Tiếng Việt (Vietnamese)"
                >
                  <img
                    src="/flag-vn.svg"
                    alt="Vietnam Flag"
                    className="w-6 h-4 object-cover rounded-[2px] block"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => setLanguage('en')}
                  className={`p-1 rounded-md border transition-all duration-150 cursor-pointer flex items-center justify-center ${
                    language === 'en'
                      ? 'bg-white dark:bg-slate-800 border-slate-200/90 dark:border-slate-700/80 shadow-xs'
                      : 'border-transparent opacity-50 hover:opacity-100 hover:bg-slate-100/60 dark:hover:bg-slate-800/50'
                  }`}
                  title="English (United Kingdom)"
                >
                  <img
                    src="/flag-uk.svg"
                    alt="UK Flag"
                    className="w-6 h-4 object-cover rounded-[2px] block"
                  />
                </button>
              </div>

              {/* Theme Switch (Sáng / Tối) - Cân giữa hoàn hảo giữa icon English và vạch phân cách | */}
              <div className="flex items-center sm:pl-[12px] sm:pr-[16px] md:pl-[16px] md:pr-[20px]">
                <ThemeSwitch />
              </div>

              {/* Divider line | */}
              <div className="h-4 w-px bg-slate-200 dark:bg-slate-700" />
            </div>

            {/* Home Navigation */}
            <button
              type="button"
              onClick={onHomeClick}
              className="hidden sm:flex items-center gap-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 transition cursor-pointer py-1 px-1 rounded-md"
              title="Về Trang chủ Dashboard"
            >
              <Home className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
              <span>{t('header.home')}</span>
            </button>

            {/* News & Notification */}
            <div ref={notifDropdownRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  if (hasMediaNotifUI) {
                    setRoleDropdownOpen(false)
                    setNotifDropdownOpen((prev) => !prev)
                  } else {
                    onNotificationClick?.()
                  }
                }}
                className="flex items-center gap-1.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 transition cursor-pointer w-9 h-9 sm:w-auto sm:h-auto justify-center sm:py-1 sm:px-1 rounded-full sm:rounded-md group relative"
                title="Xem thông báo tin tức & xét duyệt"
              >
                <div className="relative flex items-center justify-center">
                  <Bell className="w-4 h-4 text-slate-600 dark:text-slate-300 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition shrink-0" />
                  {badgeDisplay > 0 && (
                    <span className="absolute -top-2 -right-2 bg-[#E53E3E] text-white text-[9px] font-bold px-1 py-0.2 rounded-full shadow-xs leading-tight tracking-tight border border-white dark:border-slate-800 animate-pulse">
                      {badgeDisplay > 99 ? '99+' : badgeDisplay}
                    </span>
                  )}
                </div>
                <span className="hidden sm:inline ml-1.5">{t('header.news')}</span>
              </button>

              {notifDropdownOpen && hasMediaNotifUI && (
                <div className="absolute right-0 mt-2 w-[calc(100vw-24px)] max-w-[360px] sm:w-96 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 shadow-xl p-3 space-y-2.5 z-50 animate-fadeIn text-xs">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-700">
                    <span className="font-black text-[#061651] dark:text-white flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-[#0284C7]" />
                      <span>Thông báo &amp; Duyệt ấn phẩm TT</span>
                    </span>
                    {unreadMediaList.length > 0 && onMarkMediaNotificationsRead && (
                      <button
                        type="button"
                        onClick={() => onMarkMediaNotificationsRead()}
                        className="text-[11px] font-bold text-[#0284C7] dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        Đã đọc tất cả
                      </button>
                    )}
                  </div>

                  {isBCN && pendingCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setNotifDropdownOpen(false)
                        onNotificationClick?.()
                      }}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100/80 border border-amber-200/70 dark:border-amber-800 text-amber-900 dark:text-amber-200 font-bold transition cursor-pointer text-left"
                    >
                      <span>Đề xuất điểm / khiếu nại chờ duyệt</span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-600 text-white text-[11px] font-black">
                        {pendingCount}
                      </span>
                    </button>
                  )}

                  {isBCN && pendingMediaCount > 0 && onOpenMediaPlans && (
                    <button
                      type="button"
                      onClick={() => {
                        setNotifDropdownOpen(false)
                        onOpenMediaPlans()
                      }}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100/80 border border-sky-200/70 dark:border-sky-800 text-[#061651] dark:text-sky-200 font-bold transition cursor-pointer text-left"
                    >
                      <span className="flex items-center gap-2">
                        <Megaphone className="w-3.5 h-3.5 text-[#0284C7]" />
                        <span>Ấn phẩm Truyền thông chờ BCN duyệt</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#0284C7] text-white text-[11px] font-black">
                        {pendingMediaCount}
                      </span>
                    </button>
                  )}

                  {unreadMediaList.length > 0 ? (
                    <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                      {unreadMediaList.map((notif) => {
                        const isRevision = notif.notificationType === 'needs_revision'
                        return (
                          <div
                            key={notif.id}
                            className={`p-2.5 rounded-xl border space-y-1.5 ${
                              isRevision
                                ? 'bg-amber-50/85 dark:bg-amber-950/40 border-amber-200/90 dark:border-amber-800/70'
                                : 'bg-emerald-50/75 dark:bg-emerald-950/35 border-emerald-200/80 dark:border-emerald-800/70'
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              {isRevision ? (
                                <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                              ) : (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="font-bold text-[#061651] dark:text-white leading-snug">
                                  {isRevision
                                    ? `Cần chỉnh sửa: "${notif.mediaTitle}"`
                                    : `Ấn phẩm "${notif.mediaTitle}" đã được duyệt!`}
                                </p>
                                {isRevision && notif.feedback && (
                                  <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-200 mt-0.5 break-words">
                                    FB: {notif.feedback}
                                  </p>
                                )}
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                  {notif.mediaType} • {notif.approvedBy} • {notif.approvedAt}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center justify-end gap-2">
                              {notif.mediaLink && (
                                <a
                                  href={notif.mediaLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 text-[#0284C7] dark:text-sky-400 font-bold border border-sky-200/70 dark:border-sky-800"
                                >
                                  <ExternalIcon className="w-3 h-3" />
                                  <span>Link</span>
                                </a>
                              )}
                              {onMarkMediaNotificationsRead && (
                                <button
                                  type="button"
                                  onClick={() => onMarkMediaNotificationsRead([notif.id])}
                                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-white font-bold cursor-pointer ${
                                    isRevision
                                      ? 'bg-amber-600 hover:bg-amber-700'
                                      : 'bg-emerald-600 hover:bg-emerald-700'
                                  }`}
                                >
                                  <Check className="w-3 h-3" />
                                  <span>Đã xem</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : !isBCN || (pendingCount === 0 && pendingMediaCount === 0) ? (
                    <div className="py-4 text-center text-slate-400 dark:text-slate-500">
                      Không có thông báo mới chưa đọc.
                    </div>
                  ) : null}

                  {onOpenMediaPlans && (
                    <button
                      type="button"
                      onClick={() => {
                        setNotifDropdownOpen(false)
                        onOpenMediaPlans()
                      }}
                      className="w-full py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-900 dark:hover:bg-slate-700 text-[#061651] dark:text-white font-bold transition cursor-pointer"
                    >
                      Mở trang Duyệt kế hoạch TT
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* User Account Profile Pill */}
            <div ref={roleDropdownRef} className="relative">
              {!currentUser ? (
                <a
                  href="/login"
                  className="flex items-center gap-1.5 py-1.5 px-3 rounded-xl bg-[#0284C7] text-white hover:bg-[#0369a1] transition font-bold text-xs shadow-xs"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Đăng nhập</span>
                </a>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setRoleDropdownOpen(!roleDropdownOpen)}
                    className="flex items-center gap-2 py-1 px-1.5 sm:px-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/80 transition cursor-pointer select-none group focus:outline-none"
                    title="Tài khoản cá nhân"
                  >
                    {/* Circular Avatar */}
                    <div className="w-7 h-7 rounded-full bg-[#E2E8F0] dark:bg-slate-700 text-slate-400 dark:text-slate-300 flex items-center justify-center shrink-0 overflow-hidden ring-1 ring-slate-300 dark:ring-slate-600">
                      {currentUser.avatarUrl ? (
                        <img
                          src={currentUser.avatarUrl}
                          alt={currentUser.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <User className="w-4 h-4 fill-slate-400 dark:fill-slate-300 text-slate-400 dark:text-slate-300" />
                      )}
                    </div>

                    {/* Username in all-caps uppercase matching Image 1 */}
                    <span className="hidden min-[380px]:inline sm:hidden text-xs font-bold text-[#061651] dark:text-slate-100 tracking-tight uppercase max-w-[54px] truncate">
                      {shortName}
                    </span>
                    <span className="hidden sm:inline text-xs sm:text-sm font-bold text-[#061651] dark:text-slate-100 tracking-tight uppercase truncate max-w-[140px] md:max-w-none">
                      {currentUser.name}
                    </span>

                    {/* Downward Caret */}
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-500 dark:text-slate-400 group-hover:text-slate-800 dark:group-hover:text-slate-200 transition-transform duration-200 ${
                        roleDropdownOpen ? 'rotate-180 text-slate-800 dark:text-slate-200' : ''
                      }`}
                    />
                  </button>

                  {/* User Account Dropdown Modal */}
                  {roleDropdownOpen && (
                    <div className="absolute right-0 mt-2 w-[calc(100vw-24px)] max-w-[320px] sm:w-80 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 shadow-xl p-3 space-y-2.5 z-50 animate-fadeIn text-xs">
                      {/* Card thông tin người dùng cân đối & mềm mại */}
                      <div className="p-3 bg-slate-50/90 dark:bg-slate-900/90 rounded-xl space-y-2.5 border border-slate-100 dark:border-slate-800">
                        <div className="flex items-center gap-3">
                          <div className="relative shrink-0">
                            <div className="w-10 h-10 rounded-full bg-sky-100 dark:bg-sky-950/80 text-[#0284C7] dark:text-sky-300 flex items-center justify-center font-bold text-sm overflow-hidden ring-2 ring-white dark:ring-slate-800 shadow-xs">
                              {currentUser.avatarUrl ? (
                                <img
                                  src={currentUser.avatarUrl}
                                  alt={currentUser.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <span>{currentUser.name.slice(0, 1).toUpperCase()}</span>
                              )}
                            </div>
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-800" />
                          </div>

                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-[#061651] dark:text-white text-sm tracking-tight truncate">
                              {currentUser.name}
                            </p>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-50 dark:bg-sky-950/60 text-[#0284C7] dark:text-sky-300 border border-sky-200/60 dark:border-sky-800/60">
                                <Crown className="w-2.5 h-2.5 text-amber-500 fill-amber-500" />
                                {currentUser.roleTitle}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Thông tin phụ: MSV & Đơn vị dạng cột cân bằng */}
                        <div className="pt-2 border-t border-slate-200/60 dark:border-slate-800 grid grid-cols-2 gap-2 text-[11px]">
                          <div>
                            <span className="text-slate-400 dark:text-slate-500 block font-normal text-[10px]">{t('header.student_id')}</span>
                            <span className="font-semibold text-slate-700 dark:text-slate-200 truncate block">
                              {currentUser.memberCode || '23070691'}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-400 dark:text-slate-500 block font-normal text-[10px]">{t('header.department')}</span>
                            <span className="font-semibold text-slate-700 dark:text-slate-200 truncate block">
                              {currentUser.departmentName || 'Ban Chủ nhiệm'}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Quick Link to Member Portal */}
                      <div>
                        <a
                          href="/checkin"
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center justify-between px-3 py-2.5 min-h-[44px] rounded-xl text-slate-700 dark:text-slate-200 hover:text-[#0284C7] dark:hover:text-[#38BDF8] hover:bg-sky-50/80 dark:hover:bg-slate-750 font-semibold transition group cursor-pointer"
                        >
                          <span className="flex items-center gap-2.5">
                            <div className="w-7 h-7 rounded-lg bg-blue-50 dark:bg-slate-900 text-[#0284C7] dark:text-[#38BDF8] flex items-center justify-center">
                              <Smartphone className="w-4 h-4" />
                            </div>
                            <span className="text-xs">Cổng Thành Viên Check-in</span>
                          </span>
                          <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#0284C7] dark:group-hover:text-[#38BDF8] transition" />
                        </a>
                      </div>

                      {/* Actions: Đăng xuất */}
                      <div className="pt-1.5 border-t border-slate-100 dark:border-slate-700/80">
                        <button
                          type="button"
                          onClick={() => {
                            setRoleDropdownOpen(false)
                            logout()
                            window.location.href = '/login'
                          }}
                          className="w-full flex items-center justify-between px-3 py-2.5 min-h-[44px] rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold transition text-left cursor-pointer group"
                        >
                          <span className="flex items-center gap-2.5">
                            <div className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                              <LogOut className="w-4 h-4" />
                            </div>
                            <span className="text-xs">{t('header.logout')}</span>
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </header>
  )
}
