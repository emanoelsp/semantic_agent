import type { Metadata, Viewport } from 'next'
import { Geist, Geist_Mono } from 'next/font/google'
import { Analytics } from '@vercel/analytics/next'
import { PRODUCT_DESCRIPTOR, PRODUCT_NAME, PRODUCT_TAGLINE } from '@/lib/brand'
import { AuthProvider } from '@/components/auth-provider'
import { BudgetAlertsProvider } from '@/components/budget-alerts-provider'
import './globals.css'

const _geist = Geist({ subsets: ["latin"] });
const _geistMono = Geist_Mono({ subsets: ["latin"] });

export const metadata: Metadata = {
  title: `${PRODUCT_NAME} | ${PRODUCT_TAGLINE}`,
  description: PRODUCT_DESCRIPTOR,
  generator: 'Semantic Agent',
}

export const viewport: Viewport = {
  themeColor: '#0c151b',
  userScalable: true,
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="pt-BR" className="dark">
      <body className="font-sans antialiased bg-background text-foreground">
        <AuthProvider>
          <BudgetAlertsProvider>{children}</BudgetAlertsProvider>
        </AuthProvider>
        <Analytics />
      </body>
    </html>
  )
}
