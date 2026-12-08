import React from "react"
import type { Metadata, Viewport } from 'next'
import { Great_Vibes, Cormorant_Garamond } from 'next/font/google'

import './globals.css'

// Caligrafica para el nombre y el ultimo verso
const script = Great_Vibes({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-script',
  display: 'swap',
})

// Serif elegante para el titulo y el poema
const serif = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-serif',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'Para Ti',
  description: 'Una animacion especial con todo mi corazon',
  generator: 'Diego',
}

export const viewport: Viewport = {
  themeColor: '#07040f',
  width: 'device-width',
  initialScale: 1,
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="es" className={`${script.variable} ${serif.variable}`}>
      <body className="font-sans antialiased">{children}</body>
    </html>
  )
}
