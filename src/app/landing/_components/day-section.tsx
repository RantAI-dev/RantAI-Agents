"use client"

import { useEffect, useRef, useState } from "react"

import { WORKSPACE_FILE_ROLES } from "../claims"
import { si_gmail, si_whatsapp } from "./brand-paths"
import { Brand, DoubleTick, Icon } from "./icons"
import { smoothScrollTo } from "./smooth-scroll"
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
type Moment = { t: string; e: string; k: Kind; h: string; s: string; d: number; m: React.ReactNode; ui: React.ReactNode }

const Sep = () => <span className="sep">·</span>

const TICKETS = [
  { n: "#4821", t: "Refund for a damaged order", tag: "Refund", at: "08:41", reading: true },
  { n: "#4822", t: "Where is my package?", tag: "Delivery", at: "08:47" },
  { n: "#4823", t: "Change the delivery address", tag: "Address", at: "08:52" },
  { n: "#4824", t: "Card charged twice", tag: "Billing", at: "08:58" },
]

/**
 * The customer's WhatsApp thread at 09:15: the agent's reply sits there as a
 * draft, not sent, until you answer (the same request as the hero's first
 * card, so either set of buttons answers both). Approved, it goes out with
 * WhatsApp's blue ticks; rejected, it never leaves.
 */
function PendingApproval() {
  const { cur, cards, decisions } = useStory()
  const live = cur === 0 && (cards[0].status === "wait" || cards[0].status === "rejecting")
  // Your latest answer to it, if any; until then the day shows how it went (approved at 09:21).
  const last = decisions.findLast((d) => d.req === 0)
  const state = live && !last ? "wait" : !last || last.ok ? "ok" : "no"
  const at = last ? last.at.slice(0, 5) : "09:21"
  return (
    <>
      <div className="snip-h">
        <Brand mark={si_whatsapp} className="wa-ic" />
        Ticket #4821
      </div>
      <div className={`wa ap ${state}`}>
        <div className="wa-in">
          My order arrived damaged. Can I get my money back?
          <span className="wa-t">08:41</span>
        </div>
        <div className="wa-b">
          Hi, your refund is approved. It goes back to your card within 5–7 working days. Sorry for the trouble.
          <span className="wa-t">
            {state === "ok" ? (
              <>
                {at}
                <DoubleTick className="tick-ok" />
              </>
            ) : state === "no" ? (
              "Not sent"
            ) : (
              <>
                <Icon name="clock" />
                Draft
              </>
            )}
          </span>
        </div>
      </div>
      {state === "wait" ? (
        <div className="ap-bar">
          <span className="ap-q">Send this reply?</span>
          <span className="bt-a">
            <button type="button" className="b sm b-gh" onClick={() => decide(0, false)}>
              <Icon name="x" />
              Reject
            </button>
            <button type="button" className="b sm b-pri" onClick={() => decide(0, true)}>
              <Icon name="check" />
              Approve
            </button>
          </span>
        </div>
      ) : state === "ok" ? (
        <div className="res">
          <Icon name="check" />
          Approved by you at {at}
          <span>· sent</span>
        </div>
      ) : (
        <div className="res no">
          <Icon name="x" />
          Rejected by you at {at}
          <span>· the reply was not sent</span>
        </div>
      )}
    </>
  )
}

const DAY: Moment[] = [
  {
    t: "09:00",
    e: "09:01",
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
    e: "09:05",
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
    e: "09:14",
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
    e: "09:21",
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
    e: "11:23",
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
    e: "14:34",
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
    e: "17:31",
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
 * Every event is a one-line chip at its start time, labelled with its start
 * and end. The agent's actions take minutes (the longest stretches are the
 * waits for your answer), so a busy stretch (the four in the first quarter hour) would
 * squeeze into side-by-side slivers; instead a chip that would overlap the
 * one before slides just below it, the way a phone calendar lists short
 * events. Done in CSS (the hour height depends on the screen): each top is
 * max(its own time, the chip above + one chip).
 */
const CHIP = 22
const GAP = 3
const TOPS = DAY.reduce<string[]>((acc, d, i) => {
  const own = `calc(var(--hh) * ${(mins(d.t) - DAY_FROM) / 60})`
  acc.push(i === 0 ? own : `max(${own}, calc(${acc[i - 1]} + ${CHIP + GAP}px))`)
  return acc
}, [])

/** Shift hours: before 09:00 and after 17:30 the calendar is shaded, like time outside working hours. */
const SHIFT = { from: mins(DAY[0].t), to: mins(DAY[DAY.length - 1].t) }

function DayCalendar({ on, jump }: { on: number; jump: (i: number) => void }) {
  const { decisions } = useStory()
  // The 09:15 event follows your answer at the top of the page (until then, the day as it went: approved).
  const last = decisions.findLast((d) => d.req === 0)
  const rejected = last ? !last.ok : false
  const askAt = DAY.findIndex((d) => d.t === "09:15")

  // As in Notion Calendar, the hour label the "now" time would sit on steps
  // aside. Measured from the current event (the line glides there), and again
  // when the hour height changes with the screen.
  const gRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const g = gRef.current
    if (!g) return
    const place = () => {
      const ev = g.querySelectorAll<HTMLElement>(".ev")[on]
      if (!ev) return
      const now = ev.offsetTop - 1
      g.querySelectorAll<HTMLElement>(".cal-h").forEach((h) => {
        h.toggleAttribute("data-hid", Math.abs(h.offsetTop + 6 - now) < 15)
      })
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(g)
    return () => ro.disconnect()
  }, [on])

  return (
    <div className="cal" role="group" aria-label="Monday, 08:00 to 18:00">
      <div className="cal-g" ref={gRef}>
        {HOURS.map((h) => (
          <span key={h} className="cal-h" style={{ top: `${pct(h * 60)}%` }} aria-hidden="true">
            <span>{String(h).padStart(2, "0")}:00</span>
          </span>
        ))}
        <div className="cal-off" style={{ top: 0, height: `${pct(SHIFT.from)}%` }} aria-hidden="true" />
        <div className="cal-off" style={{ top: `${pct(SHIFT.to)}%`, bottom: 0 }} aria-hidden="true" />
        {DAY.map((d, i) => {
          const ask = i === askAt
          const no = ask && rejected
          const outcome = ask ? (no ? `rejected by you at ${last!.at.slice(0, 5)}` : `approved${last ? " by you" : ""} at ${last ? last.at.slice(0, 5) : "09:21"}`) : ""
          const state = i < on ? "past" : i === on ? "on" : "next"
          return (
            <button
              key={d.t}
              type="button"
              className={`ev k-${d.k} ${state}${no ? " no" : ""}`}
              style={{ top: TOPS[i], height: CHIP }}
              aria-label={`${d.t} to ${d.e}, ${d.h}${outcome ? ` It was ${outcome}.` : ""}`}
              aria-current={i === on ? "step" : undefined}
              onClick={() => jump(i)}
            >
              <b>{d.s}</b>
              <span className="ev-t">
                {d.t}–{d.e}
                {ask && <Icon name={no ? "x" : "check"} />}
              </span>
            </button>
          )
        })}
        <div className="cal-now" style={{ top: `calc(${TOPS[on]} - 1px)` }} aria-hidden="true">
          <i />
          <b>{DAY[on].t}</b>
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

  // A line fills down the rail as the page scrolls, up to the middle of the
  // screen; a moment lights up when the line reaches its dot, so nothing
  // switches on by itself. Scroll-driven, so it also holds still when the
  // page does.
  const wrapRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const wrap = wrapRef.current
    const list = listRef.current
    if (!wrap || !list) return
    let frame = 0
    const update = () => {
      frame = 0
      const dots = [...list.querySelectorAll<HTMLElement>(".mo-rail i")]
      if (!dots.length) return
      const W = wrap.getBoundingClientRect()
      const ys = dots.map((d) => {
        const r = d.getBoundingClientRect()
        return r.top + r.height / 2 - W.top
      })
      const d0 = dots[0].getBoundingClientRect()
      const first = ys[0]
      const last = ys[ys.length - 1]
      const y = window.innerHeight / 2 - W.top
      const fill = Math.min(Math.max(y - first, 0), last - first)
      wrap.style.setProperty("--x", `${d0.left + d0.width / 2 - W.left}px`)
      wrap.style.setProperty("--y0", `${first}px`)
      wrap.style.setProperty("--len", `${last - first}px`)
      wrap.style.setProperty("--fill", `${fill}px`)
      let n = 0
      ys.forEach((v, i) => {
        if (v <= y + 1) n = i
      })
      setOn(n)
    }
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener("scroll", queue, { passive: true })
    window.addEventListener("resize", queue)
    const ro = new ResizeObserver(queue)
    ro.observe(list)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", queue)
      window.removeEventListener("resize", queue)
      ro.disconnect()
    }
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
    smoothScrollTo(m.getBoundingClientRect().top + window.scrollY - window.innerHeight / 2 + 40)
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
        <div className="mo-wrap" ref={wrapRef}>
        <span className="mo-line" aria-hidden="true">
          <i />
        </span>
        <ol className="moments" ref={listRef}>
          {DAY.map((d, i) => (
            <li key={d.t} className={`mo k-${d.k}${i === on ? " on" : i < on ? " done" : ""}`} data-i={i}>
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
      </div>
    </section>
  )
}
