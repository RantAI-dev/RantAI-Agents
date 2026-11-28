import { ArrowRight, ArrowUpRight } from "lucide-react"

import { cn } from "@/lib/utils"
import type { Mark } from "./brand-paths"

/**
 * The official RantAI Agents mark (rantai-page public/logo/RantAI Agents
 * Dark.svg / Light.svg), the same paths at the same 130:100 ratio. The face
 * takes the text colour (white in Dark, #050A30 in Light); the smile and the
 * ear keep the logo's blue.
 */
export function AgentsMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 130 100" fill="none" aria-hidden="true" focusable="false" className={className}>
      <path fill="currentColor" d="M108 92.5L108 7.5C108 3.35786 111.358 1.81058e-07 115.5 0C119.642 -1.81058e-07 123 3.35786 123 7.5L123 92.5C123 96.6421 119.642 100 115.5 100C111.358 100 108 96.6421 108 92.5Z" />
      <path fill="currentColor" d="M47 49.5C47 56.4036 41.4036 62 34.5 62C27.5964 62 22 56.4036 22 49.5C22 42.5964 27.5964 37 34.5 37C41.4036 37 47 42.5964 47 49.5Z" />
      <path fill="currentColor" d="M86 49.5C86 56.4036 80.4036 62 73.5 62C66.5964 62 61 56.4036 61 49.5C61 42.5964 66.5964 37 73.5 37C80.4036 37 86 42.5964 86 49.5Z" />
      <path
        fill="currentColor"
        d="M107.877 37.8788C107.877 25.3269 97.7209 15.1515 85.1926 15.1515H37.8074C25.2791 15.1515 15.123 25.3269 15.123 37.8788V62.1212C15.123 74.6731 25.2791 84.8485 37.8074 84.8485L39.4243 84.8485C43.6082 84.8485 47 88.2403 47 92.4242C47 96.6082 43.6082 100 39.4242 100H37.8074C16.9269 100 0 83.0411 0 62.1212V37.8788C0 16.9589 16.9269 3.27835e-07 37.8074 3.27835e-07H85.1926C106.073 3.27835e-07 123 16.9589 123 37.8788V62.1212C123 65.1624 122.642 68.1198 121.967 70.9536C121.341 73.5804 118.873 75.2525 116.173 75.2525C110.941 75.2525 107.479 68.8755 107.826 63.6554C107.86 63.1484 107.877 62.6368 107.877 62.1212V37.8788Z"
      />
      <path fill="#5CB6F9" d="M107.891 61.8644V47.6271C107.891 43.4148 111.274 40 115.446 40C119.618 40 123.001 43.4148 123.001 47.6271V61.8644C123.001 82.9261 106.089 100 85.2271 100H68.5547C64.3824 100 61 96.5852 61 92.3729C61 88.1605 64.3824 84.7458 68.5547 84.7458H85.2271C97.7442 84.7457 107.891 74.5014 107.891 61.8644Z" />
      <path fill="#5CB6F9" d="M130 50C130 58.2843 123.284 65 115 65C106.716 65 100 58.2843 100 50C100 41.7157 106.716 35 115 35C123.284 35 130 41.7157 130 50Z" />
    </svg>
  )
}

/** A Simple Icons mark (24×24). Decorative: the label next to it names the brand. */
export function BrandMark({ mark, className, color }: { mark: Mark; className?: string; color?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <path fill={color ?? "currentColor"} d={mark.path} />
    </svg>
  )
}

/** For brands without a licensed mark: the initial in a quiet tile, never a re-drawn logo. */
export function NeutralMark({ name, className }: { name: string; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("grid place-items-center rounded-[5px] bg-foreground/10 text-[9px] leading-none font-semibold text-foreground/75", className)}>
      {name.replace(/[^A-Za-z]/g, "").slice(0, 1)}
    </span>
  )
}

/** Section heading: a short display line and at most two lines below it. */
export function SectionHead({
  id,
  eyebrow,
  title,
  lead,
  className,
  align = "left",
}: {
  id: string
  eyebrow?: string
  title: React.ReactNode
  lead?: React.ReactNode
  className?: string
  align?: "left" | "center"
}) {
  return (
    <div className={cn(align === "center" && "mx-auto text-center", className)}>
      {eyebrow && (
        <p className={cn("mb-4 flex items-center gap-2 text-[13px] font-medium text-(--ag-sky)", align === "center" && "justify-center")}>
          <span aria-hidden="true" className="size-1.5 rounded-full bg-(--ag-sky)" />
          {eyebrow}
        </p>
      )}
      <h2 id={id} className="font-display text-balance text-[2rem] leading-[1.04] font-medium tracking-[-0.03em] text-foreground sm:text-[2.6rem] lg:text-[3.1rem]">
        {title}
      </h2>
      {lead && (
        <p className={cn("mt-4 max-w-[36rem] text-pretty text-[15px] leading-relaxed text-muted-foreground sm:text-[17px]", align === "center" && "mx-auto")}>
          {lead}
        </p>
      )}
    </div>
  )
}

/**
 * The family's pill button (rantai-page `shared/pill-link.tsx`), in Agents'
 * colours: `solid` is the deep blue with white text, `outline` the quiet one.
 */
export function PillLink({
  href,
  children,
  variant = "solid",
  icon = "arrow",
  external = false,
  className,
  ...rest
}: {
  href: string
  children: React.ReactNode
  variant?: "solid" | "outline" | "light"
  icon?: "arrow" | "down" | "external" | "none"
  external?: boolean
  className?: string
} & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "className">) {
  const Icon = icon === "external" ? ArrowUpRight : ArrowRight
  return (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      {...rest}
      className={cn(
        "group inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full px-5 text-sm font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,transform] duration-200 ease-out active:scale-[0.97] motion-reduce:transition-none",
        variant === "solid" && "bg-primary text-primary-foreground hover:bg-(--ag-primary-hover)",
        variant === "light" && "bg-foreground text-background hover:bg-foreground/85",
        variant === "outline" && "border border-foreground/15 text-foreground hover:border-foreground/25 hover:bg-foreground/[0.06]",
        className
      )}
    >
      {children}
      {icon !== "none" && (
        <Icon
          aria-hidden="true"
          className={cn(
            "size-4 transition-transform duration-200 motion-reduce:transition-none",
            icon === "external" && "group-hover:translate-x-0.5 group-hover:-translate-y-0.5",
            icon === "arrow" && "group-hover:translate-x-0.5",
            icon === "down" && "rotate-90 group-hover:translate-y-0.5"
          )}
        />
      )}
    </a>
  )
}

/**
 * The site's own tooltip (no native `title` tooltips): shown on hover and on
 * keyboard focus of the wrapped control, after a short delay.
 */
export function Tip({ label, children, className, side = "top" }: { label: string; children: React.ReactNode; className?: string; side?: "top" | "bottom" }) {
  return (
    <span className={cn("group/tip relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 rounded-lg bg-(--ag-panel-3) px-2.5 py-1.5 text-[12px] leading-none font-medium whitespace-nowrap text-foreground opacity-0 shadow-[0_8px_24px_-8px_rgb(0_0_0/0.6)] transition-[opacity,translate] delay-0 duration-150 ease-out group-hover/tip:opacity-100 group-hover/tip:delay-300 group-has-[:focus-visible]/tip:opacity-100",
          side === "top" ? "bottom-full mb-2 translate-y-1 group-hover/tip:translate-y-0" : "top-full mt-2 -translate-y-1 group-hover/tip:translate-y-0"
        )}
      >
        {label}
      </span>
    </span>
  )
}

/**
 * A shell command, coloured by token with a tiny tokenizer: the program, its
 * subcommand, flags, paths and URLs. It wraps only at spaces and after a "/",
 * never at a hyphen or inside a word, so nothing scrolls sideways. Copying
 * still copies the plain text.
 */
export const CMD_COLORS = {
  command: "#7cc4ff",
  sub: "#c3b6ff",
  flag: "#f5c97a",
  path: "#8fe0b8",
  text: "#e6eaf2",
}

export function Cmd({ text }: { text: string }) {
  const words = text.split(" ")
  return (
    <>
      {words.map((w, i) => {
        let color = CMD_COLORS.text
        if (i === 0) color = CMD_COLORS.command
        else if (w.startsWith("-")) color = CMD_COLORS.flag
        else if (/^(https?:|\.|~)/.test(w) || w.includes("/")) color = CMD_COLORS.path
        else if (i === 1) color = CMD_COLORS.sub
        const parts = w.split(/(?<=\/)/)
        return (
          <span key={i}>
            {i > 0 && " "}
            <span style={{ color }}>
              {parts.map((p, j) => (
                <span key={j} className="whitespace-nowrap">
                  {p}
                  {j < parts.length - 1 && <wbr />}
                </span>
              ))}
            </span>
          </span>
        )
      })}
    </>
  )
}

/** A soft status badge (no border). */
export function Badge({ tone = "muted", children, className }: { tone?: "muted" | "sky" | "green" | "amber" | "red" | "violet"; children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] leading-none font-medium whitespace-nowrap",
        tone === "muted" && "bg-foreground/[0.07] text-foreground/70",
        tone === "sky" && "bg-(--ag-sky)/12 text-(--ag-sky)",
        tone === "green" && "bg-(--ag-green)/12 text-(--ag-green)",
        tone === "amber" && "bg-(--ag-amber)/14 text-(--ag-amber)",
        tone === "red" && "bg-(--ag-red)/14 text-(--ag-red)",
        tone === "violet" && "bg-(--ag-violet)/14 text-(--ag-violet)",
        className
      )}
    >
      {children}
    </span>
  )
}

/** A status light. `ping` adds the ripple for things happening right now. */
export function Light({ tone = "green", ping = false, className }: { tone?: "green" | "amber" | "sky" | "red" | "muted"; ping?: boolean; className?: string }) {
  const color = { green: "var(--ag-green)", amber: "var(--ag-amber)", sky: "var(--ag-sky)", red: "var(--ag-red)", muted: "rgb(236 239 246 / 0.35)" }[tone]
  return <span aria-hidden="true" style={{ color, background: color }} className={cn("relative inline-block size-1.5 shrink-0 rounded-full", ping && "ag-ping", className)} />
}

export function formatIDR(n: number) {
  return `Rp ${n.toLocaleString("id-ID")}`
}
