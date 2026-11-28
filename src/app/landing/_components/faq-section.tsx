import { Plus } from "lucide-react"

import { SectionHead } from "./ui"

/**
 * S10 — a short FAQ where people decide. Native <details>, so it opens
 * without JavaScript; the answers are also the page's FAQPage JSON-LD.
 * Sources: LICENSE; src/lib/digital-employee/trust.ts (levels, risks);
 * README "Digital Employees" (Docker containers, workspace files, triggers);
 * ONPREM_DEPLOYMENT.md; src/lib/models/providers.ts; src/lib/channels.
 */
export const FAQ = [
  {
    q: "Is it free?",
    a: "Self-hosting is free: RantAI Agents is open source under GPL-3.0. You pay only for the models you use, or nothing if you run your own. Hosted plans are being finalised, so talk to us.",
  },
  {
    q: "What is a digital employee?",
    a: "An AI agent that works on its own. Each one runs in its own Docker container with a workspace for its instructions and memory, and starts work on a schedule, from a webhook or a workflow, or when you run it.",
  },
  {
    q: "Can it act without asking?",
    a: "Only as far as you allow. At L1 every action waits for you; at L3 only high-risk ones do, such as messaging a customer. Its actions, runs and approvals go to the audit log.",
  },
  {
    q: "Where does my data go?",
    a: "Self-hosted, it stays on your servers. Prompts go only to the model provider you choose, and with your own models on-prem nothing leaves the network.",
  },
  {
    q: "Which models can I use?",
    a: "Models from 15 labs through OpenRouter, including Anthropic, OpenAI, Google, Meta, Mistral, DeepSeek and Qwen, or your own OpenAI-compatible endpoint.",
  },
  {
    q: "Where can customers reach it?",
    a: "On your website, through the widget or the web portal, and on WhatsApp through the Meta Cloud API. Handoffs go to the built-in Live Chat, e-mail, WhatsApp or Salesforce.",
  },
] as const

export function FaqSection() {
  return (
    <section id="faq" aria-labelledby="faq-title" className="px-5 py-24 sm:px-8 lg:py-28">
      <div className="mx-auto grid grid-cols-[minmax(0,1fr)] max-w-[1200px] gap-10 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] lg:gap-20">
        <SectionHead id="faq-title" title="Questions, answered." />
        <div className="divide-y divide-foreground/10 border-y border-foreground/10">
          {FAQ.map((item) => (
            <details key={item.q} className="ag-faq group">
              <summary className="flex min-h-16 cursor-pointer items-start justify-between gap-6 py-4 text-[16px] leading-[1.5] font-medium text-foreground transition-colors duration-200 hover:text-(--ag-sky) sm:text-[17px]">
                {item.q}
                <span aria-hidden="true" className="-my-[3px] grid size-8 shrink-0 place-items-center rounded-full bg-foreground/[0.06] transition-colors duration-200 group-hover:bg-foreground/[0.1]">
                  <Plus className="ag-faq-icon size-4 transition-transform duration-300 ease-out" />
                </span>
              </summary>
              <p className="max-w-[40rem] pb-5 text-[15px] leading-relaxed text-muted-foreground">{item.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
