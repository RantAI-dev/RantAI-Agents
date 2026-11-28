import type { Metadata } from "next"
import { Funnel_Display, Funnel_Sans, Geist_Mono } from "next/font/google"
import localFont from "next/font/local"

import "./landing.css"
import { CONTACT_EMAIL, LICENSE, REPO_URL } from "./claims"
import { Navbar } from "./_components/navbar"
import { Hero } from "./_components/hero"
import { BuilderSection } from "./_components/builder-section"
import { KnowledgeSection } from "./_components/knowledge-section"
import { WorkflowSection } from "./_components/workflow-section"
import { ChannelsSection } from "./_components/channels-section"
import { GovernanceSection } from "./_components/governance-section"
import { IntegrationsSection } from "./_components/integrations-section"
import { SelfHostSection } from "./_components/selfhost-section"
import { PricingSection } from "./_components/pricing-section"
import { FaqSection, FAQ } from "./_components/faq-section"
import { Footer } from "./_components/footer"

// Display type for headings, its sans sibling for text (both OFL-1.1, self-hosted by next/font).
const display = Funnel_Display({ subsets: ["latin"], weight: ["500", "600"], variable: "--font-ag-display", display: "swap" })
const sans = Funnel_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-ag-sans", display: "swap" })
// Terminals and code only, so it is not preloaded ahead of the hero's text.
const mono = Geist_Mono({ subsets: ["latin"], weight: ["400"], variable: "--font-ag-mono", display: "swap", preload: false })
// The console mocks use the product's own font (src/app/layout.tsx).
const app = localFont({
  src: [
    { path: "../fonts/poppins/Poppins-400.ttf", weight: "400", style: "normal" },
    { path: "../fonts/poppins/Poppins-500.ttf", weight: "500", style: "normal" },
    { path: "../fonts/poppins/Poppins-600.ttf", weight: "600", style: "normal" },
  ],
  variable: "--font-ag-app",
  display: "swap",
  preload: false,
})

const title = "RantAI Agents: digital employees that ask before they act"
const description =
  "Open-source AI workers for support, ops and engineering teams. Each runs in an isolated workspace, earns trust level by level, and waits for your approval on anything risky. Self-host it, even air-gapped."

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  openGraph: { type: "website", siteName: "RantAI Agents", title, description },
  twitter: { card: "summary_large_image", title, description },
}

const jsonLd = [
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "RantAI Agents",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Linux",
    license: LICENSE.url,
    codeRepository: REPO_URL,
    publisher: { "@type": "Organization", name: "RantAI", url: "https://www.rantai.dev", email: CONTACT_EMAIL },
  },
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
  },
]

/**
 * The landing page tells one story, top to bottom: hiring a digital
 * employee. You meet one at work (hero), onboard it (builder), give it the
 * knowledge it needs, the process it follows and the customers it serves,
 * supervise it as it earns trust, connect its tools, and own the whole
 * thing on your servers. Every claim is in ./claims.ts with its source.
 */
export default function LandingPage() {
  return (
    <div className={`${display.variable} ${sans.variable} ${mono.variable} ${app.variable} ag relative min-h-dvh antialiased`}>
      <a href="#main" className="fixed top-3 left-3 z-[60] -translate-y-20 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background transition-transform focus:translate-y-0">
        Skip to content
      </a>
      <Navbar />
      <main id="main" tabIndex={-1} className="outline-none">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
        <Hero />
        <BuilderSection />
        <KnowledgeSection />
        <WorkflowSection />
        <ChannelsSection />
        <GovernanceSection />
        <IntegrationsSection />
        <SelfHostSection />
        <PricingSection />
        <FaqSection />
      </main>
      <Footer />
    </div>
  )
}
