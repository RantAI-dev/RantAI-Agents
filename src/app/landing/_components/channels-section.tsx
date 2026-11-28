"use client"

import { useEffect, useState } from "react"
import { Bot, Check, Inbox, Mail, MessageCircle, UserRound } from "lucide-react"

import { cn } from "@/lib/utils"
import { HANDOFF_STATES } from "../claims"
import { si_whatsapp } from "./brand-paths"
import { useReducedMotion, useSeen } from "./hooks"
import { BrandMark, SectionHead } from "./ui"

/**
 * S5 — channels and the handoff to a person. Customers write in through the
 * website widget or WhatsApp (Meta Cloud API). When they ask for a person,
 * the conversation moves through Conversation.status (prisma/schema.prisma:
 * AI_ACTIVE → HANDOFF_REQUESTED → WAITING_FOR_AGENT → AGENT_CONNECTED) and is
 * dispatched to the team's primary channel (src/lib/channels): the in-app
 * Live Chat queue (src/features/conversations/components/agent/queue-panel
 * .tsx: Online, Queue, Accept), e-mail, WhatsApp or Salesforce. What the
 * customer is told comes verbatim from each handler's `customerMessage`
 * (email.ts, whatsapp.ts, salesforce.ts); the queue position from
 * src/features/handoff/service.ts.
 */

type Entry = "widget" | "whatsapp"
type Dest = "live" | "email" | "whatsapp" | "salesforce"

const DESTS: { id: Dest; label: string }[] = [
  { id: "live", label: "Live Chat" },
  { id: "email", label: "Email" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "salesforce", label: "Salesforce" },
]

const TOLD: Record<Dest, string> = {
  live: "You're #1 in the queue. A person will join this chat.",
  email: "We've sent a confirmation email to you@example.com. Your reference number is HO-7Q2K. An agent will respond within 24 hours.",
  whatsapp: "An agent has been notified via WhatsApp and will reach out to you shortly. Please keep your phone handy if you provided your number.",
  salesforce: "Connecting you with a support agent...",
}

const SCRIPT = [
  { who: "customer", text: "Hi, my parcel says delivered but it isn't here." },
  { who: "ai", text: "Sorry about that. I can see order #4821 was left at the front desk at 14:02. Could you check there?" },
  { who: "customer", text: "Already did. Can I talk to a person?" },
] as const

export function ChannelsSection() {
  const reduce = useReducedMotion()
  const { ref, onScreen } = useSeen<HTMLDivElement>()
  const [entry, setEntry] = useState<Entry>("widget")
  const [dest, setDest] = useState<Dest>("live")
  const [step, setStep] = useState(0) // 0..2 messages, 3 handoff requested, 4 waiting, 5 connected
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (reduce) setStep(4)
  }, [reduce])

  useEffect(() => {
    if (reduce || !onScreen) return
    const last = dest === "live" ? 5 : 4
    if (step === 4 && dest === "live") {
      // Waits for the visitor to accept; accepts on its own if untouched.
      if (touched) return
      const t = setTimeout(() => setStep(5), 3200)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => setStep(step >= last ? 0 : step + 1), step >= last ? 4200 : step === 0 ? 700 : 1300)
    return () => clearTimeout(t)
  }, [step, dest, reduce, onScreen, touched])

  const restart = () => setStep(reduce ? 4 : 0)
  const pickEntry = (e: Entry) => {
    setEntry(e)
    restart()
  }
  const pickDest = (d: Dest) => {
    setTouched(true)
    setDest(d)
    restart()
  }

  const status = step < 3 ? 0 : step === 3 ? 1 : step === 4 ? 2 : 3
  const messages = [
    ...SCRIPT.slice(0, Math.min(step + 1, 3)).map((m) => ({ who: m.who as "customer" | "ai" | "system" | "agent", text: m.text })),
    ...(step >= 4 ? [{ who: "system" as const, text: TOLD[dest] }] : []),
    ...(step >= 5 && dest === "live" ? [{ who: "agent" as const, text: "Hi, this is customer care. I'll call the courier now and update you here." }] : []),
  ]

  return (
    <section id="channels" aria-labelledby="channels-title" className="px-5 py-20 sm:px-8 sm:py-24 lg:py-32">
      <div ref={ref} className="mx-auto max-w-[1200px]">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] lg:items-end lg:gap-16">
          <SectionHead id="channels-title" eyebrow="Meet the customers" title="It answers where your customers write." />
          <p className="max-w-[30rem] text-pretty text-[15px] leading-relaxed text-muted-foreground sm:text-[17px] lg:pb-1">
            Website and WhatsApp in. When someone asks for a person, it hands over to Live Chat, email, WhatsApp or Salesforce.
          </p>
        </div>

        <div className="ag-rise font-app mt-12 grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,1fr)_200px_minmax(0,1fr)]">
          {/* Customer side */}
          <div className="rounded-[24px] bg-(--ag-panel) p-4 sm:p-5">
            <Switch label="Customer writes in" value={entry} onChange={(v) => pickEntry(v as Entry)} items={[{ id: "widget", label: "Website widget" }, { id: "whatsapp", label: "WhatsApp" }]} />
            <div className="mt-4">{entry === "widget" ? <Widget messages={messages} /> : <WhatsApp messages={messages} />}</div>
          </div>

          {/* The status between them */}
          <div className="flex flex-col justify-center rounded-[24px] bg-(--ag-panel) p-4 lg:bg-transparent lg:p-0">
            <p className="mb-3 text-[12px] text-muted-foreground lg:text-center">Conversation status</p>
            <ol className="flex flex-wrap gap-1.5 lg:flex-col lg:items-center lg:gap-0">
              {HANDOFF_STATES.slice(0, 4).map((s, i) => (
                <li key={s} className="flex items-center lg:flex-col">
                  <span
                    className={cn(
                      "rounded-md px-2 py-1 font-mono text-[11px] transition-colors duration-300",
                      i === status ? "bg-(--ag-sky)/15 text-(--ag-sky)" : i < status ? "text-foreground/70" : "text-muted-foreground/60"
                    )}
                  >
                    {s}
                  </span>
                  {i < 3 && <span aria-hidden="true" className={cn("hidden h-5 w-px transition-colors duration-500 lg:block", i < status ? "bg-(--ag-sky)/60" : "bg-foreground/10")} />}
                </li>
              ))}
            </ol>
          </div>

          {/* Team side */}
          <div className="rounded-[24px] bg-(--ag-panel) p-4 sm:p-5">
            <Switch label="Handoffs go to" value={dest} onChange={(v) => pickDest(v as Dest)} items={DESTS} />
            <div className="mt-4">
              <TeamSide dest={dest} step={step} onAccept={() => setStep(5)} />
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function Switch({ label, value, onChange, items }: { label: string; value: string; onChange: (v: string) => void; items: { id: string; label: string }[] }) {
  return (
    <div>
      <p className="mb-2 text-[12px] text-muted-foreground">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {items.map((it) => (
          <button
            key={it.id}
            type="button"
            role="radio"
            aria-checked={value === it.id}
            onClick={() => onChange(it.id)}
            className={cn(
              "h-9 rounded-full border px-3.5 text-[13px] transition-[background-color,border-color,color,transform] duration-200 active:scale-[0.97]",
              value === it.id ? "border-transparent bg-(--ag-sky)/15 text-(--ag-sky)" : "border-foreground/12 text-foreground/75 hover:border-foreground/25 hover:text-foreground"
            )}
          >
            {it.label}
          </button>
        ))}
      </div>
    </div>
  )
}

type Msg = { who: "customer" | "ai" | "system" | "agent"; text: string }

function Widget({ messages }: { messages: Msg[] }) {
  return (
    <div className="overflow-hidden rounded-2xl bg-[#f6f7f9] text-[#1d2430]">
      <div className="flex items-center gap-2.5 bg-[#1a6fd6] px-4 py-3 text-white">
        <span className="grid size-8 place-items-center rounded-full bg-white/20">
          <Bot aria-hidden="true" className="size-4" />
        </span>
        <span className="min-w-0">
          <span className="block text-[13.5px] font-medium">Help</span>
          <span className="block text-[11px] text-white/80">Usually replies in a minute</span>
        </span>
      </div>
      <ol className="flex h-[300px] flex-col justify-end gap-2 overflow-hidden p-3">
        {messages.map((m, i) => (
          <li key={`${i}-${m.text}`} className={cn("ag-in flex", m.who === "customer" ? "justify-end" : m.who === "system" ? "justify-center" : "justify-start")}>
            {m.who === "system" ? (
              <p className="max-w-[92%] rounded-lg bg-[#e7ebf0] px-3 py-1.5 text-center text-[11.5px] leading-snug text-[#4a5463]">{m.text}</p>
            ) : (
              <p className={cn("max-w-[82%] rounded-2xl px-3 py-2 text-[13px] leading-snug", m.who === "customer" ? "rounded-br-md bg-[#1a6fd6] text-white" : m.who === "agent" ? "rounded-bl-md bg-[#ffe9c7] text-[#3d2a08]" : "rounded-bl-md bg-white text-[#1d2430] shadow-[0_1px_2px_rgb(0_0_0/0.06)]")}>
                {m.who === "agent" && <span className="mb-0.5 block text-[10.5px] font-semibold">Customer care · person</span>}
                {m.text}
              </p>
            )}
          </li>
        ))}
      </ol>
      <div className="m-3 mt-0 flex h-10 items-center rounded-full bg-white px-4 text-[12.5px] text-[#8a93a3] shadow-[0_1px_2px_rgb(0_0_0/0.06)]">Type a message...</div>
    </div>
  )
}

function WhatsApp({ messages }: { messages: Msg[] }) {
  // WhatsApp's own dark look: header #202c33, wallpaper #0b141a, outgoing #005c4b, incoming #202c33.
  return (
    <div className="overflow-hidden rounded-2xl bg-[#0b141a] text-[#e9edef]" style={{ fontFamily: "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif" }}>
      <div className="flex items-center gap-2.5 bg-[#202c33] px-4 py-2.5">
        <span className="grid size-8 place-items-center rounded-full bg-[#00a884]/25 text-[#00a884]">
          <BrandMark mark={si_whatsapp} className="size-4" />
        </span>
        <span className="min-w-0">
          <span className="block text-[13.5px] font-medium">Store support</span>
          <span className="block text-[11px] text-[#8696a0]">Business account</span>
        </span>
      </div>
      <ol className="flex h-[300px] flex-col justify-end gap-1.5 overflow-hidden px-3 py-3">
        {messages.map((m, i) => (
          <li key={`${i}-${m.text}`} className={cn("ag-in flex", m.who === "customer" ? "justify-end" : m.who === "system" ? "justify-center" : "justify-start")}>
            {m.who === "system" ? (
              <p className="max-w-[92%] rounded-lg bg-[#182229] px-3 py-1.5 text-center text-[11.5px] leading-snug text-[#8696a0]">{m.text}</p>
            ) : (
              <p className={cn("max-w-[82%] rounded-lg px-2.5 py-1.5 text-[13px] leading-snug", m.who === "customer" ? "rounded-tr-none bg-[#005c4b]" : "rounded-tl-none bg-[#202c33]")}>
                {m.who === "agent" && <span className="mb-0.5 block text-[11px] font-semibold text-[#ffd279]">Customer care</span>}
                {m.text}
                <span className="ml-2 inline-flex translate-y-0.5 items-center gap-0.5 text-[10px] text-[#8696a0]">
                  14:1{i}
                  {m.who === "customer" && <Check aria-hidden="true" className="size-3 text-[#53bdeb]" />}
                </span>
              </p>
            )}
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-2 bg-[#202c33] px-3 py-2">
        <span className="flex h-9 flex-1 items-center rounded-full bg-[#2a3942] px-4 text-[12.5px] text-[#8696a0]">Message</span>
      </div>
    </div>
  )
}

function TeamSide({ dest, step, onAccept }: { dest: Dest; step: number; onAccept: () => void }) {
  if (dest === "live") {
    return (
      <div className="overflow-hidden rounded-2xl bg-(--app-bg) text-(--app-fg)">
        <div className="flex items-center gap-2 border-b border-(--app-border) px-4 py-3 text-[13px] font-medium">
          <span aria-hidden="true" className="size-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
          Online
          <span className="ml-auto flex gap-3 text-[12px] font-normal">
            <span className={step === 4 ? "text-white" : "text-(--app-muted-fg)"}>Queue {step === 4 ? 1 : 0}</span>
            <span className={step >= 5 ? "text-white" : "text-(--app-muted-fg)"}>Active {step >= 5 ? 1 : 0}</span>
          </span>
        </div>
        <div className="h-[328px] p-3">
          {step < 4 ? (
            <div className="grid h-full place-items-center text-center">
              <div>
                <Inbox aria-hidden="true" className="mx-auto size-6 text-(--app-muted-fg)" />
                <p className="mt-2 text-[13px] text-(--app-muted-fg)">Queue is empty</p>
                <p className="mt-0.5 text-[12px] text-(--app-muted-fg)/70">The AI is handling it.</p>
              </div>
            </div>
          ) : step === 4 ? (
            <div className="ag-in flex items-center gap-3 rounded-xl bg-(--app-card) p-3">
              <span className="grid size-9 place-items-center rounded-full bg-white/10">
                <UserRound aria-hidden="true" className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">Website visitor</span>
                <span className="block truncate text-[12px] text-(--app-muted-fg)">“Can I talk to a person?” · 3 messages</span>
              </span>
              <button type="button" onClick={onAccept} className="ag-approve h-8 rounded-md bg-(--app-primary) px-3 text-[12px] font-medium text-[#04141f] transition-[filter,transform] hover:brightness-110 active:scale-[0.97]">
                Accept
              </button>
            </div>
          ) : (
            <div className="ag-in flex h-full flex-col">
              <p className="text-[12px] text-(--app-muted-fg)">You joined · the AI&apos;s 3 messages are above</p>
              <div className="mt-auto space-y-2">
                <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-(--app-primary)/20 px-3 py-2 text-[12.5px]">Hi, this is customer care. I&apos;ll call the courier now and update you here.</p>
                <div className="flex h-9 items-center rounded-lg border border-(--app-border) px-3 text-[12px] text-(--app-muted-fg)">Type a message...</div>
              </div>
            </div>
          )}
        </div>
      </div>
    )
  }
  const sent = step >= 4
  return (
    <div className="grid h-[376px] place-items-center rounded-2xl bg-(--app-bg) p-4 text-(--app-fg)">
      {!sent ? (
        <p className="text-center text-[13px] text-(--app-muted-fg)">Nothing yet. The AI is handling it.</p>
      ) : (
        <div className="ag-in w-full rounded-xl bg-(--app-card) p-4">
          <p className="flex items-center gap-2 text-[12px] text-(--app-muted-fg)">
            {dest === "email" ? <Mail aria-hidden="true" className="size-4" /> : dest === "whatsapp" ? <BrandMark mark={si_whatsapp} color="#25D366" className="size-4" /> : <MessageCircle aria-hidden="true" className="size-4" />}
            {dest === "email" ? "Team inbox · new handoff" : dest === "whatsapp" ? "WhatsApp · on-call agent" : "Salesforce · new case"}
          </p>
          <p className="mt-3 text-[14px] font-medium">Customer asked for a person</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-(--app-muted-fg)">Parcel marked delivered, not received. Order #4821. Full conversation attached.</p>
          <p className="mt-3 flex items-center gap-1.5 text-[12px] text-emerald-400">
            <Check aria-hidden="true" className="size-3.5" />
            {dest === "email" ? "Reference HO-7Q2K sent to the customer" : dest === "whatsapp" ? "Agent notified" : "Case created"}
          </p>
        </div>
      )}
    </div>
  )
}
