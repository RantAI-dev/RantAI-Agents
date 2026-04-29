"use client"

import { memo, useEffect, useRef, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { Brain, ChevronDown, Loader2 } from "@/lib/icons"
import { cn } from "@/lib/utils"

interface ReasoningBlockProps {
  text: string
  finished: boolean
  durationMs?: number
  defaultExpanded?: boolean
  /**
   * Where the chars came from: "native" (model's reasoning_content channel)
   * or "synthetic" (parsed from <think>…</think> tags in text-delta).
   * When "synthetic", a small badge is shown so the user knows synthetic
   * mode is active for this conversation (cost awareness).
   */
  source?: "native" | "synthetic"
}

function formatDuration(ms: number): string {
  const seconds = ms / 1000
  return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`
}

export const ReasoningBlock = memo(function ReasoningBlock({
  text,
  finished,
  durationMs,
  defaultExpanded,
  source,
}: ReasoningBlockProps) {
  // While streaming, the block is always expanded so the user sees the
  // text accumulating. After finish we collapse to a chip unless the
  // caller asks otherwise (defaultExpanded — used by history hydration
  // when the user wants to start expanded).
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded ?? !finished)

  // While streaming, auto-scroll the body to the bottom as new text arrives
  // so the user always sees the latest reasoning chars instead of getting
  // stuck on the start of long reasoning.
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!finished && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [text, finished])

  // After-finish empty reasoning — render nothing rather than show a
  // confusing "Thought for 0.0s" chip.
  if (finished && text.length === 0) return null

  const showBody = !finished || expanded

  return (
    <motion.div
      className="my-2"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      <button
        type="button"
        onClick={() => {
          if (finished) setExpanded((v) => !v)
        }}
        className={cn(
          "flex items-center gap-2 text-xs w-full text-left transition-colors py-1",
          finished ? "cursor-pointer" : "cursor-default",
        )}
        aria-label={finished ? `Thought for ${formatDuration(durationMs ?? 0)}` : "Thinking"}
      >
        {finished ? (
          <Brain className="h-3.5 w-3.5 shrink-0 text-chart-2" />
        ) : (
          <span role="status" aria-label="Thinking">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
          </span>
        )}
        <span className="text-muted-foreground">
          {finished ? (
            <>
              <span className="font-medium text-foreground">
                {durationMs != null ? `Thought for ${formatDuration(durationMs)}` : "Thought"}
              </span>
            </>
          ) : (
            <>Thinking…</>
          )}
          {source === "synthetic" && (
            <span
              className="ml-1 px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[10px] font-medium"
              title="Synthetic mode — reasoning extracted from <think> tags. Adds ~$0.001 per chat."
            >
              synthetic
            </span>
          )}
        </span>
        {finished && (
          <ChevronDown
            className={cn(
              "h-3 w-3 shrink-0 text-muted-foreground transition-transform ml-auto",
              !expanded && "-rotate-90",
            )}
          />
        )}
      </button>

      <AnimatePresence initial={false}>
        {showBody && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div
              ref={bodyRef}
              className={cn(
                "mt-1.5 ml-5 pl-3 border-l-2 border-border/50 text-xs text-muted-foreground italic whitespace-pre-wrap leading-relaxed",
                // Cap streaming reasoning so a long thinking block doesn't
                // push the input box off-screen. After finish the user
                // explicitly clicked to expand — let it grow.
                !finished && "max-h-64 overflow-y-auto",
              )}
            >
              {text}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
})
