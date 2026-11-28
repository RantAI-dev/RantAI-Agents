"use client"

import { Check, Copy, Package } from "lucide-react"

import { cn } from "@/lib/utils"
import { AIRGAP, INSTALL, LICENSE, REPO_URL, SELF_HOST_SERVICES } from "../claims"
import { si_ollama, si_postgresql, si_surrealdb, type Mark } from "./brand-paths"
import { useCopy } from "./hooks"
import { BrandMark, Cmd, NeutralMark, PillLink, SectionHead } from "./ui"

/**
 * S8 — own it. The commands are verbatim from README.md "Quick Start" and
 * "TUI Installer" (claims.ts INSTALL); the air-gapped bundle is what
 * .github/workflows/build-airgap-bundle.yml builds, and ONPREM_DEPLOYMENT.md
 * is the recipe for running with no external calls. The heading column
 * stays in the middle of the screen while the steps scroll (family pattern:
 * sticky, centred; not sticky on phones).
 */

const MARKS: Record<string, Mark | undefined> = { "PostgreSQL 16": si_postgresql, SurrealDB: si_surrealdb, Ollama: si_ollama }

export function SelfHostSection() {
  return (
    <section id="self-host" aria-labelledby="self-host-title" className="px-5 py-20 sm:px-8 sm:py-24 lg:py-32">
      <div className="mx-auto grid grid-cols-[minmax(0,1fr)] max-w-[1200px] gap-12 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-16">
        <div className="lg:sticky lg:top-[calc(50vh-11rem)] lg:self-start">
          <SectionHead
            id="self-host-title"
            eyebrow="Own it"
            title="Your servers. Your models. Your data."
            lead={`Open source under ${LICENSE.name}. Run it on one machine with Docker, or fully air-gapped with your own models.`}
          />
          <ul className="mt-8 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {SELF_HOST_SERVICES.map((s) => {
              const m = MARKS[s.name]
              return (
                <li key={s.name} className="rounded-xl bg-(--ag-panel) px-3 py-2.5">
                  <span className="flex items-center gap-2 text-[13px]">
                    <span className="grid w-4 shrink-0 place-items-center text-foreground/60">{m ? <BrandMark mark={m} className="size-4" /> : <NeutralMark name={s.name} className="size-4" />}</span>
                    <span className="truncate">{s.name}</span>
                  </span>
                  <span className="mt-0.5 block truncate pl-6 text-[12px] text-muted-foreground">{s.what}</span>
                </li>
              )
            })}
          </ul>
          <div className="mt-8 flex flex-wrap gap-3">
            <PillLink href={REPO_URL} icon="external" external>
              View on GitHub
            </PillLink>
          </div>
        </div>

        <ol className="space-y-3">
          <Step n={1} title="Quick start" note={`Starts the services with Docker, seeds the database, and opens the console at ${INSTALL.url.replace("http://", "")}.`} lines={INSTALL.quick} />
          <Step n={2} title="Or let the installer guide you" note="A terminal installer: checks Docker and Bun, asks for settings, turns optional services on or off, and verifies the install." lines={INSTALL.installer} />
          <li className="rounded-[24px] bg-(--ag-panel) p-5 sm:p-6">
            <p className="flex items-center gap-3 text-[15px] font-medium">
              <span className="grid size-7 place-items-center rounded-full bg-foreground/[0.08] text-[12px] tabular-nums">3</span>
              Air-gapped
            </p>
            <div className="mt-4 flex items-start gap-3 rounded-2xl bg-[#07090e] p-4">
              <Package aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-(--ag-sky)" />
              <div className="min-w-0">
                <code className="block text-[13px] break-words text-[#8fe0b8]">{AIRGAP.bundle}</code>
                <p className="mt-1.5 text-[13px] text-muted-foreground">One self-extracting bundle with the installer, the built app, Bun, Ubuntu 24.04 packages and the Docker images.</p>
              </div>
            </div>
            <p className="mt-3 text-[13px] text-muted-foreground">Point it at your own model servers (vLLM, any OpenAI-compatible endpoint) and nothing leaves the network.</p>
          </li>
        </ol>
      </div>
    </section>
  )
}

function Step({ n, title, note, lines }: { n: number; title: string; note: string; lines: readonly string[] }) {
  const { state, copy } = useCopy()
  return (
    <li className="rounded-[24px] bg-(--ag-panel) p-5 sm:p-6">
      <p className="flex items-center gap-3 text-[15px] font-medium">
        <span className="grid size-7 place-items-center rounded-full bg-foreground/[0.08] text-[12px] tabular-nums">{n}</span>
        {title}
      </p>
      <div className="relative mt-4 rounded-2xl bg-[#07090e] py-3.5 pr-14 pl-4">
        <code className="block font-mono text-[12.5px] leading-[1.85] sm:text-[13px]">
          {lines.map((l) => (
            <span key={l} className="flex gap-2.5">
              <span aria-hidden="true" className="shrink-0 text-[#5d6678] select-none">
                $
              </span>
              <span className="min-w-0 break-normal">
                <Cmd text={l} />
              </span>
            </span>
          ))}
        </code>
        <button
          type="button"
          onClick={() => copy(lines.join("\n"))}
          aria-label={state === "copied" ? "Commands copied" : `Copy the ${title.toLowerCase()} commands`}
          className="absolute top-2 right-2 grid size-10 place-items-center rounded-full text-foreground/60 transition-[background-color,color,transform] duration-200 hover:bg-foreground/[0.08] hover:text-foreground active:scale-90"
        >
          {state === "copied" ? <Check aria-hidden="true" className="size-4 text-(--ag-green)" /> : <Copy aria-hidden="true" className="size-4" />}
        </button>
      </div>
      <p aria-live="polite" className={cn("mt-3 text-[13px]", state === "copied" ? "text-(--ag-green)" : "text-muted-foreground")}>
        {state === "copied" ? "Copied. Paste it into a terminal." : state === "failed" ? "Couldn't copy. Select the text instead." : note}
      </p>
    </li>
  )
}

