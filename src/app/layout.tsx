import type { Metadata, Viewport } from 'next'
import { Be_Vietnam_Pro } from 'next/font/google'
import './globals.css'
import { AuthProvider } from '@/lib/auth/AuthContext'
import { ClubProvider } from '@/lib/context/ClubContext'
import { LanguageProvider } from '@/lib/context/LanguageContext'
import { ThemeProvider } from '@/lib/context/ThemeContext'

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-be-vietnam-pro',
  display: 'swap',
})

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: 'cover',
}

export const metadata: Metadata = {
  title: 'iSSAC.Club',
  applicationName: 'iSSAC.Club',
  description:
    'Hệ thống quản lý, theo dõi điểm thi đua, hồ sơ thành viên và xét duyệt hoạt động của Câu Lạc bộ Đại sứ sinh viên Trường Quốc tế - ĐHQGHN (iSSAC.Club).',
  keywords: [
    'iSSAC',
    'iSSAC.Club',
    'Câu Lạc bộ Đại sứ sinh viên Trường Quốc tế',
    'Điểm hoạt động',
    'Trường Quốc tế ĐHQGHN',
    'Quản trị thành viên',
  ],
  authors: [{ name: 'iSSAC.Club - Câu Lạc bộ Đại sứ sinh viên Trường Quốc tế' }],
  openGraph: {
    title: 'iSSAC.Club',
    siteName: 'iSSAC.Club',
    description:
      'Hệ thống quản lý, theo dõi điểm thi đua, hồ sơ thành viên và xét duyệt hoạt động của iSSAC.Club.',
    type: 'website',
  },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="vi" suppressHydrationWarning className={`h-full scroll-smooth overflow-x-hidden ${beVietnamPro.variable}`}>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function() {
              try {
                var saved = localStorage.getItem('issac_theme');
                if (saved === 'dark' || (!saved && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
                  document.documentElement.classList.add('dark');
                  document.documentElement.setAttribute('data-theme', 'dark');
                } else {
                  document.documentElement.classList.remove('dark');
                  document.documentElement.setAttribute('data-theme', 'light');
                }
              } catch(e) {}
            })();`,
          }}
        />
      </head>
      <body className={`min-h-dvh overflow-x-hidden bg-[#E7ECF1] dark:bg-[#0B1120] text-[#1E293B] dark:text-[#F8FAFC] antialiased selection:bg-[#BFDBFE] selection:text-[#1E3A8A] transition-colors duration-200 ${beVietnamPro.className}`}>
        <ThemeProvider>
          <LanguageProvider>
            <AuthProvider>
              <ClubProvider>
                {children}
              </ClubProvider>
            </AuthProvider>
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}
