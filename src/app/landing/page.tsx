import type { Metadata } from "next"
import Script from "next/script"
import { Geist, Geist_Mono } from "next/font/google"

import "./landing.css"
import { CONTACT_EMAIL, LICENSE, REPO_URL } from "./claims"
import { Navbar } from "./_components/navbar"
import { Hero } from "./_components/hero"
import { DaySection } from "./_components/day-section"
import { TrustSection } from "./_components/trust-section"
import { AuditSection } from "./_components/audit-section"
import { Footer } from "./_components/footer"
import { SmoothScroll } from "./_components/smooth-scroll"

// Geist for headings and text, as on rantai.dev, so the family reads as one (OFL-1.1, self-hosted by next/font).
const sans = Geist({ subsets: ["latin"], variable: "--font-ag-sans", display: "swap" })
// Tool names, the audit log's actions and the install commands only, so it is not preloaded ahead of the hero's text.
const mono = Geist_Mono({ subsets: ["latin"], weight: ["400"], variable: "--font-ag-mono", display: "swap", preload: false })

const title = "RantAI Agents: nothing risky happens until you say yes"
const description =
  "Open-source AI employees for support, ops and engineering teams. Risky actions wait for your approval, trust is earned level by level, and every decision is in the audit log. Self-host it, even air-gapped."

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  openGraph: { type: "website", siteName: "RantAI Agents", title, description },
  twitter: { card: "summary_large_image", title, description },
}

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "RantAI Agents",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Linux",
  license: LICENSE.url,
  codeRepository: REPO_URL,
  publisher: { "@type": "Organization", name: "RantAI", url: "https://www.rantai.dev", email: CONTACT_EMAIL },
}

/**
 * The landing page tells one story, top to bottom: an employee asks before
 * it acts. Three requests wait in the hero for your answer; the rest of its
 * Monday shows where it works alone and where it stops; the trust slider
 * shows how far each level lets it go; the audit log keeps every yes and
 * no; and the footer ends on one more request, yours, to install it. Every
 * claim is in ./claims.ts with its source.
 */
export default function LandingPage() {
  return (
    <div id="top" className={`${sans.variable} ${mono.variable} ag relative min-h-dvh antialiased`}>
      <a href="#main" className="fixed top-3 left-3 z-[60] -translate-y-20 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background transition-transform focus:translate-y-0">
        Skip to content
      </a>
      <SmoothScroll />
      <Navbar />
      <main id="main" tabIndex={-1} className="outline-none">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
        <Hero />
        <DaySection />
        <TrustSection />
        <AuditSection />
      </main>
      <Footer />
      {/* RantAI analytics: cookieless, counts visits only. Lives here, not in the root layout, so the app and console are never counted. */}
      <Script src="https://www.rantai.dev/a.js" data-site="agents" strategy="afterInteractive" />
    </div>
  )
}
