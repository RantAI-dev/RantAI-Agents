"use client"

import { useRef, useState } from "react"

import { CONTACT_EMAIL, INSTALL, LICENSE, SELF_HOST_GUIDE_URL } from "../claims"
import { useCopy } from "./hooks"
import { Icon } from "./icons"
import { AgentsMark, Cmd } from "./ui"

/**
 * The footer's call to action, Agents' own (DESIGN.md §5: designed per
 * product). The page ends the way it began: one more approval request in the
 * hero's card, this time addressed to the visitor. Approving it reveals the
 * install steps, verbatim from the README quick start, ready to copy.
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
    <section aria-labelledby="footer-cta-title" className="yt">
      <div className="yt-in">
        <h2 id="footer-cta-title" data-reveal>
          Your turn to say yes.
        </h2>
        <article className={`yreq${ok ? " ok" : ""}`} data-reveal style={{ "--i": 1 } as React.CSSProperties} aria-label="Approval request for you">
          <div className="req-h">
            <span className="av ra" aria-hidden="true">
              <AgentsMark />
            </span>
            <div className="who">
              <b>RantAI Agents</b>
              <small>for your team</small>
            </div>
          </div>
          <h3>Run RantAI Agents on your own servers?</h3>
          <p className="yfacts">
            Free under {LICENSE.name}
            <span className="sep">·</span>
            Docker
            <span className="sep">·</span>
            works air-gapped
          </p>
          <div className="req-f">
            <div className="stamp" role="status">
              {ok && (
                <>
                  <Icon name="check" />
                  Approved by you<span>· copy the steps below</span>
                </>
              )}
            </div>
            <div className="acts">
              <a className="b b-gh" href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("RantAI Agents: set it up with us")}`}>
                Talk to us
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
                <span>
                  The app opens at <code>{INSTALL.url}</code>.
                </span>
                <a className="lnk" href={SELF_HOST_GUIDE_URL} target="_blank" rel="noopener noreferrer">
                  Self-hosting guide <Icon name="ext" />
                </a>
              </p>
            </div>
          </div>
        </article>
      </div>
    </section>
  )
}
