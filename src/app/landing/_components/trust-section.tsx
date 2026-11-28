"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"

import { AUTONOMY_LEVELS, TOOL_RISKS, TRUST, levelFor } from "../claims"
import { Icon } from "./icons"
import { EMPLOYEES, useStory } from "./story"

/**
 * Trust: one score, four levels (src/lib/digital-employee/trust.ts). Drag the
 * score and the product's own tools move between "runs on its own" and
 * "asks you first" by their risk class. Until the visitor drags it, the
 * slider follows their answer to the Customer Support Agent's request above.
 */

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

function Row({ t }: { t: (typeof TOOL_RISKS)[number] }) {
  return (
    <div className="trow" data-tool={t.tool}>
      <span className="w">{t.what}</span>
      <span className={`risk ${t.risk}`}>{cap(t.risk)}</span>
    </div>
  )
}

export function TrustSection() {
  const { decisions } = useStory()
  const [score, setScore] = useState(EMPLOYEES.sup.trust)
  const [note, setNote] = useState(`Trust score · starts at ${TRUST.base}`)
  const touched = useRef(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const level = levelFor(score)
  const auto = TOOL_RISKS.filter((t) => (level.autoApprove as readonly string[]).includes(t.risk))
  const ask = TOOL_RISKS.filter((t) => !(level.autoApprove as readonly string[]).includes(t.risk))

  // When a level changes, the tools that switch columns glide there (FLIP):
  // where each row was is measured just before the score changes.
  const before = useRef<Map<string, { x: number; y: number }> | null>(null)
  const measure = () => {
    const panel = panelRef.current
    const map = new Map<string, { x: number; y: number }>()
    if (!panel) return map
    const base = panel.getBoundingClientRect()
    panel.querySelectorAll<HTMLElement>(".trow").forEach((row) => {
      const r = row.getBoundingClientRect()
      map.set(row.dataset.tool!, { x: r.left - base.left, y: r.top - base.top })
    })
    return map
  }
  useLayoutEffect(() => {
    const was = before.current
    before.current = null
    if (!was || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const now = measure()
    panelRef.current?.querySelectorAll<HTMLElement>(".trow").forEach((row) => {
      const a = was.get(row.dataset.tool!)
      const b = now.get(row.dataset.tool!)
      if (!a || !b || (a.x === b.x && a.y === b.y)) return
      row.animate([{ transform: `translate(${a.x - b.x}px,${a.y - b.y}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(.23,1,.32,1)" })
    })
  }, [level.code])

  const move = (v: number) => {
    touched.current = true
    if (levelFor(v).code !== level.code) before.current = measure()
    setScore(v)
  }

  // Follow the visitor's answer to the support agent's request, until they take the slider.
  const seen = useRef(0)
  useEffect(() => {
    const fresh = decisions.slice(seen.current)
    seen.current = decisions.length
    const mine = fresh.filter((d) => d.req === 0).at(-1)
    if (!mine || touched.current) return
    if (levelFor(mine.to).code !== levelFor(score).code) before.current = measure()
    setScore(mine.to)
    setNote(`Trust score · ${mine.ok ? `your approval above added ${TRUST.approvalAccepted}` : `your rejection above took ${-TRUST.approvalRejected}`}`)
  }, [decisions])

  return (
    <section className="sec wrap trust-sec" id="trust" aria-labelledby="trust-title">
      <div className="head">
        <p className="eyebrow">Trust</p>
        <h2 className="h2" id="trust-title">
          It starts as an observer. It earns the rest.
        </h2>
        <p className="lead">
          <span className="dk">
            Every yes adds {TRUST.approvalAccepted} to its trust score, every no takes {-TRUST.approvalRejected}. Drag the score to see what it may do alone.
          </span>
          <span className="ph">
            Each yes adds {TRUST.approvalAccepted}, each no takes {-TRUST.approvalRejected}. Drag to see what it may do alone.
          </span>
        </p>
      </div>
      <div className="tp" ref={panelRef}>
        <div className="tp-top">
          <div className="req-h">
            <span className="av sup">
              <Icon name="headset" />
            </span>
            <div className="who">
              <b>{EMPLOYEES.sup.name}</b>
              <small>{note}</small>
            </div>
          </div>
          <div className="score">
            {/* A fixed slot as wide as "100", and a fixed column for the level, so dragging never moves the block. */}
            <span className="num">{score}</span>
            <span className="lv" aria-live="polite">
              <b>
                {level.code} · {level.label}
              </b>
              <span>{level.summary}</span>
            </span>
          </div>
        </div>
        <div className="track">
          <div className="rail" />
          <div className="fill" style={{ width: `${score}%` }} />
          <input
            type="range"
            min={0}
            max={100}
            value={score}
            aria-label="Trust score"
            aria-valuetext={`${score}, ${level.code} ${level.label}`}
            onChange={(e) => move(Number(e.target.value))}
          />
          <div className="thumb" style={{ left: `${score}%` }} />
          {AUTONOMY_LEVELS.map((l) => (
            <button
              key={l.code}
              type="button"
              className={`stop${l.code === level.code ? " on" : ""}`}
              style={{ left: `${l.minScore}%` }}
              aria-label={`${l.code} ${l.label}, from score ${l.minScore}`}
              onClick={() => move(Math.max(l.minScore, 2))}
            >
              <b>{l.code}</b>
              <span>
                {l.label} · {l.minScore}
              </span>
            </button>
          ))}
        </div>
        <div className="cols">
          <div className="col k-run">
            <h4>
              <i />
              Runs on its own
              <span className="tn">
                {auto.length} of {TOOL_RISKS.length}
              </span>
            </h4>
            <div>
              {auto.map((t) => (
                <Row key={t.tool} t={t} />
              ))}
              {!auto.length && (
                <div className="empty">
                  <Icon name="clock" />
                  Nothing yet. Every action waits for you.
                </div>
              )}
            </div>
          </div>
          <div className="col k-ask">
            <h4>
              <i />
              Asks you first
              <span className="tn">
                {ask.length} of {TOOL_RISKS.length}
              </span>
            </h4>
            <div>
              {ask.map((t) => (
                <Row key={t.tool} t={t} />
              ))}
              {!ask.length && (
                <div className="empty">
                  <Icon name="check" />
                  Nothing. Only critical exceptions reach you.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
