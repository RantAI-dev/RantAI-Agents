/**
 * Process-wide FIFO concurrency limiter for practice LLM calls.
 *
 * Without a cap, 15 concurrent users requesting 15 questions each fire ~180
 * simultaneous generation calls and ~270 checker calls at a single vLLM server
 * (`--max-num-seqs 32`). Over 140 calls sit in vLLM's waiting queue longer than
 * the 30 s per-call timeout and die with 502 before vLLM even starts them.
 *
 * Pacing calls here keeps vLLM saturated near peak batch throughput while
 * leaving headroom for `/api/v1/chat/completions`, starts each call's execution
 * timeout ONLY after it acquires a slot (not while waiting in queue), and drops
 * disconnected clients from the queue before they ever touch the GPU.
 */

export const DEFAULT_PRACTICE_CONCURRENCY = 24
export const DEFAULT_QUEUE_WAIT_MS = 90_000

export function configuredPracticeConcurrency(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env.AGENT_API_PRACTICE_CONCURRENCY?.trim()
  if (!raw) return DEFAULT_PRACTICE_CONCURRENCY
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed >= 1 ? Math.min(parsed, 128) : DEFAULT_PRACTICE_CONCURRENCY
}

export type AcquireResult =
  | { ok: true; release: () => void }
  | { ok: false; reason: "aborted" | "queue_timeout" }

interface Waiter {
  grant: () => void
  cancel: (reason: "aborted" | "queue_timeout") => void
}

export class PracticeLimiter {
  private max: number
  private active = 0
  private readonly queue: Waiter[] = []

  constructor(max: number = DEFAULT_PRACTICE_CONCURRENCY) {
    this.max = Math.max(1, max)
  }

  stats(): { active: number; queued: number; max: number } {
    return { active: this.active, queued: this.queue.length, max: this.max }
  }

  setMax(max: number): void {
    this.max = Math.max(1, max)
    this.drain()
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1)
    this.drain()
  }

  private drain(): void {
    while (this.active < this.max && this.queue.length > 0) {
      const next = this.queue.shift()!
      this.active++
      next.grant()
    }
  }

  acquire(opts: { signal?: AbortSignal; maxQueueWaitMs?: number } = {}): Promise<AcquireResult> {
    if (opts.signal?.aborted) {
      return Promise.resolve({ ok: false, reason: "aborted" })
    }
    if (this.active < this.max) {
      this.active++
      let released = false
      return Promise.resolve({
        ok: true,
        release: () => {
          if (released) return
          released = true
          this.release()
        },
      })
    }

    return new Promise<AcquireResult>((resolve) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined

      const cleanup = () => {
        if (timer !== undefined) {
          clearTimeout(timer)
          timer = undefined
        }
        opts.signal?.removeEventListener("abort", onAbort)
      }

      const waiter: Waiter = {
        grant: () => {
          if (settled) {
            this.release()
            return
          }
          settled = true
          cleanup()
          let released = false
          resolve({
            ok: true,
            release: () => {
              if (released) return
              released = true
              this.release()
            },
          })
        },
        cancel: (reason) => {
          if (settled) return
          settled = true
          cleanup()
          const idx = this.queue.indexOf(waiter)
          if (idx >= 0) this.queue.splice(idx, 1)
          resolve({ ok: false, reason })
        },
      }

      const onAbort = () => waiter.cancel("aborted")
      opts.signal?.addEventListener("abort", onAbort, { once: true })

      const waitMs = opts.maxQueueWaitMs ?? DEFAULT_QUEUE_WAIT_MS
      if (Number.isFinite(waitMs) && waitMs > 0) {
        timer = setTimeout(() => waiter.cancel("queue_timeout"), waitMs)
      }

      this.queue.push(waiter)
    })
  }
}

let sharedLimiter: PracticeLimiter | null = null

export function getPracticeLimiter(): PracticeLimiter {
  if (!sharedLimiter) {
    sharedLimiter = new PracticeLimiter(configuredPracticeConcurrency())
  }
  return sharedLimiter
}

/** Test hook to configure or reset the shared limiter. */
export function _resetPracticeLimiter(max?: number): void {
  sharedLimiter = max === undefined ? null : new PracticeLimiter(max)
}
