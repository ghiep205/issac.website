'use client'

import React, { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { AccountsView } from '@/components/views/AccountsView'
import { useAuth } from '@/lib/auth/AuthContext'
import {
  Home,
  ShieldCheck,
  UserCheck,
  Crown,
  LogOut,
  LogIn,
  KeyRound,
  ExternalLink,
  ChevronRight,
} from 'lucide-react'

export default function AdminUsersPage() {
  const router = useRouter()
  const { currentUser, isAuthChecked, isBCN, logout } = useAuth()

  useEffect(() => {
    if (isAuthChecked && !currentUser) {
      router.replace('/login')
    }
  }, [isAuthChecked, currentUser, router])

  if (!isAuthChecked) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#FAFBFC] dark:bg-[#0B1120]">
        <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (!currentUser) return null

  return (
    <div className="min-h-dvh flex flex-col bg-[#FAFBFC] dark:bg-[#0B1120] transition-colors">
      {/* Top Header - Matching URL & Brand from Screenshot */}
      <header className="min-h-16 bg-white dark:bg-[#111827] border-b border-slate-200/90 dark:border-slate-800 px-3 sm:px-8 lg:px-12 flex items-center justify-between gap-2 sticky top-0 z-30 shadow-2xs">
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          <Link
            href="/"
            className="flex items-center gap-2.5 p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition shrink-0"
            title="Về Trang chủ hệ thống"
          >
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center text-white font-black text-sm shadow-sm">
              iS
            </div>
            <div className="hidden sm:block text-left">
              <div className="font-extrabold text-blue-900 dark:text-sky-300 text-sm tracking-tight leading-tight">
                iSSAC Admin
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-medium leading-none">
                Recruitment Portal
              </div>
            </div>
          </Link>

          <div className="hidden md:flex items-center text-slate-300 dark:text-slate-700">
            <ChevronRight className="w-4 h-4" />
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <div className="hidden lg:flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-1.5 rounded-full">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              HỆ THỐNG QUẢN TRỊ TUYỂN QUÂN GEN 3
              <span className="text-slate-400 font-normal">
                · CLB Đại sứ Sinh viên Trường Quốc tế - ĐHQGHN (ISSAC)
              </span>
            </div>

            <Link
              href="/"
              className="w-10 h-10 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-sky-400 hover:bg-blue-50 dark:hover:bg-slate-800 rounded-lg transition shrink-0"
              title="Về Dashboard"
              aria-label="Về Dashboard"
            >
              <Home className="w-5 h-5" />
            </Link>
          </div>
        </div>

        {/* Right Admin Profile & Quick Links */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
          <Link
            href="/login"
            className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-sky-300 bg-blue-50 dark:bg-sky-950/60 hover:bg-blue-100 dark:hover:bg-sky-900/60 border border-blue-200/80 dark:border-sky-800 px-3 py-2 rounded-lg transition"
            title="Kiểm tra trang đăng nhập"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Trang Đăng Nhập</span>
          </Link>

          {currentUser ? (
            <div className="flex items-center gap-2 pl-2 border-l border-slate-200 dark:border-slate-700 min-w-0">
              <div className="w-8 h-8 rounded-full bg-blue-600 text-white font-bold text-xs flex items-center justify-center shadow-xs shrink-0">
                {currentUser.name ? currentUser.name.charAt(0) : 'U'}
              </div>
              <div className="text-left leading-tight min-w-0 max-w-[125px] sm:max-w-none">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1">
                  <span className="truncate">{currentUser.name}</span>
                  {isBCN && <Crown className="w-3 h-3 text-amber-500 shrink-0" />}
                </div>
                <div className="text-[11px] text-amber-600 dark:text-amber-400 font-medium flex items-center gap-1">
                  <span className="truncate">{currentUser.roleTitle || 'Cán bộ CLB'}</span>
                </div>
              </div>
            </div>
          ) : (
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 px-3.5 py-2 min-h-[40px] rounded-lg shadow-sm transition"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Đăng nhập</span>
            </Link>
          )}
        </div>
      </header>

      {/* Main Content: AccountsView */}
      <main className="flex-1 py-4 sm:py-8 px-3 sm:px-8 lg:px-12 max-w-7xl mx-auto w-full">
        <AccountsView />
      </main>
    </div>
  )
}
