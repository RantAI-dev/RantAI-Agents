"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Blocks,
  BookOpen,
  ChartLine,
  Check,
  CircleCheck,
  Clock,
  Container,
  Ellipsis,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  GitPullRequest,
  Headphones,
  Headset,
  LayoutGrid,
  List,
  LoaderCircle,
  Lock,
  Mail,
  MessageSquare,
  Pause,
  PenLine,
  Play,
  Plus,
  RotateCw,
  Search,
  Server,
  Settings,
  Shield,
  SquareCheck,
  Store,
  TriangleAlert,
  Users,
  X,
  Zap,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { AUTONOMY_LEVELS, TRUST, WORKSPACE_FILES } from "../claims"
import { si_github, si_gmail, si_googlecalendar, si_googlechrome, si_googledrive, si_notion } from "./brand-paths"
import { useReducedMotion } from "./hooks"
import { AgentsMark, BrandMark } from "./ui"

/**
 * The hero's console: the real RantAI Agents dashboard (dark theme), rebuilt
 * as a light mock inside a browser window, because Agents is a web app
 * served at localhost:3000 when you self-host it.
 *
 * Modelled on src/features/digital-employees/components/pages/
 * digital-employees-page-client.tsx (list: cards with activity, status and
 * trust badges, runs and success) and digital-employee-detail-page-client.tsx
 * (sections Chat / Tasks / Activity / Workspace / Settings), tab-activity.tsx
 * (pending approvals with Approve / Reject, daily summary), trust-score-card
 * .tsx (score ring, promotion suggestion) and the trust maths in
 * src/lib/digital-employee/trust.ts.
 *
 * It plays a short demo until the visitor touches it (or presses pause):
 * the support employee reads an email, searches the knowledge base on its
 * own (low risk), drafts a reply, and waits for you before it sends it
 * (high risk). Approve it and its trust score crosses 60: it may now be
 * promoted to L3. Under reduced motion nothing plays; it opens on the
 * waiting approval.
 */

type EmpId = "support" | "analyst" | "reviewer" | "devops" | "writer" | "meetings"
type Section = "chat" | "tasks" | "activity" | "workspace" | "settings"
type Level = "L1" | "L2" | "L3" | "L4"

type Emp = {
  id: EmpId
  name: string
  role: string
  icon: typeof Headset
  tint: string
  status: "ACTIVE" | "DRAFT"
  level: Level
  team?: string
  runs: number
  success: number
  blurb: string
  integrations: { name: string; mark?: typeof si_gmail }[]
  goal?: { name: string; done: number; target: number; unit: string }
}

// Names, roles, integrations and goals from the employee templates
// (src/lib/digital-employee/templates/employee-templates.ts).
const EMPLOYEES: Emp[] = [
  {
    id: "support",
    name: "Support Agent",
    role: "Customer Support",
    icon: Headset,
    tint: "#5cb6f9",
    status: "ACTIVE",
    level: "L2",
    team: "Customer care",
    runs: 41,
    success: 95,
    blurb: "Handles customer inquiries and resolves tickets efficiently",
    integrations: [{ name: "Gmail", mark: si_gmail }, { name: "Slack" }],
    goal: { name: "Tickets Resolved", done: 14, target: 20, unit: "today" },
  },
  {
    id: "analyst",
    name: "Data Analyst",
    role: "Analytics",
    icon: ChartLine,
    tint: "#8fe0b8",
    status: "ACTIVE",
    level: "L3",
    runs: 18,
    success: 100,
    blurb: "Analyzes data patterns and generates actionable insights",
    integrations: [{ name: "Google Drive", mark: si_googledrive }, { name: "Slack" }],
    goal: { name: "Reports Generated", done: 3, target: 5, unit: "this week" },
  },
  {
    id: "reviewer",
    name: "Code Reviewer",
    role: "Engineering",
    icon: GitPullRequest,
    tint: "#c3b6ff",
    status: "ACTIVE",
    level: "L2",
    team: "Platform",
    runs: 27,
    success: 93,
    blurb: "Reviews code for quality, security, and best practices",
    integrations: [{ name: "GitHub", mark: si_github }],
    goal: { name: "PRs Reviewed", done: 6, target: 10, unit: "this week" },
  },
  {
    id: "devops",
    name: "DevOps Monitor",
    role: "Operations",
    icon: Server,
    tint: "#f5c97a",
    status: "ACTIVE",
    level: "L3",
    team: "Platform",
    runs: 96,
    success: 99,
    blurb: "Health check every 15 minutes, escalates incidents",
    integrations: [{ name: "Slack" }],
  },
  {
    id: "writer",
    name: "Content Writer",
    role: "Marketing",
    icon: PenLine,
    tint: "#f4a7c4",
    status: "ACTIVE",
    level: "L1",
    runs: 7,
    success: 86,
    blurb: "Creates engaging content for various channels",
    integrations: [{ name: "Notion", mark: si_notion }],
  },
  {
    id: "meetings",
    name: "Meeting Assistant",
    role: "Productivity",
    icon: Headphones,
    tint: "#9aa3b2",
    status: "DRAFT",
    level: "L1",
    runs: 0,
    success: 0,
    blurb: "Summarizes meetings and tracks action items",
    integrations: [{ name: "Google Calendar", mark: si_googlecalendar }],
  },
]

const levelLabel = (l: Level) => AUTONOMY_LEVELS.find((x) => x.code === l)!.label

type Step =
  | { kind: "trigger"; icon: typeof Mail; title: string; quote?: string; meta: string }
  | { kind: "tool"; tool: string; risk: "low" | "medium" | "high"; title: string; result?: string; auto: boolean }
  | { kind: "think"; title: string; text: string }
  | { kind: "approval"; tool: string; risk: "high"; title: string; draft: string; channel: string }

// Tool names and risks: TOOL_RISK_CLASSIFICATIONS in src/lib/digital-employee/trust.ts.
const SCRIPTS: Partial<Record<EmpId, { run: number; startedAt: string; steps: Step[]; done: string; score: number }>> = {
  support: {
    run: 42,
    startedAt: "09:41",
    score: 57,
    steps: [
      { kind: "trigger", icon: Mail, title: "New email from a customer", quote: "My order arrived damaged. Can I get a refund?", meta: "Gmail" },
      { kind: "tool", tool: "knowledge_search", risk: "low", title: "Searched “refund damaged item”", result: "Returns policy.pdf · hal. 2", auto: true },
      { kind: "think", title: "Drafted a reply", text: "Cites the 14-day return window from the policy." },
      {
        kind: "approval",
        tool: "channel_dispatch",
        risk: "high",
        title: "Send reply to customer",
        channel: "Gmail",
        draft:
          "Sorry your order arrived damaged. You can return it within 14 days for a full refund. I've attached the return label; reply here if you'd rather have a replacement.",
      },
    ],
    done: "Reply sent via Gmail",
  },
  analyst: {
    run: 19,
    startedAt: "08:00",
    score: 71,
    steps: [
      { kind: "trigger", icon: Clock, title: "Daily Report", meta: "Schedule · every day 08:00" },
      { kind: "tool", tool: "knowledge_search", risk: "low", title: "Read last week’s sales sheet", result: "Sales by region.xlsx", auto: true },
      { kind: "tool", tool: "create_artifact", risk: "medium", title: "Created “Weekly sales report”", result: "Report · 3 charts", auto: true },
      {
        kind: "approval",
        tool: "channel_dispatch",
        risk: "high",
        title: "Post the report to #sales",
        channel: "Slack",
        draft: "Weekly sales report is ready: the full report with all three charts is attached.",
      },
    ],
    done: "Report posted to #sales",
  },
}

type Phase = "idle" | "running" | "waiting" | "approved" | "rejected"

type Nav = { label: string; icon: typeof Users; href?: string; current?: boolean }
// src/app/dashboard/_components/app-sidebar.tsx mainNavItems. The ones the
// page explains further down jump there; Digital Employees is this screen.
const NAV: Nav[] = [
  { label: "Chat", icon: MessageSquare, href: "#knowledge" },
  { label: "Agent Builder", icon: Blocks, href: "#builder" },
  { label: "Workflows", icon: GitBranch, href: "#workflows" },
  { label: "Digital Employees", icon: Users, current: true },
  { label: "Live Chat", icon: Headphones, href: "#channels" },
  { label: "Files", icon: FolderOpen, href: "#knowledge" },
  { label: "Marketplace", icon: Store, href: "#integrations" },
]

const SECTIONS: { id: Section; label: string; icon: typeof Users }[] = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "tasks", label: "Tasks", icon: SquareCheck },
  { id: "activity", label: "Activity", icon: Zap },
  { id: "workspace", label: "Workspace", icon: Folder },
  { id: "settings", label: "Settings", icon: Settings },
]

/* ------------------------------------------------------------------ */
/*  State                                                              */
/* ------------------------------------------------------------------ */

function useConsole() {
  const reduce = useReducedMotion()
  const [screen, setScreen] = useState<"list" | "detail">("list")
  const [empId, setEmpId] = useState<EmpId>("support")
  const [section, setSection] = useState<Section>("activity")
  const [shown, setShown] = useState(0) // steps of the script shown
  const [phase, setPhase] = useState<Phase>("idle")
  const [levels, setLevels] = useState<Record<EmpId, Level>>(() => Object.fromEntries(EMPLOYEES.map((e) => [e.id, e.level])) as Record<EmpId, Level>)
  const [scores, setScores] = useState<Partial<Record<EmpId, number>>>(() => ({ support: SCRIPTS.support!.score, analyst: SCRIPTS.analyst!.score }))
  const [hover, setHover] = useState<EmpId | null>(null)
  // The level the run started at: a promotion later does not rewrite history.
  const [runLevel, setRunLevel] = useState<Level>("L2")
  const levelsRef = useRef(levels)
  levelsRef.current = levels
  const [auto, setAuto] = useState(true) // demo playing
  const [touched, setTouched] = useState(false)
  const [onScreen, setOnScreen] = useState(true)
  // The demo waits until the page has loaded and settled, so it never
  // competes with the first paint and hydration.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const go = () => (t = setTimeout(() => setReady(true), 1200))
    if (document.readyState === "complete") go()
    else window.addEventListener("load", go, { once: true })
    return () => {
      clearTimeout(t)
      window.removeEventListener("load", go)
    }
  }, [])
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  const clear = () => {
    timers.current.forEach(clearTimeout)
    timers.current = []
  }
  const later = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms))

  const script = SCRIPTS[empId]

  const startRun = useCallback((id: EmpId) => {
    const s = SCRIPTS[id]
    setEmpId(id)
    setRunLevel(levelsRef.current[id])
    setScreen("detail")
    setSection("activity")
    if (!s) {
      setShown(0)
      setPhase("idle")
      return
    }
    setShown(1)
    setPhase("running")
  }, [])

  // Reduced motion: open on the waiting approval, still.
  useEffect(() => {
    if (!reduce) return
    clear()
    setAuto(false)
    setScreen("detail")
    setEmpId("support")
    setSection("activity")
    setShown(SCRIPTS.support!.steps.length)
    setPhase("waiting")
  }, [reduce])

  // Steps appear one by one while a run is going.
  useEffect(() => {
    if (phase !== "running" || !script) return
    if (shown >= script.steps.length) {
      setPhase("waiting")
      return
    }
    const t = setTimeout(() => setShown((n) => n + 1), reduce ? 0 : 950)
    return () => clearTimeout(t)
  }, [phase, shown, script, reduce])

  const respond = useCallback(
    (ok: boolean) => {
      if (phase !== "waiting") return
      setPhase(ok ? "approved" : "rejected")
      setScores((s) => {
        const cur = s[empId] ?? TRUST.base
        const next = ok ? cur + TRUST.approvalAccepted + TRUST.runSuccess : cur + TRUST.approvalRejected
        return { ...s, [empId]: Math.max(0, Math.min(100, next)) }
      })
    },
    [phase, empId]
  )

  const promote = useCallback(() => {
    setLevels((l) => {
      const idx = AUTONOMY_LEVELS.findIndex((x) => x.code === l[empId])
      const next = AUTONOMY_LEVELS[Math.min(idx + 1, AUTONOMY_LEVELS.length - 1)].code as Level
      return { ...l, [empId]: next }
    })
    setScores((s) => ({ ...s, [empId]: Math.min(100, (s[empId] ?? TRUST.base) + TRUST.promotion) }))
  }, [empId])

  // The demo: list → hover the support card → open it → run → wait → approve
  // → back to the list → the analyst's run → approve → loop. Stops for good
  // the first time the visitor touches the console.
  const playing = ready && auto && !touched && !reduce && onScreen
  useEffect(() => {
    if (!playing) return
    clear()
    const loop = (first: EmpId, second: EmpId) => {
      setScreen("list")
      setHover(null)
      setPhase("idle")
      setShown(0)
      const run = (id: EmpId, at: number, next: () => void) => {
        later(at, () => setHover(id))
        later(at + 900, () => {
          setHover(null)
          startRun(id)
        })
        const steps = SCRIPTS[id]!.steps.length
        const waitAt = at + 900 + steps * 950
        later(waitAt + 2600, () => {
          setPhase("approved")
          setScores((s) => ({ ...s, [id]: Math.min(100, (s[id] ?? TRUST.base) + TRUST.approvalAccepted + TRUST.runSuccess) }))
        })
        later(waitAt + 6200, next)
      }
      run(first, 1600, () => {
        setScreen("list")
        setPhase("idle")
        setShown(0)
        run(second, 1400, () => {
          // Reset the scores so the story can repeat honestly.
          setScores({ support: SCRIPTS.support!.score, analyst: SCRIPTS.analyst!.score })
          loop(first, second)
        })
      })
    }
    loop("support", "analyst")
    return clear
  }, [playing, startRun])

  return {
    screen,
    setScreen,
    empId,
    section,
    setSection,
    shown,
    phase,
    levels,
    scores,
    hover,
    setHover,
    auto,
    setAuto,
    touched,
    setTouched,
    playing,
    setOnScreen,
    startRun,
    respond,
    promote,
    script,
    runLevel,
    reduce,
    stop: clear,
  }
}

type Ctl = ReturnType<typeof useConsole>

/* ------------------------------------------------------------------ */
/*  The stage                                                          */
/* ------------------------------------------------------------------ */

export function HeroConsole() {
  const c = useConsole()
  const root = useRef<HTMLDivElement>(null)

  // Only play while the stage is on screen.
  const { setOnScreen } = c
  useEffect(() => {
    const el = root.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.25 })
    io.observe(el)
    return () => io.disconnect()
  }, [setOnScreen])

  // The first touch inside the console hands it over to the visitor.
  const takeOver = () => {
    if (c.touched) return
    c.stop()
    c.setTouched(true)
    c.setHover(null)
  }

  return (
    <div ref={root} className="relative">
      <div onPointerDownCapture={takeOver} onKeyDownCapture={takeOver} className="font-app">
        {/* Desktop and tablet: the dashboard in a browser window. */}
        <div className="hidden lg:block">
          <BrowserWindow c={c} />
        </div>
        {/* Phones: the same console as it lays out on a phone. */}
        <div className="lg:hidden">
          <PhoneConsole c={c} />
        </div>
      </div>
      {!c.reduce && !c.touched && (
        <button
          type="button"
          onClick={() => c.setAuto(!c.auto)}
          aria-label={c.auto ? "Pause the demo" : "Play the demo"}
          className="absolute -bottom-1 right-0 z-10 hidden translate-y-full items-center gap-1.5 rounded-full px-3 py-2 text-[12px] text-foreground/60 transition-colors duration-200 hover:bg-foreground/[0.07] hover:text-foreground lg:mt-3 lg:inline-flex"
        >
          {c.auto ? <Pause aria-hidden="true" className="size-3.5" /> : <Play aria-hidden="true" className="size-3.5" />}
          {c.auto ? "Pause demo" : "Play demo"}
        </button>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Desktop: Chrome window + dashboard                                 */
/* ------------------------------------------------------------------ */

function BrowserWindow({ c }: { c: Ctl }) {
  const emp = EMPLOYEES.find((e) => e.id === c.empId)!
  const path = c.screen === "list" ? "/dashboard/digital-employees" : `/dashboard/digital-employees/${emp.name.toLowerCase().replace(/ /g, "-")}`
  return (
    <div className="flex h-[clamp(540px,calc(100dvh-14rem),720px)] flex-col overflow-hidden rounded-[10px] bg-[#202227] shadow-[0_40px_80px_-30px_rgb(0_0_0/0.7),0_0_0_1px_rgb(255_255_255/0.06)]">
      {/* Tab strip */}
      <div className="flex h-10 shrink-0 items-end gap-2 pr-3 pl-4">
        <div aria-hidden="true" className="mb-3.5 flex gap-2">
          <span className="size-3 rounded-full bg-[#ff5f57]" />
          <span className="size-3 rounded-full bg-[#febc2e]" />
          <span className="size-3 rounded-full bg-[#28c840]" />
        </div>
        <div className="ml-3 flex h-8 w-[240px] items-center gap-2 rounded-t-[10px] bg-[#35363a] px-3 text-[12px] text-white/85">
          <AgentsMark className="h-3 w-auto text-white" />
          <span className="truncate">{c.screen === "list" ? "Digital Employees" : emp.name} · RantAI Agents</span>
          <X aria-hidden="true" className="ml-auto size-3 text-white/50" />
        </div>
        <Plus aria-hidden="true" className="mb-2 size-4 text-white/50" />
        <span className="ml-auto mb-2 flex items-center gap-1.5 text-[11px] text-white/40">
          <BrandMark mark={si_googlechrome} className="size-3.5" />
        </span>
      </div>
      {/* Toolbar */}
      <div className="flex h-10 shrink-0 items-center gap-3 bg-[#35363a] px-3 text-white/60">
        <button
          type="button"
          aria-label="Back"
          disabled={c.screen === "list"}
          onClick={() => c.setScreen("list")}
          className="grid size-7 place-items-center rounded-full transition-colors hover:bg-white/10 hover:text-white disabled:pointer-events-none disabled:opacity-35"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
        </button>
        <ArrowRight aria-hidden="true" className="size-4 opacity-35" />
        <RotateCw aria-hidden="true" className="size-3.5 opacity-70" />
        <div className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-full bg-[#202124] px-3 text-[12.5px]">
          <Lock aria-hidden="true" className="size-3 shrink-0 text-white/45" />
          <span className="truncate">
            <span className="text-white/90">localhost:3000</span>
            <span className="text-white/50">{path}</span>
          </span>
        </div>
        <span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-[#1a6fd6] text-[10px] font-semibold text-white">
          Y
        </span>
      </div>
      {/* The dashboard */}
      <div className="flex min-h-0 flex-1 bg-(--app-bg) text-(--app-fg)">
        <Sidebar />
        <main className="@container min-w-0 flex-1 overflow-hidden">{c.screen === "list" ? <ListScreen c={c} /> : <DetailScreen c={c} />}</main>
      </div>
    </div>
  )
}

function Sidebar() {
  return (
    <aside className="flex w-[212px] shrink-0 flex-col border-r border-(--app-border) bg-(--app-bg) max-xl:w-[60px]">
      <div className="flex h-14 items-center gap-2 px-4 max-xl:justify-center max-xl:px-0">
        <AgentsMark className="h-5 w-auto text-white" />
        <span className="text-[14px] font-semibold tracking-tight max-xl:hidden">RantAI Agents</span>
      </div>
      <div className="mx-3 mb-3 flex h-8 items-center gap-2 rounded-lg bg-(--app-muted) px-2.5 text-[12px] text-(--app-muted-fg) max-xl:hidden">
        <Search aria-hidden="true" className="size-3.5" />
        Search
        <kbd className="ml-auto text-[10px] opacity-70">⌘K</kbd>
      </div>
      <nav aria-label="Console" className="flex flex-col gap-0.5 px-2">
        {NAV.map((n) => {
          const inner = (
            <>
              <n.icon aria-hidden="true" className="size-4 shrink-0" />
              <span className="truncate max-xl:hidden">{n.label}</span>
            </>
          )
          const cls = "flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] max-xl:justify-center max-xl:px-0"
          return n.current ? (
            <span key={n.label} aria-current="page" className={cn(cls, "bg-white/[0.07] font-medium text-white")}>
              {inner}
            </span>
          ) : (
            <a key={n.label} href={n.href} aria-label={`${n.label}: see it below`} className={cn(cls, "text-(--app-muted-fg) transition-colors duration-150 hover:bg-white/[0.05] hover:text-white")}>
              {inner}
            </a>
          )
        })}
      </nav>
      <div className="mt-auto flex items-center gap-2 border-t border-(--app-border) px-4 py-3 max-xl:justify-center max-xl:px-0">
        <span aria-hidden="true" className="grid size-7 place-items-center rounded-full bg-[#1a6fd6] text-[11px] font-semibold text-white">
          Y
        </span>
        <span className="min-w-0 max-xl:hidden">
          <span className="block truncate text-[12.5px] font-medium">You</span>
          <span className="block truncate text-[11px] text-(--app-muted-fg)">Operations</span>
        </span>
      </div>
    </aside>
  )
}

/* ----------------------------- list ------------------------------- */

function statusOf(e: Emp, c: Ctl): { text: string; tone: "run" | "wait" | "idle" | "draft" } {
  if (e.status === "DRAFT") return { text: "Not deployed", tone: "draft" }
  if (e.id === c.empId && c.phase === "waiting") return { text: "Awaiting approval", tone: "wait" }
  if (e.id === c.empId && c.phase === "running") return { text: "Running...", tone: "run" }
  if (e.id === "devops") return { text: "Running...", tone: "run" }
  return { text: "Idle", tone: "idle" }
}

function ListScreen({ c }: { c: Ctl }) {
  const active = EMPLOYEES.filter((e) => e.status === "ACTIVE").length
  return (
    <div className="flex h-full flex-col">
      <div className="px-6 pt-5 pb-3">
        <h3 className="text-[22px] leading-tight font-bold tracking-tight">Digital Employees</h3>
        <p className="mt-1 text-[12.5px] text-(--app-muted-fg)">Autonomous AI workers powered by RantAI Claw</p>
        <p className="mt-2 flex items-center gap-3 text-[12px] text-(--app-muted-fg)">
          <span className="flex items-center gap-1.5">
            <Users aria-hidden="true" className="size-3.5" />
            {EMPLOYEES.length} employees
          </span>
          <span aria-hidden="true" className="opacity-30">
            ·
          </span>
          <span>{active} active</span>
          <span aria-hidden="true" className="opacity-30">
            ·
          </span>
          <span>1 draft</span>
        </p>
      </div>
      <div className="flex border-b border-(--app-border) px-6 text-[13px] font-medium">
        <span className="-mb-px border-b-2 border-(--app-primary) px-4 py-2 text-(--app-primary)">Employees</span>
        <span className="px-4 py-2 text-(--app-muted-fg)">Teams</span>
        <span className="flex items-center gap-1.5 px-4 py-2 text-(--app-muted-fg)">
          Tasks
          <span className="grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">3</span>
        </span>
      </div>
      <div className="flex items-center gap-2 px-6 py-3">
        <div className="flex h-8 w-[220px] items-center gap-2 rounded-md border border-(--app-border) px-2.5 text-[12px] text-(--app-muted-fg) @max-3xl:hidden">
          <Search aria-hidden="true" className="size-3.5" />
          Search employees...
        </div>
        <div className="flex items-center gap-0.5 text-[12px]">
          <span className="rounded-md bg-(--app-muted) px-2.5 py-1.5">All</span>
          <span className="px-2.5 py-1.5 text-(--app-muted-fg)">Active {active}</span>
          <span className="px-2.5 py-1.5 text-(--app-muted-fg) @max-2xl:hidden">Draft 1</span>
        </div>
        <div className="ml-auto flex items-center gap-0.5 rounded-md border border-(--app-border) p-0.5 text-(--app-muted-fg)">
          <span className="grid size-6 place-items-center rounded bg-(--app-muted) text-white">
            <LayoutGrid aria-hidden="true" className="size-3.5" />
          </span>
          <span className="grid size-6 place-items-center">
            <List aria-hidden="true" className="size-3.5" />
          </span>
        </div>
        <span className="flex h-8 items-center gap-1 rounded-md bg-(--app-primary) px-3 text-[12px] font-medium text-[#04141f]">
          <Plus aria-hidden="true" className="size-4" />
          New Employee
        </span>
      </div>
      <ul className="grid min-h-0 flex-1 grid-cols-3 content-start gap-3 overflow-hidden px-6 pb-6 @max-3xl:grid-cols-2">
        {EMPLOYEES.map((e, i) => (
          <li key={e.id} className="ag-in" style={{ animationDelay: `${i * 40}ms` }}>
            <EmployeeCard e={e} c={c} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function Avatar({ e, size = "md" }: { e: Emp; size?: "sm" | "md" | "lg" }) {
  const Icon = e.icon
  return (
    <span
      aria-hidden="true"
      style={{ background: `color-mix(in oklab, ${e.tint} 16%, transparent)`, color: e.tint }}
      className={cn("grid shrink-0 place-items-center rounded-lg", size === "sm" && "size-7", size === "md" && "size-8", size === "lg" && "size-10 rounded-xl")}
    >
      <Icon className={size === "lg" ? "size-5" : "size-4"} />
    </span>
  )
}

function LevelBadge({ level }: { level: Level }) {
  const tone = { L1: "bg-blue-500/10 text-blue-400", L2: "bg-sky-500/10 text-sky-400", L3: "bg-emerald-500/10 text-emerald-400", L4: "bg-purple-500/10 text-purple-400" }[level]
  return (
    <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap", tone)}>
      {level} · {levelLabel(level)}
    </span>
  )
}

function EmployeeCard({ e, c }: { e: Emp; c: Ctl }) {
  const st = statusOf(e, c)
  const lit = c.hover === e.id
  return (
    <button
      type="button"
      onClick={() => c.startRun(e.id)}
      onPointerEnter={() => c.touched && c.setHover(e.id)}
      onPointerLeave={() => c.touched && c.setHover(null)}
      className={cn(
        "flex h-[168px] w-full flex-col rounded-lg border bg-(--app-card) p-3.5 text-left transition-[border-color,transform,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:border-white/25 active:scale-[0.99]",
        lit ? "-translate-y-0.5 border-white/30 shadow-[0_10px_30px_-14px_rgb(0_0_0/0.8)]" : "border-(--app-border)"
      )}
    >
      <span className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <Avatar e={e} size="sm" />
          <span className="truncate text-[13px] font-medium">{e.name}</span>
        </span>
        {st.tone === "wait" && (
          <span className="flex items-center gap-0.5 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-400">
            <TriangleAlert aria-hidden="true" className="size-3" />1
          </span>
        )}
      </span>
      <span className={cn("mt-2 flex items-center gap-1.5 text-[11.5px]", st.tone === "wait" ? "text-amber-400" : st.tone === "run" ? "text-sky-300" : "text-(--app-muted-fg)")}>
        {st.tone === "run" && <LoaderCircle aria-hidden="true" className="ag-spin size-3" />}
        {st.text}
      </span>
      <span className="mt-1 line-clamp-1 flex-1 text-[11.5px] leading-relaxed text-(--app-muted-fg)/80">{e.blurb}</span>
      <span className="mt-auto flex flex-col gap-2 border-t border-white/[0.05] pt-2.5">
        <span className="flex h-5 items-center gap-1.5 overflow-hidden">
          <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", e.status === "ACTIVE" ? "bg-emerald-500/10 text-emerald-400" : "bg-white/[0.06] text-(--app-muted-fg)")}>{e.status === "ACTIVE" ? "Active" : "Draft"}</span>
          <LevelBadge level={c.levels[e.id]} />
          {e.team && <span className="truncate rounded bg-(--app-muted) px-1.5 py-0.5 text-[10px] text-(--app-muted-fg)">{e.team}</span>}
        </span>
        <span className="flex items-center gap-3 text-[11px] text-(--app-muted-fg)/80">
          <span className="flex items-center gap-1">
            <Play aria-hidden="true" className="size-3" />
            {e.runs} runs
          </span>
          {e.runs > 0 && (
            <span className="flex items-center gap-1">
              <Activity aria-hidden="true" className="size-3" />
              {e.success}% success
            </span>
          )}
          {e.status === "ACTIVE" && (
            <span className="ml-auto flex items-center gap-1 text-(--app-primary)">
              <Zap aria-hidden="true" className="size-3" />
              Run
            </span>
          )}
        </span>
      </span>
    </button>
  )
}

/* ----------------------------- detail ----------------------------- */

function DetailScreen({ c }: { c: Ctl }) {
  const e = EMPLOYEES.find((x) => x.id === c.empId)!
  const st = statusOf(e, c)
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-(--app-border) px-5 py-3">
        <button type="button" aria-label="Back to all employees" onClick={() => c.setScreen("list")} className="grid size-8 place-items-center rounded-md text-(--app-muted-fg) transition-colors hover:bg-white/[0.06] hover:text-white">
          <ArrowLeft aria-hidden="true" className="size-4" />
        </button>
        <Avatar e={e} size="lg" />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-[16px] font-semibold">{e.name}</h3>
            <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", e.status === "ACTIVE" ? "bg-emerald-500/10 text-emerald-400" : "bg-white/[0.06] text-(--app-muted-fg)")}>{e.status === "ACTIVE" ? "Active" : "Draft"}</span>
            <LevelBadge level={c.levels[e.id]} />
          </div>
          <p className={cn("mt-0.5 flex items-center gap-1.5 text-[12px]", st.tone === "wait" ? "text-amber-400" : st.tone === "run" ? "text-sky-300" : "text-(--app-muted-fg)")}>
            {st.tone === "run" && <LoaderCircle aria-hidden="true" className="ag-spin size-3" />}
            {st.tone === "wait" ? "Waiting for approval" : st.text}
            <span className="text-(--app-muted-fg)">· {e.role}</span>
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <span className="flex h-8 items-center gap-1.5 rounded-md border border-(--app-border) px-2.5 text-[12px] text-(--app-muted-fg) @max-3xl:hidden">
            <Container aria-hidden="true" className="size-3.5 text-emerald-400" />
            Container running
          </span>
          <span className="grid size-8 place-items-center rounded-md border border-(--app-border) text-(--app-muted-fg)">
            <Ellipsis aria-hidden="true" className="size-4" />
          </span>
          <span className="flex h-8 items-center gap-1 rounded-md bg-(--app-primary) px-3 text-[12px] font-medium text-[#04141f]">
            <Play aria-hidden="true" className="size-3.5" />
            Run now
          </span>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Employee sections" className="w-[148px] shrink-0 border-r border-(--app-border) p-2 @max-3xl:hidden">
          <p className="px-2 pt-1 pb-1.5 text-[10px] font-medium tracking-wide text-(--app-muted-fg)/70 uppercase">Interact</p>
          {SECTIONS.slice(0, 3).map((s) => (
            <SectionButton key={s.id} s={s} c={c} />
          ))}
          <p className="px-2 pt-3 pb-1.5 text-[10px] font-medium tracking-wide text-(--app-muted-fg)/70 uppercase">Configure</p>
          {SECTIONS.slice(3).map((s) => (
            <SectionButton key={s.id} s={s} c={c} />
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-hidden">
          {c.section === "activity" && <ActivityPanel c={c} e={e} />}
          {c.section === "workspace" && <WorkspacePanel e={e} />}
          {c.section === "tasks" && <TasksPanel e={e} />}
          {c.section === "chat" && <ChatPanel e={e} />}
          {c.section === "settings" && <SettingsPanel c={c} e={e} />}
        </div>
        <aside className="w-[264px] shrink-0 space-y-3 overflow-hidden border-l border-(--app-border) p-4 @max-4xl:hidden">
          <TrustCard c={c} e={e} />
          {e.goal && (
            <div className="rounded-lg border border-(--app-border) bg-(--app-card) p-3.5">
              <p className="text-[12px] font-medium">Goals</p>
              <div className="mt-2.5 flex items-baseline justify-between text-[12px]">
                <span className="text-(--app-muted-fg)">{e.goal.name}</span>
                <span className="tabular-nums">
                  {e.goal.done + (c.phase === "approved" && e.id === c.empId ? 1 : 0)}/{e.goal.target}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
                <div
                  className="h-full rounded-full bg-(--app-primary) transition-[width] duration-700 ease-out"
                  style={{ width: `${((e.goal.done + (c.phase === "approved" && e.id === c.empId ? 1 : 0)) / e.goal.target) * 100}%` }}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-(--app-muted-fg)">{e.goal.unit}</p>
            </div>
          )}
          <div className="rounded-lg border border-(--app-border) bg-(--app-card) p-3.5">
            <p className="text-[12px] font-medium">Integrations</p>
            <ul className="mt-2 space-y-1.5">
              {e.integrations.map((i) => (
                <li key={i.name} className="flex items-center gap-2 text-[12px] text-(--app-muted-fg)">
                  <span className="grid size-4 place-items-center">
                    {i.mark ? <BrandMark mark={i.mark} color={i.mark.hex === "#000000" ? "#ffffff" : i.mark.hex} className="size-3.5" /> : <span className="grid size-4 place-items-center rounded bg-white/10 text-[8px] font-bold text-white/80">{i.name[0]}</span>}
                  </span>
                  {i.name}
                  <span className="ml-auto text-[10px] text-emerald-400">Connected</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  )
}

function SectionButton({ s, c }: { s: (typeof SECTIONS)[number]; c: Ctl }) {
  const on = c.section === s.id
  return (
    <button
      type="button"
      onClick={() => c.setSection(s.id)}
      aria-pressed={on}
      className={cn("flex h-8 w-full items-center gap-2 rounded-md px-2 text-[12.5px] transition-colors duration-150", on ? "bg-white/[0.07] font-medium text-white" : "text-(--app-muted-fg) hover:bg-white/[0.04] hover:text-white")}
    >
      <s.icon aria-hidden="true" className="size-3.5" />
      {s.label}
    </button>
  )
}

function TrustCard({ c, e }: { c: Ctl; e: Emp }) {
  const score = c.scores[e.id] ?? (e.runs ? 62 : TRUST.base)
  const level = c.levels[e.id]
  const idx = AUTONOMY_LEVELS.findIndex((l) => l.code === level)
  const next = AUTONOMY_LEVELS[idx + 1]
  const canPromote = next && score >= next.minScore
  const r = 26
  const circ = 2 * Math.PI * r
  const color = score >= 70 ? "#34d399" : score >= 40 ? "#fbbf24" : "#f87171"
  return (
    <div className="rounded-lg border border-(--app-border) bg-(--app-card) p-3.5">
      <p className="flex items-center gap-1.5 text-[12px] font-medium">
        <Shield aria-hidden="true" className="size-3.5" />
        Trust & Autonomy
      </p>
      <div className="mt-3 flex items-center gap-3">
        <svg viewBox="0 0 64 64" className="size-16 shrink-0 -rotate-90" aria-hidden="true">
          <circle cx="32" cy="32" r={r} fill="none" stroke="rgb(255 255 255 / 0.07)" strokeWidth="6" />
          <circle cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ - (score / 100) * circ} className="transition-[stroke-dashoffset,stroke] duration-700 ease-out" />
        </svg>
        <div className="min-w-0">
          <p className="text-[20px] leading-none font-semibold tabular-nums" style={{ color }}>
            {score}
          </p>
          <p className="mt-1 text-[11.5px] text-(--app-muted-fg)">
            {level} · {levelLabel(level)}
          </p>
        </div>
      </div>
      {canPromote ? (
        <button
          type="button"
          onClick={c.promote}
          className="ag-in mt-3 flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-emerald-500/12 text-[12px] font-medium text-emerald-300 transition-colors duration-150 hover:bg-emerald-500/20"
        >
          Promote to {next.code} · {next.label}
        </button>
      ) : (
        <p className="mt-3 text-[11px] leading-snug text-(--app-muted-fg)">{next ? `${next.code} unlocks at ${next.minScore}` : "Highest level"}</p>
      )}
    </div>
  )
}

const riskTone = { low: "bg-emerald-500/10 text-emerald-400", medium: "bg-amber-500/10 text-amber-400", high: "bg-red-500/10 text-red-400" } as const

function ActivityPanel({ c, e }: { c: Ctl; e: Emp }) {
  const script = c.script
  if (!script) return <RunHistory e={e} />
  const steps = script.steps.slice(0, c.shown)
  const level = c.runLevel
  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden px-5 pt-4 pb-4">
      <dl className="mb-2 grid grid-cols-4 gap-2 @max-3xl:grid-cols-2">
        {[
          ["Runs today", e.runs],
          ["Completed", Math.round((e.runs * e.success) / 100) + (c.phase === "approved" ? 1 : 0)],
          ["Failed", e.runs - Math.round((e.runs * e.success) / 100)],
          ["Pending", c.phase === "waiting" ? 1 : 0],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg bg-(--app-card) px-3 py-2">
            <dt className="text-[10.5px] text-(--app-muted-fg)">{k}</dt>
            <dd className={cn("text-[16px] font-semibold tabular-nums", k === "Pending" && v ? "text-amber-400" : "")}>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex items-center gap-2 text-[12px]">
        <span className="font-medium">Run #{script.run}</span>
        <span className="text-(--app-muted-fg)">started {script.startedAt}</span>
        {c.phase === "running" && <LoaderCircle aria-label="Running" className="ag-spin size-3.5 text-sky-300" />}
      </div>
      <ol className="flex flex-col gap-2">
        {steps.map((s, i) => (
          <li key={`${script.run}-${i}`} className="ag-in">
            <StepRow s={s} c={c} level={level} />
          </li>
        ))}
        {c.phase === "approved" && (
          <>
            <li className="ag-in flex items-center gap-2.5 rounded-lg bg-(--app-card) px-3 py-2.5 text-[12.5px]">
              <CircleCheck aria-hidden="true" className="size-4 text-emerald-400" />
              {script.done}
              <span className="ml-auto text-[11px] text-(--app-muted-fg)">channel_dispatch</span>
            </li>
            <li className="ag-in flex items-center gap-2 px-1 text-[11.5px] text-emerald-300" style={{ animationDelay: "200ms" }}>
              <Check aria-hidden="true" className="size-3.5" />
              Run completed · trust +{TRUST.approvalAccepted + TRUST.runSuccess}
            </li>
          </>
        )}
        {c.phase === "rejected" && (
          <li className="ag-in flex items-center gap-2 px-1 text-[11.5px] text-red-300">
            <X aria-hidden="true" className="size-3.5" />
            Rejected. Nothing was sent · trust {TRUST.approvalRejected}
          </li>
        )}
      </ol>
    </div>
  )
}

function StepRow({ s, c, level }: { s: Step; c: Ctl; level: Level }) {
  if (s.kind === "trigger") {
    return (
      <div className="flex items-start gap-2.5 rounded-lg bg-(--app-card) px-3 py-2.5">
        <s.icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-(--app-muted-fg)" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[12.5px]">
            {s.title}
            <span className="ml-auto shrink-0 text-[11px] text-(--app-muted-fg)">{s.meta}</span>
          </p>
          {s.quote && <p className="mt-0.5 truncate text-[12px] text-(--app-muted-fg)">“{s.quote}”</p>}
        </div>
      </div>
    )
  }
  if (s.kind === "think") {
    return (
      <div className="flex items-start gap-2.5 rounded-lg bg-(--app-card) px-3 py-2.5">
        <FileText aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-(--app-muted-fg)" />
        <p className="min-w-0 text-[12.5px]">
          {s.title}
          <span className="text-(--app-muted-fg)"> · {s.text}</span>
        </p>
      </div>
    )
  }
  if (s.kind === "tool") {
    return (
      <div className="flex items-center gap-2.5 rounded-lg bg-(--app-card) px-3 py-2.5">
        <Check aria-hidden="true" className="size-4 shrink-0 text-emerald-400" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12.5px]">{s.title}</p>
          {s.result && <p className="truncate text-[11.5px] text-(--app-muted-fg)">{s.result}</p>}
        </div>
        <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[10px]", riskTone[s.risk])}>{s.risk}</span>
        <span className="shrink-0 text-[11px] text-(--app-muted-fg)">Auto-approved · {level}</span>
      </div>
    )
  }
  // approval
  const waiting = c.phase === "waiting" || c.phase === "running"
  return (
    <div className={cn("rounded-lg border p-3 transition-colors duration-300", c.phase === "approved" ? "border-emerald-500/25 bg-emerald-500/[0.04]" : c.phase === "rejected" ? "border-red-500/25 bg-red-500/[0.04]" : "border-amber-500/30 bg-amber-500/[0.05]")}>
      <div className="flex items-center gap-2 text-[12.5px]">
        <Shield aria-hidden="true" className="size-4 shrink-0 text-amber-400" />
        <span className="font-medium">{s.title}</span>
        <span className={cn("rounded px-1.5 py-0.5 text-[10px]", riskTone.high)}>high</span>
        <span className="ml-auto text-[11px] text-(--app-muted-fg)">{s.tool} · {s.channel}</span>
      </div>
      <p className="mt-2 rounded-md bg-black/20 px-3 py-2 text-[12px] leading-relaxed text-(--app-fg)/85">{s.draft}</p>
      <div className="mt-2.5 flex items-center gap-2">
        {waiting ? (
          <>
            <button
              type="button"
              onClick={() => c.respond(true)}
              className={cn("relative flex h-8 items-center gap-1.5 rounded-md bg-(--app-primary) px-3 text-[12px] font-medium text-[#04141f] transition-[filter,transform] duration-150 hover:brightness-110 active:scale-[0.97]", c.phase === "waiting" && !c.reduce && "ag-approve")}
            >
              <Check aria-hidden="true" className="size-3.5" />
              Approve
            </button>
            <button type="button" onClick={() => c.respond(false)} className="flex h-8 items-center gap-1.5 rounded-md border border-(--app-border) px-3 text-[12px] text-(--app-muted-fg) transition-colors duration-150 hover:border-white/25 hover:text-white active:scale-[0.97]">
              <X aria-hidden="true" className="size-3.5" />
              Reject
            </button>
            <span className="ml-auto text-[11px] text-amber-400/90">High risk needs you at {level}</span>
          </>
        ) : (
          <span className={cn("ag-fade flex items-center gap-1.5 text-[12px]", c.phase === "approved" ? "text-emerald-300" : "text-red-300")}>
            {c.phase === "approved" ? <Check aria-hidden="true" className="size-3.5" /> : <X aria-hidden="true" className="size-3.5" />}
            {c.phase === "approved" ? "Approved by you" : "Rejected by you"}
          </span>
        )}
      </div>
    </div>
  )
}

function RunHistory({ e }: { e: Emp }) {
  if (e.status === "DRAFT") {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div>
          <p className="text-[13px] font-medium">Not deployed yet</p>
          <p className="mt-1 text-[12px] text-(--app-muted-fg)">Finish onboarding to start its container.</p>
        </div>
      </div>
    )
  }
  const rows = [
    { at: "09:30", status: "COMPLETED", took: "38s" },
    { at: "09:15", status: "COMPLETED", took: "41s" },
    { at: "09:00", status: "COMPLETED", took: "35s" },
    { at: "08:45", status: e.id === "devops" ? "COMPLETED" : "FAILED", took: "1m 02s" },
    { at: "08:30", status: "COMPLETED", took: "39s" },
  ]
  return (
    <div className="px-5 pt-4">
      <p className="text-[12px] font-medium">Recent runs</p>
      <ul className="mt-2 divide-y divide-white/[0.05]">
        {rows.map((r) => (
          <li key={r.at} className="flex items-center gap-3 py-2.5 text-[12px]">
            {r.status === "COMPLETED" ? <CircleCheck aria-hidden="true" className="size-4 text-emerald-400" /> : <TriangleAlert aria-hidden="true" className="size-4 text-red-400" />}
            <span>{r.status === "COMPLETED" ? "Completed" : "Failed, retried"}</span>
            <span className="ml-auto tabular-nums text-(--app-muted-fg)">{r.at}</span>
            <span className="w-12 text-right tabular-nums text-(--app-muted-fg)">{r.took}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function WorkspacePanel({ e }: { e: Emp }) {
  const memory = [
    "# MEMORY.md",
    "- Refunds: 14-day window, see Returns policy.pdf",
    "- Escalate anything about invoices to a supervisor",
    "- Sign replies as “Customer care”",
  ]
  return (
    <div className="flex h-full">
      <ul className="w-[170px] shrink-0 space-y-0.5 border-r border-(--app-border) p-2 text-[12px]">
        <li className="flex items-center gap-1.5 px-2 py-1 text-[11px] text-(--app-muted-fg)">
          <Container aria-hidden="true" className="size-3.5 text-emerald-400" />
          workspace/
        </li>
        {WORKSPACE_FILES.slice(0, 7).map((f) => (
          <li key={f} className={cn("flex items-center gap-1.5 rounded px-2 py-1", f === "MEMORY.md" ? "bg-white/[0.07] text-white" : "text-(--app-muted-fg)")}>
            <FileText aria-hidden="true" className="size-3.5 shrink-0" />
            {f}
          </li>
        ))}
      </ul>
      <div className="min-w-0 flex-1 p-4">
        <p className="mb-2 flex items-center gap-2 text-[11px] text-(--app-muted-fg)">
          <span className="size-1.5 rounded-full bg-emerald-400" />
          Isolated Docker container · {e.name.toLowerCase().replace(/ /g, "-")}
        </p>
        <pre className="font-mono text-[11.5px] leading-[1.75] whitespace-pre-wrap text-(--app-fg)/85">
          {memory.map((l) => (
            <span key={l} className={cn("block", l.startsWith("#") && "text-sky-300")}>
              {l}
            </span>
          ))}
        </pre>
      </div>
    </div>
  )
}

function TasksPanel({ e }: { e: Emp }) {
  const tasks =
    e.id === "support"
      ? ["Respond to new support tickets", "Escalate complex issues to supervisor", "Follow up on refund #2 next week"]
      : ["Prepare the weekly summary", "Answer questions in the team channel"]
  return (
    <ul className="space-y-2 p-5">
      {tasks.map((t, i) => (
        <li key={t} className="flex items-center gap-2.5 rounded-lg bg-(--app-card) px-3 py-2.5 text-[12.5px]">
          <span className={cn("size-3.5 rounded border", i === 0 ? "border-emerald-400 bg-emerald-400/20" : "border-white/25")} />
          {t}
          <span className="ml-auto text-[11px] text-(--app-muted-fg)">{i === 0 ? "In progress" : "To do"}</span>
        </li>
      ))}
    </ul>
  )
}

function ChatPanel({ e }: { e: Emp }) {
  return (
    <div className="flex h-full flex-col justify-end gap-3 p-5">
      <p className="ml-auto max-w-[75%] rounded-2xl rounded-br-md bg-(--app-primary)/20 px-3 py-2 text-[12.5px]">What did you work on this morning?</p>
      <div className="flex max-w-[85%] gap-2">
        <Avatar e={e} size="sm" />
        <p className="rounded-2xl rounded-bl-md bg-(--app-card) px-3 py-2 text-[12.5px] leading-relaxed">
          Answered the new tickets and drafted one refund reply. It is waiting for your approval in Activity.
        </p>
      </div>
      <div className="flex h-10 items-center rounded-xl border border-(--app-border) px-3 text-[12px] text-(--app-muted-fg)">Message {e.name}...</div>
    </div>
  )
}

function SettingsPanel({ c, e }: { c: Ctl; e: Emp }) {
  return (
    <div className="p-5">
      <p className="text-[12.5px] font-medium">Autonomy level</p>
      <ul className="mt-2.5 space-y-1.5">
        {AUTONOMY_LEVELS.map((l) => (
          <li key={l.code} className={cn("flex items-center gap-2.5 rounded-lg px-3 py-2 text-[12px]", c.levels[e.id] === l.code ? "bg-white/[0.07]" : "bg-(--app-card)")}>
            <span className={cn("grid size-3.5 place-items-center rounded-full border", c.levels[e.id] === l.code ? "border-(--app-primary)" : "border-white/25")}>
              {c.levels[e.id] === l.code && <span className="size-1.5 rounded-full bg-(--app-primary)" />}
            </span>
            <span className="font-medium">
              {l.code} · {l.label}
            </span>
            <span className="truncate text-(--app-muted-fg)">{l.summary}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Phones: the console as it lays out on a phone                      */
/* ------------------------------------------------------------------ */

function PhoneConsole({ c }: { c: Ctl }) {
  const e = EMPLOYEES.find((x) => x.id === c.empId)!
  return (
    <div className="mx-auto w-full max-w-[400px] overflow-hidden rounded-[30px] bg-(--app-bg) text-(--app-fg) shadow-[0_30px_60px_-30px_rgb(0_0_0/0.8),0_0_0_1px_rgb(255_255_255/0.07)]">
      <div className="flex h-12 items-center gap-2 border-b border-(--app-border) px-3">
        {c.screen === "detail" ? (
          <button type="button" aria-label="Back to all employees" onClick={() => c.setScreen("list")} className="grid size-10 place-items-center rounded-full text-(--app-muted-fg) active:bg-white/10">
            <ArrowLeft aria-hidden="true" className="size-4" />
          </button>
        ) : (
          <span className="grid size-10 place-items-center">
            <AgentsMark className="h-4 w-auto text-white" />
          </span>
        )}
        <span className="truncate text-[14px] font-semibold">{c.screen === "list" ? "Digital Employees" : e.name}</span>
        {c.screen === "detail" && <LevelBadge level={c.levels[e.id]} />}
      </div>
      <div className="h-[420px] overflow-hidden">
        {c.screen === "list" ? (
          <ul className="divide-y divide-white/[0.05]">
            {EMPLOYEES.slice(0, 5).map((x) => {
              const st = statusOf(x, c)
              return (
                <li key={x.id}>
                  <button type="button" onClick={() => c.startRun(x.id)} className={cn("flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-white/[0.05]", c.hover === x.id && "bg-white/[0.05]")}>
                    <Avatar e={x} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium">{x.name}</span>
                      <span className={cn("flex items-center gap-1 text-[12px]", st.tone === "wait" ? "text-amber-400" : st.tone === "run" ? "text-sky-300" : "text-(--app-muted-fg)")}>
                        {st.tone === "run" && <LoaderCircle aria-hidden="true" className="ag-spin size-3" />}
                        {st.text}
                      </span>
                    </span>
                    <LevelBadge level={c.levels[x.id]} />
                  </button>
                </li>
              )
            })}
          </ul>
        ) : c.script ? (
          <PhoneActivity c={c} />
        ) : (
          <RunHistory e={e} />
        )}
      </div>
      <div className="flex h-11 items-center justify-center gap-1.5 border-t border-(--app-border) bg-[#16191d] text-[12px] text-white/60">
        <Lock aria-hidden="true" className="size-3" />
        localhost:3000
      </div>
    </div>
  )
}

function PhoneActivity({ c }: { c: Ctl }) {
  const script = c.script!
  const steps = script.steps.slice(0, c.shown)
  const level = c.levels[c.empId]
  const stepLevel = c.runLevel
  const score = c.scores[c.empId] ?? TRUST.base
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-4 pt-3 text-[12px] text-(--app-muted-fg)">
        <span>Run #{script.run} · {script.startedAt}</span>
        <span className="flex items-center gap-1">
          <Shield aria-hidden="true" className="size-3.5" />
          Trust <span className="tabular-nums text-white">{score}</span>
        </span>
      </div>
      <ol className="ag-fade-y flex min-h-0 flex-1 flex-col justify-end gap-2 overflow-hidden px-3 pb-3">
        {steps.map((s, i) => (
          <li key={`${script.run}-${i}`} className="ag-in">
            {s.kind === "approval" ? (
              <div className={cn("rounded-xl border p-3", c.phase === "approved" ? "border-emerald-500/25" : c.phase === "rejected" ? "border-red-500/25" : "border-amber-500/30 bg-amber-500/[0.05]")}>
                <p className="flex items-center gap-1.5 text-[13px] font-medium">
                  <Shield aria-hidden="true" className="size-4 text-amber-400" />
                  {s.title}
                  <span className={cn("ml-auto rounded px-1.5 py-0.5 text-[10px]", riskTone.high)}>high</span>
                </p>
                <p className="mt-2 line-clamp-3 text-[12.5px] leading-relaxed text-(--app-fg)/80">{s.draft}</p>
                {c.phase === "waiting" || c.phase === "running" ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => c.respond(false)} className="h-10 rounded-lg border border-(--app-border) text-[13px] text-(--app-muted-fg) active:scale-[0.98]">
                      Reject
                    </button>
                    <button type="button" onClick={() => c.respond(true)} className="h-10 rounded-lg bg-(--app-primary) text-[13px] font-medium text-[#04141f] active:scale-[0.98]">
                      Approve
                    </button>
                  </div>
                ) : (
                  <p className={cn("ag-fade mt-2 text-[12.5px]", c.phase === "approved" ? "text-emerald-300" : "text-red-300")}>
                    {c.phase === "approved" ? `Approved · ${script.done}` : "Rejected · nothing was sent"}
                  </p>
                )}
              </div>
            ) : (
              <div className="flex items-start gap-2.5 rounded-xl bg-(--app-card) px-3 py-2.5 text-[13px]">
                {s.kind === "tool" ? <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-emerald-400" /> : s.kind === "trigger" ? <s.icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-(--app-muted-fg)" /> : <BookOpen aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-(--app-muted-fg)" />}
                <span className="min-w-0">
                  <span className="block">{s.title}</span>
                  <span className="block truncate text-[12px] text-(--app-muted-fg)">
                    {s.kind === "tool" ? `${s.risk} risk · auto-approved at ${stepLevel}` : s.kind === "trigger" ? (s.quote ? `“${s.quote}”` : s.meta) : s.text}
                  </span>
                </span>
              </div>
            )}
          </li>
        ))}
      </ol>
      {c.phase === "approved" && AUTONOMY_LEVELS.find((l) => l.code === level) && score >= (AUTONOMY_LEVELS[AUTONOMY_LEVELS.findIndex((l) => l.code === level) + 1]?.minScore ?? 999) && (
        <button type="button" onClick={c.promote} className="ag-in mx-3 mb-3 h-10 rounded-lg bg-emerald-500/12 text-[13px] font-medium text-emerald-300">
          Trust {score}: promote to {AUTONOMY_LEVELS[AUTONOMY_LEVELS.findIndex((l) => l.code === level) + 1].code}
        </button>
      )}
    </div>
  )
}

