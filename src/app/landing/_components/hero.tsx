"use client"

import { useEffect, useLayoutEffect, useRef } from "react"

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
        <h4>
          <Icon name="file" />
          Review: pull request #214
        </h4>
        <ul>
          <li>3 files changed, tests pass.</li>
          <li>One missing null check in the payment handler.</li>
          <li>Suggested fix is in the summary.</li>
        </ul>
      </div>
    )
  return (
    <div className="doc">
      <h4>
        <Icon name="lock" />
        Reporting database
      </h4>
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
      <h3>{r.title}</h3>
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

export function Hero() {
  return (
    <section className="hero wrap" aria-labelledby="hero-title">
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
