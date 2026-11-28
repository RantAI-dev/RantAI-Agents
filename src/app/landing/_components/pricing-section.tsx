"use client"

import { useState } from "react"
import { Check } from "lucide-react"

import { cn } from "@/lib/utils"
import { CONTACT_EMAIL, EVERY_PLAN, LICENSE, PLANS } from "../claims"
import { formatIDR, PillLink, SectionHead } from "./ui"

/**
 * S9 — pricing. Self-hosting is free (GPL-3.0). The hosted tiers keep their
 * names and IDR prices from src/lib/pricing.ts, but not its per-plan limits
 * (agents, messages, knowledge base size, SSO): the product has no quotas or
 * SSO, so those wait for Evan. Every button opens an e-mail to us; nothing
 * goes to /checkout.
 */

const mail = (plan: string) => `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`RantAI Agents: ${plan} plan`)}`

export function PricingSection() {
  const [annual, setAnnual] = useState(false)
  return (
    <section id="pricing" aria-labelledby="pricing-title" className="px-5 py-20 sm:px-8 sm:py-24 lg:py-32">
      <div className="mx-auto max-w-[1200px]">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <SectionHead id="pricing-title" eyebrow="Pricing" title="Free to self-host. Or let us run it." className="max-w-[36rem]" />
          <div role="radiogroup" aria-label="Billing period" className="flex w-fit items-center rounded-full bg-(--ag-panel) p-1 text-[13px]">
            {[
              ["Monthly", false],
              ["Annual", true],
            ].map(([l, v]) => (
              <button
                key={l as string}
                type="button"
                role="radio"
                aria-checked={annual === v}
                onClick={() => setAnnual(v as boolean)}
                className={cn("h-9 rounded-full px-4 transition-[background-color,color] duration-200", annual === v ? "bg-foreground text-background" : "text-foreground/70 hover:text-foreground")}
              >
                {l as string}
              </button>
            ))}
          </div>
        </div>

        <ul className="mt-12 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <li className="flex flex-col rounded-[24px] bg-(--ag-panel) p-6">
            <p className="text-[15px] font-medium">Self-hosted</p>
            <p className="mt-1 text-[13px] text-muted-foreground">On your own servers, even air-gapped.</p>
            <p className="font-display mt-6 text-[2.2rem] leading-none font-medium tracking-[-0.03em]">Free</p>
            <p className="mt-2 text-[12.5px] text-muted-foreground">Open source, {LICENSE.name}</p>
            <PillLink href="#self-host" variant="outline" icon="none" className="mt-8 w-full">
              Install it
            </PillLink>
          </li>
          {PLANS.map((p) => {
            const hi = "highlighted" in p && p.highlighted
            return (
              <li key={p.slug} className={cn("relative flex flex-col rounded-[24px] p-6", hi ? "bg-(--ag-panel-3)" : "bg-(--ag-panel)")}>
                <p className="text-[15px] font-medium">{p.name}</p>
                <p className="mt-1 text-[13px] text-muted-foreground">{p.blurb}</p>
                <p className="mt-6 flex items-baseline gap-1.5">
                  <span className="font-display text-[2.2rem] leading-none font-medium tracking-[-0.03em] tabular-nums">{formatIDR(annual ? p.annual : p.monthly)}</span>
                </p>
                <p className="mt-2 text-[12.5px] text-muted-foreground">{annual ? "per month, billed yearly" : "per month"}</p>
                <PillLink href={mail(p.name)} variant={hi ? "solid" : "outline"} icon="none" className="mt-8 w-full">
                  Talk to us
                </PillLink>
              </li>
            )
          })}
        </ul>

        <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-6 rounded-[24px] bg-(--ag-panel) p-6 sm:p-7 lg:grid-cols-[minmax(0,0.6fr)_minmax(0,1.4fr)] lg:items-center">
          <p className="text-[15px] font-medium">
            Every plan, and every install
            <span className="mt-1 block text-[13px] font-normal text-muted-foreground">Hosted plan details are being finalised.</span>
          </p>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-2.5 sm:grid-cols-2">
            {EVERY_PLAN.map((f) => (
              <li key={f} className="flex items-start gap-2 text-[14px] text-foreground/85">
                <Check aria-hidden="true" className="mt-[3px] size-4 shrink-0 text-(--ag-sky)" />
                {f}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}
