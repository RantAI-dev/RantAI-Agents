"use client"

import { useEffect, useRef, useState } from "react"

import { WORKSPACE_FILE_ROLES } from "../claims"
import { si_gmail } from "./brand-paths"
import { Brand, Icon } from "./icons"
import { decide, useStory } from "./story"

/**
 * "A day at work": the rest of the Customer Support Agent's Monday, from
 * the shift starting to the day's tally. On a desktop a sticky calendar day
 * beside it shows every moment as an event, with a "now" line that follows
 * your scroll; an event jumps to its moment on click. The 09:15 moment is the
 * request at the top of the page, so it (and its event) follow your answer.
 */

type Kind = "sys" | "run" | "ask" | "hand"
/** `s` is the calendar event's short title, `d` its length in minutes (long enough to read). */
type Moment = { t: string; k: Kind; h: string; s: string; d: number; m: React.ReactNode; ui: React.ReactNode }

const Sep = () => <span className="sep">·</span>

const TICKETS = [
  { n: "#4821", t: "Refund for a damaged order", tag: "Refund", at: "08:41", reading: true },
  { n: "#4822", t: "Where is my package?", tag: "Delivery", at: "08:47" },
  { n: "#4823", t: "Change the delivery address", tag: "Address", at: "08:52" },
  { n: "#4824", t: "Card charged twice", tag: "Billing", at: "08:58" },
]

/** The console's "Pending approvals" row for the 09:15 request; its buttons answer the hero's first card. */
function PendingApproval() {
  const { cur, cards, decisions } = useStory()
  const live = cur === 0 && (cards[0].status === "wait" || cards[0].status === "rejecting")
  // Your latest answer to it, if any.
  const last = decisions.findLast((d) => d.req === 0)
  return (
    <>
      <div className="snip-h">
        <Icon name="shield" />
        Pending approvals
      </div>
      <div className="pend">
        <div className="pend-h">
          <div>
            <b>Send this reply to a customer?</b>
            <p>Refund approved, back to the card within 5–7 working days.</p>
          </div>
          <time className="tn">09:15</time>
        </div>
        <div className="bt">
          <span className="bt-a">
            <button type="button" className="b sm b-gh" disabled={!live} onClick={() => decide(0, false)}>
              <Icon name="x" />
              Reject
            </button>
            <button type="button" className="b sm b-pri" disabled={!live} onClick={() => decide(0, true)}>
              <Icon name="check" />
              Approve
            </button>
          </span>
        </div>
      </div>
      {/* Until you answer, the day shows how it went; then it shows your answer. */}
      {!last || last.ok ? (
        <div className="res">
          <Icon name="check" />
          Approved by you at {last ? last.at.slice(0, 5) : "09:21"}
          <span>· reply sent on WhatsApp</span>
        </div>
      ) : (
        <div className="res no">
          <Icon name="x" />
          Rejected by you at {last.at.slice(0, 5)}
          <span>· it did not send the reply</span>
        </div>
      )}
    </>
  )
}

const DAY: Moment[] = [
  {
    t: "09:00",
    k: "sys",
    h: "Started its shift.",
    s: "Starts shift",
    d: 45,
    m: (
      <>
        Own container
        <Sep />
        its own files
      </>
    ),
    ui: (
      <>
        <div className="snip-h">
          <Icon name="box" />
          Workspace
        </div>
        <div className="snip-b">
          {WORKSPACE_FILE_ROLES.map((f) => (
            <div className="row" key={f.file}>
              <span className="fn">{f.file}</span>
              <span className="d">{f.what}</span>
              <span className="ok">
                <Icon name="check" />
                Loaded
              </span>
            </div>
          ))}
        </div>
      </>
    ),
  },
  {
    t: "09:02",
    k: "run",
    h: "Read 14 new tickets.",
    s: "Reads tickets",
    d: 58,
    m: <>On its own</>,
    ui: (
      <>
        <div className="snip-h">
          <Icon name="inbox" />
          Inbox
          <span className="r">
            <Brand mark={si_gmail} style={{ width: 14, height: 14, color: "#ea4335" }} />
            Gmail
          </span>
        </div>
        <div className="snip-b">
          {TICKETS.map((r) => (
            <div className={r.reading ? "row reading" : "row"} key={r.n}>
              <span className="n tn">{r.n}</span>
              <span className="t">{r.t}</span>
              <span className={`pill ${r.reading ? "blu" : "neu"}`}>{r.reading ? "Reading" : r.tag}</span>
              <time className="tn">{r.at}</time>
            </div>
          ))}
        </div>
      </>
    ),
  },
  {
    t: "09:06",
    k: "run",
    h: "Found the answer in your own files.",
    s: "Finds answer",
    d: 49,
    m: <>Low risk, so it ran on its own</>,
    ui: (
      <div className="kb">
        <div>
          <div className="qf">
            <Icon name="search" />
            refund damaged order
          </div>
          <p className="ans">
            Damaged items can be refunded <mark>within 30 days of delivery</mark>, to the original payment method.<sup>1</sup>
          </p>
          <span className="src">
            <span className="fi">
              <Icon name="file" />
            </span>
            <span className="nm">Refund policy.pdf</span>
            <span className="pg">p. 3</span>
          </span>
        </div>
        <div className="page" aria-hidden="true">
          <b />
          <i />
          <i style={{ width: "92%" }} />
          <i style={{ width: "80%" }} />
          <i />
          <i className="hl" />
          <i className="hl" style={{ width: "70%" }} />
          <i style={{ width: "88%" }} />
          <i />
          <i style={{ width: "60%" }} />
        </div>
      </div>
    ),
  },
  {
    t: "09:15",
    k: "ask",
    h: "Asked you before replying to a customer.",
    s: "Asks to reply",
    d: 45,
    m: (
      <>
        High risk, so it waited for you
        <Sep />
        the request at the top of this page
      </>
    ),
    ui: <PendingApproval />,
  },
  {
    t: "11:20",
    k: "hand",
    h: "Handed an upset customer to a person.",
    s: "Hands off to a person",
    d: 50,
    m: <>A teammate took over in the same chat</>,
    ui: (
      <>
        <div className="snip-h">
          <Icon name="hand" />
          Live chat
        </div>
        <div className="chat">
          <div className="msg in">
            <small>Customer</small>This is the third time I am asking about this order.
          </div>
          <div className="msg out ai">
            <small>Customer Support Agent</small>I&apos;m sorry. I&apos;m bringing in a teammate who can help right away.
          </div>
          <p className="sysline">Handed to a person · 11:20</p>
          <div className="msg out mate">
            <small>Teammate</small>Hi, I&apos;m here now and I have your order open.
          </div>
        </div>
      </>
    ),
  },
  {
    t: "14:30",
    k: "ask",
    h: "Asked to save a note for the team.",
    s: "Asks to save a note",
    d: 45,
    m: (
      <>
        Medium risk, so it asked
        <Sep />
        you approved
      </>
    ),
    ui: (
      <div className="note">
        <div className="paper">
          <b>
            <Icon name="note" />
            Note for the team
          </b>
          Courier delays this week: answer with the tracking link first, refund only after 10 days.
        </div>
        <p className="hint">
          <Icon name="shield" />
          <span className="dk">With more trust, this runs on its own.</span>
          <span className="ph">With trust, it runs alone.</span>
          <a href="#trust">Trust levels</a>
        </p>
      </div>
    ),
  },
  {
    t: "17:30",
    k: "sys",
    h: "Finished the day. All of it is logged.",
    s: "Ends the day",
    d: 30,
    m: (
      <>
        Customer Support Agent
        <Sep />
        Monday
      </>
    ),
    ui: (
      <>
        <div className="snip-h">
          <Icon name="pulse" />
          Today<span className="r">Mon 09:00–17:30</span>
        </div>
        <div className="sum">
          <div className="k-sys">
            <b>14</b>
            <span>Tickets read</span>
          </div>
          <div className="k-run">
            <b>11</b>
            <span>
              <i />
              On its own
            </span>
          </div>
          <div className="k-ask">
            <b>2</b>
            <span>
              <i />
              Asked you
            </span>
          </div>
          <div className="k-hand">
            <b>1</b>
            <span>
              <i />
              Handed off
            </span>
          </div>
        </div>
        <div className="bar" aria-hidden="true">
          <i className="k-run" style={{ flex: 11 }} />
          <i className="k-ask" style={{ flex: 2 }} />
          <i className="k-hand" style={{ flex: 1 }} />
        </div>
        <div className="snip-f">
          <a className="lnk" href="#audit">
            Open the audit log <Icon name="arrow" />
          </a>
        </div>
      </>
    ),
  },
]


/** The calendar's day runs 08:00 to 18:00. */
const DAY_FROM = 8 * 60
const DAY_LEN = 10 * 60
const HOURS = Array.from({ length: 11 }, (_, k) => 8 + k)
const mins = (t: string) => {
  const [h, m] = t.split(":").map(Number)
  return h * 60 + m
}
/** Where a time sits on the calendar, in percent of the day. */
const pct = (m: number) => ((m - DAY_FROM) / DAY_LEN) * 100

/**
 * Lay the events out the way calendars do: events that overlap share the
 * width side by side, each in the first column that is free at its start.
 */
const EVENTS = (() => {
  const ev = DAY.map((d, i) => ({ i, a: mins(d.t), b: mins(d.t) + d.d, col: 0, cols: 1 }))
  let group: typeof ev = []
  let end = -1
  const close = () => {
    const n = Math.max(...group.map((e) => e.col)) + 1
    group.forEach((e) => (e.cols = n))
  }
  for (const e of ev) {
    if (group.length && e.a >= end) {
      close()
      group = []
    }
    const taken = group.filter((g) => g.b > e.a).map((g) => g.col)
    while (taken.includes(e.col)) e.col++
    group.push(e)
    end = Math.max(end, e.b)
  }
  if (group.length) close()
  return ev
})()

/** Shift hours: before 09:00 and after 17:30 the calendar is shaded, like time outside working hours. */
const SHIFT = { from: mins(DAY[0].t), to: mins(DAY[DAY.length - 1].t) }

function DayCalendar({ on, jump }: { on: number; jump: (i: number) => void }) {
  const { decisions } = useStory()
  // The 09:15 event follows your answer at the top of the page (until then, the day as it went: approved).
  const last = decisions.findLast((d) => d.req === 0)
  const rejected = last ? !last.ok : false
  const askAt = DAY.findIndex((d) => d.t === "09:15")

  return (
    <div className="cal" role="group" aria-label="Monday, 08:00 to 18:00">
      <div className="cal-g">
        {HOURS.map((h) => (
          <span key={h} className="cal-h" style={{ top: `${pct(h * 60)}%` }} aria-hidden="true">
            <span>{String(h).padStart(2, "0")}:00</span>
          </span>
        ))}
        <div className="cal-off" style={{ top: 0, height: `${pct(SHIFT.from)}%` }} aria-hidden="true" />
        <div className="cal-off" style={{ top: `${pct(SHIFT.to)}%`, bottom: 0 }} aria-hidden="true" />
        {EVENTS.map(({ i, a, b, col, cols }) => {
          const d = DAY[i]
          const ask = i === askAt
          const no = ask && rejected
          const outcome = ask ? (no ? `rejected by you at ${last!.at.slice(0, 5)}` : `approved${last ? " by you" : ""} at ${last ? last.at.slice(0, 5) : "09:21"}`) : ""
          const state = i < on ? "past" : i === on ? "on" : "next"
          return (
            <button
              key={d.t}
              type="button"
              className={`ev k-${d.k} ${state}${no ? " no" : ""}${b - a < 40 || cols === 1 ? " one" : ""}`}
              style={{
                top: `${pct(a)}%`,
                height: `${((b - a) / DAY_LEN) * 100}%`,
                left: `calc(${(col / cols) * 100}% + 1px)`,
                width: `calc(${100 / cols}% - 3px)`,
              }}
              aria-label={`${d.t}, ${d.h}${outcome ? ` It was ${outcome}.` : ""}`}
              aria-current={i === on ? "step" : undefined}
              onClick={() => jump(i)}
            >
              <b>{d.s}</b>
              <span className="ev-t">
                {d.t}
                {ask && <Icon name={no ? "x" : "check"} />}
              </span>
            </button>
          )
        })}
        <div className="cal-now" style={{ top: `${pct(mins(DAY[on].t))}%` }} aria-hidden="true">
          <i />
        </div>
      </div>
      <div className="legend" aria-hidden="true">
        <span className="k-run">
          <i />
          On its own
        </span>
        <span className="k-ask">
          <i />
          Asked you
        </span>
        <span className="k-hand">
          <i />
          Handed to a person
        </span>
      </div>
    </div>
  )
}

export function DaySection() {
  const [on, setOn] = useState(0)
  const listRef = useRef<HTMLOListElement>(null)
  const sideRef = useRef<HTMLElement>(null)

  // The moment crossing the middle of the screen is the current one.
  useEffect(() => {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>(".mo") ?? [])]
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setOn(Number((e.target as HTMLElement).dataset.i))
      },
      { rootMargin: "-48% 0px -48% 0px" }
    )
    items.forEach((m) => io.observe(m))
    return () => io.disconnect()
  }, [])

  // The sticky column sits in the middle of the screen: it needs its own height for that.
  useEffect(() => {
    const side = sideRef.current
    if (!side) return
    const ro = new ResizeObserver(() => side.style.setProperty("--side-h", `${side.offsetHeight}px`))
    ro.observe(side)
    return () => ro.disconnect()
  }, [])

  const jump = (i: number) => {
    const m = listRef.current?.querySelectorAll<HTMLElement>(".mo")[i]
    if (!m) return
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    window.scrollTo({ top: m.getBoundingClientRect().top + window.scrollY - window.innerHeight / 2 + 40, behavior: reduce ? "auto" : "smooth" })
  }

  return (
    <section className="sec wrap" id="day" aria-labelledby="day-title">
      <div className="day-in">
        <aside className="day-side" ref={sideRef}>
          <p className="eyebrow">A day at work</p>
          <h2 className="h2" id="day-title">
            The rest of its Monday.
          </h2>
          <p className="lead">One Customer Support Agent, from 09:00 to 17:30. It works alone and stops where it should.</p>
          <DayCalendar on={on} jump={jump} />
        </aside>
        <ol className="moments" ref={listRef}>
          {DAY.map((d, i) => (
            <li key={d.t} className={`mo k-${d.k}${i === on ? " on" : ""}`} data-i={i}>
              <div className="mo-t">{d.t}</div>
              <div className="mo-rail">
                <i />
              </div>
              <div className="mo-c">
                <h3>{d.h}</h3>
                <p className="mo-m">{d.m}</p>
                <div className="snip">{d.ui}</div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
