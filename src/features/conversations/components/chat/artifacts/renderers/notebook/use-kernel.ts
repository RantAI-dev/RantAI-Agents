"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { WorkerRequest, WorkerResponse } from "@/lib/workers/python-worker-types"
import type { Output } from "@/lib/notebook/types"

export type KernelStatus = "idle" | "loading" | "ready" | "running"

export type CellRuntimeState = {
  status: "idle" | "running" | "done" | "error"
  outputs: Output[]
  executionCount: number | null
}

export function useKernel(onCellUpdate: (cellId: string, state: CellRuntimeState) => void) {
  const workerRef = useRef<Worker | null>(null)
  const [kernelStatus, setKernelStatus] = useState<KernelStatus>("idle")
  const cellStateRef = useRef<Map<string, CellRuntimeState>>(new Map())
  const execCounterRef = useRef<number>(0)
  const onCellUpdateRef = useRef(onCellUpdate)
  useEffect(() => { onCellUpdateRef.current = onCellUpdate }, [onCellUpdate])

  const ensureWorker = useCallback((): Worker => {
    if (!workerRef.current) {
      workerRef.current = new Worker(new URL("@/lib/workers/python-worker.ts", import.meta.url), { type: "module" })
      workerRef.current.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const msg = e.data
        if (msg.type === "kernel-status") {
          setKernelStatus(msg.status === "running" ? "running" : msg.status === "loading" ? "loading" : msg.status === "ready" ? "ready" : "idle")
          return
        }
        const cellId = (msg as Extract<WorkerResponse, { cellId: string }>).cellId
        const state = cellStateRef.current.get(cellId) ?? { status: "idle", outputs: [], executionCount: null }
        switch (msg.type) {
          case "cell-status":
            state.status = msg.status
            break
          case "stream":
            state.outputs.push({ type: "stream", name: msg.name, text: msg.text })
            break
          case "display":
            if (msg.mime === "image/png") state.outputs.push({ type: "display_data", data: { "image/png": msg.data } })
            else state.outputs.push({ type: "display_data", data: { "text/html": msg.data } })
            break
          case "result":
            state.outputs.push({ type: "execute_result", data: msg.data, executionCount: state.executionCount ?? 0 })
            break
          case "error":
            state.outputs.push({ type: "error", ename: msg.ename, evalue: msg.evalue, traceback: msg.traceback })
            state.status = "error"
            break
        }
        cellStateRef.current.set(cellId, state)
        onCellUpdateRef.current(cellId, { ...state, outputs: [...state.outputs] })
      }
    }
    return workerRef.current
  }, [])

  const runCell = useCallback((cellId: string, source: string) => {
    const w = ensureWorker()
    execCounterRef.current += 1
    const state: CellRuntimeState = { status: "running", outputs: [], executionCount: execCounterRef.current }
    cellStateRef.current.set(cellId, state)
    onCellUpdateRef.current(cellId, { ...state, outputs: [] })
    const req: WorkerRequest = { type: "run", cellId, source, executionCount: execCounterRef.current }
    w.postMessage(req)
  }, [ensureWorker])

  const interrupt = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate()
      workerRef.current = null
    }
    setKernelStatus("idle")
  }, [])

  const restart = useCallback(() => {
    interrupt()
    execCounterRef.current = 0
    cellStateRef.current.clear()
    ensureWorker().postMessage({ type: "init" } satisfies WorkerRequest)
  }, [interrupt, ensureWorker])

  useEffect(() => {
    return () => {
      workerRef.current?.terminate()
      workerRef.current = null
    }
  }, [])

  return { kernelStatus, runCell, interrupt, restart }
}
