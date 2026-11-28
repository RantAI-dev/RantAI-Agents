"use client"

import { useState } from "react"
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  Cpu,
  FileText,
  GitBranch,
  Lock,
  MessageSquareText,
  Play,
  Plug,
  Plus,
  Rocket,
  RotateCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Wrench,
  X,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { BUILDER_TABS } from "../claims"
import { si_anthropic, si_deepseek, si_github, si_googlegemini, si_linear, si_meta, si_mistralai, si_notion, si_qwen, type Mark } from "./brand-paths"
import { useSeen } from "./hooks"
import { BrandMark, Cmd, SectionHead } from "./ui"

/**
 * S2 — the agent builder, as in src/features/assistants/components/builder/
 * agent-editor-layout.tsx: its twelve tabs down the side, each opening a
 * panel modelled on the real one (tab-configure, tab-model, tab-tools,
 * tab-skills, tab-workflows, tab-mcp, tab-knowledge, tab-memory,
 * guard-rails-settings, tab-chat-preferences, tab-test, tab-deploy). Labels,
 * tool names, MCP servers (scripts/seed-mcp.ts) and the widget snippet
 * (embed-code-dialog.tsx) are the product's own.
 */

type Tab = (typeof BUILDER_TABS)[number]
const ICONS: Record<Tab, typeof Settings> = {
  Configure: Settings,
  Model: Cpu,
  Tools: Wrench,
  Skills: Sparkles,
  Workflows: GitBranch,
  MCP: Plug,
  Knowledge: BookOpen,
  Memory: Brain,
  "Guard Rails": Shield,
  Chat: MessageSquareText,
  Test: Play,
  Deploy: Rocket,
}
// Phones show the six that tell the story; the rest are one tap away on a laptop.
const PHONE_TABS: Tab[] = ["Configure", "Model", "Tools", "Knowledge", "Guard Rails", "Deploy"]

export function BuilderSection() {
  const [tab, setTab] = useState<Tab>("Configure")
  const { ref } = useSeen<HTMLDivElement>()
  return (
    <section id="builder" aria-labelledby="builder-title" className="px-5 py-20 sm:px-8 sm:py-24 lg:py-32">
      <div ref={ref} className="mx-auto max-w-[1200px]">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] lg:items-end lg:gap-16">
          <SectionHead id="builder-title" eyebrow="Onboard" title="Set it up like a new hire." />
          <p className="max-w-[30rem] text-pretty text-[15px] leading-relaxed text-muted-foreground sm:text-[17px] lg:pb-1">
            Instructions, a model, tools, knowledge and limits, in one builder. Then deploy it where people already talk.
          </p>
        </div>

        {/* A page of the web app, so it sits in Chrome, with macOS Sequoia's ~10px corners. */}
        <div className="ag-rise font-app mt-12 overflow-hidden rounded-[10px] bg-(--app-bg) text-(--app-fg) shadow-[0_40px_80px_-40px_rgb(0_0_0/0.8),0_0_0_1px_rgb(255_255_255/0.06)]">
          <div aria-hidden="true" className="flex h-10 items-end gap-2 bg-[#202227] pr-3 pl-4 font-sans max-sm:hidden">
            <div className="mb-3.5 flex gap-2">
              <span className="size-3 rounded-full bg-[#ff5f57]" />
              <span className="size-3 rounded-full bg-[#febc2e]" />
              <span className="size-3 rounded-full bg-[#28c840]" />
            </div>
            <div className="ml-3 flex h-8 w-[240px] items-center gap-2 rounded-t-[10px] bg-[#35363a] px-3 text-[12px] text-white/85">
              <span className="truncate">Support Agent · RantAI Agents</span>
              <X className="ml-auto size-3 text-white/50" />
            </div>
            <Plus className="mb-2 size-4 text-white/50" />
          </div>
          <div aria-hidden="true" className="flex h-10 items-center gap-3 bg-[#35363a] px-3 font-sans text-white/60">
            <ArrowLeft className="size-4 max-sm:hidden" />
            <ArrowRight className="size-4 opacity-35 max-sm:hidden" />
            <RotateCw className="size-3.5 opacity-70 max-sm:hidden" />
            <div className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-full bg-[#202124] px-3 text-[12.5px]">
              <Lock className="size-3 shrink-0 text-white/45" />
              <span className="truncate">
                <span className="text-white/90">localhost:3000</span>
                <span className="text-white/50">/dashboard/agent-builder/support-agent</span>
              </span>
            </div>
            <span className="grid size-6 place-items-center rounded-full bg-[#1a6fd6] text-[10px] font-semibold text-white">Y</span>
          </div>
          <div className="flex h-12 items-center gap-3 border-b border-(--app-border) px-4">
            <ArrowLeft aria-hidden="true" className="size-4 text-(--app-muted-fg)" />
            <span className="text-[12.5px] text-(--app-muted-fg) max-sm:hidden">Agent Builder</span>
            <span aria-hidden="true" className="text-(--app-muted-fg)/50 max-sm:hidden">
              /
            </span>
            <span className="text-[13px] font-medium">Support Agent</span>
            <span className="flex items-center gap-1 text-[11.5px] text-emerald-400">
              <Check aria-hidden="true" className="size-3" />
              Saved
            </span>
            <span className="ml-auto flex h-8 items-center gap-1.5 rounded-md bg-(--app-primary) px-3 text-[12px] font-medium text-[#04141f]">
              <Rocket aria-hidden="true" className="size-3.5" />
              Deploy
            </span>
          </div>
          <div className="lg:flex lg:h-[520px]">
            {/* Desktop: the twelve tabs down the side */}
            <div role="tablist" aria-label="Agent builder" aria-orientation="vertical" className="hidden w-[196px] shrink-0 flex-col gap-0.5 border-r border-(--app-border) p-2 lg:flex">
              {BUILDER_TABS.map((t) => (
                <TabButton key={t} t={t} on={tab === t} onClick={() => setTab(t)} />
              ))}
            </div>
            {/* Phones: six tabs as a grid, nothing scrolls sideways */}
            <div role="tablist" aria-label="Agent builder" className="grid grid-cols-3 gap-1 border-b border-(--app-border) p-2 lg:hidden">
              {PHONE_TABS.map((t) => (
                <TabButton key={t} t={t} on={tab === t} onClick={() => setTab(t)} compact />
              ))}
            </div>
            <div role="tabpanel" aria-label={tab} className="min-w-0 flex-1 overflow-hidden p-5 sm:p-7 max-lg:min-h-[400px]">
              <div key={tab} className="ag-fade">
                <Panel tab={tab} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function TabButton({ t, on, onClick, compact }: { t: Tab; on: boolean; onClick: () => void; compact?: boolean }) {
  const Icon = ICONS[t]
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      onClick={onClick}
      className={cn(
        "flex items-center gap-2.5 rounded-lg text-[13px] transition-colors duration-150 active:scale-[0.98]",
        compact ? "h-10 justify-center px-1 text-[12.5px]" : "h-9 px-3",
        on ? "bg-white/[0.08] font-medium text-white" : "text-(--app-muted-fg) hover:bg-white/[0.04] hover:text-white"
      )}
    >
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", compact && "max-[380px]:hidden")} />
      <span className="truncate">{t}</span>
    </button>
  )
}

/* ------------------------------------------------------------------ */

const Label = ({ children }: { children: React.ReactNode }) => <p className="mb-1.5 text-[12px] font-medium text-(--app-fg)">{children}</p>
const Field = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div className={cn("rounded-lg border border-(--app-border) bg-(--app-card) px-3 py-2 text-[13px]", className)}>{children}</div>
)
function Toggle({ on = true }: { on?: boolean }) {
  return (
    <span aria-hidden="true" className={cn("relative inline-block h-5 w-9 shrink-0 rounded-full transition-colors", on ? "bg-(--app-primary)" : "bg-white/15")}>
      <span className={cn("absolute top-0.5 size-4 rounded-full bg-white transition-[left]", on ? "left-[18px]" : "left-0.5")} />
    </span>
  )
}
function Row({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex items-center gap-3 rounded-lg bg-(--app-card) px-3.5 py-2.5 text-[13px]", className)}>{children}</div>
}
const risk = { low: "bg-emerald-500/10 text-emerald-400", medium: "bg-amber-500/10 text-amber-400", high: "bg-red-500/10 text-red-400" }

const LABS: { name: string; mark?: Mark }[] = [
  { name: "Anthropic", mark: si_anthropic },
  { name: "OpenAI" },
  { name: "Google", mark: si_googlegemini },
  { name: "Meta", mark: si_meta },
  { name: "Mistral", mark: si_mistralai },
  { name: "DeepSeek", mark: si_deepseek },
  { name: "Qwen", mark: si_qwen },
  { name: "xAI" },
]

function Panel({ tab }: { tab: Tab }) {
  switch (tab) {
    case "Configure":
      return (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2">
          <div>
            <Label>Name</Label>
            <Field>Support Agent</Field>
          </div>
          <div>
            <Label>Description</Label>
            <Field className="truncate">Handles customer inquiries and resolves tickets</Field>
          </div>
          <div className="sm:col-span-2">
            <Label>Instructions</Label>
            <div className="space-y-2">
              {[
                ["Role", "You answer customers of our online store by email and chat."],
                ["Rules", "Quote the returns policy. Never promise a refund before the order is checked."],
                ["Tone", "Warm, short, plain English. Sign as “Customer care”."],
              ].map(([k, v]) => (
                <div key={k} className="flex gap-3 rounded-lg bg-(--app-card) px-3.5 py-2.5 text-[13px]">
                  <span className="w-12 shrink-0 font-medium text-sky-300">{k}</span>
                  <span className="text-(--app-fg)/85">{v}</span>
                </div>
              ))}
            </div>
          </div>
          <Row className="sm:col-span-2">
            <span className="flex-1">
              <span className="block font-medium">Live Chat Handoff</span>
              <span className="block text-[12px] text-(--app-muted-fg)">Pass the conversation to a person when it asks for one</span>
            </span>
            <Toggle />
          </Row>
        </div>
      )
    case "Model":
      return (
        <div>
          <Label>Model</Label>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {LABS.map((l, i) => (
              <li key={l.name} className={cn("flex h-14 items-center gap-2.5 rounded-lg border px-3 text-[13px]", i === 0 ? "border-(--app-primary)/60 bg-(--app-primary)/10" : "border-(--app-border) bg-(--app-card)")}>
                {l.mark ? (
                  <BrandMark mark={l.mark} className="size-5 shrink-0" color={l.mark.hex === "#191919" || l.mark.hex === "#000000" ? "#f1f3f3" : l.mark.hex} />
                ) : (
                  <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center rounded bg-white/10 text-[10px] font-semibold">
                    {l.name[0]}
                  </span>
                )}
                {l.name}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-(--app-muted-fg)">Models from 15 labs, synced through OpenRouter. On-prem, point it at your own endpoint.</p>
          <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2">
            <div>
              <Label>Reasoning Effort</Label>
              <Seg items={["Low", "Medium", "High"]} on={1} />
            </div>
            <div>
              <Label>Response Format</Label>
              <Seg items={["Default", "Markdown", "JSON Mode"]} on={1} />
            </div>
          </div>
        </div>
      )
    case "Tools":
      return (
        <ul className="space-y-2">
          {(
            [
              ["Knowledge Search", "knowledge_search", "low", true],
              ["Web Search", "web_search", "low", true],
              ["Create Artifact", "create_artifact", "medium", true],
              ["Customer Lookup", "customer_lookup", "high", true],
              ["Channel Dispatch", "channel_dispatch", "high", true],
              ["Code Interpreter", "code_interpreter", "medium", false],
            ] as const
          ).map(([name, id, r, on]) => (
            <Row key={id}>
              <Wrench aria-hidden="true" className="size-4 shrink-0 text-(--app-muted-fg)" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{name}</span>
                <code className="block truncate text-[11px] text-(--app-muted-fg)">{id}</code>
              </span>
              <span className={cn("rounded px-1.5 py-0.5 text-[10px]", risk[r])}>{r}</span>
              <Toggle on={on} />
            </Row>
          ))}
        </ul>
      )
    case "Skills":
      return (
        <div>
          <Field className="flex items-center gap-2 text-(--app-muted-fg)">
            <Search aria-hidden="true" className="size-3.5" />
            Search skills...
          </Field>
          <p className="mt-4 text-[12px] text-(--app-muted-fg)">Install skills from ClawHub, or write your own as a SKILL.md:</p>
          <pre className="mt-2 overflow-hidden rounded-lg bg-(--app-card) p-4 font-mono text-[12px] leading-[1.75] whitespace-pre-wrap">
            <span className="text-sky-300">---{"\n"}name: refund-check{"\n"}description: Check an order before offering a refund{"\n"}---</span>
            {"\n"}1. Look the order up with customer_lookup.{"\n"}2. Compare the date with the 14-day window.{"\n"}3. Draft the reply; never send it yourself.
          </pre>
        </div>
      )
    case "Workflows":
      return (
        <ul className="space-y-2">
          {[
            ["Refund request", "Webhook → RAG Search → LLM → Approval", "Active"],
            ["Escalate an angry customer", "Event → Condition → Handoff", "Active"],
            ["Weekly ticket digest", "Schedule → Aggregate → Stream Output", "Draft"],
          ].map(([n, d, s]) => (
            <Row key={n}>
              <GitBranch aria-hidden="true" className="size-4 shrink-0 text-(--app-muted-fg)" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{n}</span>
                <span className="block truncate text-[12px] text-(--app-muted-fg)">{d}</span>
              </span>
              <span className={cn("rounded px-1.5 py-0.5 text-[10px]", s === "Active" ? "bg-emerald-500/10 text-emerald-400" : "bg-white/[0.06] text-(--app-muted-fg)")}>{s}</span>
            </Row>
          ))}
        </ul>
      )
    case "MCP":
      return (
        <div>
          <Label>MCP Servers</Label>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
            {(
              [
                ["GitHub", si_github],
                ["Notion", si_notion],
                ["Linear", si_linear],
                ["Slack", null],
                ["Firecrawl", null],
                ["Semgrep", null],
              ] as const
            ).map(([n, m], i) => (
              <Row key={n}>
                {m ? (
                  <BrandMark mark={m} className="size-4 shrink-0" color={m.hex === "#000000" || m.hex === "#181717" ? "#f1f3f3" : m.hex} />
                ) : (
                  <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center rounded bg-white/10 text-[9px] font-semibold">
                    {n[0]}
                  </span>
                )}
                <span className="flex-1">{n}</span>
                <Toggle on={i < 3} />
              </Row>
            ))}
          </ul>
          <p className="mt-3 text-[12px] text-(--app-muted-fg)">Or add any server that speaks the Model Context Protocol.</p>
        </div>
      )
    case "Knowledge":
      return (
        <div>
          <Label>Knowledge Base</Label>
          <ul className="space-y-2">
            {[
              ["Returns policy.pdf", "Policies"],
              ["Shipping times.docx", "Policies"],
              ["Product catalogue 2026.pdf", "Products"],
              ["Warranty terms.pdf", "Policies"],
            ].map(([f, g]) => (
              <Row key={f}>
                <FileText aria-hidden="true" className="size-4 shrink-0 text-(--app-muted-fg)" />
                <span className="min-w-0 flex-1 truncate">{f}</span>
                <span className="text-[12px] text-(--app-muted-fg) max-sm:hidden">{g}</span>
                <span className="flex items-center gap-1 text-[11.5px] text-emerald-400">
                  <Check aria-hidden="true" className="size-3" />
                  Ready
                </span>
              </Row>
            ))}
          </ul>
          <p className="mt-3 text-[12px] text-(--app-muted-fg)">Hybrid search with reranking; answers cite the page they came from.</p>
        </div>
      )
    case "Memory":
      return (
        <div>
          <Label>Memory</Label>
          <Field className="min-h-28 leading-relaxed text-(--app-muted-fg)">Remember the user&apos;s preferred language, key preferences, and any important context they share...</Field>
          <Row className="mt-4">
            <span className="flex-1">Remember across conversations</span>
            <Toggle />
          </Row>
        </div>
      )
    case "Guard Rails":
      return (
        <div className="space-y-5">
          <div>
            <Label>Tool Approval</Label>
            <Field>Actions with side effects (recommended) — messages, external APIs, MCP, workflows</Field>
          </div>
          <div>
            <Label>Blocked Topics</Label>
            <div className="flex flex-wrap gap-1.5">
              {["competitor pricing", "internal finances"].map((t) => (
                <span key={t} className="rounded-md bg-white/[0.07] px-2 py-1 text-[12px]">
                  {t}
                </span>
              ))}
            </div>
          </div>
          <Row>
            <span className="flex-1">Require Citations</span>
            <Toggle />
          </Row>
          <div>
            <Label>Max Response Length (characters)</Label>
            <Field className="w-40">2000</Field>
          </div>
        </div>
      )
    case "Chat":
      return (
        <div className="space-y-2">
          <Label>Chat Preferences</Label>
          {[
            ["Auto Create Topic", true],
            ["Limit History Message Count", true],
            ["Enable Automatic Summary of Chat History", true],
            ["Auto-scroll During AI Response", false],
          ].map(([l, on]) => (
            <Row key={l as string}>
              <span className="flex-1">{l}</span>
              <Toggle on={on as boolean} />
            </Row>
          ))}
        </div>
      )
    case "Test":
      return (
        <div className="flex h-full flex-col gap-3">
          <p className="ml-auto max-w-[80%] rounded-2xl rounded-br-md bg-(--app-primary)/20 px-3 py-2 text-[13px]">Can I return shoes I wore once?</p>
          <p className="max-w-[85%] rounded-2xl rounded-bl-md bg-(--app-card) px-3 py-2 text-[13px] leading-relaxed">
            Yes, within 14 days if they are unused<sup className="ml-0.5 rounded bg-(--app-primary) px-1 text-[9px] font-bold text-[#04141f]">1</sup>. Worn once usually counts as used, so I&apos;ll ask a colleague to check.
          </p>
          <p className="text-[12px] text-(--app-muted-fg)">1 · Returns policy.pdf · hal. 2</p>
        </div>
      )
    case "Deploy":
      return (
        <div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-3">
            {["Widget", "REST API", "WebSocket"].map((d, i) => (
              <span key={d} className={cn("flex h-10 items-center justify-center rounded-lg text-[13px]", i === 0 ? "bg-white/[0.08] font-medium" : "bg-(--app-card) text-(--app-muted-fg)")}>
                {d}
              </span>
            ))}
          </div>
          <p className="mt-5 text-[12px] text-(--app-muted-fg)">Paste before &lt;/body&gt; on your site:</p>
          <pre className="mt-2 overflow-hidden rounded-lg bg-(--app-card) p-4 font-mono text-[12px] leading-[1.8] whitespace-pre-wrap break-words">
            <span className="text-[#7cc4ff]">&lt;script</span>
            {"\n  "}
            <span className="text-[#f5c97a]">src</span>=<span className="text-[#8fe0b8]">&quot;https://agents.your-domain.com/widget/rantai-widget.js&quot;</span>
            {"\n  "}
            <span className="text-[#f5c97a]">data-api-key</span>=<span className="text-[#8fe0b8]">&quot;…&quot;</span>
            {"\n  "}
            <span className="text-[#f5c97a]">async</span>
            {"\n"}
            <span className="text-[#7cc4ff]">&gt;&lt;/script&gt;</span>
          </pre>
          <p className="mt-3 text-[12px] text-(--app-muted-fg)">
            Or call it from code: <Cmd text="POST /v1/chat/completions" />
          </p>
        </div>
      )
  }
}

function Seg({ items, on }: { items: string[]; on: number }) {
  return (
    <div className="grid grid-flow-col gap-1 rounded-lg bg-(--app-card) p-1">
      {items.map((it, i) => (
        <span key={it} className={cn("rounded-md py-1.5 text-center text-[12.5px]", i === on ? "bg-white/[0.09] font-medium" : "text-(--app-muted-fg)")}>
          {it}
        </span>
      ))}
    </div>
  )
}
