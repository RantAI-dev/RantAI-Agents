"use client"

import { useState } from "react"
import { Check, Hand } from "lucide-react"

import { cn } from "@/lib/utils"
import { AUTONOMY_LEVELS, TOOL_RISKS, type Risk } from "../claims"
import { SectionHead } from "./ui"

/**
 * S6 — trust and the audit trail. The four levels, their minimum trust
 * score and which risk classes run without a person are AUTONOMY_LEVELS in
 * src/lib/digital-employee/trust.ts; the tools and their risk are
 * TOOL_RISK_CLASSIFICATIONS there. Pick a level and the tools re-sort into
 * "runs on its own" and "waits for you". Below, rows shaped like the
 * AuditLog model (prisma/schema.prisma: action, resource, riskLevel).
 */

const riskTone: Record<Risk | "critical", string> = {
  low: "bg-(--ag-green)/12 text-(--ag-green)",
  medium: "bg-(--ag-amber)/14 text-(--ag-amber)",
  high: "bg-(--ag-red)/14 text-(--ag-red)",
  critical: "bg-(--ag-red)/20 text-(--ag-red)",
}

const AUDIT: { at: string; who: string; action: string; resource: string; risk: Risk }[] = [
  { at: "09:44:12", who: "You", action: "approval.respond", resource: "tool:channel_dispatch", risk: "high" },
  { at: "09:42:57", who: "Support Agent", action: "tool.execute", resource: "tool:knowledge_search", risk: "low" },
  { at: "09:31:08", who: "Data Analyst", action: "tool.execute", resource: "tool:create_artifact", risk: "medium" },
  { at: "09:15:40", who: "Code Reviewer", action: "credential.access", resource: "integration:github", risk: "high" },
  { at: "09:02:03", who: "DevOps Monitor", action: "message.send", resource: "channel:slack", risk: "medium" },
]

export function GovernanceSection() {
  const [level, setLevel] = useState(1) // L2
  const lv = AUTONOMY_LEVELS[level]
  const auto = (r: Risk) => (lv.autoApprove as readonly Risk[]).includes(r)

  return (
    <section id="governance" aria-labelledby="governance-title" className="px-5 py-20 sm:px-8 sm:py-24 lg:py-32">
      <div className="mx-auto max-w-[1200px]">
        <SectionHead
          id="governance-title"
          eyebrow="Supervise"
          title="Trust is earned, one level at a time."
          lead="Set how much it may do alone. Approvals raise its trust score; promote it when it has earned more room."
          className="max-w-[44rem]"
        />

        <div className="mt-12 grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          {/* The ladder */}
          <div className="rounded-[24px] bg-(--ag-panel) p-5 sm:p-7">
            <p className="text-[13px] text-muted-foreground">Autonomy level</p>
            <div role="radiogroup" aria-label="Autonomy level" className="mt-4 flex h-[220px] items-end gap-2 sm:gap-3">
              {AUTONOMY_LEVELS.map((l, i) => (
                <button
                  key={l.code}
                  type="button"
                  role="radio"
                  aria-checked={level === i}
                  onClick={() => setLevel(i)}
                  style={{ height: `${34 + i * 22}%` }}
                  className={cn(
                    "group flex min-w-0 flex-1 flex-col justify-between rounded-2xl p-3 text-left transition-[background-color,color,transform] duration-300 ease-out active:scale-[0.98]",
                    i === level ? "bg-primary text-primary-foreground" : i < level ? "bg-(--ag-sky)/15 text-foreground hover:bg-(--ag-sky)/22" : "bg-(--ag-panel-2) text-foreground/75 hover:bg-(--ag-panel-3) hover:text-foreground"
                  )}
                >
                  <span className="text-[18px] font-semibold tabular-nums">{l.code}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] font-medium max-sm:hidden sm:text-[13.5px]">{l.label}</span>
                    <span className={cn("block text-[11px] whitespace-nowrap tabular-nums", i === level ? "text-white/80" : "text-muted-foreground")}>
                      <span className="max-sm:hidden">score </span>≥ {l.minScore}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            <p key={level} className="ag-fade mt-5 text-[15px] text-foreground">
              <span className="font-medium">{lv.label}.</span> {lv.summary}
            </p>
            <p className="mt-1 text-[13px] text-muted-foreground">Approved actions add to the score; rejected ones take from it.</p>
          </div>

          {/* Which tools wait */}
          <div className="rounded-[24px] bg-(--ag-panel) p-5 sm:p-7">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 text-[12px] text-muted-foreground">
              <span>Tool</span>
              <span className="w-[8.5rem] text-right max-sm:w-auto">At {lv.code}</span>
            </div>
            <ul className="mt-2 divide-y divide-foreground/[0.06]">
              {TOOL_RISKS.map((t) => (
                <li key={t.tool} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2">
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-[14px]">{t.what}</span>
                      <span className={cn("rounded-md px-1.5 py-0.5 text-[10.5px] font-medium", riskTone[t.risk])}>{t.risk}</span>
                    </span>
                    <code className="block truncate text-[11.5px] text-muted-foreground">{t.tool}</code>
                  </span>
                  <span
                    className={cn(
                      "flex h-7 w-[8.5rem] items-center justify-center gap-1.5 rounded-full text-[12px] font-medium transition-colors duration-300 max-sm:w-auto max-sm:px-2.5",
                      auto(t.risk) ? "bg-(--ag-green)/10 text-(--ag-green)" : "bg-(--ag-amber)/12 text-(--ag-amber)"
                    )}
                  >
                    {auto(t.risk) ? <Check aria-hidden="true" className="size-3.5" /> : <Hand aria-hidden="true" className="size-3.5" />}
                    {auto(t.risk) ? "Runs alone" : "Waits for you"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* The audit log */}
        <div className="mt-3 rounded-[24px] bg-(--ag-panel) p-5 sm:p-7">
          <div className="flex items-baseline justify-between gap-4">
            <p className="text-[15px] font-medium">Audit log</p>
            <p className="text-[12px] text-muted-foreground">What was done, by whom, and how risky it was</p>
          </div>
          <table className="mt-4 w-full table-fixed text-left text-[13px]">
            <thead className="text-[12px] text-muted-foreground">
              <tr>
                <th className="w-[6.5rem] pb-2 font-normal max-sm:w-[4.5rem]">Time</th>
                <th className="pb-2 font-normal max-md:hidden">Who</th>
                <th className="pb-2 font-normal">Action</th>
                <th className="pb-2 font-normal max-lg:hidden">Resource</th>
                <th className="w-[5.5rem] pb-2 text-right font-normal">Risk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-foreground/[0.06]">
              {AUDIT.map((r) => (
                <tr key={r.at} className="transition-colors duration-150 hover:bg-foreground/[0.03]">
                  <td className="py-2.5 tabular-nums text-muted-foreground max-sm:text-[12px]">{r.at.slice(0, 5)}<span className="max-sm:hidden">{r.at.slice(5)}</span></td>
                  <td className="truncate py-2.5 max-md:hidden">{r.who}</td>
                  <td className="truncate py-2.5">
                    <code className="text-[12px] text-foreground/85">{r.action}</code>
                  </td>
                  <td className="truncate py-2.5 max-lg:hidden">
                    <code className="text-[12px] text-muted-foreground">{r.resource}</code>
                  </td>
                  <td className="py-2.5 text-right">
                    <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", riskTone[r.risk])}>{r.risk}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
