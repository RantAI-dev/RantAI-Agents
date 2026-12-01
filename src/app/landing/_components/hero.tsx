"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"

import { LICENSE } from "../claims"
import { si_github, si_whatsapp } from "./brand-paths"
import { Brand, DoubleTick, Icon } from "./icons"
import { PillLink } from "./ui"
import { EMPLOYEES, REJECT_REASONS, REQUESTS, cancelReject, decide, replay, startReject, useStory, type CardState } from "./story"

/**
 * The hero is the product's core moment: an employee asks before it acts.
 * Three real requests wait in a stack; Approve (A) or Reject (R, then 1–3
 * for why, Esc to go back) answers the one on top, its trust score moves by
 * the product's weights, and the next one comes up. Every answer also lands
 * in the day, the trust slider and the audit log below (story.ts).
 */


function Preview({ i }: { i: number }) {
  if (i === 0)
    return (
      <div className="wa">
        <p className="k">
          <Brand mark={si_whatsapp} />
          To the customer on ticket #4821
        </p>
        <div className="wa-b">
          Hi, your refund is approved. It goes back to your card within 5–7 working days. Sorry for the trouble.
          <span className="wa-t">
            09:15
            <Icon name="clock" className="tick-wait" />
            <DoubleTick className="tick-ok" />
          </span>
        </div>
      </div>
    )
  if (i === 1)
    return (
      <div className="doc">
        <h3>
          <Icon name="file" />
          Review: pull request #214
        </h3>
        <ul>
          <li>3 files changed, tests pass.</li>
          <li>One missing null check in the payment handler.</li>
          <li>Suggested fix is in the summary.</li>
        </ul>
      </div>
    )
  return (
    <div className="doc">
      <h3>
        <Icon name="lock" />
        Reporting database
      </h3>
      <ul>
        <li>Read access only.</li>
        <li>For the Daily Report, every day at 08:00.</li>
      </ul>
      <div className="scope">
        <span className="pill neu">read-only</span>
        <span className="pill neu">1 schedule</span>
      </div>
    </div>
  )
}

const WHY = [
  {
    text: "Messages to customers are high risk. This order is 12 days old, inside the 30-day refund window.",
    src: (
      <span className="fi">
        <Icon name="file" />
      </span>
    ),
    name: "Refund policy.pdf",
    page: "p. 3",
  },
  {
    text: "Creating a document is medium risk. At L2 it asks. At L3 it would run on its own.",
    src: (
      <span className="fi gh">
        <Brand mark={si_github} style={{ width: 12, height: 12 }} />
      </span>
    ),
    name: "Pull request #214",
    page: "3 files",
  },
  {
    text: "Credentials are high risk. Even at L3 it asks you first.",
    src: (
      <span className="fi md">
        <Icon name="file" />
      </span>
    ),
    name: "HEARTBEAT.md",
    page: "Daily Report",
  },
]

/** Which team the employee works for, and when it asked. The channel is already plain from the preview. */
const TEAM = ["Support team", "Engineering", "Operations"]

function RequestCard({ i, pos, card }: { i: number; pos: string; card: CardState }) {
  const r = REQUESTS[i]
  const emp = EMPLOYEES[r.emp]
  const decided = card.status === "ok" || card.status === "no"
  const top = pos === "0"
  const rejecting = card.status === "rejecting"

  // Once answered, its buttons go away: keep keyboard focus on the card so it can follow the queue.
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (decided && el && el !== document.activeElement && el.contains(document.activeElement)) el.focus({ preventScroll: true })
  }, [decided])

  return (
    <article
      ref={ref}
      className={`req${card.status === "wait" ? "" : ` ${card.status}`}`}
      data-pos={pos}
      data-i={i}
      tabIndex={top ? 0 : -1}
      inert={!top}
      aria-label={`Approval request ${i + 1} of ${REQUESTS.length}, from ${emp.name}`}
    >
      <div className="req-h">
        <span className={`av ${r.emp}`}>
          <Icon name={emp.icon} />
          <i className="st" />
        </span>
        <div className="who">
          <b>{emp.name}</b>
          <small>
            {TEAM[i]}
            <span className="sep">·</span>
            <time className="tn">{r.time}</time>
          </small>
        </div>
        <div className="req-r">
          <span className={`pill ${card.status === "ok" ? "ok" : card.status === "no" ? "no" : "wait"}`}>
            {card.status === "ok" ? "Approved" : card.status === "no" ? "Rejected" : "Waiting"}
          </span>
        </div>
      </div>
      <h2>{r.title}</h2>
      <div className="req-b">
        <div>
          <Preview i={i} />
        </div>
        <div className="why">
          <p className="k">
            <Icon name="book" />
            Why it asks
          </p>
          <p>{WHY[i].text}</p>
          <span className="src">
            {WHY[i].src}
            <span className="nm">{WHY[i].name}</span>
            <span className="pg">{WHY[i].page}</span>
          </span>
        </div>
      </div>
      <div className="req-f">
        <div className="q">
          <span className="seg" aria-hidden="true">
            {REQUESTS.map((_, k) => (
              <i key={k} className={k === i ? "on" : k < i ? "done" : undefined} />
            ))}
          </span>
          <span className="tn">
            {i + 1} of {REQUESTS.length} waiting
          </span>
        </div>
        <div className="reasons" role="group" aria-label="Why not?">
          <span className="rq">Why not?</span>
          {REJECT_REASONS.map((why, k) => (
            <button key={why} type="button" onClick={() => decide(i, false, why)}>
              {why} <kbd>{k + 1}</kbd>
            </button>
          ))}
        </div>
        <div className="stamp" role="status">
          {card.status === "ok" && (
            <>
              <Icon name="check" />
              Approved by you
              <span>
                · {r.done} · trust {card.from} → {card.to} · logged
              </span>
            </>
          )}
          {card.status === "no" && (
            <>
              <Icon name="x" />
              Rejected{card.reason ? `: ${card.reason.toLowerCase()}` : ""}
              <span>
                · trust {card.from} → {card.to} · logged
              </span>
            </>
          )}
        </div>
        <div className="acts">
          <button type="button" className="b b-gh danger" data-b="no" onClick={() => startReject(i)}>
            <Icon name="x" />
            Reject
            <kbd>R</kbd>
          </button>
          <button type="button" className="b b-pri" data-b="ok" onClick={() => decide(i, true)}>
            <Icon name="check" />
            Approve
            <kbd>A</kbd>
          </button>
        </div>
      </div>
    </article>
  )
}

function Queue() {
  const { cur, cards } = useStory()
  const stackRef = useRef<HTMLDivElement>(null)
  const done = cur >= REQUESTS.length

  // A new card on top: keyboard focus follows the queue.
  const lastCur = useRef(cur)
  useLayoutEffect(() => {
    if (lastCur.current === cur) return
    lastCur.current = cur
    const stack = stackRef.current
    if (!stack || !stack.contains(document.activeElement)) return
    const next = done ? stack.querySelector<HTMLElement>("[data-replay]") : stack.querySelector<HTMLElement>(`.req[data-i="${cur}"]`)
    next?.focus({ preventScroll: true })
  }, [cur, done])

  // A answers yes, R asks why (1–3 picks, Esc goes back), while the stack is on screen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const stack = stackRef.current
      if (!stack || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      if ((e.target as HTMLElement | null)?.closest?.("input,textarea,select,[contenteditable]")) return
      const r = stack.getBoundingClientRect()
      if (!(r.top < window.innerHeight - 120 && r.bottom > 160)) return
      const i = lastCur.current
      if (i >= REQUESTS.length) return
      const k = e.key.toLowerCase()
      const rejecting = stack.querySelector(`.req[data-i="${i}"]`)?.classList.contains("rejecting")
      if (k === "a") {
        e.preventDefault()
        decide(i, true)
      } else if (k === "r") {
        e.preventDefault()
        startReject(i)
      } else if (rejecting && (k === "1" || k === "2" || k === "3")) {
        decide(i, false, REJECT_REASONS[+k - 1])
      } else if (k === "escape" && rejecting) {
        cancelReject(i)
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])

  return (
    <div className="stack" ref={stackRef}>
      {REQUESTS.map((r, i) => {
        const p = i - cur
        const pos = p < 0 ? "gone" : p > 2 ? "hide" : String(p)
        return <RequestCard key={i} i={i} pos={pos} card={cards[i]} />
      })}
      <div className={`caught${done ? " on" : ""}`} inert={!done}>
        <div>
          <span className="ck">
            <Icon name="check" />
          </span>
          <b>All caught up.</b>
          <p>Your team keeps working on everything else.</p>
          <div className="row">
            <a className="b b-gh" href="#audit">
              See the audit log
            </a>
            <button
              type="button"
              className="b b-gh"
              data-replay
              onClick={() => {
                replay()
                requestAnimationFrame(() => stackRef.current?.querySelector<HTMLElement>('.req[data-i="0"]')?.focus({ preventScroll: true }))
              }}
            >
              Show the requests again
            </button>
          </div>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {done ? "All caught up." : cards[cur]?.status === "ok" ? "Approved." : cards[cur]?.status === "no" ? "Rejected." : ""}
      </p>
    </div>
  )
}

const mins = (t: string) => {
  const [h, m] = t.split(":").map(Number)
  return h * 60 + m
}

/**
 * The working day behind the hero, as in the calendar further down: faint
 * hour lines from 08:00 (under the buttons, so the headline stays on a clean
 * page), the hour in the left margin, and a dark "now" line through the top
 * card's header at that request's time (09:15, then 09:16, 09:18). The lines
 * are placed from the card's header once the page has laid out, and again
 * when it resizes; without JavaScript the hero is simply white.
 */
function DayGrid() {
  const { cur } = useStory()
  const at = REQUESTS[Math.min(cur, REQUESTS.length - 1)].time
  const [box, setBox] = useState<{ head: number; height: number; hh: number } | null>(null)
  // Its own element finds the hero (a parent's ref is not attached yet when a child's layout effect runs).
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const hero = ref.current?.closest<HTMLElement>(".hero")
    if (!hero) return
    const place = () => {
      const head = hero.querySelector<HTMLElement>(".req[data-pos='0'] .who small, .req .who small")
      if (!head) return
      // Layout offsets, not on-screen boxes: a card mid-way through its
      // entrance (translate + scale) would put the line a few pixels off.
      let y = head.offsetHeight / 2
      for (let el: HTMLElement | null = head; el && el !== hero; el = el.offsetParent as HTMLElement | null) y += el.offsetTop
      setBox({ head: y, height: hero.offsetHeight + 40, hh: window.innerWidth < 1024 ? 52 : 64 })
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(hero)
    return () => ro.disconnect()
  }, [])

  if (!box) return <div className="hg" aria-hidden="true" ref={ref} />
  const { head, height, hh } = box
  // The hour lines slide so the current request's minute sits on the header.
  const y = (t: number) => head + ((t - mins(at)) / 60) * hh
  const y8 = y(8 * 60)
  const mask = `linear-gradient(to bottom,transparent ${y8 - 48}px,#000 ${y8 + 8}px,#000 ${Math.round(height * 0.72)}px,transparent ${height}px)`
  const hours: number[] = []
  for (let h = 8; h < 24 && y(h * 60) <= height; h++) hours.push(h)
  return (
    <div className="hg" aria-hidden="true" ref={ref} style={{ maskImage: mask, WebkitMaskImage: mask }}>
      {hours.map((h) => (
        <div key={h} className="hg-h" style={{ transform: `translateY(${y(h * 60)}px)` }}>
          {/* The hour the "now" label would sit on steps aside. */}
          <span data-hid={Math.abs(y(h * 60) - head) < 18 || undefined}>{String(h).padStart(2, "0")}:00</span>
        </div>
      ))}
      <div className="hg-now" style={{ transform: `translateY(${head}px)` }}>
        <span>{at}</span>
        <i />
      </div>
    </div>
  )
}

export function Hero() {
  return (
    <section className="hero wrap" aria-labelledby="hero-title">
      <DayGrid />
      <h1 id="hero-title">Nothing risky happens until you say yes.</h1>
      <p className="lead">Open-source AI employees for support, ops and engineering teams.</p>
      <div className="ctas">
        <PillLink href="#get" className="h-12 px-6 text-[15px]">
          Self-host free
        </PillLink>
        <PillLink href="#get" variant="outline" icon="none" className="h-12 px-6 text-[15px]">
          Talk to us
        </PillLink>
      </div>
      <p className="fine">
        <span>{LICENSE.name}</span>
        <span className="sep">·</span>
        <span>Runs on your servers, even air-gapped</span>
      </p>
      <Queue />
    </section>
  )
}
