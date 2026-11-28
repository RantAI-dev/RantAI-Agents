import { INTEGRATIONS, MODEL_LABS } from "../claims"
import {
  si_anthropic,
  si_deepseek,
  si_discord,
  si_github,
  si_gmail,
  si_googlecalendar,
  si_googledrive,
  si_googlegemini,
  si_linear,
  si_meta,
  si_minimax,
  si_mistralai,
  si_modelcontextprotocol,
  si_moonshotai,
  si_notion,
  si_nvidia,
  si_qwen,
  si_telegram,
  si_whatsapp,
  si_xiaomi,
  type Mark,
} from "./brand-paths"
import { BrandMark, NeutralMark, SectionHead } from "./ui"

/**
 * S7 — what it connects to: exactly the 14 entries in
 * src/lib/digital-employee/integrations.ts and the 15 labs tracked in
 * src/lib/models/providers.ts (counts from claims.ts). Marks from Simple
 * Icons, one colour until hovered, then the brand's own; brands Simple
 * Icons does not carry get a neutral initial.
 */

const INTEGRATION_MARKS: Partial<Record<(typeof INTEGRATIONS)[number], Mark>> = {
  GitHub: si_github,
  Gmail: si_gmail,
  "Google Calendar": si_googlecalendar,
  "Google Drive": si_googledrive,
  Linear: si_linear,
  Notion: si_notion,
  Telegram: si_telegram,
  "WhatsApp Business": si_whatsapp,
  "WhatsApp Web": si_whatsapp,
  Discord: si_discord,
  "Custom MCP Server": si_modelcontextprotocol,
}
const LAB_MARKS: Partial<Record<(typeof MODEL_LABS)[number], Mark>> = {
  Anthropic: si_anthropic,
  Google: si_googlegemini,
  Meta: si_meta,
  Mistral: si_mistralai,
  DeepSeek: si_deepseek,
  Qwen: si_qwen,
  Moonshot: si_moonshotai,
  MiniMax: si_minimax,
  Xiaomi: si_xiaomi,
  NVIDIA: si_nvidia,
}

// Marks that are black in Simple Icons read as the text colour on the dark page.
const hover = (m?: Mark) => (!m || ["#000000", "#181717", "#191919"].includes(m.hex) ? "var(--foreground)" : m.hex)

function Tile({ name, mark }: { name: string; mark?: Mark }) {
  return (
    <li
      style={{ "--brand": hover(mark) } as React.CSSProperties}
      className="group flex min-h-12 min-w-0 items-center gap-2.5 rounded-xl py-2 bg-(--ag-panel) px-3.5 text-[13.5px] text-foreground/80 transition-[background-color,color] duration-200 hover:bg-(--ag-panel-2) hover:text-foreground"
    >
      <span className="grid w-5 shrink-0 place-items-center text-foreground/60 transition-colors duration-200 group-hover:text-(--brand)">
        {mark ? <BrandMark mark={mark} className="size-[18px]" /> : <NeutralMark name={name} className="size-[18px]" />}
      </span>
      <span className="min-w-0 leading-tight">{name}</span>
    </li>
  )
}

export function IntegrationsSection() {
  return (
    <section id="integrations" aria-labelledby="integrations-title" className="px-5 py-20 sm:px-8 sm:py-24 lg:py-32">
      <div className="mx-auto max-w-[1200px]">
        <SectionHead id="integrations-title" eyebrow="Tools of the trade" title="Works with the tools your team already uses." className="max-w-[40rem]" />
        <div className="mt-12 grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-2 lg:gap-12">
          <div>
            <p className="mb-3 flex items-baseline gap-2 text-[14px] font-medium">
              Integrations <span className="text-[13px] font-normal text-muted-foreground tabular-nums">{INTEGRATIONS.length}</span>
            </p>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {INTEGRATIONS.map((n) => (
                <Tile key={n} name={n} mark={INTEGRATION_MARKS[n]} />
              ))}
            </ul>
            <p className="mt-3 text-[13px] text-muted-foreground">Credentials are encrypted at rest. Anything else connects through MCP or a custom API.</p>
          </div>
          <div>
            <p className="mb-3 flex items-baseline gap-2 text-[14px] font-medium">
              Model labs <span className="text-[13px] font-normal text-muted-foreground tabular-nums">{MODEL_LABS.length}</span>
            </p>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {MODEL_LABS.map((n) => (
                <Tile key={n} name={n} mark={LAB_MARKS[n]} />
              ))}
            </ul>
            <p className="mt-3 text-[13px] text-muted-foreground">Through OpenRouter, or your own models on-prem with no external calls.</p>
          </div>
        </div>
      </div>
    </section>
  )
}
