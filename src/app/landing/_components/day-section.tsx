"use client"

import { useEffect, useRef, useState } from "react"

import { HANDOFF_STATES, WORKSPACE_FILE_ROLES } from "../claims"
import { si_gmail } from "./brand-paths"
import { Brand, Icon } from "./icons"
import { decide, useStory } from "./story"

/**
 * "A day at work": the rest of the Customer Support Agent's Monday, from
 * the shift starting to the day's tally. On a desktop a sticky ruler beside
 * it fills as you scroll and jumps to a moment on click. The 09:15 moment is
 * the request at the top of the page, so it follows your answer there.
 */

type Kind = "sys" | "run" | "ask" | "hand"
type Moment = { t: string; k: Kind; h: string; m: React.ReactNode; ui: React.ReactNode }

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
        Pending approvals<span className="pill neu tn">1</span>
        <span className="r">Activity</span>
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
          <span className="tool">channel_dispatch</span>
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
    m: (
      <>
        Own container
        <Sep />
        workspace loaded
      </>
    ),
    ui: (
      <>
        <div className="snip-h">
          <Icon name="box" />
          Workspace
          <span className="r">
            <span className="pill ok">
              <i />
              Running
            </span>
          </span>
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
    m: (
      <>
        On its own
        <Sep />
        from Gmail
      </>
    ),
    ui: (
      <>
        <div className="snip-h">
          <Icon name="inbox" />
          Inbox<span className="pill neu tn">14 new</span>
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
    m: (
      <>
        <span className="tool">knowledge_search</span>
        <span className="risk low">Low risk</span>
        <Sep />
        on its own
      </>
    ),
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
    m: (
      <>
        <span className="tool">channel_dispatch</span>
        <span className="risk high">High risk</span>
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
    m: (
      <>
        Live chat
        <Sep />a teammate took over
      </>
    ),
    ui: (
      <>
        <div className="snip-h">
          <Icon name="hand" />
          Live chat
          <span className="r">
            <span className="pill ok">
              <i />
              Agent connected
            </span>
          </span>
        </div>
        <div className="chat">
          <div className="msg in">
            <small>Customer</small>This is the third time I am asking about this order.
          </div>
          <div className="msg out">I&apos;m sorry. I&apos;m bringing in a teammate who can help right away.</div>
          <p className="sysline">Handed to a person · 11:20</p>
        </div>
        <div className="steps">
          {HANDOFF_STATES.slice(0, 4).map((s, k) => (
            <div key={s} className={`step ${k < 3 ? "done" : "cur"}`}>
              <i />
              {s}
            </div>
          ))}
        </div>
      </>
    ),
  },
  {
    t: "14:30",
    k: "ask",
    h: "Asked to save a note for the team.",
    m: (
      <>
        <span className="tool">write_note</span>
        <span className="risk medium">Medium risk</span>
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
          At L3 this runs on its own.<a href="#trust">Trust levels</a>
        </p>
      </div>
    ),
  },
  {
    t: "17:30",
    k: "sys",
    h: "Finished the day. All of it is logged.",
    m: (
      <>
        Run completed
        <Sep />
        Customer Support Agent
      </>
    ),
    ui: (
      <>
        <div className="snip-h">
          <Icon name="pulse" />
          Today<span className="r tn">Mon 09:00–17:30</span>
        </div>
        <div className="sum">
          <div className="k-sys">
            <b className="tn">14</b>
            <span>Tickets read</span>
          </div>
          <div className="k-run">
            <b className="tn">11</b>
            <span>
              <i />
              Answered on its own
            </span>
          </div>
          <div className="k-ask">
            <b className="tn">2</b>
            <span>
              <i />
              Asked you
            </span>
          </div>
          <div className="k-hand">
            <b className="tn">1</b>
            <span>
              <i />
              Handed to a person
            </span>
          </div>
        </div>
        <div className="bar" aria-hidden="true">
          <i className="k-run" style={{ flex: 11 }} />
          <i className="k-ask" style={{ flex: 2 }} />
          <i className="k-hand" style={{ flex: 1 }} />
        </div>
        <div className="snip-f">
          <span>Every step is in the audit log.</span>
          <a className="lnk" href="#audit">
            Open the log <Icon name="arrow" />
          </a>
        </div>
      </>
    ),
  },
]

/** Position on the 08:00–18:00 ruler, in percent. */
const pct = (t: string) => {
  const [h, m] = t.split(":").map(Number)
  return ((h * 60 + m - 8 * 60) / 600) * 100
}

export function DaySection() {
  const [on, setOn] = useState(0)
  const listRef = useRef<HTMLOListElement>(null)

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

  const jump = (i: number) => {
    const m = listRef.current?.querySelectorAll<HTMLElement>(".mo")[i]
    if (!m) return
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    window.scrollTo({ top: m.getBoundingClientRect().top + window.scrollY - window.innerHeight / 2 + 40, behavior: reduce ? "auto" : "smooth" })
  }

  return (
    <section className="sec wrap" id="day" aria-labelledby="day-title">
      <div className="day-in">
        <aside className="day-side">
          <p className="eyebrow">A day at work</p>
          <h2 className="h2" id="day-title">
            The rest of its Monday.
          </h2>
          <p className="lead">One Customer Support Agent, from 09:00 to 17:30. It works alone and stops where it should.</p>
          <div className="ruler" role="group" aria-label="Monday, 08:00 to 18:00">
            <div className="base" />
            <div className="fill" style={{ width: `${pct(DAY[on].t)}%` }} />
            {[8, 10, 12, 14, 16, 18].map((h) => (
              <span key={h} className={`hr tn${h === 18 ? " end" : ""}`} style={{ left: `${(h - 8) * 10}%` }} aria-hidden="true">
                {String(h).padStart(2, "0")}:00
              </span>
            ))}
            {DAY.map((d, i) => (
              <button
                key={d.t}
                type="button"
                className={`k-${d.k}${i <= on ? " lit" : ""}${i === on ? " on" : ""}`}
                style={{ left: `${pct(d.t)}%` }}
                aria-label={`${d.t}, ${d.h}`}
                aria-current={i === on ? "step" : undefined}
                data-tip={`${d.t} · ${d.h}`}
                onClick={() => jump(i)}
              >
                <i />
              </button>
            ))}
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
        </aside>
        <ol className="moments" ref={listRef}>
          {DAY.map((d, i) => (
            <li key={d.t} className={`mo k-${d.k}${i === on ? " on" : ""}`} data-i={i}>
              <div className="mo-t tn">{d.t}</div>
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
