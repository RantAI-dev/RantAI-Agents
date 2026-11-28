import { CONTACT_EMAIL, LICENSE } from "../claims"
import { HeroConsole } from "./hero-console"
import { PillLink } from "./ui"

/**
 * S1 — the first screen answers the five-second test: what it is (digital
 * employees), for whom (support, ops and engineering teams), what it costs
 * (open source, free to self-host), whether data is safe (your servers, even
 * air-gapped), and what to do next (self-host, or talk to us). Below it, the
 * product itself: the console, live.
 */
export function Hero() {
  return (
    <section id="top" aria-labelledby="hero-title" className="relative pt-16">
      <div className="mx-auto w-full max-w-[1440px] px-5 sm:px-8">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 pt-10 pb-8 sm:pt-14 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,0.85fr)] lg:items-end lg:gap-16 lg:pt-16 lg:pb-10">
          <h1 id="hero-title" className="font-display text-balance text-[2.35rem] leading-[1.02] font-medium tracking-[-0.035em] text-foreground sm:text-[3.5rem] lg:text-[3.7rem] xl:text-[4.25rem]">
            {/* Two lines on every width: phones get the short line. */}
            <span className="sm:hidden">Digital employees that ask first.</span>
            <span className="max-sm:hidden">Digital employees that ask before they act.</span>
          </h1>
          <div className="lg:pb-1.5">
            <p className="max-w-[34rem] text-pretty text-[16px] leading-relaxed text-muted-foreground sm:text-[17px]">
              <span className="sm:hidden">AI workers that run in their own container and ask you before risky steps.</span>
              <span className="max-sm:hidden">AI workers for support, ops and engineering teams. Each runs in its own container and asks you before anything risky.</span>
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <PillLink href="#self-host">Self-host free</PillLink>
              <PillLink href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("RantAI Agents: hosted plan")}`} variant="outline" icon="none">
                Talk to us
              </PillLink>
            </div>
            <p className="mt-4 flex flex-wrap gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
              <span className="whitespace-nowrap">Open source, {LICENSE.name}</span>
              <span aria-hidden="true" className="opacity-40 max-[420px]:hidden">
                ·
              </span>
              <span className="whitespace-nowrap">Runs on your servers, even air-gapped</span>
            </p>
          </div>
        </div>

        <div id="employees" className="ag-floor relative rounded-[28px] p-3 pb-14 sm:p-6 sm:pb-16 lg:p-7 lg:pb-14">
          <HeroConsole />
          <p className="mt-5 text-center text-[13px] text-muted-foreground lg:hidden">Tap an employee, then approve its reply.</p>
        </div>
      </div>
    </section>
  )
}
