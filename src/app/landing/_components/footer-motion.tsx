"use client"

import { useEffect, useRef } from "react"
import { ArrowUp } from "lucide-react"

/**
 * The family footer's motion (rantai-page `components/layout/footer-motion.tsx`,
 * by way of the Lakehouse and Claw sites): pieces rise in as the footer
 * scrolls into view, the giant wordmark's letters rise one by one and lift
 * near the cursor, and on a desktop a pull past the end of the page reveals
 * the whole word. Without the motion library: one observer and CSS
 * transitions (`[data-reveal]`, landing.css). Without JavaScript nothing is
 * hidden: only pieces the script arms can hide.
 */

const DESKTOP = "(hover: hover) and (pointer: fine) and (min-width: 1024px)"

export function FooterReveal() {
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>("footer [data-reveal]")]
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.setAttribute("data-shown", "")
            io.unobserve(e.target)
          }
        }
      },
      { rootMargin: "0px 0px -60px 0px" }
    )
    for (const el of els) {
      if (el.getBoundingClientRect().top > window.innerHeight) {
        el.setAttribute("data-armed", "")
        io.observe(el)
      }
    }
    return () => io.disconnect()
  }, [])
  return null
}

export function FooterWordmark({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)

  // Near the cursor the letters lift and brighten.
  useEffect(() => {
    const root = ref.current
    if (!root || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const waves = [...root.querySelectorAll<HTMLElement>("[data-wave]")]
    const inks = [...root.querySelectorAll<HTMLElement>("[data-wave-ink]")]
    const current = waves.map(() => 0)
    let pointerX: number | null = null
    let frame = 0
    const tick = () => {
      let moving = false
      const reach = root.clientWidth * 0.18
      waves.forEach((el, i) => {
        let goal = 0
        if (pointerX !== null) {
          const r = el.getBoundingClientRect()
          const k = Math.max(0, 1 - Math.abs(pointerX - (r.left + r.width / 2)) / reach)
          goal = k * k * (3 - 2 * k)
        }
        current[i] += (goal - current[i]) * 0.12
        if (Math.abs(goal - current[i]) > 0.002) moving = true
        el.style.transform = `translateY(${-8 * current[i]}%)`
        inks[i].style.opacity = String(current[i])
      })
      frame = moving ? requestAnimationFrame(tick) : 0
    }
    const kick = () => {
      if (!frame) frame = requestAnimationFrame(tick)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return
      pointerX = e.clientX
      kick()
    }
    const leave = () => {
      pointerX = null
      kick()
    }
    root.addEventListener("pointermove", move)
    root.addEventListener("pointerleave", leave)
    return () => {
      cancelAnimationFrame(frame)
      root.removeEventListener("pointermove", move)
      root.removeEventListener("pointerleave", leave)
    }
  }, [])

  // Overscroll reveal (desktop, mouse wheel only): pulling past the end
  // shows the whole word, with growing resistance, then settles back.
  useEffect(() => {
    const root = ref.current
    const panel = root?.parentElement
    const footer = root?.closest("footer")
    if (!root || !panel || !footer || !window.matchMedia(DESKTOP).matches) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const clipMargin = CSS.supports("overflow-clip-margin", "1px")
    let pull = 0
    let shown = 0
    let room = 0
    let frame = 0
    let release: ReturnType<typeof setTimeout> | undefined
    const atBottom = () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4
    const measure = () => {
      const word = root.firstElementChild?.getBoundingClientRect()
      const edge = panel.getBoundingClientRect().bottom
      room = word ? Math.max(0, word.bottom - edge) + 40 : 0
    }
    const apply = () => {
      if (clipMargin) panel.style.setProperty("overflow-clip-margin", shown ? `${shown}px` : "")
      else root.style.transform = shown ? `translateY(${-shown}px)` : ""
      const progress = room ? shown / room : 0
      root.style.setProperty("--pull", String(Math.min(1, Math.max(0, (progress - 0.1) / 0.65))))
      footer.style.transform = shown ? `translateY(${-shown}px)` : ""
    }
    const tick = () => {
      const goal = room * (1 - Math.exp(-pull / (room * 1.4)))
      shown += (goal - shown) * 0.18
      if (Math.abs(goal - shown) < 0.4) shown = goal
      apply()
      frame = shown !== goal ? requestAnimationFrame(tick) : 0
    }
    const kick = () => {
      if (!frame) frame = requestAnimationFrame(tick)
    }
    const take = (delta: number) => {
      if (pull === 0) {
        if (delta <= 0 || !atBottom()) return false
        measure()
        if (!room) return false
      }
      pull = Math.max(0, pull + delta)
      clearTimeout(release)
      release = setTimeout(() => {
        pull = 0
        kick()
      }, 180)
      kick()
      return true
    }
    const onWheel = (e: WheelEvent) => {
      if (take(e.deltaY)) e.preventDefault()
    }
    window.addEventListener("wheel", onWheel, { passive: false })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(release)
      window.removeEventListener("wheel", onWheel)
      panel.style.removeProperty("overflow-clip-margin")
      root.style.transform = ""
      root.style.removeProperty("--pull")
      footer.style.transform = ""
    }
  }, [])

  const letterClass = "inline-block bg-linear-to-b bg-clip-text text-transparent"
  return (
    <div ref={ref} aria-hidden="true" className={`relative select-none ${className ?? ""}`}>
      <p className="flex justify-center">
        {Array.from(text).map((char, i) => (
          <span key={`${char}-${i}`} data-reveal="letter" className="inline-block" style={{ "--i": i } as React.CSSProperties}>
            <span data-wave className="relative inline-block">
              <span className={`${letterClass} from-[#eceff6]/[0.09] to-transparent`}>{char}</span>
              <span className="absolute inset-0 inline-block text-[#eceff6]/[0.12]" style={{ opacity: "var(--pull, 0)" }}>
                {char}
              </span>
              <span data-wave-ink className={`${letterClass} absolute inset-0 from-[#5cb6f9]/[0.55] to-[#eceff6]/[0.06]`} style={{ opacity: 0 }}>
                {char}
              </span>
            </span>
          </span>
        ))}
      </p>
    </div>
  )
}

export function BackToTop() {
  return (
    <button
      type="button"
      onClick={() => {
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
        window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" })
        document.getElementById("main")?.focus({ preventScroll: true })
      }}
      className="group inline-flex items-center gap-2 rounded-full whitespace-nowrap transition-colors hover:text-foreground max-sm:min-h-10"
    >
      Back to top
      <span className="grid size-7 place-items-center rounded-full border border-foreground/15 transition-colors group-hover:border-foreground group-hover:bg-foreground group-hover:text-background">
        <ArrowUp aria-hidden="true" className="size-3.5 transition-transform duration-300 group-hover:-translate-y-0.5 motion-reduce:transition-none" />
      </span>
    </button>
  )
}
