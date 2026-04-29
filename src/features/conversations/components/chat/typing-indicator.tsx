"use client"

import { memo } from "react"
import { motion } from "framer-motion"
import { Loader2 } from "@/lib/icons"

export const TypingIndicator = memo(() => {
  // Visually matches ReasoningBlock streaming state (Loader2 spinner +
  // "Thinking…") so the pre-stream gap and reasoning-streaming state read
  // as one continuous indicator instead of two competing animations.
  return (
    <motion.div
      className="flex items-center gap-2 py-1"
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      <span role="status" aria-label="Thinking">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
      </span>
      <span className="text-xs text-muted-foreground">Thinking…</span>
    </motion.div>
  )
})

TypingIndicator.displayName = "TypingIndicator"

// Alternative skeleton-style loading indicator for longer content
export const ContentLoadingIndicator = memo(() => {
  return (
    <div className="space-y-2 py-1">
      <motion.div
        className="h-3 bg-muted-foreground/20 rounded w-3/4"
        animate={{ opacity: [0.5, 0.8, 0.5] }}
        transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.div
        className="h-3 bg-muted-foreground/20 rounded w-1/2"
        animate={{ opacity: [0.5, 0.8, 0.5] }}
        transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut", delay: 0.2 }}
      />
      <motion.div
        className="h-3 bg-muted-foreground/20 rounded w-2/3"
        animate={{ opacity: [0.5, 0.8, 0.5] }}
        transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut", delay: 0.4 }}
      />
    </div>
  )
})

ContentLoadingIndicator.displayName = "ContentLoadingIndicator"

// Compact loading indicator for button states
export const ButtonLoadingIndicator = memo<{ className?: string }>(({ className }) => {
  return (
    <div className={className}>
      <motion.div
        className="w-4 h-4 border-2 border-current border-t-transparent rounded-full"
        animate={{ rotate: 360 }}
        transition={{ duration: 0.8, repeat: Infinity, ease: "linear" }}
      />
    </div>
  )
})

ButtonLoadingIndicator.displayName = "ButtonLoadingIndicator"
