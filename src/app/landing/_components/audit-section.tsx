"use client"

import { useEffect, useRef, useState } from "react"

import type { AuditRisk } from "../claims"
import { Icon } from "./icons"
import { EMPLOYEES, REQUESTS, riskOf, useStory, type EmpId } from "./story"

/**
 * The audit log: the morning's rows with the product's action names
 * (src/lib/digital-employee/audit.ts) and the fields every row records.
 * Each answer the visitor gives in the hero arrives at the top, lit for a
 * moment. A segmented filter narrows it to your decisions or high risk.
 */

type Row = { key: string; at: string; who: EmpId | "you"; action: string; resource: string; risk: AuditRisk; outcome: string; tone: "run" | "no" | "sys" }

const MORNING: Row[] = [
  { key: "m1", at: "09:15:40", who: "rev", action: "credential.access", resource: "integration:github", risk: "critical", outcome: "Approved", tone: "run" },
  { key: "m2", at: "09:06:12", who: "sup", action: "tool.execute", resource: "tool:knowledge_search", risk: "low", outcome: "Ran on its own · L2", tone: "sys" },
  { key: "m3", at: "09:04:57", who: "ana", action: "tool.execute", resource: "tool:create_artifact", risk: "medium", outcome: "Ran on its own · L3", tone: "sys" },
  { key: "m4", at: "09:03:08", who: "you", action: "approval.respond", resource: "tool:write_note", risk: "medium", outcome: "Rejected", tone: "no" },
  { key: "m5", at: "09:00:02", who: "sup", action: "run.start", resource: "employee:customer-support", risk: "low", outcome: "Started its shift · L2", tone: "sys" },
]

const TONE = { run: "var(--done)", no: "var(--rej)", sys: "#a7b2b5" } as const
const isHigh = (r: AuditRisk) => r === "high" || r === "critical"
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

type Filter = "all" | "you" | "high"

function Who({ who }: { who: Row["who"] }) {
  if (who === "you")
    return (
      <span className="em" role="cell">
        <span className="av you" aria-hidden="true">
          Y
        </span>
        <span>You</span>
      </span>
    )
  return (
    <span className="em" role="cell">
      <span className={`av ${who}`} aria-hidden="true">
        <Icon name={EMPLOYEES[who].icon} />
      </span>
      <span>{EMPLOYEES[who].name}</span>
    </span>
  )
}

export function AuditSection() {
  const { decisions } = useStory()
  const [filter, setFilter] = useState<Filter>("all")

  const yours: Row[] = decisions
    .map((d) => {
      const r = REQUESTS[d.req]
      return {
        key: `d${d.n}`,
        at: d.at,
        who: "you" as const,
        action: "approval.respond",
        resource: `tool:${r.tool}`,
        risk: riskOf(r.tool),
        outcome: d.ok ? "Approved" : `Rejected${d.reason ? ` · ${d.reason.toLowerCase()}` : ""}`,
        tone: d.ok ? ("run" as const) : ("no" as const),
      }
    })
    .reverse()
  const rows = [...yours, ...MORNING]

  // A new row is lit for a moment, then settles.
  const [lit, setLit] = useState<Set<string>>(new Set())
  const known = useRef(0)
  useEffect(() => {
    const fresh = decisions.slice(known.current).map((d) => `d${d.n}`)
    known.current = decisions.length
    if (!fresh.length) return
    setLit((s) => new Set([...s, ...fresh]))
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    const t = setTimeout(() => setLit((s) => new Set([...s].filter((k) => !fresh.includes(k)))), reduce ? 0 : 1800)
    return () => clearTimeout(t)
  }, [decisions])

  const shown = (r: Row) => (filter === "you" ? r.who === "you" : filter === "high" ? isHigh(r.risk) : true)
  const count = { all: rows.length, you: rows.filter((r) => r.who === "you").length, high: rows.filter((r) => isHigh(r.risk)).length }
  const FILTERS: { f: Filter; label: string }[] = [
    { f: "all", label: "All" },
    { f: "you", label: "Your decisions" },
    { f: "high", label: "High risk" },
  ]

  return (
    <section className="sec wrap" id="audit" aria-labelledby="audit-title">
      <div className="au-head">
        <div>
          <p className="eyebrow">Audit log</p>
          <h2 className="h2" id="audit-title">
            Every yes and no is written down.
          </h2>
        </div>
        <div className="segc" role="group" aria-label="Filter the log">
          {FILTERS.map(({ f, label }) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {label}
              <span className="tn">{count[f]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="tbl" role="table" aria-label="Audit log, Monday">
        <div className="tr th" role="row">
          {["Time", "Who", "Action", "Resource", "Risk", "Outcome"].map((h) => (
            <span key={h} role="columnheader">
              {h}
            </span>
          ))}
        </div>
        {rows.map((r) => (
          <div key={r.key} className={`tr td${lit.has(r.key) ? " new" : ""}`} role="row" hidden={!shown(r)}>
            <span className="t tn" role="cell">
              {r.at}
            </span>
            <Who who={r.who} />
            <span className="tool act" role="cell">
              {r.action}
            </span>
            <span className="rs" role="cell">
              {r.resource}
            </span>
            <span className="rk" role="cell">
              <span className={`risk ${r.risk}`}>{cap(r.risk)}</span>
            </span>
            <span className="out" role="cell" style={{ "--c": TONE[r.tone] } as React.CSSProperties}>
              <i />
              {r.outcome}
            </span>
          </div>
        ))}
      </div>
      <p className="tbl-f">Monday · action, resource, risk level, employee, user and time on every row</p>
    </section>
  )
}
