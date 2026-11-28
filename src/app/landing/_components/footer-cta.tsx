"use client"

import { useRef, useState } from "react"

import { CONTACT_EMAIL, INSTALL, LICENSE, SELF_HOST_GUIDE_URL } from "../claims"
import { useCopy } from "./hooks"
import { Icon } from "./icons"
import { Cmd } from "./ui"

/**
 * The footer's call to action, Agents' own (DESIGN.md §5: designed per
 * product), in the family's black card. The page ends on one more approval
 * request, this time the visitor's own: approving it reveals the install
 * steps, verbatim from the README quick start, ready to copy.
 */
export function FooterCta() {
  const [ok, setOk] = useState(false)
  const { state, copy } = useCopy()
  const copyRef = useRef<HTMLButtonElement>(null)
  const approve = () => {
    setOk(true)
    // The Approve button goes away; focus moves on to what it revealed.
    requestAnimationFrame(() => copyRef.current?.focus({ preventScroll: true }))
  }

  return (
    <section aria-labelledby="footer-cta-title" className="cta">
      <div className="cta-dots" aria-hidden="true" />
      <div className="cta-in">
        <p className="ey" data-reveal>
          Get started
        </p>
        <h2 id="footer-cta-title" data-reveal style={{ "--i": 1 } as React.CSSProperties}>
          One more request is waiting. This one is yours.
        </h2>
        <p className="d" data-reveal style={{ "--i": 2 } as React.CSSProperties}>
          Run it on your own servers for free, or let us set it up with you.
        </p>
        <div className={`dreq${ok ? " ok" : ""}`} data-reveal style={{ "--i": 3 } as React.CSSProperties}>
          <div className="dreq-in">
            <div className="req-h">
              <span className="av you">
                <Icon name="user" />
                <i className="st" />
              </span>
              <div className="who">
                <b>You</b>
                <small>to your team</small>
              </div>
              <div className="req-r">
                <time>now</time>
                <span className={`pill ${ok ? "ok" : "wait"}`}>
                  <i />
                  {ok ? "Approved" : "Waiting"}
                </span>
              </div>
            </div>
            <h3>Run RantAI Agents on our own servers?</h3>
            <div className="meta">
              <span className="tag g">Free · {LICENSE.name}</span>
              <span className="tag">Docker</span>
              <span className="tag">Air-gapped is fine</span>
            </div>
            <div className="req-f">
              <div className="q">Approving shows the install steps</div>
              <div className="stamp" role="status">
                {ok && (
                  <>
                    <Icon name="check" />
                    Approved by you<span>· copy the steps below</span>
                  </>
                )}
              </div>
              <div className="acts">
                <a className="b b-dgh" href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("RantAI Agents: set it up with us")}`}>
                  Talk to us first
                </a>
                <button type="button" className="b b-pri" onClick={approve}>
                  <Icon name="check" />
                  Approve
                </button>
              </div>
            </div>
            <div className="term-wrap" inert={!ok}>
              <div>
                <div className="term">
                  <button ref={copyRef} type="button" className={`copy${state === "copied" ? " done" : ""}`} onClick={() => copy(INSTALL.quick.join("\n"))} aria-label={state === "copied" ? "Copied" : "Copy the install steps"}>
                    <Icon name={state === "copied" ? "check" : "copy"} />
                    <span>{state === "copied" ? "Copied" : state === "failed" ? "Select and copy" : "Copy"}</span>
                  </button>
                  {INSTALL.quick.map((c) => (
                    <p key={c}>
                      <span className="p" aria-hidden="true">
                        ${" "}
                      </span>
                      <Cmd text={c} />
                    </p>
                  ))}
                </div>
                <p className="term-d">
                  From the README quick start. The app opens at <code>{INSTALL.url}</code>.
                </p>
              </div>
            </div>
          </div>
        </div>
        <a className="alt" href={SELF_HOST_GUIDE_URL} target="_blank" rel="noopener noreferrer" data-reveal style={{ "--i": 4 } as React.CSSProperties}>
          Read the self-hosting guide <Icon name="ext" />
        </a>
      </div>
    </section>
  )
}
