'use client'

import React, { useState, useEffect } from 'react'
import QRCode from 'qrcode'
import {
  Ticket,
  QrCode,
  Calendar,
  Clock,
  MapPin,
  CheckCircle2,
  Download,
  Maximize2,
  X,
  Sparkles,
  ShieldCheck,
  User,
  Building,
  Lock,
} from 'lucide-react'
import type { MeetingEvent } from '@/lib/context/ClubContext'
import type { RosterMember } from '@/lib/clubData'
import { getEventTicketAndCheckinStatus } from '@/lib/eventUtils'

interface QrTicketPassProps {
  event: MeetingEvent
  member: RosterMember
  onUnregister?: () => void
}

export function QrTicketPass({ event, member, onUnregister }: QrTicketPassProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('')
  const [isFullScreen, setIsFullScreen] = useState(false)
  const ticketGate = getEventTicketAndCheckinStatus(event)

  // Mã vé định dạng chuẩn siêu nét, tối ưu cho camera quét tức thì trên mọi loại màn hình
  const ticketToken = `TKT-${event.id.slice(-6).toUpperCase()}-${member.member_code}`

  useEffect(() => {
    if (ticketGate.closed) {
      setQrDataUrl('')
      return
    }
    let isMounted = true
    // Sử dụng ticketToken (20 ký tự) thay vì chuỗi JSON dài hàng trăm ký tự
    // Giúp mã QR có ma trận ô vuông to gấp 4 lần, siêu nét, chống chói và chống sọc moiré màn hình
    QRCode.toDataURL(ticketToken, {
      width: 320,
      margin: 2,
      color: {
        dark: '#000000',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (isMounted) setQrDataUrl(url)
      })
      .catch((err) => console.error('QR generation error:', err))

    return () => {
      isMounted = false
    }
  }, [ticketToken, ticketGate.closed])

  if (ticketGate.closed) {
    return (
      <div className="bg-slate-50/95 rounded-2xl border border-slate-200/90 p-4 space-y-2 text-xs shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-black text-slate-700">
            <Lock className="w-4 h-4 text-rose-500 shrink-0" />
            <span>ĐÃ NGỪNG CẤP VÉ THAM DỰ</span>
          </div>
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
            {event.isFinalized ? 'Đã chốt sổ' : 'Đã hết ngày'}
          </span>
        </div>
        <p className="text-[11.5px] text-slate-600 leading-relaxed">
          {ticketGate.message}
        </p>
      </div>
    )
  }

  const handleDownloadTicket = () => {
    if (!qrDataUrl) return
    const link = document.createElement('a')
    link.download = `Ve-Checkin-${member.member_code}-${event.id.slice(-4)}.png`
    link.href = qrDataUrl
    link.click()
  }

  return (
    <div className="bg-gradient-to-b from-white to-blue-50/40 rounded-3xl border-2 border-blue-500/30 p-4 sm:p-6 shadow-md relative overflow-hidden space-y-4">
      {/* Decorative top badge */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3.5 border-b border-blue-100/80">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold shadow-xs shrink-0">
            <Ticket className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 block">
              VÉ THAM DỰ CHÍNH THỨC
            </span>
            <span className="text-xs font-black text-slate-800 truncate block">CLB Đại sứ sinh viên VNU-IS</span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black border border-emerald-300 whitespace-nowrap shrink-0">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>ĐÃ XÁC THỰC GIỮ CHỖ</span>
        </div>
      </div>

      {/* Event Details */}
      <div className="space-y-1.5">
        <h4 className="text-sm sm:text-base font-black text-[#0B1E48] leading-tight line-clamp-2">
          {event.title}
        </h4>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 pt-1">
          <div className="flex items-center gap-1 font-semibold text-blue-900">
            <Calendar className="w-3.5 h-3.5 text-blue-600" />
            <span>{event.date}</span>
          </div>
          <div className="flex items-center gap-1 font-semibold text-slate-700">
            <Clock className="w-3.5 h-3.5 text-blue-600" />
            <span>{event.startTime} - {event.endTime}</span>
          </div>
          <div className="flex items-center gap-1 text-slate-600 truncate max-w-[220px]">
            <MapPin className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span className="truncate">{event.location}</span>
          </div>
        </div>
      </div>

      {/* Member ticket strip & QR code block */}
      <div className="bg-white rounded-2xl p-4 border border-blue-200/70 shadow-xs flex flex-col sm:flex-row items-center gap-4">
        {/* QR Code Presentation */}
        <div className="flex flex-col items-center justify-center p-2 rounded-xl bg-slate-50 border border-slate-200/80 shrink-0">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="Mã QR Vé Điểm Danh"
              className="w-32 h-32 rounded-lg object-contain select-none"
            />
          ) : (
            <div className="w-32 h-32 flex items-center justify-center bg-slate-100 rounded-lg animate-pulse">
              <QrCode className="w-8 h-8 text-slate-400" />
            </div>
          )}
          <span className="text-[10px] font-mono font-bold text-slate-600 mt-1">
            {ticketToken}
          </span>
        </div>

        {/* Member credentials & Security info */}
        <div className="space-y-2 flex-1 text-xs w-full">
          <div className="p-2.5 rounded-xl bg-blue-50/60 border border-blue-100 space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Người sở hữu vé:</span>
              <span className="font-black text-slate-900">{member.full_name}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Mã SV / MSSV:</span>
              <span className="font-mono font-bold text-blue-700">{member.student_id || member.member_code}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Ban trực thuộc:</span>
              <span className="font-semibold text-slate-800">{member.department_name}</span>
            </div>
            {member.is_core && (
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-slate-500 font-medium">Vai trò:</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full font-black bg-amber-100 text-amber-900 border border-amber-300">
                  ★ Core Team
                </span>
              </div>
            )}
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed italic">
            💡 Khi đến sự kiện, bạn chỉ cần mở màn hình này để <strong>Ban Nhân sự quét mã QR</strong> tại bàn đón tiếp. Hệ thống sẽ tự động đối soát và ghi nhận có mặt.
          </p>
        </div>
      </div>

      {/* Action buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setIsFullScreen(true)}
            className="flex-1 sm:flex-initial px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-xl font-bold bg-blue-600 text-white hover:bg-blue-700 transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5 shrink-0" />
            <span>Phóng to mã QR để quét</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadTicket}
            className="px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-xl font-semibold bg-white text-slate-700 hover:bg-slate-100 border border-slate-200 transition flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>Lưu ảnh vé</span>
          </button>
        </div>

        {onUnregister && (
          <button
            type="button"
            onClick={onUnregister}
            className="w-full sm:w-auto px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-xl font-bold text-rose-700 hover:bg-rose-50 border border-rose-200 transition cursor-pointer text-center"
          >
            Hủy đăng ký vé này
          </button>
        )}
      </div>

      {/* Fullscreen Modal for Bright Scanning */}
      {isFullScreen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-sm w-full max-h-[92dvh] overflow-y-auto overscroll-contain p-4 sm:p-6 text-center space-y-4 shadow-2xl relative">
            <button
              type="button"
              onClick={() => setIsFullScreen(false)}
              className="absolute right-3.5 top-3.5 w-10 h-10 rounded-full bg-slate-100 text-slate-500 hover:text-slate-800 flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="pt-1 px-8">
              <span className="text-[11px] font-black uppercase tracking-wider text-blue-600 block">
                MÃ VÉ ĐIỂM DANH ĐIỆN TỬ
              </span>
              <h3 className="text-lg font-black text-slate-900 mt-1">{member.full_name}</h3>
              <p className="text-xs text-slate-500">MSSV: {member.student_id || member.member_code} - {member.department_name}</p>
            </div>

            <div className="p-3 sm:p-4 bg-slate-50 rounded-2xl border-2 border-blue-500/40 inline-block shadow-inner">
              {qrDataUrl && (
                <img
                  src={qrDataUrl}
                  alt="Mã QR Điểm Danh"
                  className="w-44 h-44 sm:w-56 sm:h-56 mx-auto rounded-xl object-contain"
                />
              )}
              <span className="font-mono text-xs font-black text-slate-700 mt-2 block break-all">
                {ticketToken}
              </span>
            </div>

            <div className="text-xs text-slate-600 leading-relaxed bg-blue-50/70 p-3 rounded-xl border border-blue-200/60">
              <p className="font-bold text-blue-900">Sự kiện: {event.title}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Vui lòng tăng độ sáng màn hình để Ban Tổ Chức quét mã nhanh nhất.</p>
            </div>

            <button
              type="button"
              onClick={() => setIsFullScreen(false)}
              className="w-full py-2.5 min-h-[44px] rounded-xl bg-slate-900 text-white font-bold text-xs cursor-pointer"
            >
              Đóng cửa sổ
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
