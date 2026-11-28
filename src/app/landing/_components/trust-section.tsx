"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"

import { AUTONOMY_LEVELS, TOOL_RISKS, TRUST, levelFor } from "../claims"
import { Icon, type IconName } from "./icons"
import { EMPLOYEES, useStory } from "./story"

/**
 * Trust: one score, four levels (src/lib/digital-employee/trust.ts). Drag the
 * score and the product's own tools move between "runs on its own" and
 * "asks you first" by their risk class. Until the visitor drags it, the
 * slider follows their answer to the Customer Support Agent's request above.
 */

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
const EASE = "cubic-bezier(.23,1,.32,1)"
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

const TOOL_ICON: Record<string, IconName> = {
  knowledge_search: "book",
  web_search: "search",
  write_note: "note",
  create_artifact: "file",
  channel_dispatch: "inbox",
  request_credentials: "lock",
}

function Row({ t }: { t: (typeof TOOL_RISKS)[number] }) {
  return (
    <div className="ts-row" data-tool={t.tool}>
      <span className="ts-ic">
        <Icon name={TOOL_ICON[t.tool] ?? "box"} />
      </span>
      <span className="w">{t.what}</span>
      {/* Risk as signal bars plus the word: no traffic-light badge competing with the two column colours. */}
      <span className="ts-rk" data-r={t.risk}>
        <i aria-hidden="true">
          <u />
          <u />
          <u />
        </i>
        {cap(t.risk)}
      </span>
    </div>
  )
}

type Snap = { rows: Map<string, { x: number; y: number; col: string; bg: string; fg: string }>; lists: number[] }

export function TrustSection() {
  const { decisions } = useStory()
  const [score, setScore] = useState(EMPLOYEES.sup.trust)
  // Jumps (a level label, the story above) glide; dragging and arrow keys follow the hand.
  const [glide, setGlide] = useState(false)
  const [note, setNote] = useState(`Trust score · starts at ${TRUST.base}`)
  const touched = useRef(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const level = levelFor(score)
  const auto = TOOL_RISKS.filter((t) => (level.autoApprove as readonly string[]).includes(t.risk))
  const ask = TOOL_RISKS.filter((t) => !(level.autoApprove as readonly string[]).includes(t.risk))

  // When a level changes, the tools that switch columns fly there and both
  // columns grow or shrink to their new height (FLIP): where every row was,
  // and how tall each list was, is measured just before the score changes.
  const before = useRef<Snap | null>(null)
  const measure = (): Snap => {
    const panel = panelRef.current
    const snap: Snap = { rows: new Map(), lists: [] }
    if (!panel) return snap
    const base = panel.getBoundingClientRect()
    panel.querySelectorAll<HTMLElement>(".ts-row").forEach((row) => {
      const r = row.getBoundingClientRect()
      const ic = getComputedStyle(row.querySelector(".ts-ic")!)
      snap.rows.set(row.dataset.tool!, {
        x: r.left - base.left,
        y: r.top - base.top,
        col: row.closest(".ts-col")!.classList.contains("k-run") ? "run" : "ask",
        bg: ic.backgroundColor,
        fg: ic.color,
      })
    })
    panel.querySelectorAll<HTMLElement>(".ts-list").forEach((l) => snap.lists.push(l.getBoundingClientRect().height))
    return snap
  }
  useLayoutEffect(() => {
    const was = before.current
    before.current = null
    const panel = panelRef.current
    if (!was || !panel || reduced()) return
    // Stop what is still in flight, so "now" is the true resting layout.
    panel.querySelectorAll<HTMLElement>(".ts-row,.ts-list").forEach((el) => el.getAnimations().forEach((a) => a.cancel()))
    const now = measure()
    panel.querySelectorAll<HTMLElement>(".ts-list").forEach((l, i) => {
      if (Math.abs(was.lists[i] - now.lists[i]) < 1) return
      l.animate([{ height: `${was.lists[i]}px` }, { height: `${now.lists[i]}px` }], { duration: 460, easing: EASE })
    })
    panel.querySelectorAll<HTMLElement>(".ts-row").forEach((row) => {
      const a = was.rows.get(row.dataset.tool!)
      const b = now.rows.get(row.dataset.tool!)
      if (!a || !b) return
      const dx = a.x - b.x
      const dy = a.y - b.y
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
      if (a.col === b.col) {
        row.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }], { duration: 380, easing: EASE })
        return
      }
      // Crossing to the other column: lift, travel in a slight arc, set down, and take on the new colour.
      row.animate(
        [
          { transform: `translate(${dx}px,${dy}px)`, boxShadow: "0 0 0 rgb(9 11 12/0)", zIndex: 2 },
          { transform: `translate(${dx * 0.45}px,${dy * 0.45 - 14}px) scale(1.03)`, boxShadow: "0 18px 36px -16px rgb(9 11 12/.3)", zIndex: 2, offset: 0.45 },
          { transform: "none", boxShadow: "0 0 0 rgb(9 11 12/0)", zIndex: 2 },
        ],
        { duration: 540, easing: EASE },
      )
      const ic = row.querySelector<HTMLElement>(".ts-ic")
      const end = getComputedStyle(ic!)
      ic?.animate([{ backgroundColor: a.bg, color: a.fg }, { backgroundColor: end.backgroundColor, color: end.color }], { duration: 540, easing: EASE })
    })
  }, [level.code])

  const set = (v: number, smooth: boolean) => {
    if (levelFor(v).code !== level.code) before.current = measure()
    setGlide(smooth)
    setScore(v)
  }
  const move = (v: number, smooth = false) => {
    touched.current = true
    set(v, smooth)
  }

  // Follow the visitor's answer to the support agent's request, until they take the slider.
  const seen = useRef(0)
  useEffect(() => {
    const fresh = decisions.slice(seen.current)
    seen.current = decisions.length
    const mine = fresh.filter((d) => d.req === 0).at(-1)
    if (!mine || touched.current) return
    set(mine.to, true)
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
          <div className="ts-score">
            {/* A fixed slot as wide as "100", and a fixed column for the level, so dragging never moves the block. */}
            <span className="ts-num tn">{score}</span>
            <span className="ts-lv" aria-live="polite">
              {/* Keyed by level, so a new level slides in instead of the text just changing under the eye. */}
              <b key={`b${level.code}`}>
                <span className="ts-code">{level.code}</span>
                {level.label}
              </b>
              <span key={`s${level.code}`}>{level.summary}</span>
            </span>
          </div>
        </div>
        <div className="ts-slider">
          <div className="ts-track" data-glide={glide ? "" : undefined}>
            <div className="ts-rail">
              <div className="ts-fill" style={{ width: `${score}%` }} />
              {AUTONOMY_LEVELS.slice(1).map((l) => (
                <i key={l.code} className="ts-notch" style={{ left: `${l.minScore}%` }} />
              ))}
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={score}
              aria-label="Trust score"
              aria-valuetext={`${score}, ${level.code} ${level.label}`}
              onChange={(e) => move(Number(e.target.value))}
            />
            <div className="ts-thumb" style={{ left: `${score}%` }} />
          </div>
          <div className="ts-stops">
            {AUTONOMY_LEVELS.map((l) => (
              <button
                key={l.code}
                type="button"
                className={`ts-stop${l.code === level.code ? " on" : ""}${l.minScore <= score ? " past" : ""}`}
                style={{ left: `${l.minScore}%` }}
                aria-label={`${l.code} ${l.label}, from score ${l.minScore}`}
                onClick={() => move(Math.max(l.minScore, 2), true)}
              >
                <b>{l.code}</b>
                <span>
                  {l.label} · <span className="tn">{l.minScore}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
        <div className="ts-cols">
          <div className="ts-col k-run">
            <h4>
              <i />
              Runs on its own
              <span className="tn">
                {auto.length} of {TOOL_RISKS.length}
              </span>
            </h4>
            <div className="ts-list">
              {auto.map((t) => (
                <Row key={t.tool} t={t} />
              ))}
              {!auto.length && (
                <div className="ts-empty">
                  <Icon name="clock" />
                  Nothing yet. Every action waits for you.
                </div>
              )}
            </div>
          </div>
          <div className="ts-col k-ask">
            <h4>
              <i />
              Asks you first
              <span className="tn">
                {ask.length} of {TOOL_RISKS.length}
              </span>
            </h4>
            <div className="ts-list">
              {ask.map((t) => (
                <Row key={t.tool} t={t} />
              ))}
              {!ask.length && (
                <div className="ts-empty">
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
