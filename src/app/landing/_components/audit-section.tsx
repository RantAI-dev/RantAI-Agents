"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"

import type { AuditRisk } from "../claims"
import { Icon } from "./icons"
import { EMPLOYEES, REQUESTS, riskOf, useStory, type EmpId } from "./story"

/**
 * The audit log: the morning's rows with the product's action names
 * (src/lib/digital-employee/audit.ts) and the fields every row records.
 * Each answer the visitor gives in the hero arrives at the top, lit for a
 * moment. A segmented filter narrows it to your decisions or high risk.
 *
 * Motion (none with reduced motion): the rows come in with a short stagger
 * the first time the log is on screen; the filter's pill slides to the
 * chosen option and rows fold away or open up, so the table's height moves
 * instead of snapping; a new decision opens a row at the top, pushing the
 * others down; counts tick when they change.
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

  // The log comes in once, the first time it is on screen; after that, rows only move when something changes.
  const tblRef = useRef<HTMLDivElement>(null)
  // "ssr": as rendered on the server, rows visible (the page reads without JavaScript).
  const [seen, setSeen] = useState<"ssr" | "no" | "in" | "done">("ssr")
  const [onScreen, setOnScreen] = useState(false)
  useEffect(() => {
    const el = tblRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    // Already on screen when the page loads (a reload halfway down): no entrance.
    setSeen(r.top < window.innerHeight && r.bottom > 0 ? "done" : "no")
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { rootMargin: "0px 0px -15% 0px" })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    if (!onScreen || seen !== "no") return
    setSeen("in")
    const t = setTimeout(() => setSeen("done"), 900)
    return () => clearTimeout(t)
  }, [onScreen, seen])

  // Rows that appear after the first paint (your decisions) open up at the top.
  const known = useRef<Set<string> | null>(null)
  const fresh = known.current ? new Set(rows.filter((r) => !known.current!.has(r.key)).map((r) => r.key)) : new Set<string>()
  useEffect(() => {
    known.current = new Set(rows.map((r) => r.key))
  })

  // A new row is lit for a moment once the log is on screen, then settles.
  const [lit, setLit] = useState<Set<string>>(new Set())
  const pending = useRef<string[]>([])
  const counted = useRef(0)
  useEffect(() => {
    pending.current.push(...decisions.slice(counted.current).map((d) => `d${d.n}`))
    counted.current = decisions.length
    if (!onScreen || !pending.current.length) return
    const now = pending.current
    pending.current = []
    setLit((s) => new Set([...s, ...now]))
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    setTimeout(() => setLit((s) => new Set([...s].filter((k) => !now.includes(k)))), reduce ? 0 : 1800)
  }, [decisions, onScreen])

  const shown = (r: Row) => (filter === "you" ? r.who === "you" : filter === "high" ? isHigh(r.risk) : true)
  const count = { all: rows.length, you: rows.filter((r) => r.who === "you").length, high: rows.filter((r) => isHigh(r.risk)).length }
  const FILTERS: { f: Filter; label: string }[] = [
    { f: "all", label: "All" },
    { f: "you", label: "Your decisions" },
    { f: "high", label: "High risk" },
  ]

  // The selected pill is one shared piece that slides to the chosen option.
  const segRef = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null)
  useLayoutEffect(() => {
    const seg = segRef.current
    if (!seg) return
    const place = () => {
      const b = seg.querySelector<HTMLElement>("button[aria-pressed=true]")
      if (b) setPill({ x: b.offsetLeft, w: b.offsetWidth })
    }
    place()
    const ro = new ResizeObserver(place)
    seg.querySelectorAll("button").forEach((b) => ro.observe(b))
    return () => ro.disconnect()
  }, [filter])

  return (
    <section className="sec wrap" id="audit" aria-labelledby="audit-title">
      <div className="au-head">
        <div>
          <p className="eyebrow">Audit log</p>
          <h2 className="h2" id="audit-title">
            Every yes and no is written down.
          </h2>
        </div>
        <div className={`segc${pill ? " live" : ""}`} role="group" aria-label="Filter the log" ref={segRef}>
          {pill && <span className="segc-pill" aria-hidden="true" style={{ transform: `translateX(${pill.x}px)`, width: pill.w }} />}
          {FILTERS.map(({ f, label }) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {label}
              <span className="ct">
                <span key={count[f]}>{count[f]}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className={`tbl${seen === "no" ? " wait" : seen === "in" ? " in" : ""}`} role="table" aria-label="Audit log, Monday" ref={tblRef}>
        <div className="tr th" role="row">
          {["Time", "Who", "Action", "Resource", "Risk", "Outcome"].map((h) => (
            <span key={h} role="columnheader">
              {h}
            </span>
          ))}
        </div>
        {rows.map((r, i) => (
          // Each row folds in its own wrapper, so the table's height moves with it.
          <div key={r.key} className={`trw${fresh.has(r.key) ? " fresh" : ""}`} data-off={!shown(r) || undefined} inert={!shown(r)} style={{ "--i": i } as React.CSSProperties}>
            <div>
          <div className={`tr td${lit.has(r.key) ? " new" : ""}`} role="row" tabIndex={shown(r) ? 0 : -1} aria-hidden={!shown(r) || undefined}>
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
            </div>
          </div>
        ))}
      </div>
      <p className="tbl-f">Monday · action, resource, risk level, employee, user and time on every row</p>
    </section>
  )
}
