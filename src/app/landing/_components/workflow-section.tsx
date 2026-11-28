"use client"

import { useEffect, useRef, useState } from "react"
import { BookOpen, Bot, Check, GitBranch, Hand, Send, Webhook } from "lucide-react"

import { cn } from "@/lib/utils"
import { WORKFLOW_NODE_GROUPS } from "../claims"
import { useReducedMotion, useSeen } from "./hooks"
import { SectionHead } from "./ui"

/**
 * S4 — a workflow on the canvas (src/features/workflows/components/
 * workflow-canvas.tsx, nodes/*). Node types and their category colours are
 * NODE_CATEGORIES in src/lib/workflow/types.ts. A run moves through it: a
 * webhook, a knowledge search, a draft, a condition; a large refund waits at
 * the Approval node for a person, a small one goes straight out. Runs
 * alternate between the two branches. The visitor can approve the waiting
 * one; under reduced motion it rests on the waiting approval.
 */

type NodeId = "hook" | "rag" | "llm" | "cond" | "approve" | "send"
const NODES: Record<NodeId, { x: number; y: number; title: string; type: string; color: string; icon: typeof Bot }> = {
  hook: { x: 98, y: 210, title: "Refund request", type: "Webhook", color: "#10b981", icon: Webhook },
  rag: { x: 290, y: 210, title: "Find the policy", type: "RAG Search", color: "#f97316", icon: BookOpen },
  llm: { x: 482, y: 210, title: "Draft the reply", type: "LLM", color: "#8b5cf6", icon: Bot },
  cond: { x: 674, y: 210, title: "Large refund?", type: "Condition", color: "#f59e0b", icon: GitBranch },
  approve: { x: 902, y: 95, title: "Ask a manager", type: "Approval", color: "#ec4899", icon: Hand },
  send: { x: 1137, y: 210, title: "Send the reply", type: "Tool", color: "#3b82f6", icon: Send },
}
const W = 1240
const H = 400
const NW = 176 // node width in canvas units

type Edge = { from: NodeId; to: NodeId; label?: string; d: string }
const right = (n: NodeId) => [NODES[n].x + NW / 2, NODES[n].y] as const
const left = (n: NodeId) => [NODES[n].x - NW / 2, NODES[n].y] as const
const curve = (a: readonly [number, number], b: readonly [number, number]) => {
  const mx = (a[0] + b[0]) / 2
  return `M${a[0]},${a[1]} C${mx},${a[1]} ${mx},${b[1]} ${b[0]},${b[1]}`
}
const EDGES: Edge[] = [
  { from: "hook", to: "rag", d: curve(right("hook"), left("rag")) },
  { from: "rag", to: "llm", d: curve(right("rag"), left("llm")) },
  { from: "llm", to: "cond", d: curve(right("llm"), left("cond")) },
  { from: "cond", to: "approve", label: "yes", d: curve(right("cond"), left("approve")) },
  { from: "approve", to: "send", d: curve(right("approve"), left("send")) },
  { from: "cond", to: "send", label: "no", d: `M${right("cond")[0]},${right("cond")[1]} C${right("cond")[0] + 70},${right("cond")[1]} ${right("cond")[0] + 70},305 ${(right("cond")[0] + left("send")[0]) / 2},305 S${left("send")[0] - 60},${left("send")[1]} ${left("send")[0]},${left("send")[1]}` },
]

const PATHS: Record<"big" | "small", NodeId[]> = {
  big: ["hook", "rag", "llm", "cond", "approve", "send"],
  small: ["hook", "rag", "llm", "cond", "send"],
}

export function WorkflowSection() {
  const reduce = useReducedMotion()
  const { ref, onScreen } = useSeen<HTMLDivElement>()
  const [run, setRun] = useState<"big" | "small">("big")
  const [step, setStep] = useState(0) // index into PATHS[run] currently active
  const [waiting, setWaiting] = useState(false)
  const approvedByVisitor = useRef(false)

  const path = PATHS[run]
  const current = path[step]

  // Reduced motion: rest on the waiting approval.
  useEffect(() => {
    if (!reduce) return
    setRun("big")
    setStep(4)
    setWaiting(true)
  }, [reduce])

  useEffect(() => {
    if (reduce || !onScreen) return
    if (current === "approve" && !approvedByVisitor.current) {
      setWaiting(true)
      const t = setTimeout(() => {
        setWaiting(false)
        setStep((s) => s + 1)
      }, 3400)
      return () => clearTimeout(t)
    }
    const t = setTimeout(
      () => {
        approvedByVisitor.current = false
        setWaiting(false)
        if (step + 1 < path.length) setStep(step + 1)
        else {
          setRun((r) => (r === "big" ? "small" : "big"))
          setStep(0)
        }
      },
      step === path.length - 1 ? 2200 : 850
    )
    return () => clearTimeout(t)
  }, [step, current, path.length, reduce, onScreen])

  const approve = () => {
    if (current !== "approve") return
    approvedByVisitor.current = true
    setWaiting(false)
    setStep((s) => s + 1)
  }

  const stateOf = (id: NodeId): "idle" | "done" | "active" | "wait" => {
    const i = path.indexOf(id)
    if (i < 0) return "idle"
    if (i < step) return "done"
    if (i === step) return id === "approve" && waiting ? "wait" : "active"
    return "idle"
  }
  const edgeLit = (e: Edge) => {
    const a = path.indexOf(e.from)
    const b = path.indexOf(e.to)
    return a >= 0 && b === a + 1 && b <= step
  }

  return (
    <section id="workflows" aria-labelledby="workflows-title" className="px-5 py-20 sm:px-8 sm:py-24 lg:py-32">
      <div ref={ref} className="mx-auto max-w-[1240px]">
        <SectionHead
          id="workflows-title"
          eyebrow="Follow the process"
          title="Your process, drawn once and followed every time."
          lead="Drag triggers, AI steps, tools, conditions and human approvals onto a canvas. Big decisions stop for a person."
          align="center"
          className="max-w-[46rem]"
        />

        {/* Desktop: the canvas */}
        <div className="ag-rise font-app mt-14 hidden rounded-[24px] bg-(--app-bg) p-6 lg:block">
          <div className="relative w-full" style={{ aspectRatio: `${W} / ${H}` }}>
            <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 size-full" aria-hidden="true">
              <defs>
                <pattern id="wf-dots" width="20" height="20" patternUnits="userSpaceOnUse">
                  <circle cx="1" cy="1" r="1" fill="rgb(255 255 255 / 0.06)" />
                </pattern>
              </defs>
              <rect width={W} height={H} fill="url(#wf-dots)" />
              {EDGES.map((e) => (
                <g key={`${e.from}-${e.to}`}>
                  <path d={e.d} fill="none" stroke="rgb(255 255 255 / 0.14)" strokeWidth="2" />
                  <path
                    d={e.d}
                    fill="none"
                    stroke="#5cb6f9"
                    strokeWidth="2"
                    pathLength={1}
                    strokeDasharray="1"
                    strokeDashoffset={edgeLit(e) ? 0 : 1}
                    style={{ transition: reduce ? "none" : "stroke-dashoffset 600ms cubic-bezier(0.22,1,0.36,1)" }}
                  />
                </g>
              ))}
            </svg>
            {/* Branch labels */}
            <BranchLabel x={(right("cond")[0] + left("approve")[0]) / 2} y={(right("cond")[1] + left("approve")[1]) / 2}>yes</BranchLabel>
            <BranchLabel x={(right("cond")[0] + left("send")[0]) / 2} y={305}>no</BranchLabel>
            {(Object.keys(NODES) as NodeId[]).map((id) => (
              <NodeCard key={id} id={id} state={stateOf(id)} onApprove={approve} />
            ))}
          </div>
          <Palette />
        </div>

        {/* Phones: the same run, top to bottom */}
        <div className="ag-rise font-app mt-12 rounded-[24px] bg-(--app-bg) p-4 lg:hidden">
          <ol className="relative mx-auto max-w-[340px] space-y-3">
            {(["hook", "rag", "llm", "cond"] as NodeId[]).map((id) => (
              <li key={id} className="relative">
                <PhoneNode id={id} state={stateOf(id)} />
                <span aria-hidden="true" className={cn("mx-auto block h-3 w-px transition-colors duration-500", stateOf(id) === "done" ? "bg-(--ag-sky)" : "bg-white/15")} />
              </li>
            ))}
            <li className="grid grid-cols-2 gap-2">
              <div>
                <p className="mb-1 text-center text-[11px] text-(--app-muted-fg)">yes</p>
                <PhoneNode id="approve" state={stateOf("approve")} onApprove={approve} />
              </div>
              <div>
                <p className="mb-1 text-center text-[11px] text-(--app-muted-fg)">no</p>
                <div className={cn("grid h-full min-h-[60px] place-items-center rounded-xl border border-dashed text-[12px] transition-colors", run === "small" && step >= 4 ? "border-(--ag-sky)/60 text-(--ag-sky)" : "border-white/15 text-(--app-muted-fg)")}>straight on</div>
              </div>
            </li>
            <li>
              <span aria-hidden="true" className="mx-auto block h-3 w-px bg-white/15" />
              <PhoneNode id="send" state={stateOf("send")} />
            </li>
          </ol>
          <Palette />
        </div>
      </div>
    </section>
  )
}

function BranchLabel({ x, y, children }: { x: number; y: number; children: React.ReactNode }) {
  return (
    <span className="absolute -translate-x-1/2 -translate-y-1/2 rounded bg-(--app-muted) px-1.5 py-0.5 text-[11px] text-(--app-muted-fg)" style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%` }}>
      {children}
    </span>
  )
}

function NodeCard({ id, state, onApprove }: { id: NodeId; state: "idle" | "done" | "active" | "wait"; onApprove: () => void }) {
  const n = NODES[id]
  const Icon = n.icon
  return (
    <div
      className={cn(
        "absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-2.5 rounded-xl border bg-(--app-card) px-3 py-2.5 transition-[border-color,box-shadow] duration-300",
        state === "active" && "border-(--ag-sky)/70 shadow-[0_0_0_4px_rgb(92_182_249/0.12)]",
        state === "wait" && "border-amber-400/70 shadow-[0_0_0_4px_rgb(245_180_84/0.12)]",
        state === "done" && "border-white/15",
        state === "idle" && "border-(--app-border)"
      )}
      style={{ left: `${(n.x / W) * 100}%`, top: `${(n.y / H) * 100}%`, width: `${(NW / W) * 100}%` }}
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-lg" style={{ background: `${n.color}26`, color: n.color }}>
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[12.5px] font-medium">{n.title}</span>
        <span className="block truncate text-[11px] text-(--app-muted-fg)">{n.type}</span>
      </span>
      {state === "done" && <Check aria-label="Done" className="absolute -top-2 -right-2 size-5 rounded-full bg-emerald-500 p-1 text-[#04141f]" />}
      {state === "wait" && (
        <button
          type="button"
          onClick={onApprove}
          className="ag-in ag-approve absolute top-full left-1/2 mt-2.5 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full bg-(--app-primary) px-3 text-[12px] font-medium whitespace-nowrap text-[#04141f] transition-[filter,transform] hover:brightness-110 active:scale-[0.97]"
        >
          <Check aria-hidden="true" className="size-3.5" />
          Approve
        </button>
      )}
    </div>
  )
}

function PhoneNode({ id, state, onApprove }: { id: NodeId; state: "idle" | "done" | "active" | "wait"; onApprove?: () => void }) {
  const n = NODES[id]
  const Icon = n.icon
  return (
    <div
      className={cn(
        "flex items-center gap-2.5 rounded-xl border bg-(--app-card) px-3 py-2.5 transition-[border-color] duration-300",
        state === "active" ? "border-(--ag-sky)/70" : state === "wait" ? "border-amber-400/70" : state === "done" ? "border-white/15" : "border-(--app-border)"
      )}
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-lg" style={{ background: `${n.color}26`, color: n.color }}>
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{n.title}</span>
        <span className="block truncate text-[11.5px] text-(--app-muted-fg)">{n.type}</span>
      </span>
      {state === "done" && <Check aria-label="Done" className="size-4 shrink-0 text-emerald-400" />}
      {state === "wait" && onApprove && (
        <button type="button" onClick={onApprove} className="h-9 shrink-0 rounded-lg bg-(--app-primary) px-2.5 text-[12px] font-medium text-[#04141f] active:scale-[0.97]">
          Approve
        </button>
      )}
    </div>
  )
}

function Palette() {
  const colors: Record<string, string> = { Triggers: "#10b981", AI: "#8b5cf6", Tools: "#3b82f6", "Flow Control": "#f59e0b", Human: "#ec4899", Data: "#06b6d4", Integration: "#f97316", Output: "#f43f5e" }
  return (
    <ul className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 border-t border-white/[0.06] pt-5 text-[12px] text-(--app-muted-fg)">
      {WORKFLOW_NODE_GROUPS.map((g) => (
        <li key={g.group} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2 rounded-full" style={{ background: colors[g.group] }} />
          {g.group}
          <span className="tabular-nums text-(--app-muted-fg)/60">{g.nodes.length}</span>
        </li>
      ))}
    </ul>
  )
}
