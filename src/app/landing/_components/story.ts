"use client"

import { useSyncExternalStore } from "react"

import { EMPLOYEE_TEMPLATES, TOOL_RISKS, TRUST, type Risk } from "../claims"
import type { IconName } from "./icons"

/**
 * The page's one story: three approval requests wait in the hero, and each
 * yes or no the visitor gives there (or on the 09:15 moment of the day)
 * moves that employee's trust score by TRUST's weights, lands in the audit
 * log, and nudges the trust slider. A tiny store, so every section reads the
 * same decisions without a provider around the page.
 */

export type EmpId = "sup" | "rev" | "ana"

const templateName = (id: (typeof EMPLOYEE_TEMPLATES)[number]["id"]) => EMPLOYEE_TEMPLATES.find((t) => t.id === id)!.name

/** Three of the product's templates. Their starting scores are examples (the base is TRUST.base). */
export const EMPLOYEES: Record<EmpId, { name: string; icon: IconName; trust: number }> = {
  sup: { name: templateName("customer-support"), icon: "headset", trust: 52 },
  rev: { name: templateName("code-reviewer"), icon: "code", trust: 48 },
  ana: { name: templateName("data-analyst"), icon: "chart", trust: 63 },
}

export const riskOf = (tool: string): Risk => TOOL_RISKS.find((t) => t.tool === tool)?.risk ?? "medium"

export type Request = { emp: EmpId; time: string; title: string; tool: string; done: string }

export const REQUESTS: Request[] = [
  { emp: "sup", time: "09:15", title: "Send this reply to a customer?", tool: "channel_dispatch", done: "reply sent" },
  { emp: "rev", time: "09:16", title: "Save a review summary as a document?", tool: "create_artifact", done: "summary saved" },
  { emp: "ana", time: "09:18", title: "Use the database credentials?", tool: "request_credentials", done: "credentials shared" },
]

export const REJECT_REASONS = ["Wrong details", "A person should do it", "Not now"] as const

export type CardState = { status: "wait" | "rejecting" | "ok" | "no"; reason?: string; from?: number; to?: number }
export type Decision = { n: number; req: number; ok: boolean; reason?: string; at: string; from: number; to: number }
type State = { cur: number; cards: CardState[]; trust: Record<EmpId, number>; decisions: Decision[] }

const INITIAL: State = {
  cur: 0,
  cards: REQUESTS.map(() => ({ status: "wait" })),
  trust: { sup: EMPLOYEES.sup.trust, rev: EMPLOYEES.rev.trust, ana: EMPLOYEES.ana.trust },
  decisions: [],
}

let state = INITIAL
let clock = 21 * 60 + 4 // the first decision is logged at 09:21:04, the next ones 37 s apart
const listeners = new Set<() => void>()
const set = (next: State) => {
  state = next
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useStory() {
  return useSyncExternalStore(subscribe, () => state, () => INITIAL)
}

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
const stamp = (s: number) => `09:${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`

const patchCard = (i: number, c: CardState) => set({ ...state, cards: state.cards.map((x, k) => (k === i ? c : x)) })

/** Approve or reject the request on top. Anything else is ignored. */
export function decide(i: number, ok: boolean, reason?: string) {
  const card = state.cards[i]
  if (i !== state.cur || !card || card.status === "ok" || card.status === "no") return
  const emp = REQUESTS[i].emp
  const from = state.trust[emp]
  const to = from + (ok ? TRUST.approvalAccepted : TRUST.approvalRejected)
  const at = stamp(clock)
  clock += 37
  set({
    ...state,
    cards: state.cards.map((x, k) => (k === i ? { status: ok ? "ok" : "no", reason, from, to } : x)),
    trust: { ...state.trust, [emp]: to },
    decisions: [...state.decisions, { n: state.decisions.length, req: i, ok, reason, at, from, to }],
  })
  // The stamp stays readable for a moment, then the next request comes up.
  setTimeout(() => set({ ...state, cur: state.cur + 1 }), reduced() ? 0 : 1400)
}

/** First R asks why; a second R rejects without a reason. */
export function startReject(i: number) {
  const card = state.cards[i]
  if (i !== state.cur || !card) return
  if (card.status === "rejecting") return decide(i, false)
  if (card.status === "wait") patchCard(i, { status: "rejecting" })
}

export function cancelReject(i: number) {
  if (state.cards[i]?.status === "rejecting") patchCard(i, { status: "wait" })
}

/** "Show the requests again": the cards return, the scores and the log stay. */
export function replay() {
  set({ ...state, cur: 0, cards: REQUESTS.map(() => ({ status: "wait" })) })
}
