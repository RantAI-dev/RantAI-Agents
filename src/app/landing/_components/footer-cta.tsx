"use client"

import { useState } from "react"
import { CalendarClock, Plug, Shield, Target } from "lucide-react"

import { cn } from "@/lib/utils"
import { AUTONOMY_LEVELS, CONTACT_EMAIL, EMPLOYEE_TEMPLATES } from "../claims"
import { PillLink } from "./ui"

/**
 * The footer's call to action, Agents' own (DESIGN.md §5: designed per
 * product). The page ends where a new employee starts: pick one of the
 * product's templates (src/lib/digital-employee/templates/employee-templates
 * .ts) and its first day is drafted on the spot (trust level, schedule,
 * goals, integrations, all from the template). Then install it yourself, or
 * ask us to set that one up: the e-mail names the template.
 */
export function FooterCta() {
  const [id, setId] = useState<(typeof EMPLOYEE_TEMPLATES)[number]["id"]>("customer-support")
  const t = EMPLOYEE_TEMPLATES.find((x) => x.id === id)!
  const level = AUTONOMY_LEVELS.find((l) => l.code === t.level)!
  const subject = encodeURIComponent(`RantAI Agents: set up a ${t.name}`)

  return (
    <section aria-labelledby="footer-cta-title" className="grid grid-cols-[minmax(0,1fr)] gap-10 px-3 pt-16 min-[400px]:px-6 sm:px-10 md:pt-24 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-center lg:gap-16 lg:px-16">
      <div data-reveal>
        <h2 id="footer-cta-title" className="font-display max-w-[14ch] text-balance text-[2.25rem] leading-[1.02] font-medium tracking-[-0.04em] text-foreground sm:text-[3.4rem] lg:text-[4rem]">
          Hire your first digital employee.
        </h2>
        <p className="mt-5 max-w-[30rem] text-[15px] leading-relaxed text-muted-foreground sm:text-[17px]">Pick a role to see its first day. Install it yourself, or we set it up with you.</p>
        <div role="radiogroup" aria-label="Role" className="mt-7 flex flex-wrap gap-1.5">
          {EMPLOYEE_TEMPLATES.map((x) => (
            <button
              key={x.id}
              type="button"
              role="radio"
              aria-checked={id === x.id}
              onClick={() => setId(x.id)}
              className={cn(
                "h-10 rounded-full border px-4 text-[13.5px] transition-[background-color,border-color,color,transform] duration-200 active:scale-[0.97]",
                id === x.id ? "border-transparent bg-foreground text-background" : "border-foreground/15 text-foreground/75 hover:border-foreground/30 hover:text-foreground"
              )}
            >
              {x.name.replace(" Agent", "")}
            </button>
          ))}
        </div>
      </div>

      <div data-reveal style={{ "--i": 1 } as React.CSSProperties} className="w-full max-w-[34rem] lg:justify-self-end">
        <article key={t.id} aria-label={`${t.name}, first day`} className="ag-fade rounded-[24px] bg-(--ag-panel) p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[12px] text-muted-foreground">New employee · {t.role}</p>
              <p className="mt-1 text-[20px] leading-tight font-medium">{t.name}</p>
            </div>
            <span className="shrink-0 rounded-md bg-(--ag-sky)/15 px-2 py-1 text-[12px] font-medium text-(--ag-sky)">
              {level.code} · {level.label}
            </span>
          </div>
          <dl className="mt-5 space-y-3 text-[14px]">
            <Line icon={Shield} label="Starts as">
              {level.summary}
            </Line>
            <Line icon={CalendarClock} label="Works">
              {t.schedule ?? "When a message, task or webhook arrives"}
            </Line>
            <Line icon={Target} label="Goals">
              {t.goals.join(" · ")}
            </Line>
            <Line icon={Plug} label="Uses">
              {t.integrations.length ? t.integrations.join(", ") : "Your knowledge base and tools"}
            </Line>
          </dl>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <PillLink href="#self-host" className="sm:flex-1">
              Self-host free
            </PillLink>
            <PillLink href={`mailto:${CONTACT_EMAIL}?subject=${subject}`} variant="outline" icon="none" className="sm:flex-1">
              Set it up with us
            </PillLink>
          </div>
        </article>
      </div>
    </section>
  )
}

function Line({ icon: Icon, label, children }: { icon: typeof Shield; label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[1.25rem_5.5rem_minmax(0,1fr)] items-start gap-2 max-[400px]:grid-cols-[1.25rem_minmax(0,1fr)]">
      <Icon aria-hidden="true" className="mt-[3px] size-4 text-muted-foreground" />
      <dt className="text-muted-foreground max-[400px]:hidden">{label}</dt>
      <dd className="min-w-0 text-foreground/90">{children}</dd>
    </div>
  )
}
