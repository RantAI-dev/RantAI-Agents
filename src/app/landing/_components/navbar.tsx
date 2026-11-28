"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Menu, X } from "lucide-react"

import { DOCS_URL } from "../claims"
import { AgentsMark, PillLink, Tip } from "./ui"

/**
 * The family top bar: rantai-page `components/layout/navbar.tsx`, 1:1 in
 * structure and size (h-16 bar in a 1440 px container, 28 px mark + 19 px
 * semibold wordmark, pill links, EN · ID, one primary pill, a sheet below
 * lg), by way of the Lakehouse and Claw sites' versions (native <dialog>
 * sheet, scroll spy, no per-scroll re-render). Light, as rantai.dev: sticky,
 * solid until the page scrolls, then frosted with a hairline. Colours by
 * role from the page's tokens.
 */

export const NAV = [
  { href: "#day", label: "How it works", spy: ["day"] },
  { href: "#trust", label: "Trust", spy: ["trust"] },
  { href: "#audit", label: "Audit log", spy: ["audit"] },
] as const

const pill =
  "inline-block rounded-full px-3.5 py-2 text-sm text-foreground/70 transition-[background-color,color,transform] duration-200 ease-out hover:bg-muted hover:text-foreground active:scale-[0.97] aria-[current]:bg-muted aria-[current]:text-foreground motion-reduce:transition-none"

const sheetLink =
  "group flex min-h-14 items-center justify-between border-b border-border text-lg font-medium text-foreground/60 transition-colors duration-200 hover:text-foreground aria-[current]:text-foreground"

const links = [
  ...NAV.map((a) => ({ href: a.href as string, label: a.label as string, spy: a.href as string | undefined })),
  { href: "#get", label: "Self-host", spy: undefined },
  { href: DOCS_URL, label: "Docs", spy: undefined },
]

function LanguageSwitch({ size = "sm", className = "" }: { size?: "sm" | "lg"; className?: string }) {
  // EN · ID, as in the family. Indonesian is not written yet, so ID is shown but inert.
  const pad = size === "lg" ? "px-5 py-2.5 text-sm" : "px-2.5 py-1 text-xs"
  return (
    <div role="group" aria-label="Language" className={`flex items-center rounded-full bg-foreground/[0.06] p-0.5 ${className}`}>
      <span aria-current="true" className={`rounded-full font-medium transition-colors ${pad} bg-background text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]`}>
        EN
      </span>
      <Tip label="Bahasa Indonesia is coming soon" side="bottom">
        <span aria-disabled="true" tabIndex={0} className={`rounded-full font-medium transition-colors ${pad} cursor-default text-foreground/55`}>
          ID
        </span>
      </Tip>
    </div>
  )
}

export function Navbar() {
  const headerRef = useRef<HTMLElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const sheetId = useId()

  // The bar's "Self-host free" stays quiet (ghost) while the hero's own call to
  // action is on screen, and becomes the main button once that one scrolls
  // away. Without a hero CTA on the page it is the main button.
  const [heroCta, setHeroCta] = useState(true)
  useEffect(() => {
    const el = document.querySelector("[data-hero-cta], .hero .ctas")
    if (!el) {
      setHeroCta(false)
      return
    }
    const bar = headerRef.current?.offsetHeight ?? 64
    const io = new IntersectionObserver(([e]) => setHeroCta(e.isIntersecting), { rootMargin: `-${bar}px 0px 0px 0px` })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  // Glass once the page has scrolled. Written as an attribute: no re-render.
  useEffect(() => {
    const header = headerRef.current
    if (!header) return
    let frame = 0
    const apply = () => {
      frame = 0
      const scrolled = window.scrollY > 8
      if (header.hasAttribute("data-scrolled") !== scrolled) header.toggleAttribute("data-scrolled", scrolled)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(apply)
    }
    apply()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", onScroll)
    }
  }, [])

  // Scroll spy: the section crossing the middle of the screen lights its link.
  useEffect(() => {
    const roots = [headerRef.current, dialogRef.current]
    const owner = new Map<string, string>()
    for (const a of NAV) for (const id of a.spy) owner.set(id, a.href)
    const order = NAV.flatMap((a) => [...a.spy])
    const visible = new Set<string>()
    let current: string | null = null
    const paint = () => {
      const id = order.filter((s) => visible.has(s)).at(-1) ?? null
      const href = id ? (owner.get(id) ?? null) : null
      if (href === current) return
      current = href
      for (const root of roots) {
        root?.querySelectorAll<HTMLAnchorElement>("a[data-spy]").forEach((a) => {
          if (a.dataset.spy === href) a.setAttribute("aria-current", "location")
          else a.removeAttribute("aria-current")
        })
      }
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.add(e.target.id)
          else visible.delete(e.target.id)
        }
        paint()
      },
      { rootMargin: "-45% 0px -50% 0px" }
    )
    for (const id of order) {
      const el = document.getElementById(id)
      if (el) io.observe(el)
    }
    return () => io.disconnect()
  }, [])

  // The phone sheet.
  const openSheet = () => {
    const d = dialogRef.current
    if (!d || d.open) return
    d.showModal()
    document.documentElement.style.overflow = "hidden"
    buttonRef.current?.setAttribute("aria-expanded", "true")
  }
  const closeSheet = () => dialogRef.current?.close()
  useEffect(() => {
    const d = dialogRef.current
    if (!d) return
    const onClose = () => {
      document.documentElement.style.overflow = ""
      buttonRef.current?.setAttribute("aria-expanded", "false")
      buttonRef.current?.focus({ preventScroll: true })
    }
    const onBackdrop = (e: MouseEvent) => {
      if (e.target === d) d.close()
    }
    const mq = window.matchMedia("(min-width: 64rem)")
    const onWide = () => {
      if (mq.matches && d.open) d.close()
    }
    d.addEventListener("close", onClose)
    d.addEventListener("click", onBackdrop)
    mq.addEventListener("change", onWide)
    return () => {
      d.removeEventListener("close", onClose)
      d.removeEventListener("click", onBackdrop)
      mq.removeEventListener("change", onWide)
    }
  }, [])

  return (
    <header
      ref={headerRef}
      className="sticky inset-x-0 top-0 z-50 border-b border-transparent bg-background text-foreground transition-[background-color,border-color] duration-500 data-[scrolled]:border-border md:data-[scrolled]:bg-background/85 md:data-[scrolled]:backdrop-blur-xl"
    >
      <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-8 lg:h-16 lg:gap-6">
        <div className="flex min-w-0 items-center gap-10">
          <a href="#top" className="flex shrink-0 items-center gap-2.5 rounded-lg text-foreground transition-opacity hover:opacity-75 max-lg:min-h-10">
            <AgentsMark className="h-[25px] w-auto text-[#050a30] lg:h-7" />
            <span className="text-[18px] font-semibold tracking-[-0.03em] whitespace-nowrap max-[359px]:text-[17px] lg:text-[19px]">RantAI Agents</span>
          </a>
          <nav aria-label="Main" className="hidden lg:block">
            <ul className="flex items-center gap-1">
              {links.map((l) => (
                <li key={l.href}>
                  <a href={l.href} data-spy={l.spy} className={pill}>
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="flex items-center gap-2">
          <LanguageSwitch className="hidden lg:flex" />
          <PillLink
            href="#get"
            data-quiet={heroCta || undefined}
            className={`h-10 px-4 max-[379px]:hidden lg:h-9${heroCta ? " bg-transparent text-foreground hover:bg-foreground/[0.06]" : ""}`}
          >
            Self-host free
          </PillLink>
          <button
            ref={buttonRef}
            type="button"
            aria-label="Open menu"
            aria-haspopup="dialog"
            aria-expanded="false"
            aria-controls={sheetId}
            onClick={openSheet}
            className="-mr-2 grid size-10 place-items-center rounded-full text-foreground/85 transition-[background-color,color,transform] duration-200 ease-out hover:bg-muted hover:text-foreground active:scale-95 lg:hidden"
          >
            <Menu className="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <dialog
        ref={dialogRef}
        id={sheetId}
        aria-labelledby={`${sheetId}-title`}
        className="ag-sheet fixed inset-y-0 right-0 left-auto m-0 h-[100dvh] max-h-none w-3/4 max-w-none flex-col gap-4 overflow-y-auto border-l border-border bg-background p-0 text-sm text-foreground backdrop:bg-black/50 backdrop:backdrop-blur-xs sm:max-w-sm"
      >
        <div className="flex flex-col gap-0.5 p-4 pr-14">
          <p id={`${sheetId}-title`} className="text-base font-medium text-foreground">
            RantAI Agents
          </p>
          <p className="text-sm text-muted-foreground">Digital employees that ask before they act.</p>
        </div>
        <button
          type="button"
          onClick={closeSheet}
          aria-label="Close menu"
          className="absolute top-2 right-2 grid size-10 place-items-center rounded-full text-foreground/75 transition-[background-color,color,transform] duration-200 hover:bg-muted hover:text-foreground active:scale-90"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
        <nav aria-label="Main" className="flex flex-1 flex-col px-4 pb-8">
          <ul>
            {[{ href: "#top", label: "Home", spy: undefined }, ...links].map((l) => (
              <li key={l.href}>
                <a href={l.href} data-spy={l.spy} onClick={closeSheet} className={sheetLink}>
                  {l.label}
                  <span aria-hidden="true" className="mr-1 size-1.5 rounded-full bg-(--sky) opacity-0 transition-opacity duration-200 group-aria-[current]:opacity-100" />
                </a>
              </li>
            ))}
          </ul>
          <PillLink href="#get" onClick={closeSheet} className="mt-8 h-12 text-[15px]">
            Self-host free
          </PillLink>
          <LanguageSwitch size="lg" className="mt-6 self-start" />
        </nav>
      </dialog>
    </header>
  )
}
