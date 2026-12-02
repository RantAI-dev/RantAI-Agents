"use client"

import { useEffect, useId, useRef, useState } from "react"
import { ArrowRight, Menu, X } from "lucide-react"

import { cn } from "@/lib/utils"

import { DOCS_URL } from "../claims"
import { AgentsMark, Tip } from "./ui"

/**
 * The family navbar: rantai-page `components/layout/navbar.tsx` copied 1:1
 * (markup, classes, sizes, timings), with Agents' links and the page's
 * colours by role (background, foreground, muted, border from `.ag`, the
 * solid pill in Agents' blue). Sticky, solid at the top; once the page
 * scrolls, a hairline and frosted glass on md and up.
 *
 * Product-specific, as the owner asked: the bar's button stays ghost while
 * the hero's own call to action is on screen and becomes the main button
 * once it scrolls away; the links light up by the section on screen (scroll
 * spy) instead of by route. The sheet is a native <dialog> with the same
 * look and motion as rantai.dev's Radix sheet. Scrolled state is written as
 * an attribute, so scrolling never re-renders React. Same component as the
 * Claw site's top-bar.tsx.
 */

export const NAV = [
  { href: "#day", label: "How it works", spy: ["day"] },
  { href: "#trust", label: "Trust", spy: ["trust"] },
  { href: "#audit", label: "Audit log", spy: ["audit"] },
] as const

// rantai.dev's nav pill, with aria-current from the scroll spy.
const pill =
  "rounded-full px-3.5 py-2 text-sm text-foreground/70 transition-colors hover:bg-muted hover:text-foreground aria-[current]:bg-muted aria-[current]:text-foreground"

const sheetLink =
  "group flex min-h-14 items-center justify-between border-b border-border text-lg font-medium text-foreground/60 transition-colors aria-[current]:text-foreground"

const links = [
  ...NAV.map((a) => ({ href: a.href as string, label: a.label as string, spy: a.href as string | undefined })),
  { href: "#get", label: "Self-host", spy: undefined },
  { href: DOCS_URL, label: "Docs", spy: undefined },
]

/** rantai-page `language-switcher.tsx`. Indonesian is not written yet, so ID is shown but inert. */
function LanguageSwitch({ size = "sm", className = "" }: { size?: "sm" | "lg"; className?: string }) {
  const pad = size === "lg" ? "px-5 py-2.5 text-sm" : "px-2.5 py-1 text-xs"
  return (
    <div role="group" aria-label="Language" className={cn("flex items-center rounded-full bg-foreground/[0.06] p-0.5", className)}>
      <span aria-current="true" className={cn("rounded-full font-medium transition-colors", pad, "bg-background text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]")}>
        EN
      </span>
      <Tip label="Bahasa Indonesia is coming soon" side="bottom">
        <span aria-disabled="true" tabIndex={0} className={cn("cursor-default rounded-full font-medium transition-colors", pad, "text-foreground/55 hover:text-foreground")}>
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

  // The phone sheet: rantai.dev's sheet motion (fade + 2.5rem slide, 200 ms
  // ease-in-out, both ways) on a native <dialog>.
  const openSheet = () => {
    const d = dialogRef.current
    if (!d || d.open) return
    d.removeAttribute("data-closing")
    d.showModal()
    document.documentElement.style.overflow = "hidden"
    buttonRef.current?.setAttribute("aria-expanded", "true")
  }
  const closeSheet = () => {
    const d = dialogRef.current
    if (!d?.open || d.hasAttribute("data-closing")) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      d.close()
      return
    }
    d.setAttribute("data-closing", "")
    window.setTimeout(() => {
      d.removeAttribute("data-closing")
      d.close()
    }, 200)
  }
  useEffect(() => {
    const d = dialogRef.current
    if (!d) return
    const onClose = () => {
      document.documentElement.style.overflow = ""
      buttonRef.current?.setAttribute("aria-expanded", "false")
      buttonRef.current?.focus({ preventScroll: true })
    }
    const onCancel = (e: Event) => {
      e.preventDefault()
      closeSheet()
    }
    const onBackdrop = (e: MouseEvent) => {
      if (e.target === d) closeSheet()
    }
    const mq = window.matchMedia("(min-width: 64rem)")
    const onWide = () => {
      if (mq.matches && d.open) d.close()
    }
    d.addEventListener("close", onClose)
    d.addEventListener("cancel", onCancel)
    d.addEventListener("click", onBackdrop)
    mq.addEventListener("change", onWide)
    return () => {
      d.removeEventListener("close", onClose)
      d.removeEventListener("cancel", onCancel)
      d.removeEventListener("click", onBackdrop)
      mq.removeEventListener("change", onWide)
    }
  }, [])

  return (
    <header
      ref={headerRef}
      className="sticky inset-x-0 top-0 z-50 border-b border-transparent bg-background text-foreground transition-[background-color,border-color,color] duration-500 data-[scrolled]:border-border md:data-[scrolled]:bg-background/85 md:data-[scrolled]:backdrop-blur-xl"
    >
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-6 px-5 sm:px-8">
        <div className="flex min-w-0 items-center gap-10">
          <a href="#top" aria-label="RantAI Agents home" className="flex shrink-0 items-center gap-2.5 text-foreground transition-opacity hover:opacity-75">
            <AgentsMark className="h-[22px] w-auto text-[#050a30]" />
            <span className="text-[19px] font-semibold tracking-[-0.03em] whitespace-nowrap">RantAI Agents</span>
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
          {/* rantai-page `shared/pill-link.tsx`, solid, at the navbar's size */}
          <a
            href="#get"
            className={cn(
              // Below 380 px "RantAI Agents" and the button don't both fit in the bar, so the button moves into the sheet there.
              "group inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--sky) max-[379px]:hidden lg:h-9",
              heroCta ? "bg-transparent text-foreground hover:bg-muted" : "bg-primary text-primary-foreground hover:bg-(--ag-primary-hover)"
            )}
          >
            <span className="sm:hidden">Self-host</span>
            <span className="max-sm:hidden">Self-host free</span>
            <ArrowRight aria-hidden="true" className="size-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
          </a>
          {/* rantai-page `ui/button.tsx`, ghost, icon size, as its navbar sets it */}
          <button
            ref={buttonRef}
            type="button"
            aria-label="Open menu"
            aria-haspopup="dialog"
            aria-expanded="false"
            aria-controls={sheetId}
            onClick={openSheet}
            className="-mr-2 inline-flex size-10 shrink-0 items-center justify-center rounded-[0.45rem] border border-transparent bg-clip-padding text-foreground transition-all outline-none! select-none hover:bg-muted focus-visible:border-foreground/30 focus-visible:ring-3 focus-visible:ring-foreground/15 aria-expanded:bg-muted lg:hidden"
          >
            <Menu className="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <dialog
        ref={dialogRef}
        id={sheetId}
        aria-labelledby={`${sheetId}-title`}
        aria-describedby={`${sheetId}-desc`}
        data-lenis-prevent
        className="fam-sheet fixed inset-y-0 right-0 left-auto m-0 h-full max-h-none w-3/4 max-w-none flex-col gap-4 overflow-y-auto border-l border-border bg-background bg-clip-padding p-0 text-sm text-foreground shadow-lg sm:max-w-sm"
      >
        <div className="flex flex-col gap-0.5 p-4 pr-14">
          <p id={`${sheetId}-title`} className="text-base font-medium text-foreground">
            Navigation
          </p>
          <p id={`${sheetId}-desc`} className="text-sm text-muted-foreground">
            Explore RantAI Agents and how to self-host it.
          </p>
        </div>
        <nav aria-label="Mobile" className="flex flex-1 flex-col px-4">
          {[{ href: "#top", label: "Home", spy: undefined }, ...links].map((l) => (
            <a key={l.href} href={l.href} data-spy={l.spy} onClick={closeSheet} className={sheetLink}>
              {l.label}
              <span aria-hidden="true" className="mr-1 size-1.5 rounded-full bg-(--sky) opacity-0 group-aria-[current]:opacity-100" />
            </a>
          ))}
          <a
            href="#get"
            onClick={closeSheet}
            className="group mt-8 inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-primary px-7 text-[15px] font-medium text-primary-foreground transition-colors hover:bg-(--ag-primary-hover) min-[380px]:hidden"
          >
            Self-host free
            <ArrowRight aria-hidden="true" className="size-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
          </a>
          <LanguageSwitch size="lg" className="mt-8 self-start" />
        </nav>
        <button
          type="button"
          autoFocus
          onClick={closeSheet}
          className="absolute top-2 right-2 inline-flex size-10 shrink-0 items-center justify-center rounded-[min(0.36rem,12px)] border border-transparent bg-clip-padding text-foreground transition-all outline-none! select-none hover:bg-muted focus-visible:border-foreground/30 focus-visible:ring-3 focus-visible:ring-foreground/15 active:translate-y-px"
        >
          <X className="size-4" aria-hidden="true" />
          <span className="sr-only">Close</span>
        </button>
      </dialog>
    </header>
  )
}
