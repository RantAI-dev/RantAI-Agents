"use client"

import { memo, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { Brain, ChevronDown, Loader2 } from "@/lib/icons"
import { cn } from "@/lib/utils"

interface ReasoningBlockProps {
  text: string
  finished: boolean
  durationMs?: number
  defaultExpanded?: boolean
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
}: ReasoningBlockProps) {
  // While streaming, the block is always expanded so the user sees the
  // text accumulating. After finish we collapse to a chip unless the
  // caller asks otherwise (defaultExpanded — used by history hydration
  // when the user wants to start expanded).
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded ?? !finished)

  // After-finish empty reasoning — render nothing rather than show a
  // confusing "Reasoned · 0.0s · 0 chars" chip.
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
        aria-label={finished ? `Reasoned for ${formatDuration(durationMs ?? 0)}` : "Streaming reasoning"}
      >
        {finished ? (
          <Brain className="h-3.5 w-3.5 shrink-0 text-chart-2" />
        ) : (
          <Loader2
            role="status"
            aria-label="Streaming reasoning"
            className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground"
          />
        )}
        <span className="text-muted-foreground">
          {finished ? (
            <>
              <span className="font-medium text-foreground">Reasoned</span>
              {durationMs != null && <> · {formatDuration(durationMs)}</>}
              <> · {text.length} chars</>
            </>
          ) : (
            <>Reasoning…</>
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
            <div className="mt-1.5 ml-5 pl-3 border-l-2 border-border/50 text-xs text-muted-foreground italic whitespace-pre-wrap leading-relaxed">
              {text}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
})
