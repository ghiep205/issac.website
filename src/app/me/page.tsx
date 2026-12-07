'use client'

import React, { useState, useEffect, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useClub } from '@/lib/context/ClubContext'
import { useAuth } from '@/lib/auth/AuthContext'
import { getRatingLevel } from '@/lib/scoring/constants'
import type { RosterMember } from '@/lib/clubData'
import { normalizeHistoryTimestamp } from '@/lib/vietnamTime'
import { DisputeModal } from '@/components/modals/DisputeModal'
import {
  UserCheck,
  Shield,
  Award,
  TrendingUp,
  Clock,
  AlertTriangle,
  Send,
  CheckCircle,
  FileText,
  Search,
  ArrowLeft,
} from 'lucide-react'

export default function MyScorePage() {
  const router = useRouter()
  const { members, proposals, events, periods, currentActivePeriodId } = useClub()
  const { currentUser, isAuthChecked, isBCN, isHR } = useAuth()
  const canSwitchMember = isBCN || isHR

  useEffect(() => {
    if (isAuthChecked && !currentUser) {
      router.replace('/login')
    }
  }, [isAuthChecked, currentUser, router])

  // Default to currentUser's memberCode if exists, or first member
  const initialCode = currentUser?.memberCode || members[0]?.member_code || ''
  const [selectedCode, setSelectedCode] = useState<string>(initialCode)
  const [disputeModalOpen, setDisputeModalOpen] = useState(false)

  useEffect(() => {
    if (!currentUser) {
      setSelectedCode('')
      return
    }
    const nextCode = currentUser.memberCode || members[0]?.member_code || ''
    setSelectedCode(nextCode)
  }, [currentUser?.id, currentUser?.memberCode, members])

  const effectiveCode = canSwitchMember
    ? selectedCode
    : currentUser?.memberCode || selectedCode
  const member: RosterMember =
    members.find((m) => m.member_code === effectiveCode) || members[0]

  const interactionQuotaUsed = useMemo(() => {
    if (!member) return 0
    const activePeriodObj =
      periods.find((p) => p.id === currentActivePeriodId || p.isCurrent) || periods[0]
    const activePid = currentActivePeriodId || activePeriodObj?.id || 'month-2026-11'
    const sum = proposals
      .filter(
        (p) =>
          p.status === 'approved' &&
          p.memberCode === member.member_code &&
          ['C01', 'C02', 'C03'].includes(p.criterionCode) &&
          (p.periodId === activePid || (!p.periodId && activePid === 'month-2026-10'))
      )
      .reduce((acc, p) => acc + Math.max(0, Number(p.points || 0)), 0)
    return Math.min(15, sum)
  }, [proposals, member, periods, currentActivePeriodId])

  const historyEntries = useMemo(() => {
    if (!member) return []
    const activePeriodObj =
      periods.find((p) => p.id === currentActivePeriodId || p.isCurrent) || periods[0]
    const activePid = currentActivePeriodId || activePeriodObj?.id || 'month-2026-11'
    const activePeriodLabel = activePeriodObj?.name || 'Chu kỳ hiện tại'
    const list: Array<{
      date: string
      criterion: string
      criterionName: string
      delta: number
      scoreAfter: number
      reason: string
      approver: string
    }> = []

    // 1. Lấy từ các đề xuất đã được phê duyệt trong chu kỳ hiện tại
    proposals
      .filter(
        (p) =>
          p.memberCode === member.member_code &&
          p.status === 'approved' &&
          ((p.periodId || 'month-2026-10') === activePid)
      )
      .forEach((p) => {
        list.push({
          date: normalizeHistoryTimestamp(p.createdAt),
          criterion: p.criterionCode,
          criterionName: p.criterionName,
          delta: p.points,
          scoreAfter: member.current_score,
          reason: p.reason,
          approver: p.proposedBy,
        })
      })

    // 2. Lấy từ các buổi điểm danh sự kiện (chưa trùng lặp với bản ghi đã chốt trong sổ cái)
    events.forEach((evt) => {
      const evtPid = evt.periodId || activePid
      if (evtPid !== activePid) return

      const alreadyInProposals = proposals.some(
        (p) => p.id === `checkin-${evt.id}-${member.member_code}`
      )
      if (alreadyInProposals) return

      const rec = evt.records?.[member.member_code]
      if (rec) {
        if (rec.status === 'present_on_time') {
          list.push({
            date: `${evt.date} ${rec.checkinTime || evt.startTime}`,
            criterion: 'C07',
            criterionName: 'Tham gia sự kiện đúng giờ',
            delta: 1,
            scoreAfter: member.current_score,
            reason: `Điểm danh đúng giờ: ${evt.title}`,
            approver: 'Hệ thống điểm danh',
          })
        } else if (rec.status === 'late') {
          list.push({
            date: `${evt.date} ${rec.checkinTime || evt.startTime}`,
            criterion: 'T04',
            criterionName: 'Tham dự sự kiện muộn',
            delta: -1,
            scoreAfter: member.current_score,
            reason: `Đi muộn: ${evt.title}`,
            approver: 'Hệ thống điểm danh',
          })
        } else if (rec.status === 'excused') {
          list.push({
            date: `${evt.date} ${rec.checkinTime || evt.startTime}`,
            criterion: 'T01',
            criterionName: 'Vắng có phép',
            delta: -2,
            scoreAfter: member.current_score,
            reason: `Vắng có phép: ${evt.title}`,
            approver: 'Hệ thống điểm danh',
          })
        }
      }
    })

    // 3. Mốc xuất phát chuẩn 60đ của CLB
    list.push({
      date: activePeriodObj?.timeRange?.split('-')?.[0]?.trim() || 'Mốc đầu kỳ',
      criterion: 'INIT',
      criterionName: 'Mốc chuẩn xuất phát thi đua',
      delta: 60,
      scoreAfter: 60,
      reason: `Thiết lập mốc xuất phát chuẩn 60 điểm (${activePeriodLabel})`,
      approver: 'Ban Quản trị CLB',
    })

    return list
  }, [proposals, events, member, periods, currentActivePeriodId])

  if (!isAuthChecked) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#070D1E]">
        <div className="w-8 h-8 border-3 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (!currentUser || !member) return null

  const rating = getRatingLevel(member.current_score)

  return (
    <div className="min-h-dvh bg-[#070D1E] text-slate-100 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <div className="max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-5 sm:space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-white/10">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5 mb-1.5">
              <Link
                href="/"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl text-xs font-bold bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Trang chủ</span>
              </Link>
              <div className="inline-flex items-center gap-1.5">
                <UserCheck className="w-4 h-4 text-[#34D399]" />
                <span className="text-xs font-bold uppercase tracking-wider text-[#34D399]">
                  Phân hệ cá nhân
                </span>
              </div>
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-white mt-1">
              Hồ Sơ & Điểm Hoạt Động Cá Nhân
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Tra cứu lịch sử điểm, hạn ngạch tương tác và gửi đề nghị giải trình (Q06)
            </p>
          </div>

          {/* Member Switcher (chỉ BCN / Ban Nhân sự mới chuyển xem hồ sơ thành viên khác) */}
          {canSwitchMember && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
              <label className="text-xs text-slate-400 font-medium whitespace-nowrap">
                Xem hồ sơ:
              </label>
              <select
                value={effectiveCode}
                onChange={(e) => setSelectedCode(e.target.value)}
                className="w-full sm:w-auto max-w-full bg-[#0B1530] border border-white/10 rounded-xl px-3 py-2 min-h-[40px] text-base sm:text-xs text-white focus:outline-none focus:border-[#1E63D6]"
              >
                {members.map((m) => (
                  <option key={m.member_code} value={m.member_code}>
                    {m.full_name} ({m.position} - {m.department_name})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Main Profile Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6">
          {/* Left: Score Overview */}
          <div className="glass-panel-glow rounded-3xl p-4 sm:p-6 border border-[#1E63D6]/30 flex flex-col justify-between items-center text-center">
          <div className="w-full">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400 block mb-3">
              Điểm tích lũy hiện tại
            </span>

            <div className="relative inline-flex items-center justify-center">
              <div className="w-32 h-32 rounded-full border-4 border-white/10 flex items-center justify-center bg-gradient-to-br from-[#1E63D6]/20 to-[#0B1F4B]/30 shadow-xl">
                <span className="text-4xl font-black text-white">
                  {member.current_score.toFixed(1)}
                </span>
              </div>
            </div>

            <div className="mt-3">
              <span
                className="inline-block px-3 py-0.5 rounded-full text-xs font-bold border"
                style={{
                  backgroundColor: `${rating.badge_color}18`,
                  color: rating.badge_color,
                  borderColor: `${rating.badge_color}40`,
                }}
              >
                {rating.level_name}
              </span>
              <p className="text-xs text-slate-400 mt-2">{rating.action_required}</p>
            </div>
          </div>

          {/* Absence Counter */}
          <div className="w-full mt-4 pt-3 border-t border-white/10 flex items-center justify-between text-xs">
            <span className="text-slate-400">Vắng họp không phép (T02):</span>
            <span
              className={`font-bold px-2 py-0.5 rounded ${
                member.absent_count_t02 === 0
                  ? 'bg-emerald-500/10 text-emerald-400'
                  : 'bg-rose-500/10 text-rose-400'
              }`}
            >
              {member.absent_count_t02}/3 lần
            </span>
          </div>
        </div>

          {/* Right: Info & Quota (2 cols) */}
          <div className="md:col-span-2 glass-panel rounded-3xl p-4 sm:p-6 border border-white/10 space-y-5">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="text-lg sm:text-xl font-bold text-white">{member.full_name}</h3>
                {member.is_core && (
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold badge-core">
                    Core Team (Phạt ×2)
                  </span>
                )}
              </div>

              {/* Details Table */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-2.5 rounded-xl bg-white/5 border border-white/5">
                  <span className="text-slate-500 block mb-0.5">Ban chuyên môn</span>
                  <span className="font-semibold text-slate-200">{member.department_name}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-white/5 border border-white/5">
                  <span className="text-slate-500 block mb-0.5">Chức vụ</span>
                  <span className="font-semibold text-slate-200">{member.position}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-white/5 border border-white/5">
                  <span className="text-slate-500 block mb-0.5">Mã sinh viên (MSSV)</span>
                  <span className="font-semibold text-slate-200">{member.student_id || 'Cán bộ'}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-white/5 border border-white/5">
                  <span className="text-slate-500 block mb-0.5">Lớp sinh hoạt</span>
                  <span className="font-semibold text-slate-200">{member.class_name || '-'}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-white/5 border border-white/5">
                  <span className="text-slate-500 block mb-0.5">Email liên hệ</span>
                  <span className="font-semibold text-slate-200 break-all">{member.email}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-white/5 border border-white/5">
                  <span className="text-slate-500 block mb-0.5">Số điện thoại</span>
                  <span className="font-semibold text-slate-200">{member.phone || '-'}</span>
                </div>
              </div>
            </div>

            {/* Monthly Interaction Quota Bar */}
            <div className="p-3.5 rounded-2xl bg-[#0B1530] border border-white/10 space-y-1.5">
              <div className="flex flex-wrap justify-between items-center gap-2 text-xs">
                <span className="font-bold text-slate-300">
                  Hạn ngạch tương tác tháng (C01 + C02 + C03)
                </span>
                <span className="font-bold text-[#F5B301] whitespace-nowrap">{interactionQuotaUsed} / 15 điểm</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#1E63D6] to-[#F5B301] rounded-full"
                  style={{ width: `${(interactionQuotaUsed / 15) * 100}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-400">
                Tối đa 15 điểm/tháng theo Nguyên tắc P04. Tự động làm mới vào ngày 1 hàng tháng.
              </p>
            </div>
          </div>
        </div>

        {/* Ledger History & Q06 Dispute Section */}
        <div className="glass-panel rounded-3xl p-4 sm:p-6 border border-white/10 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white">Lịch Sử Biến Động Điểm (Ledger)</h3>
              <p className="text-xs text-slate-400">
                Bản ghi bất biến. Trong vòng 3 ngày làm việc, thành viên có quyền gửi giải trình (Q06).
              </p>
            </div>

            <button
              onClick={() => setDisputeModalOpen(true)}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2 min-h-[42px] rounded-xl text-xs font-bold bg-white/5 hover:bg-white/10 text-[#F5B301] border border-[#F5B301]/30 transition-all cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Gửi Đề Nghị Sửa / Giải Trình (Q06)</span>
            </button>
          </div>

          {/* Mobile Card Ledger View */}
          <div className="md:hidden space-y-2.5">
            {historyEntries.map((item, idx) => (
              <div
                key={idx}
                className="rounded-2xl bg-white/[0.04] border border-white/10 p-3.5 space-y-2 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="inline-block px-1.5 py-0.5 rounded bg-white/10 border border-white/10 text-[11px] font-bold text-white mr-1.5">
                      {item.criterion}
                    </span>
                    <span className="font-bold text-white">{item.criterionName}</span>
                  </div>
                  <span
                    className={`font-black shrink-0 px-2 py-0.5 rounded-lg text-xs ${
                      item.delta > 0
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : item.delta < 0
                        ? 'bg-rose-500/15 text-rose-400'
                        : 'bg-white/5 text-slate-400'
                    }`}
                  >
                    {item.delta > 0 ? `+${item.delta}đ` : `${item.delta}đ`}
                  </span>
                </div>
                <p className="text-slate-300 leading-relaxed">{item.reason}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-white/5 text-[11px] text-slate-400">
                  <span>{item.date}</span>
                  <span>Xác nhận: {item.approver}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table of Ledger */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-[#0B1530] text-[11px] uppercase tracking-wider text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-2.5 px-3">Ngày</th>
                  <th className="py-2.5 px-4">Tiêu chí</th>
                  <th className="py-2.5 px-3 text-center">Thay đổi</th>
                  <th className="py-2.5 px-4">Lý do & Hoạt động</th>
                  <th className="py-2.5 px-4">Người xác nhận</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {historyEntries.map((item, idx) => (
                  <tr key={idx} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-400">{item.date}</td>
                    <td className="py-2.5 px-4 font-bold text-white">
                      <span className="px-1.5 py-0.2 rounded bg-white/5 border border-white/10 mr-1.5 text-[11px]">
                        {item.criterion}
                      </span>
                      {item.criterionName}
                    </td>
                    <td className="py-2.5 px-3 text-center font-black">
                      <span
                        className={
                          item.delta > 0
                            ? 'text-emerald-400'
                            : item.delta < 0
                            ? 'text-rose-400'
                            : 'text-slate-400'
                        }
                      >
                        {item.delta > 0 ? `+${item.delta}` : item.delta}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-300 max-w-xs">{item.reason}</td>
                    <td className="py-2.5 px-4 text-slate-400 whitespace-nowrap">{item.approver}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Dispute Modal (Q06) */}
        <DisputeModal
          isOpen={disputeModalOpen}
          onClose={() => setDisputeModalOpen(false)}
          initialMemberCode={member.member_code}
        />
      </div>
    </div>
  )
}
