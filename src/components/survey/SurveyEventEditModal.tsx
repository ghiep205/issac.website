'use client'

import React, { useState, useEffect } from 'react'
import { Calendar, Clock, Check, X, AlertCircle, ChevronDown } from 'lucide-react'
import {
  type SurveyEventItem,
  computeExtendedSurveyEndDate,
  getVietnamIsoDateToday,
  updateSurveyEvent,
} from '@/lib/surveyData'

interface SurveyEventEditModalProps {
  event: SurveyEventItem | null
  allEvents: SurveyEventItem[]
  onClose: () => void
  onSaved?: (updatedEvents: SurveyEventItem[], updatedItem: SurveyEventItem) => void
}

export function SurveyEventEditModal({
  event,
  allEvents,
  onClose,
  onSaved,
}: SurveyEventEditModalProps) {
  const [name, setName] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [status, setStatus] = useState<'active' | 'closed'>('active')
  const [targetGroup, setTargetGroup] = useState('')
  const [description, setDescription] = useState('')
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    if (!event) return
    const todayVn = getVietnamIsoDateToday()
    setName(event.name || '')
    setStartDate(event.date || todayVn)
    setEndDate(event.endDate || todayVn)
    setStatus(event.status || 'active')
    setTargetGroup(event.targetGroup || 'Toàn bộ Core Team (trừ BCN)')
    setDescription(event.description || '')
    setErrorMessage('')
  }, [event])

  if (!event) return null

  const todayVn = getVietnamIsoDateToday()

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const cleanName = name.trim()
    if (!cleanName) {
      setErrorMessage('Vui lòng nhập tên sự kiện đánh giá!')
      return
    }
    const cleanStart = startDate || event.date || todayVn
    const cleanEnd = endDate
    if (!cleanEnd) {
      setErrorMessage('Vui lòng chọn Ngày kết thúc (Hạn chót) khảo sát!')
      return
    }
    if (cleanEnd < cleanStart) {
      setErrorMessage('Ngày kết thúc phải diễn ra sau hoặc cùng Ngày bắt đầu!')
      return
    }
    const duplicate = allEvents.find(
      (ev) => ev.id !== event.id && ev.name.trim().toLowerCase() === cleanName.toLowerCase()
    )
    if (duplicate) {
      setErrorMessage(`Tên sự kiện "${cleanName}" đã tồn tại!`)
      return
    }

    const updatedEvents = updateSurveyEvent(event.id, {
      name: cleanName,
      date: cleanStart,
      endDate: cleanEnd,
      status,
      targetGroup: targetGroup.trim() || 'Toàn bộ Core Team (trừ BCN)',
      description: description.trim() || 'Phiếu khảo sát & đánh giá chéo thành viên Core Team',
    })
    const updatedItem =
      updatedEvents.find((ev) => ev.id === event.id) || {
        ...event,
        name: cleanName,
        date: cleanStart,
        endDate: cleanEnd,
        status,
        targetGroup: targetGroup.trim() || event.targetGroup,
        description: description.trim() || event.description,
      }
    onSaved?.(updatedEvents, updatedItem)
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#0B1E48]/60 backdrop-blur-xs animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl sm:rounded-[28px] max-w-xl w-full border border-slate-100 dark:border-slate-800 shadow-2xl flex flex-col max-h-[92dvh] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="p-4 sm:p-5 sm:pb-3.5 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between bg-white dark:bg-slate-900 shrink-0 gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9.5 h-9.5 sm:w-10 sm:h-10 rounded-full flex items-center justify-center shrink-0 transition-colors shadow-2xs border bg-[#F0F9FF] dark:bg-sky-950/60 border-sky-200/80 dark:border-sky-800 text-[#0284C7] dark:text-sky-400">
              <Calendar className="w-5 h-5 stroke-[1.8]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black text-[#061651] dark:text-white tracking-tight truncate">
                Điều chỉnh ngày &amp; Gia hạn khảo sát
              </h3>
              <p className="text-[11px] sm:text-xs text-[#64748B] dark:text-slate-400 font-medium truncate mt-0.5">
                Gia hạn thời gian để thành viên chưa kịp đánh giá có thể tiếp tục hoàn tất phiếu.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 sm:w-8 sm:h-8 rounded-full border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition flex items-center justify-center cursor-pointer shrink-0"
            title="Đóng modal"
          >
            <X className="w-4 h-4 stroke-[2]" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 sm:p-5.5 space-y-4 text-xs overscroll-contain">
            {errorMessage && (
              <div className="p-3 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-300 text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}

            <div>
              <label className="text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white block mb-1.5">
                Tên sự kiện đánh giá: <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full h-[44px] sm:h-[42px] bg-white dark:bg-slate-800 hover:border-[#0284C7]/60 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-3.5 text-base sm:text-[13px] font-semibold text-[#061651] dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 transition shadow-2xs"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-3.5">
              <div>
                <label className="text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white block mb-1.5">
                  Ngày bắt đầu:
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-[44px] sm:h-[42px] bg-white dark:bg-slate-800 hover:border-[#0284C7]/60 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-3.5 text-base sm:text-[13px] font-semibold text-[#061651] dark:text-white focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 transition shadow-2xs cursor-pointer"
                />
              </div>

              <div>
                <label className="text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white block mb-1.5">
                  Ngày kết thúc (Hạn chót): <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-[44px] sm:h-[42px] bg-white dark:bg-slate-800 hover:border-[#0284C7]/60 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-3.5 text-base sm:text-[13px] font-semibold text-[#061651] dark:text-white focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 transition shadow-2xs cursor-pointer"
                  required
                />
              </div>
            </div>

            <div className="p-3 bg-emerald-50/70 dark:bg-emerald-950/30 rounded-2xl border border-emerald-200/80 dark:border-emerald-800/60 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11.5px] font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Gia hạn nhanh (tự động mở cổng &amp; cộng thêm ngày):</span>
                </span>
                <span className="text-[11px] font-semibold text-emerald-700/90 dark:text-emerald-300/90">
                  Hôm nay: {todayVn}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {[1, 2, 3, 5, 7].map((days) => {
                  const previewDate = computeExtendedSurveyEndDate(endDate, days)
                  return (
                    <button
                      key={days}
                      type="button"
                      onClick={() => {
                        setEndDate(previewDate)
                        setStatus('active')
                        setErrorMessage('')
                      }}
                      className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 font-bold text-xs shadow-2xs transition active:scale-95 cursor-pointer"
                      title={`Gia hạn đến ${previewDate}`}
                    >
                      +{days} ngày ({previewDate.slice(5)})
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-3.5">
              <div>
                <label className="text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white block mb-1.5">
                  Trạng thái cổng khảo sát:
                </label>
                <div className="relative">
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as 'active' | 'closed')}
                    className="w-full h-[44px] sm:h-[42px] appearance-none bg-white dark:bg-slate-800 hover:border-[#0284C7]/60 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-3.5 pr-10 text-base sm:text-[13px] font-semibold text-[#061651] dark:text-white focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 transition shadow-2xs cursor-pointer"
                  >
                    <option value="active">Đang mở khảo sát</option>
                    <option value="closed">Đã khóa sổ điểm</option>
                  </select>
                  <ChevronDown className="w-4 h-4 text-slate-400 pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <div>
                <label className="text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white block mb-1.5">
                  Đối tượng đánh giá:
                </label>
                <input
                  type="text"
                  value={targetGroup}
                  onChange={(e) => setTargetGroup(e.target.value)}
                  className="w-full h-[44px] sm:h-[42px] bg-white dark:bg-slate-800 hover:border-[#0284C7]/60 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl px-3.5 text-base sm:text-[13px] font-semibold text-[#061651] dark:text-white focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 transition shadow-2xs"
                />
              </div>
            </div>

            <div>
              <label className="text-xs sm:text-[13px] font-bold text-[#061651] dark:text-white block mb-1.5">
                Mô tả / Hướng dẫn khảo sát:
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                className="w-full bg-white dark:bg-slate-800 hover:border-[#0284C7]/60 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-3 text-base sm:text-[13px] font-medium text-[#061651] dark:text-white focus:outline-none focus:border-[#0284C7] focus:ring-2 focus:ring-[#0284C7]/15 transition shadow-2xs leading-relaxed resize-none"
              />
            </div>
          </div>

          <div className="p-3.5 sm:p-4 border-t border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 sm:justify-end shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-5 py-2.5 min-h-[44px] rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-700 dark:text-slate-200 font-bold text-xs sm:text-[13px] text-center transition active:scale-95 cursor-pointer shadow-2xs"
            >
              Hủy bỏ
            </button>
            <button
              type="submit"
              className="w-full sm:w-auto px-6 py-2.5 min-h-[44px] rounded-2xl text-xs sm:text-[13px] font-bold text-white bg-[#0284C7] hover:bg-[#0369A1] text-center shadow-sm shadow-[#0284C7]/25 transition active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Check className="w-4 h-4 stroke-[2.5]" />
              <span>Lưu thay đổi &amp; Gia hạn</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
