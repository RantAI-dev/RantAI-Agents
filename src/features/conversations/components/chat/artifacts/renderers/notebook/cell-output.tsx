"use client"
import type { Output } from "@/lib/notebook/types"
import { AlertTriangle } from "@/lib/icons"

interface Props { outputs: Output[]; onFixWithAI?: (err: string) => void }

export function CellOutput({ outputs, onFixWithAI }: Props) {
  if (outputs.length === 0) return null

  return (
    <div className="border-t bg-muted/20">
      {outputs.map((o, i) => {
        if (o.type === "stream") {
          return (
            <pre
              key={i}
              className={`px-4 py-1.5 text-xs whitespace-pre-wrap font-mono ${o.name === "stderr" ? "text-destructive/80" : "text-foreground"}`}
            >
              {o.text}
            </pre>
          )
        }
        if (o.type === "error") {
          const errStr = `${o.ename}: ${o.evalue}\n${o.traceback.join("\n")}`
          return (
            <div key={i} className="px-4 py-2 bg-destructive/5 border-y border-destructive/20">
              <div className="flex items-center justify-between mb-1">
                <span className="inline-flex items-center gap-1.5 text-destructive text-xs font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" /> {o.ename}
                </span>
                {onFixWithAI && (
                  <button
                    type="button"
                    onClick={() => onFixWithAI(errStr)}
                    className="text-[10px] px-2 py-0.5 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                  >
                    Fix with AI
                  </button>
                )}
              </div>
              <pre className="text-xs text-destructive/80 whitespace-pre-wrap font-mono">{errStr}</pre>
            </div>
          )
        }
        if (o.type === "display_data" || o.type === "execute_result") {
          const data = o.data as { "image/png"?: string; "text/html"?: string; "text/plain"?: string }
          if (data["image/png"]) {
            return (
              <div key={i} className="px-4 py-2">
                <img src={`data:image/png;base64,${data["image/png"]}`} alt={`Output ${i + 1}`} className="max-w-full rounded border" />
              </div>
            )
          }
          if (data["text/html"]) {
            return (
              <div
                key={i}
                className="px-4 py-2 text-xs overflow-auto [&_table.nb-df]:w-full [&_table.nb-df]:border-collapse [&_table.nb-df_th]:bg-muted/50 [&_table.nb-df_th]:px-2 [&_table.nb-df_th]:py-1 [&_table.nb-df_th]:text-left [&_table.nb-df_td]:px-2 [&_table.nb-df_td]:py-1 [&_table.nb-df_tr]:border-t"
                dangerouslySetInnerHTML={{ __html: data["text/html"] }}
              />
            )
          }
          if (data["text/plain"]) {
            return <pre key={i} className="px-4 py-1.5 text-xs whitespace-pre-wrap font-mono">{data["text/plain"]}</pre>
          }
        }
        return null
      })}
    </div>
  )
}
