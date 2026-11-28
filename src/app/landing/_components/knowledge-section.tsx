"use client"

import { useEffect, useState } from "react"
import { FileText } from "lucide-react"

import { cn } from "@/lib/utils"
import { useReducedMotion, useSeen } from "./hooks"
import { SectionHead } from "./ui"

/**
 * S3 — knowledge with citations, as the chat shows them
 * (src/features/conversations/components/chat/message-sources.tsx): inline
 * [n] chips in the answer, numbered source cards under it with the page
 * ("hal. 2", formatSourcePages) and section. Point at a chip or a card and
 * the page it came from opens on the right with the passage lit. It cycles
 * through the sources on its own until the visitor points at one.
 */

const SOURCES = [
  {
    n: 1,
    title: "Returns policy.pdf",
    page: 2,
    section: "Damaged items",
    lines: ["3. Returns", "Items can be returned within 14 days of delivery.", "Damaged items: we refund in full, including shipping, once we receive a photo of the damage.", "Refunds go back to the original payment method."],
    lit: 2,
  },
  {
    n: 2,
    title: "Shipping times.docx",
    page: 1,
    section: "Return labels",
    lines: ["Return shipping", "Return labels are e-mailed within one working day.", "Drop the parcel at any partner point; no printer needed for QR labels."],
    lit: 1,
  },
  {
    n: 3,
    title: "Warranty terms.pdf",
    page: 4,
    section: "Replacements",
    lines: ["7. Replacement instead of refund", "The customer may choose a replacement of the same model while stock lasts.", "Replacements ship within 3 working days."],
    lit: 1,
  },
] as const

export function KnowledgeSection() {
  const [active, setActive] = useState(0)
  const [touched, setTouched] = useState(false)
  const reduce = useReducedMotion()
  const { ref, onScreen } = useSeen<HTMLDivElement>()

  useEffect(() => {
    if (touched || reduce || !onScreen) return
    const t = setInterval(() => setActive((a) => (a + 1) % SOURCES.length), 3200)
    return () => clearInterval(t)
  }, [touched, reduce, onScreen])

  const pick = (i: number) => {
    setTouched(true)
    setActive(i)
  }
  const src = SOURCES[active]

  // A render helper, not a component, so focus survives the re-render.
  const chip = (i: number) => (
    <button
      type="button"
      onPointerEnter={() => pick(i)}
      onFocus={() => pick(i)}
      onClick={() => pick(i)}
      aria-label={`Source ${i + 1}: ${SOURCES[i].title}`}
      className={cn(
        "mx-0.5 inline-grid h-[18px] min-w-[18px] translate-y-[-1px] place-items-center rounded-full px-1 align-middle text-[10px] leading-none font-bold transition-[background-color,color,transform] duration-200",
        active === i ? "scale-110 bg-(--app-primary) text-[#04141f]" : "bg-white/15 text-white/85 hover:bg-white/25"
      )}
    >
      {i + 1}
    </button>
  )

  return (
    <section id="knowledge" aria-labelledby="knowledge-title" className="px-5 py-20 sm:px-8 sm:py-24 lg:py-32">
      <div ref={ref} className="mx-auto grid grid-cols-[minmax(0,1fr)] max-w-[1200px] gap-12 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] lg:items-center lg:gap-16">
        <SectionHead
          id="knowledge-title"
          eyebrow="Know the job"
          title="Answers that show their page."
          lead="Upload your documents. Every answer cites the file and page it came from, so anyone can check it."
        />

        <div className="ag-rise font-app grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.92fr)]">
          {/* The answer, with its sources under it */}
          <div className="rounded-[20px] bg-(--app-bg) p-4 text-(--app-fg) sm:p-5">
            <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-(--app-primary)/20 px-3 py-2 text-[13px]">My order arrived broken. What are my options?</p>
            <p className="mt-4 text-[13.5px] leading-[1.75]">
              Sorry about that. You get a full refund, shipping included, once we have a photo of the damage
              {chip(0)}. We&apos;ll e-mail a return label within one working day
              {chip(1)}. If you prefer, we can send a replacement instead
              {chip(2)}.
            </p>
            <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-1.5">
              {SOURCES.map((s, i) => (
                <li key={s.n}>
                  <button
                    type="button"
                    onPointerEnter={() => pick(i)}
                    onFocus={() => pick(i)}
                    onClick={() => pick(i)}
                    className={cn("flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors duration-200", active === i ? "bg-white/[0.07]" : "hover:bg-white/[0.04]")}
                  >
                    <span className={cn("mt-0.5 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[10px] font-bold transition-colors", active === i ? "bg-(--app-primary) text-[#04141f]" : "bg-white/15 text-white/80")}>{s.n}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-[12.5px] font-medium">{s.title}</span>
                      <span className="block truncate text-[11.5px] text-(--app-muted-fg)">
                        hal. {s.page} · {s.section}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* The page it came from */}
          <div className="relative flex flex-col rounded-[20px] bg-(--ag-panel) p-4 sm:p-5">
            <span aria-hidden="true" className="absolute top-1/2 -left-3 hidden h-px w-3 bg-(--ag-sky)/60 sm:block" />
            <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
              <FileText aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="truncate text-foreground">{src.title}</span>
              <span className="ml-auto shrink-0">hal. {src.page}</span>
            </p>
            <div key={active} className="ag-fade mt-3 flex-1 rounded-xl bg-[#f4f5f7] p-4 text-[#1d2430] sm:p-5">
              <p className="text-[13px] font-semibold">{src.lines[0]}</p>
              <div className="mt-2 space-y-2">
                {src.lines.slice(1).map((l, i) => (
                  <p
                    key={l}
                    className={cn(
                      "rounded-md px-1.5 py-1 text-[12.5px] leading-relaxed transition-colors duration-500",
                      i + 1 === src.lit ? "bg-[#5cb6f9]/30 text-[#0b1a2e] shadow-[inset_3px_0_0_#1a6fd6]" : "text-[#4a5463]"
                    )}
                  >
                    {l}
                  </p>
                ))}
              </div>
            </div>
            <p className="mt-3 flex items-center gap-2 text-[12px] text-muted-foreground">
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-(--app-primary) px-1 text-[10px] font-bold text-[#04141f]">{src.n}</span>
              Cited in the answer · {src.section}
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
