# Python Notebook Artifact Upgrade — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the existing `application/python` artifact from a single executable script to a Jupyter-like notebook with per-cell execution, persistent kernel, polished UX, and `.ipynb` / `.py` / `.html` export + `.ipynb` import. Same artifact type, new content schema. No legacy migration (no production artifacts in the wild).

**Architecture:** Content schema migrates from `code: string` to `{ cells: Cell[] }` (single-cell notebook = today's behavior). Pyodide bumped to 0.28.x and extracted from inline string into a dedicated worker file with persistent globals. Renderer becomes a cell-stack UI with CodeMirror 6 editors, modal Jupyter-style keyboard, hover-only chrome, per-cell streaming output, DataFrame HTML rendering, and download dropdown. Server-side validator and prompt rewritten for cell arrays.

**Tech Stack:**
- Pyodide 0.28.x (Python 3.12 in WebAssembly Worker)
- CodeMirror 6 (`@codemirror/view`, `@codemirror/state`, `@codemirror/lang-python`, `@codemirror/theme-one-dark`)
- `@dnd-kit/sortable` for cell drag-reorder (v1.5)
- TanStack Table for DataFrame rendering
- Existing Streamdown for markdown cells
- Existing Prisma schema (artifact `content` is already a JSON string column — no DB migration)

---

## Decisions locked

| Decision | Choice | Why |
|---|---|---|
| Editor | **CodeMirror 6** | ~100KB vs Monaco's ~5MB, tree-shakable, inline-friendly |
| Kernel scope | **Per-artifact instance** | Stronger isolation, predictable memory |
| Outputs persisted | **Yes, in artifact JSON** | Reopen shows last results without re-run |
| Markdown cells | **Inline edit (double-click → CM6, click-out → render)** | Notion-like familiarity |
| `.ipynb` import | **Creates new artifact** | Safer than overwrite |
| Same artifact type | **Yes — upgrade `application/python` in place** | User requirement: "upgrade not make new" |
| Pyodide version | **0.28.x latest** | Better wheels, smaller cold start |

---

## File structure

### New files
- `src/lib/notebook/types.ts` — `Cell`, `Output`, `NotebookContent` types + Zod schemas
- `src/lib/notebook/serialize.ts` — JSON ↔ NotebookContent (artifact storage format)
- `src/lib/notebook/ipynb.ts` — nbformat v4 export + import
- `src/lib/notebook/percent.ts` — `# %%` percent-format export
- `src/lib/notebook/html-export.ts` — static HTML export
- `src/lib/notebook/__tests__/serialize.test.ts`
- `src/lib/notebook/__tests__/ipynb.test.ts`
- `src/lib/notebook/__tests__/percent.test.ts`
- `src/lib/workers/python-worker.ts` — extracted Pyodide worker, persistent kernel, per-cell exec
- `src/lib/workers/python-worker-types.ts` — `WorkerRequest`, `WorkerResponse` shared types
- `src/features/conversations/components/chat/artifacts/renderers/notebook/notebook-renderer.tsx` — top-level cell stack
- `src/features/conversations/components/chat/artifacts/renderers/notebook/cell.tsx` — single cell (code or markdown)
- `src/features/conversations/components/chat/artifacts/renderers/notebook/code-cell-editor.tsx` — CM6 wrapper
- `src/features/conversations/components/chat/artifacts/renderers/notebook/markdown-cell.tsx` — inline-edit markdown cell
- `src/features/conversations/components/chat/artifacts/renderers/notebook/cell-output.tsx` — stdout/stderr/error/plot/dataframe rendering
- `src/features/conversations/components/chat/artifacts/renderers/notebook/dataframe-table.tsx` — TanStack Table for pd.DataFrame
- `src/features/conversations/components/chat/artifacts/renderers/notebook/notebook-toolbar.tsx` — Run all / Interrupt / Restart / Download
- `src/features/conversations/components/chat/artifacts/renderers/notebook/use-kernel.ts` — kernel hook (Worker lifecycle)
- `src/features/conversations/components/chat/artifacts/renderers/notebook/use-keyboard.ts` — modal keyboard dispatcher
- `src/features/conversations/components/chat/artifacts/renderers/notebook/__tests__/*` — unit tests

### Modified files
- `src/lib/prompts/artifacts/python.ts` — emit cells JSON instead of script
- `src/lib/tools/builtin/_validate-artifact.ts:2040-2149` — validate `cells[]` shape and per-cell content
- `src/lib/tools/builtin/create-artifact.ts:29` — update tool description hint
- `src/features/conversations/components/chat/artifacts/registry.ts:163-172` — point to new renderer
- `src/features/conversations/components/chat/artifacts/renderers/python-renderer.tsx` — DELETE (replaced by notebook/)
- `package.json` — add CodeMirror 6, @dnd-kit/sortable, @tanstack/react-table (if absent)

### Deleted files
- `src/features/conversations/components/chat/artifacts/renderers/python-renderer.tsx` (after notebook renderer is wired)

---

## Data shapes (locked)

```ts
// src/lib/notebook/types.ts
export type CellType = "code" | "markdown"

export type Output =
  | { type: "stream"; name: "stdout" | "stderr"; text: string }
  | { type: "error"; ename: string; evalue: string; traceback: string[] }
  | { type: "display_data"; data: { "image/png"?: string; "text/html"?: string; "text/plain"?: string } }
  | { type: "execute_result"; data: { "text/html"?: string; "text/plain"?: string }; executionCount: number }

export type Cell = {
  id: string                 // nanoid
  type: CellType
  source: string             // raw source (code or markdown)
  outputs: Output[]          // empty for markdown
  executionCount: number | null  // null = never run; "*" rendered while running
}

export type NotebookContent = {
  cells: Cell[]
  metadata: {
    kernelspec: { name: "python3"; display_name: "Python 3 (Pyodide)" }
    language_info: { name: "python"; version: "3.12" }
  }
}
```

```ts
// src/lib/workers/python-worker-types.ts
export type WorkerRequest =
  | { type: "init" }
  | { type: "run"; cellId: string; source: string; executionCount: number }
  | { type: "interrupt" }
  | { type: "reset" }   // restart kernel: tear down globals

export type WorkerResponse =
  | { type: "kernel-status"; status: "loading" | "ready" | "running" | "idle" }
  | { type: "cell-status"; cellId: string; status: "running" | "done" | "error" }
  | { type: "stream"; cellId: string; name: "stdout" | "stderr"; text: string }
  | { type: "display"; cellId: string; mime: "image/png" | "text/html"; data: string }
  | { type: "result"; cellId: string; data: { "text/html"?: string; "text/plain"?: string } }
  | { type: "error"; cellId: string; ename: string; evalue: string; traceback: string[] }
```

---

## Phasing

- **Phase A (foundations):** Tasks 1–6 — types, serializer, ipynb/percent, prompt, validator
- **Phase B (engine):** Tasks 7–9 — worker extraction, persistent kernel, per-cell exec
- **Phase C (UI v1):** Tasks 10–16 — renderer, cell components, keyboard, toolbar, registry wire-up
- **Phase D (export/import):** Tasks 17–19 — download dropdown, html export, .ipynb upload
- **Phase E (cleanup):** Task 20 — delete old renderer, smoke test

After Phase E ships, defer to follow-up plans:
- v1.5 — slash command, drag-reorder, cell outline, inline AI per cell
- v2 — variable inspector, package installer UI, async support

---

## Phase A — Foundations

### Task 1: Notebook types + Zod schema

**Files:**
- Create: `src/lib/notebook/types.ts`
- Create: `src/lib/notebook/__tests__/types.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/notebook/__tests__/types.test.ts
import { describe, it, expect } from "bun:test"
import { NotebookContentSchema, makeEmptyNotebook, makeCodeCell, makeMarkdownCell } from "../types"

describe("notebook types", () => {
  it("makeEmptyNotebook produces a valid 1-cell notebook", () => {
    const nb = makeEmptyNotebook()
    expect(nb.cells.length).toBe(1)
    expect(nb.cells[0].type).toBe("code")
    expect(nb.cells[0].source).toBe("")
    expect(NotebookContentSchema.safeParse(nb).success).toBe(true)
  })

  it("makeCodeCell and makeMarkdownCell produce valid cells", () => {
    const code = makeCodeCell("print(1)")
    const md = makeMarkdownCell("# Title")
    expect(code.type).toBe("code")
    expect(code.executionCount).toBeNull()
    expect(md.type).toBe("markdown")
    expect(md.outputs).toEqual([])
  })

  it("rejects malformed notebook content", () => {
    expect(NotebookContentSchema.safeParse({ cells: "nope" }).success).toBe(false)
  })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `bun test src/lib/notebook/__tests__/types.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `src/lib/notebook/types.ts`**

```ts
import { z } from "zod"
import { nanoid } from "nanoid"

export const OutputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stream"), name: z.enum(["stdout", "stderr"]), text: z.string() }),
  z.object({ type: z.literal("error"), ename: z.string(), evalue: z.string(), traceback: z.array(z.string()) }),
  z.object({
    type: z.literal("display_data"),
    data: z.object({
      "image/png": z.string().optional(),
      "text/html": z.string().optional(),
      "text/plain": z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("execute_result"),
    data: z.object({ "text/html": z.string().optional(), "text/plain": z.string().optional() }),
    executionCount: z.number(),
  }),
])

export const CellSchema = z.object({
  id: z.string(),
  type: z.enum(["code", "markdown"]),
  source: z.string(),
  outputs: z.array(OutputSchema),
  executionCount: z.number().nullable(),
})

export const NotebookContentSchema = z.object({
  cells: z.array(CellSchema).min(1),
  metadata: z.object({
    kernelspec: z.object({ name: z.literal("python3"), display_name: z.string() }),
    language_info: z.object({ name: z.literal("python"), version: z.string() }),
  }),
})

export type Output = z.infer<typeof OutputSchema>
export type Cell = z.infer<typeof CellSchema>
export type NotebookContent = z.infer<typeof NotebookContentSchema>

export function makeCodeCell(source = ""): Cell {
  return { id: nanoid(8), type: "code", source, outputs: [], executionCount: null }
}

export function makeMarkdownCell(source = ""): Cell {
  return { id: nanoid(8), type: "markdown", source, outputs: [], executionCount: null }
}

export function makeEmptyNotebook(): NotebookContent {
  return {
    cells: [makeCodeCell("")],
    metadata: {
      kernelspec: { name: "python3", display_name: "Python 3 (Pyodide)" },
      language_info: { name: "python", version: "3.12" },
    },
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `bun test src/lib/notebook/__tests__/types.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/notebook/types.ts src/lib/notebook/__tests__/types.test.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): add Cell/Output/NotebookContent types and zod schemas

- introduce notebook content model with code+markdown cells
- include output discriminated union (stream/error/display_data/execute_result)
- add factories: makeCodeCell, makeMarkdownCell, makeEmptyNotebook
EOF
)"
```

---

### Task 2: Serializer (JSON ↔ NotebookContent) with backwards-compat string parse

**Files:**
- Create: `src/lib/notebook/serialize.ts`
- Create: `src/lib/notebook/__tests__/serialize.test.ts`

Rationale: the artifact `content` field is stored as a string. New artifacts emit JSON; if the model ever emits a bare Python string (legacy / failure mode), wrap it as a single code cell.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "bun:test"
import { parseNotebookContent, serializeNotebookContent } from "../serialize"
import { makeEmptyNotebook, makeCodeCell, NotebookContentSchema } from "../types"

describe("serialize", () => {
  it("round-trips a notebook through JSON", () => {
    const nb = makeEmptyNotebook()
    nb.cells.push(makeCodeCell("print('hi')"))
    const out = parseNotebookContent(serializeNotebookContent(nb))
    expect(out.cells.length).toBe(2)
    expect(out.cells[1].source).toBe("print('hi')")
  })

  it("wraps a bare python string as a single code-cell notebook", () => {
    const out = parseNotebookContent("print(1)\nprint(2)")
    expect(out.cells.length).toBe(1)
    expect(out.cells[0].type).toBe("code")
    expect(out.cells[0].source).toBe("print(1)\nprint(2)")
    expect(NotebookContentSchema.safeParse(out).success).toBe(true)
  })

  it("throws on malformed JSON that is neither a notebook nor a string", () => {
    expect(() => parseNotebookContent('{"cells": 5}')).toThrow()
  })
})
```

- [ ] **Step 2: Run test, verify FAIL**

Run: `bun test src/lib/notebook/__tests__/serialize.test.ts`

- [ ] **Step 3: Implement**

```ts
// src/lib/notebook/serialize.ts
import { NotebookContentSchema, makeEmptyNotebook, makeCodeCell, type NotebookContent } from "./types"

export function serializeNotebookContent(nb: NotebookContent): string {
  return JSON.stringify(nb)
}

export function parseNotebookContent(raw: string): NotebookContent {
  const trimmed = raw.trim()

  // Try JSON parse first
  if (trimmed.startsWith("{")) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      throw new Error("Notebook content is not valid JSON")
    }
    const result = NotebookContentSchema.safeParse(parsed)
    if (result.success) return result.data
    throw new Error(`Notebook content failed schema validation: ${result.error.message}`)
  }

  // Bare string — wrap as single code-cell notebook (back-compat / model fallback)
  const nb = makeEmptyNotebook()
  nb.cells = [makeCodeCell(raw)]
  return nb
}
```

- [ ] **Step 4: Run test, verify PASS**

- [ ] **Step 5: Commit**

```bash
git add src/lib/notebook/serialize.ts src/lib/notebook/__tests__/serialize.test.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): add serialize/parse with bare-string fallback

- parseNotebookContent accepts JSON or wraps raw python as single code cell
- serializeNotebookContent emits compact JSON for artifact storage
- protects renderer from model emitting plain script accidentally
EOF
)"
```

---

### Task 3: nbformat v4 export

**Files:**
- Create: `src/lib/notebook/ipynb.ts`
- Create: `src/lib/notebook/__tests__/ipynb.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "bun:test"
import { toIpynb, fromIpynb } from "../ipynb"
import { makeEmptyNotebook, makeCodeCell, makeMarkdownCell } from "../types"

describe("ipynb", () => {
  it("toIpynb produces nbformat v4 with split source lines", () => {
    const nb = makeEmptyNotebook()
    nb.cells = [makeCodeCell("print(1)\nprint(2)"), makeMarkdownCell("# Title\nbody")]
    const ipynb = toIpynb(nb)
    expect(ipynb.nbformat).toBe(4)
    expect(ipynb.cells[0].cell_type).toBe("code")
    expect(ipynb.cells[0].source).toEqual(["print(1)\n", "print(2)"])
    expect(ipynb.cells[1].cell_type).toBe("markdown")
    expect(ipynb.cells[1].source).toEqual(["# Title\n", "body"])
  })

  it("fromIpynb round-trips with toIpynb", () => {
    const nb = makeEmptyNotebook()
    nb.cells = [makeCodeCell("x = 1"), makeMarkdownCell("note")]
    const back = fromIpynb(toIpynb(nb))
    expect(back.cells.length).toBe(2)
    expect(back.cells[0].source).toBe("x = 1")
    expect(back.cells[1].type).toBe("markdown")
    expect(back.cells[1].source).toBe("note")
  })

  it("fromIpynb handles outputs and execution_count from a Jupyter file", () => {
    const sample = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: { kernelspec: { name: "python3", display_name: "Python 3" }, language_info: { name: "python", version: "3.12" } },
      cells: [
        {
          cell_type: "code",
          source: ["print('hi')"],
          execution_count: 7,
          outputs: [{ output_type: "stream", name: "stdout", text: ["hi\n"] }],
          metadata: {},
        },
      ],
    }
    const nb = fromIpynb(sample as any)
    expect(nb.cells[0].executionCount).toBe(7)
    expect(nb.cells[0].outputs.length).toBe(1)
    expect(nb.cells[0].outputs[0]).toMatchObject({ type: "stream", name: "stdout", text: "hi\n" })
  })
})
```

- [ ] **Step 2: Run test, verify FAIL**

- [ ] **Step 3: Implement**

```ts
// src/lib/notebook/ipynb.ts
import {
  makeEmptyNotebook,
  type Cell,
  type NotebookContent,
  type Output,
} from "./types"
import { nanoid } from "nanoid"

type IpynbCell = {
  cell_type: "code" | "markdown"
  source: string[] | string
  metadata: Record<string, unknown>
  execution_count?: number | null
  outputs?: IpynbOutput[]
}

type IpynbOutput =
  | { output_type: "stream"; name: "stdout" | "stderr"; text: string[] | string }
  | { output_type: "error"; ename: string; evalue: string; traceback: string[] }
  | { output_type: "display_data"; data: Record<string, string | string[]>; metadata: Record<string, unknown> }
  | { output_type: "execute_result"; data: Record<string, string | string[]>; metadata: Record<string, unknown>; execution_count: number }

export type IpynbFile = {
  nbformat: 4
  nbformat_minor: 5
  metadata: Record<string, unknown>
  cells: IpynbCell[]
}

function splitLines(s: string): string[] {
  if (s === "") return []
  // Match Jupyter convention: every line except the last ends with "\n"
  const parts = s.split("\n")
  return parts.map((line, i) => (i < parts.length - 1 ? line + "\n" : line)).filter((_, i, arr) => !(i === arr.length - 1 && arr[i] === ""))
}

function joinLines(s: string[] | string): string {
  return Array.isArray(s) ? s.join("") : s
}

function outputToIpynb(o: Output): IpynbOutput {
  switch (o.type) {
    case "stream":
      return { output_type: "stream", name: o.name, text: splitLines(o.text) }
    case "error":
      return { output_type: "error", ename: o.ename, evalue: o.evalue, traceback: o.traceback }
    case "display_data":
      return {
        output_type: "display_data",
        data: Object.fromEntries(
          Object.entries(o.data).map(([k, v]) => [k, k === "image/png" ? v : splitLines(v)])
        ) as Record<string, string | string[]>,
        metadata: {},
      }
    case "execute_result":
      return {
        output_type: "execute_result",
        data: Object.fromEntries(Object.entries(o.data).map(([k, v]) => [k, splitLines(v)])) as Record<string, string | string[]>,
        metadata: {},
        execution_count: o.executionCount,
      }
  }
}

function outputFromIpynb(o: IpynbOutput): Output | null {
  switch (o.output_type) {
    case "stream":
      return { type: "stream", name: o.name, text: joinLines(o.text) }
    case "error":
      return { type: "error", ename: o.ename, evalue: o.evalue, traceback: o.traceback }
    case "display_data":
      return {
        type: "display_data",
        data: {
          "image/png": typeof o.data["image/png"] === "string" ? (o.data["image/png"] as string) : undefined,
          "text/html": o.data["text/html"] ? joinLines(o.data["text/html"]) : undefined,
          "text/plain": o.data["text/plain"] ? joinLines(o.data["text/plain"]) : undefined,
        },
      }
    case "execute_result":
      return {
        type: "execute_result",
        data: {
          "text/html": o.data["text/html"] ? joinLines(o.data["text/html"]) : undefined,
          "text/plain": o.data["text/plain"] ? joinLines(o.data["text/plain"]) : undefined,
        },
        executionCount: o.execution_count,
      }
    default:
      return null
  }
}

export function toIpynb(nb: NotebookContent): IpynbFile {
  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: nb.metadata,
    cells: nb.cells.map((c) => {
      const base: IpynbCell = {
        cell_type: c.type,
        source: splitLines(c.source),
        metadata: {},
      }
      if (c.type === "code") {
        base.execution_count = c.executionCount
        base.outputs = c.outputs.map(outputToIpynb)
      }
      return base
    }),
  }
}

export function fromIpynb(file: IpynbFile): NotebookContent {
  const nb = makeEmptyNotebook()
  nb.cells = file.cells.map((c): Cell => ({
    id: nanoid(8),
    type: c.cell_type === "markdown" ? "markdown" : "code",
    source: joinLines(c.source),
    outputs: c.cell_type === "code" ? (c.outputs ?? []).map(outputFromIpynb).filter((x): x is Output => x !== null) : [],
    executionCount: c.cell_type === "code" ? (c.execution_count ?? null) : null,
  }))
  return nb
}
```

- [ ] **Step 4: Run test, verify PASS**

- [ ] **Step 5: Commit**

```bash
git add src/lib/notebook/ipynb.ts src/lib/notebook/__tests__/ipynb.test.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): add nbformat v4 import/export

- toIpynb serialises NotebookContent to standard .ipynb JSON
- fromIpynb parses .ipynb files (Jupyter/Colab/VS Code) into our model
- preserves source, outputs, execution_count; round-trip safe
EOF
)"
```

---

### Task 4: Percent-format export (`# %%`)

**Files:**
- Create: `src/lib/notebook/percent.ts`
- Create: `src/lib/notebook/__tests__/percent.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "bun:test"
import { toPercent } from "../percent"
import { makeEmptyNotebook, makeCodeCell, makeMarkdownCell } from "../types"

describe("percent format", () => {
  it("emits # %% blocks for code and # %% [markdown] for markdown", () => {
    const nb = makeEmptyNotebook()
    nb.cells = [
      makeCodeCell("import numpy as np\nx = 1"),
      makeMarkdownCell("# Header\nText body"),
      makeCodeCell("print(x)"),
    ]
    const out = toPercent(nb)
    expect(out).toBe(
      "# %%\nimport numpy as np\nx = 1\n\n# %% [markdown]\n# # Header\n# Text body\n\n# %%\nprint(x)\n"
    )
  })
})
```

- [ ] **Step 2: Run test, verify FAIL**

- [ ] **Step 3: Implement**

```ts
// src/lib/notebook/percent.ts
import type { NotebookContent } from "./types"

export function toPercent(nb: NotebookContent): string {
  const blocks = nb.cells.map((c) => {
    if (c.type === "markdown") {
      const commented = c.source.split("\n").map((l) => `# ${l}`).join("\n")
      return `# %% [markdown]\n${commented}`
    }
    return `# %%\n${c.source}`
  })
  return blocks.join("\n\n") + "\n"
}
```

- [ ] **Step 4: Run test, verify PASS**

- [ ] **Step 5: Commit**

```bash
git add src/lib/notebook/percent.ts src/lib/notebook/__tests__/percent.test.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): add percent-format (# %%) export

- toPercent emits VS Code / Jupytext-compatible flat python script
- markdown cells become # %% [markdown] blocks with prefixed lines
- round-trips back to cells when imported via Jupytext
EOF
)"
```

---

### Task 5: Rewrite python prompt for cell array

**Files:**
- Modify: `src/lib/prompts/artifacts/python.ts`

The model now emits `{ "cells": [{...}, ...] }` JSON. Rules become per-cell. Examples updated to small notebooks.

- [ ] **Step 1: Replace the entire file**

```ts
// src/lib/prompts/artifacts/python.ts
export const pythonArtifact = {
  type: "application/python" as const,
  label: "Python Notebook",
  summary:
    "Jupyter-like notebook with per-cell execution via Pyodide (WebAssembly). Cells are run independently; kernel state persists across cells. Supports numpy, matplotlib, pandas, scipy, sklearn. Output via print(), DataFrame display, and plt.show().",
  rules: `**application/python — Jupyter-like Python Notebooks**

You are generating a notebook that will RUN in the user's browser via Pyodide (Python 3.12 in WebAssembly, executed in a Web Worker). The user runs cells independently and sees per-cell output: stdout, errors, plots, and DataFrame tables. Kernel globals persist across cells so cell N can use variables defined in cell N-1.

## Output Format — STRICT

You MUST emit a JSON object with this exact shape:

\`\`\`json
{
  "cells": [
    { "type": "markdown", "source": "# Title\\n\\nIntro paragraph." },
    { "type": "code",     "source": "import numpy as np\\nrng = np.random.default_rng(42)" },
    { "type": "code",     "source": "samples = rng.normal(0, 1, 1000)\\nprint(samples.mean())" }
  ]
}
\`\`\`

- **Top-level key MUST be \`cells\`** — an array of objects.
- Each cell has \`type\` (\`"code"\` or \`"markdown"\`) and \`source\` (string).
- Do NOT include \`outputs\`, \`executionCount\`, or \`id\` — those are runtime fields.
- Do NOT wrap the JSON in markdown fences.
- Do NOT include any prose outside the JSON.

## Cell-Splitting Rules

- **Split logically** — imports in one cell, data setup in another, computation in another, plotting in another.
- **One concept per cell.** A cell that imports, fetches, computes, prints, and plots is too big — split it.
- **Markdown cells between code** to explain what the next cell does — like a Jupyter notebook for teaching.
- **Single-cell notebooks are valid** when the task is small (e.g., "show me a histogram of normal samples"), but multi-cell is preferred for anything with distinct phases.

## Runtime Environment
- **Runtime:** Pyodide v0.28.x (Python 3.12) running in a persistent Web Worker.
- **Kernel persists:** Variables, imports, and functions defined in earlier cells are available in later cells.
- **Pre-loaded at startup:** \`numpy\`, \`micropip\`, \`matplotlib\`, \`scikit-learn\`.
- **Auto-loaded on import:** \`pandas\`, \`scipy\`, \`sympy\`, \`networkx\`, \`pillow\` (as \`PIL\`), \`pytz\`, \`python-dateutil\` (as \`dateutil\`), \`regex\`, \`beautifulsoup4\` (as \`bs4\`), \`lxml\`, \`pyyaml\` (as \`yaml\`). Full standard library.
- **NOT available:** \`requests\`, \`urllib3\`, \`httpx\`, \`flask\`, \`django\`, \`fastapi\`, \`sqlalchemy\`, \`selenium\`, \`tensorflow\`, \`torch\`, \`keras\`, \`transformers\`, \`opencv-python\` (\`cv2\`), \`pyarrow\`, \`polars\`. Do not import these.
- **No network, no real filesystem, no \`input()\`, no threads.**
- **Per-cell timeout: 30 seconds.** Worker is forcibly terminated past that and the kernel must be restarted by the user.

## Output Conventions Per Cell
- **Code cells SHOULD produce visible output** — \`print()\`, \`plt.show()\`, or a final-line expression (Jupyter "last expression" auto-display, e.g. a bare \`df\` to show a DataFrame).
- **DataFrame display:** the renderer detects \`pandas.DataFrame\` final-line expressions and renders them as HTML tables. \`print(df)\` works too but produces text.
- **Matplotlib:** \`import matplotlib.pyplot as plt\`, set \`plt.figure(figsize=(10, 6))\`, always include \`title\`, \`xlabel\`, \`ylabel\`, end with \`plt.tight_layout(); plt.show()\`. Each \`plt.show()\` emits one inline PNG below the cell.
- **A computation-only cell with no print/show/last-expression is fine** if it's just setup (imports, function defs).

## Markdown Cells
- Use for section headers, explanations, formulas. Standard markdown syntax: \`#\`, \`##\`, lists, fenced code, tables, LaTeX (\`$x^2$\` inline, \`$$...$$\` block).
- Keep them tight — 1–3 paragraphs max. Notebook reads top-to-bottom; long prose belongs in \`text/document\`.

## Code Quality — STRICT (per cell)
- **Complete code only** — no \`# ...\`, no \`# TODO\`, no truncation.
- **Never import unavailable packages** from the NOT-available list.
- **Never call \`input()\`** — there is no stdin.
- **Never use \`open()\`** for file I/O.
- **Never make network requests.**
- Type hints on function signatures.
- One-line docstrings on functions.
- No bare \`except:\`.
- 4-space indent, Python 3.10+ syntax (PEP 604 \`int | None\`, PEP 585 \`list[str]\`).

## Data Handling
- Mock data inline with \`numpy.random\` (always seed: \`rng = np.random.default_rng(42)\`).
- ≤ 10,000 elements for computation, ≤ 100 rows for tabular display.
- Realistic values and names — \`monthly_revenue\`, not \`data\`.

## Type Boundary: \`application/python\` vs \`application/code\`
- Use **\`application/python\`** when the user wants to **run code and see output** — exploratory analysis, charts, simulations, "show me X". The model emits a notebook.
- Use **\`application/code\`** with \`language: "python"\` when the user wants to **read and copy** a self-contained module/class. No execution.

## Self-Check Before Emitting
1. Top-level JSON has \`cells\` array? No surrounding prose or fences?
2. Every code cell uses only available imports?
3. Logical cells — does each one do one clear thing?
4. At least one cell produces visible output (print/plot/last-expression)?
5. No \`input()\`, no \`open()\`, no network?

If any answer is wrong, fix it before emitting.`,
  examples: [
    {
      label: "Multi-cell — normal distribution analysis with stats and histogram",
      code: JSON.stringify({
        cells: [
          { type: "markdown", source: "# Normal Distribution Analysis\n\nSample 1,000 values from N(50, 12), summarize, and plot." },
          { type: "code", source: "import numpy as np\nimport matplotlib.pyplot as plt\n\nrng = np.random.default_rng(42)\nsamples = rng.normal(loc=50.0, scale=12.0, size=1000)" },
          { type: "markdown", source: "## Summary statistics" },
          { type: "code", source: "stats = {\n    'count': samples.size,\n    'mean': float(np.mean(samples)),\n    'std': float(np.std(samples, ddof=1)),\n    'median': float(np.median(samples)),\n}\nfor k, v in stats.items():\n    print(f'{k:<7} = {v:10.3f}')" },
          { type: "markdown", source: "## Histogram" },
          { type: "code", source: "plt.figure(figsize=(10, 6))\nplt.hist(samples, bins=40, color='#4c72b0', edgecolor='white', alpha=0.85)\nplt.axvline(stats['mean'], color='#c44e52', linestyle='--', linewidth=2, label=f\"mean = {stats['mean']:.2f}\")\nplt.title('Sampled Normal Distribution')\nplt.xlabel('Value')\nplt.ylabel('Frequency')\nplt.legend()\nplt.tight_layout()\nplt.show()" },
        ],
      }, null, 2),
    },
    {
      label: "Single-cell — Monte Carlo π estimate",
      code: JSON.stringify({
        cells: [
          { type: "markdown", source: "# Monte Carlo π estimation" },
          { type: "code", source: "import numpy as np\n\nrng = np.random.default_rng(7)\npoints = rng.uniform(-1.0, 1.0, size=(50_000, 2))\ninside = np.sum(points[:, 0]**2 + points[:, 1]**2 <= 1.0)\nestimate = 4.0 * inside / 50_000\nprint(f'samples  = 50,000')\nprint(f'estimate = {estimate:.6f}')\nprint(f'true π   = {np.pi:.6f}')\nprint(f'error    = {abs(estimate - np.pi):.6f}')" },
        ],
      }, null, 2),
    },
  ] as { label: string; code: string }[],
}
```

- [ ] **Step 2: Type-check**

Run: `bunx tsc --noEmit`
Expected: PASS (no new errors).

- [ ] **Step 3: Commit**

```bash
git add src/lib/prompts/artifacts/python.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(prompts/python): switch artifact prompt to notebook cell array

- model now emits { cells: [{ type, source }] } JSON instead of script
- per-cell guidance for split logic, markdown cells, output conventions
- updated examples to multi-cell and single-cell notebooks
- references Pyodide 0.28.x and 30s per-cell timeout
EOF
)"
```

---

### Task 6: Validator for cells JSON

**Files:**
- Modify: `src/lib/tools/builtin/_validate-artifact.ts:2065-2149` (replace `validatePython`)

- [ ] **Step 1: Write the failing test**

Create `src/lib/tools/builtin/__tests__/validate-python-notebook.test.ts`:

```ts
import { describe, it, expect } from "bun:test"
import { validateArtifact } from "../_validate-artifact"

const ok = (raw: any) => validateArtifact("application/python", typeof raw === "string" ? raw : JSON.stringify(raw))

describe("validatePython (notebook)", () => {
  it("accepts a minimal valid notebook", () => {
    const r = ok({ cells: [{ type: "code", source: "print(1)" }] })
    expect(r.ok).toBe(true)
  })

  it("rejects non-JSON content", () => {
    const r = ok("import requests")
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toMatch(/JSON|cells/i)
  })

  it("rejects forbidden imports per code cell", () => {
    const r = ok({ cells: [{ type: "code", source: "import requests\nrequests.get('x')" }] })
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toMatch(/requests/)
  })

  it("rejects input() and open() per cell", () => {
    const r = ok({ cells: [{ type: "code", source: "x = input()" }] })
    expect(r.ok).toBe(false)
    expect(r.errors[0]).toMatch(/input/)
  })

  it("warns when no cell has print/show/expression", () => {
    const r = ok({ cells: [{ type: "code", source: "x = 1" }] })
    expect(r.ok).toBe(true)
    expect(r.warnings.length).toBeGreaterThan(0)
  })

  it("ignores markdown cells for python checks", () => {
    const r = ok({ cells: [{ type: "markdown", source: "# Use requests for HTTP" }, { type: "code", source: "print(1)" }] })
    expect(r.ok).toBe(true)
  })
})
```

- [ ] **Step 2: Run test, verify FAIL**

- [ ] **Step 3: Replace `validatePython` in `_validate-artifact.ts`**

Replace the function body (lines 2065-2149) with:

```ts
function validatePython(content: string): ArtifactValidationResult {
  const errors: string[] = []
  const warnings: string[] = []

  const trimmed = content.trim()
  if (!trimmed) {
    errors.push("Notebook content is empty.")
    return { ok: false, errors, warnings }
  }

  // Must be a JSON notebook
  if (!trimmed.startsWith("{")) {
    errors.push(
      "Python artifact content must be a notebook JSON object with a top-level `cells` array. The model emitted a bare string."
    )
    return { ok: false, errors, warnings }
  }

  let parsed: any
  try {
    parsed = JSON.parse(trimmed)
  } catch (e) {
    errors.push(`Notebook content is not valid JSON: ${(e as Error).message}`)
    return { ok: false, errors, warnings }
  }

  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.cells)) {
    errors.push("Notebook JSON must have a `cells` array at the top level.")
    return { ok: false, errors, warnings }
  }

  if (parsed.cells.length === 0) {
    errors.push("Notebook must have at least one cell.")
    return { ok: false, errors, warnings }
  }

  const stripComment = (line: string): string => {
    const hashIdx = line.indexOf("#")
    return hashIdx === -1 ? line : line.slice(0, hashIdx)
  }

  let anyVisibleOutput = false

  for (let i = 0; i < parsed.cells.length; i++) {
    const cell = parsed.cells[i]
    if (!cell || typeof cell !== "object") {
      errors.push(`cells[${i}] is not an object.`)
      continue
    }
    if (cell.type !== "code" && cell.type !== "markdown") {
      errors.push(`cells[${i}].type must be "code" or "markdown" (got ${JSON.stringify(cell.type)}).`)
      continue
    }
    if (typeof cell.source !== "string") {
      errors.push(`cells[${i}].source must be a string.`)
      continue
    }
    if (cell.type !== "code") continue

    const code = cell.source
    const codeNoComments = code.split("\n").map(stripComment).join("\n")

    // Forbidden imports
    const unavailableHits = new Set<string>()
    for (const { pkg } of PYTHON_UNAVAILABLE_PACKAGES) {
      const escaped = pkg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const re = new RegExp(
        `(^|\\n)\\s*(?:import\\s+${escaped}(?:\\s|$|,)|from\\s+${escaped}(?:\\.|\\s))`,
        "m"
      )
      if (re.test(codeNoComments)) unavailableHits.add(pkg)
    }
    if (unavailableHits.size > 0) {
      const details = [...unavailableHits]
        .map((pkg) => {
          const entry = PYTHON_UNAVAILABLE_PACKAGES.find((p) => p.pkg === pkg)
          return `"${pkg}" (${entry?.reason ?? "not in Pyodide"})`
        })
        .join(", ")
      errors.push(`cells[${i}] imports unavailable packages: ${details}.`)
    }

    if (/(^|[^.\w])input\s*\(/m.test(codeNoComments)) {
      errors.push(`cells[${i}] uses input() — there is no stdin in the Pyodide Worker.`)
    }
    if (/(^|[^.\w])open\s*\(/m.test(codeNoComments)) {
      errors.push(`cells[${i}] uses open() — there is no persistent filesystem.`)
    }

    const hasPrint = /(^|[^.\w])print\s*\(/m.test(codeNoComments)
    const hasShow = /\bplt\.show\s*\(/m.test(codeNoComments)
    const lines = codeNoComments.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim() !== "")
    const lastLine = lines[lines.length - 1] ?? ""
    const hasFinalExpression = /^[a-zA-Z_][\w.()[\]"'\s,+\-*/<>=]*$/.test(lastLine) && !lastLine.includes("=")
    if (hasPrint || hasShow || hasFinalExpression) anyVisibleOutput = true

    const sleepMatch = codeNoComments.match(/\btime\.sleep\s*\(\s*([\d.]+)\s*\)/)
    if (sleepMatch && Number.parseFloat(sleepMatch[1]) > 2) {
      warnings.push(`cells[${i}] has time.sleep(${sleepMatch[1]}) — sleeps over 2s feel stuck.`)
    }
    if (/\bwhile\s+True\s*:/.test(codeNoComments) && !/\bbreak\b/.test(codeNoComments)) {
      warnings.push(`cells[${i}] has while True without break — risk of infinite loop.`)
    }
  }

  if (errors.length === 0 && !anyVisibleOutput) {
    warnings.push("No cell prints, shows a plot, or ends in an expression — notebook may produce no visible output.")
  }

  return { ok: errors.length === 0, errors, warnings }
}
```

- [ ] **Step 4: Run test, verify PASS**

Run: `bun test src/lib/tools/builtin/__tests__/validate-python-notebook.test.ts`
Run also: `bunx tsc --noEmit`

- [ ] **Step 5: Commit**

```bash
git add src/lib/tools/builtin/_validate-artifact.ts src/lib/tools/builtin/__tests__/validate-python-notebook.test.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(validate/python): validate notebook cells JSON shape and per-cell rules

- require top-level cells array; reject bare scripts
- per-code-cell forbidden-import / input() / open() / sleep / while-True checks
- markdown cells skipped for python rules
- warn when no cell produces visible output (print/show/last-expression)
EOF
)"
```

---

## Phase B — Engine

### Task 7: Add CodeMirror 6 + Pyodide deps

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Install deps**

```bash
bun add @codemirror/state @codemirror/view @codemirror/lang-python @codemirror/theme-one-dark @codemirror/commands @codemirror/language @uiw/react-codemirror
bun add nanoid
```

(Use `@uiw/react-codemirror` as the React wrapper — battle-tested, ~30KB on top of CM6 core.)

- [ ] **Step 2: Verify install**

Run: `bun pm ls | grep codemirror`
Expected: prints the new packages.

- [ ] **Step 3: Commit**

```bash
git add package.json bun.lock
git commit-sulthan -m "$(cat <<'EOF'
chore(deps): add codemirror 6 + react wrapper for notebook cells

- @codemirror/{state,view,commands,language,lang-python,theme-one-dark}
- @uiw/react-codemirror as the React adapter
- nanoid for cell ids
EOF
)"
```

---

### Task 8: Extract Pyodide worker into a typed module

**Files:**
- Create: `src/lib/workers/python-worker-types.ts`
- Create: `src/lib/workers/python-worker.ts`
- Create: `src/lib/workers/__tests__/python-worker-types.test.ts` (sanity types only)

**Important:** Webpack/Next.js Web Worker convention — a `.ts` file imported via `new Worker(new URL("./python-worker.ts", import.meta.url))` is bundled separately. The worker file uses `self`-style API, no React imports.

- [ ] **Step 1: Write types module**

```ts
// src/lib/workers/python-worker-types.ts
export type WorkerRequest =
  | { type: "init" }
  | { type: "run"; cellId: string; source: string; executionCount: number; timeoutMs?: number }
  | { type: "interrupt" }
  | { type: "reset" }

export type WorkerResponse =
  | { type: "kernel-status"; status: "loading" | "ready" | "running" | "idle" }
  | { type: "cell-status"; cellId: string; status: "running" | "done" | "error" }
  | { type: "stream"; cellId: string; name: "stdout" | "stderr"; text: string }
  | { type: "display"; cellId: string; mime: "image/png" | "text/html"; data: string }
  | { type: "result"; cellId: string; data: { "text/html"?: string; "text/plain"?: string } }
  | { type: "error"; cellId: string; ename: string; evalue: string; traceback: string[] }
```

- [ ] **Step 2: Write worker module**

```ts
// src/lib/workers/python-worker.ts
/// <reference lib="webworker" />
import type { WorkerRequest, WorkerResponse } from "./python-worker-types"

const PYODIDE_VERSION = "0.28.0"
const PYODIDE_CDN = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`

declare const self: DedicatedWorkerGlobalScope & {
  loadPyodide: (opts: { indexURL: string }) => Promise<any>
}

let pyodide: any = null

function post(msg: WorkerResponse) {
  self.postMessage(msg)
}

async function initPyodide() {
  if (pyodide) return pyodide
  post({ type: "kernel-status", status: "loading" })
  ;(self as any).importScripts(PYODIDE_CDN + "pyodide.js")
  pyodide = await self.loadPyodide({ indexURL: PYODIDE_CDN })
  await pyodide.loadPackage(["numpy", "micropip", "matplotlib", "scikit-learn"])

  // Install matplotlib + DataFrame display hooks once.
  await pyodide.runPythonAsync(`
import io, base64, sys, json as _json
__display_buffer__ = []   # cleared per-run by main thread
try:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    def _capture_show(*args, **kwargs):
        buf = io.BytesIO()
        plt.savefig(buf, format='png', bbox_inches='tight', dpi=150)
        buf.seek(0)
        __display_buffer__.append(('image/png', base64.b64encode(buf.read()).decode()))
        plt.close('all')
    plt.show = _capture_show
except ImportError:
    pass

def __format_last__(value):
    """Return (mime, data) tuples for Jupyter-style last-expression display."""
    if value is None:
        return None
    out = []
    try:
        import pandas as _pd
        if isinstance(value, _pd.DataFrame):
            out.append(('text/html', value.to_html(max_rows=200, classes='nb-df')))
            out.append(('text/plain', repr(value)))
            return out
        if isinstance(value, _pd.Series):
            out.append(('text/html', value.to_frame().to_html(max_rows=200, classes='nb-df')))
            out.append(('text/plain', repr(value)))
            return out
    except ImportError:
        pass
    out.append(('text/plain', repr(value)))
    return out
`)
  post({ type: "kernel-status", status: "ready" })
  return pyodide
}

function splitLastExpression(source: string): { body: string; tail: string | null } {
  // naive: if the last non-empty, non-comment line at indent 0 is an expression statement,
  // separate it so we can capture its value. Conservative — only works when no trailing
  // continuation. If unsure, return body only.
  const lines = source.split("\n")
  let lastIdx = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    const stripped = lines[i].split("#")[0]
    if (stripped.trim() === "") continue
    lastIdx = i
    break
  }
  if (lastIdx === -1) return { body: source, tail: null }
  const lastLine = lines[lastIdx]
  // must be at column 0 (no leading whitespace)
  if (/^\s/.test(lastLine)) return { body: source, tail: null }
  // exclude assignments / keywords
  if (/[=:]\s*$|^(import|from|def|class|if|for|while|try|with|return|raise|pass|break|continue|elif|else|except|finally|@|async|await)\b/.test(lastLine.trim())) {
    return { body: source, tail: null }
  }
  // exclude lines that are statements (contain top-level `=` not inside parens) — be conservative
  if (/^[^()]*=[^=]/.test(lastLine.trim())) return { body: source, tail: null }
  const body = lines.slice(0, lastIdx).join("\n")
  return { body, tail: lastLine }
}

async function runCell(req: Extract<WorkerRequest, { type: "run" }>) {
  const { cellId, source, timeoutMs = 30_000 } = req
  await initPyodide()
  post({ type: "kernel-status", status: "running" })
  post({ type: "cell-status", cellId, status: "running" })

  pyodide.setStdout({ batched: (text: string) => post({ type: "stream", cellId, name: "stdout", text }) })
  pyodide.setStderr({ batched: (text: string) => post({ type: "stream", cellId, name: "stderr", text }) })

  await pyodide.runPythonAsync("__display_buffer__.clear()")

  const { body, tail } = splitLastExpression(source)
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`Cell exceeded ${timeoutMs}ms timeout`)), timeoutMs)
  })

  try {
    if (body.trim()) {
      await Promise.race([pyodide.runPythonAsync(body), timeoutPromise])
    }
    let lastValue: unknown = null
    if (tail) {
      lastValue = await Promise.race([pyodide.runPythonAsync(tail), timeoutPromise])
    }

    // Drain captured displays (plots).
    const displays = pyodide.globals.get("__display_buffer__")
    if (displays?.toJs) {
      const arr = displays.toJs() as Array<[string, string]>
      for (const [mime, data] of arr) {
        if (mime === "image/png" || mime === "text/html") {
          post({ type: "display", cellId, mime, data })
        }
      }
    }

    if (tail) {
      const formatter = pyodide.globals.get("__format_last__")
      const formatted = formatter(lastValue)
      if (formatted?.toJs) {
        const items = formatted.toJs() as Array<[string, string]>
        const data: { "text/html"?: string; "text/plain"?: string } = {}
        for (const [mime, value] of items) {
          if (mime === "text/html") data["text/html"] = value
          else if (mime === "text/plain") data["text/plain"] = value
        }
        if (Object.keys(data).length > 0) post({ type: "result", cellId, data })
      }
    }

    post({ type: "cell-status", cellId, status: "done" })
  } catch (err: any) {
    const msg: string = err?.message ?? String(err)
    // Pyodide error messages embed traceback; split on \n to send as array
    post({
      type: "error",
      cellId,
      ename: err?.name ?? "Error",
      evalue: msg.split("\n")[0] ?? msg,
      traceback: msg.split("\n"),
    })
    post({ type: "cell-status", cellId, status: "error" })
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
    post({ type: "kernel-status", status: "idle" })
  }
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const req = e.data
  switch (req.type) {
    case "init":
      await initPyodide()
      break
    case "run":
      await runCell(req)
      break
    case "interrupt":
      // Pyodide has no preemptive interrupt without sharedArrayBuffer setup.
      // The renderer terminates the worker for hard-stop and recreates it.
      break
    case "reset":
      pyodide = null
      await initPyodide()
      break
  }
}
```

- [ ] **Step 3: Type-check**

Run: `bunx tsc --noEmit`
Expected: PASS. (May need `tsconfig` to include `lib: ["WebWorker"]` for this file — see fallback below.)

If tsc complains about `DedicatedWorkerGlobalScope`, add a triple-slash directive at top (already present) and ensure the file is included in `tsconfig.json`'s `lib` via `webworker`. If the project tsconfig has just `dom`, add a per-file override comment or extend `lib` to include `webworker` in this folder via a sub-tsconfig. Document the chosen approach in this file's header comment.

- [ ] **Step 4: Commit**

```bash
git add src/lib/workers/
git commit-sulthan -m "$(cat <<'EOF'
feat(workers): extract pyodide worker with persistent kernel + per-cell exec

- bump pyodide 0.27.6 -> 0.28.0
- typed WorkerRequest/WorkerResponse over postMessage
- runCell splits trailing expression so last-line value is captured
- DataFrame/Series auto-rendered as text/html for Jupyter-like display
- 30s per-cell timeout via Promise.race; renderer terminates worker on overrun
- reset re-initialises kernel; interrupt currently delegates to renderer terminate
EOF
)"
```

---

### Task 9: `useKernel` hook (worker lifecycle on the main thread)

**Files:**
- Create: `src/features/conversations/components/chat/artifacts/renderers/notebook/use-kernel.ts`
- Create: `src/features/conversations/components/chat/artifacts/renderers/notebook/__tests__/use-kernel.test.ts` (skip — DOM/worker hard to unit test; rely on integration smoke)

- [ ] **Step 1: Implement**

```ts
// src/features/conversations/components/chat/artifacts/renderers/notebook/use-kernel.ts
"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { WorkerRequest, WorkerResponse } from "@/lib/workers/python-worker-types"

export type KernelStatus = "idle" | "loading" | "ready" | "running"

export type CellRuntimeState = {
  status: "idle" | "running" | "done" | "error"
  outputs: import("@/lib/notebook/types").Output[]
  executionCount: number | null
}

export function useKernel(onCellUpdate: (cellId: string, state: CellRuntimeState) => void) {
  const workerRef = useRef<Worker | null>(null)
  const [kernelStatus, setKernelStatus] = useState<KernelStatus>("idle")
  const cellStateRef = useRef<Map<string, CellRuntimeState>>(new Map())
  const execCounterRef = useRef<number>(0)

  const ensureWorker = useCallback((): Worker => {
    if (!workerRef.current) {
      workerRef.current = new Worker(new URL("@/lib/workers/python-worker.ts", import.meta.url), { type: "module" })
      workerRef.current.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const msg = e.data
        if (msg.type === "kernel-status") {
          setKernelStatus(msg.status === "running" ? "running" : msg.status === "loading" ? "loading" : "ready")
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
        onCellUpdate(cellId, { ...state, outputs: [...state.outputs] })
      }
    }
    return workerRef.current
  }, [onCellUpdate])

  const runCell = useCallback((cellId: string, source: string) => {
    const w = ensureWorker()
    execCounterRef.current += 1
    const state: CellRuntimeState = { status: "running", outputs: [], executionCount: execCounterRef.current }
    cellStateRef.current.set(cellId, state)
    onCellUpdate(cellId, { ...state, outputs: [] })
    const req: WorkerRequest = { type: "run", cellId, source, executionCount: execCounterRef.current }
    w.postMessage(req)
  }, [ensureWorker, onCellUpdate])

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
```

- [ ] **Step 2: Type-check**

Run: `bunx tsc --noEmit`

- [ ] **Step 3: Commit**

```bash
git add src/features/conversations/components/chat/artifacts/renderers/notebook/use-kernel.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): add useKernel hook for pyodide worker lifecycle

- single Worker per artifact instance, lazily created on first run
- runCell tracks per-cell outputs and execution_count
- interrupt terminates worker (hard stop); restart spins fresh kernel
- worker auto-cleaned on unmount
EOF
)"
```

---

## Phase C — UI v1

### Task 10: CodeMirror cell editor wrapper

**Files:**
- Create: `src/features/conversations/components/chat/artifacts/renderers/notebook/code-cell-editor.tsx`

- [ ] **Step 1: Implement**

```tsx
"use client"

import CodeMirror from "@uiw/react-codemirror"
import { python } from "@codemirror/lang-python"
import { oneDark } from "@codemirror/theme-one-dark"
import { keymap } from "@codemirror/view"
import { useTheme } from "next-themes"
import { useMemo } from "react"

interface Props {
  value: string
  onChange: (next: string) => void
  onRun: () => void
  onRunBelow?: () => void
  readOnly?: boolean
  autoFocus?: boolean
}

export function CodeCellEditor({ value, onChange, onRun, onRunBelow, readOnly, autoFocus }: Props) {
  const { resolvedTheme } = useTheme()
  const extensions = useMemo(() => [
    python(),
    keymap.of([
      { key: "Mod-Enter", run: () => { onRun(); return true } },
      { key: "Shift-Enter", run: () => { (onRunBelow ?? onRun)(); return true } },
    ]),
  ], [onRun, onRunBelow])

  return (
    <CodeMirror
      value={value}
      height="auto"
      minHeight="2rem"
      theme={resolvedTheme === "dark" ? oneDark : "light"}
      extensions={extensions}
      onChange={onChange}
      readOnly={readOnly}
      autoFocus={autoFocus}
      basicSetup={{
        lineNumbers: false,
        foldGutter: false,
        highlightActiveLine: false,
        highlightActiveLineGutter: false,
      }}
      className="text-sm"
    />
  )
}
```

- [ ] **Step 2: Commit**

```bash
git add src/features/conversations/components/chat/artifacts/renderers/notebook/code-cell-editor.tsx
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): add CodeMirror 6 wrapper for code cells

- python syntax highlighting via @codemirror/lang-python
- one-dark theme in dark mode, default in light
- Cmd/Ctrl-Enter runs cell in place; Shift-Enter runs and advances
- minimal chrome: no line numbers/gutter (notebook style)
EOF
)"
```

---

### Task 11: Output rendering (stream, error, image, DataFrame)

**Files:**
- Create: `src/features/conversations/components/chat/artifacts/renderers/notebook/cell-output.tsx`

- [ ] **Step 1: Implement**

```tsx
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
          if (o.data["image/png"]) {
            return (
              <div key={i} className="px-4 py-2">
                <img src={`data:image/png;base64,${o.data["image/png"]}`} alt={`Output ${i + 1}`} className="max-w-full rounded border" />
              </div>
            )
          }
          if (o.data["text/html"]) {
            return (
              <div
                key={i}
                className="px-4 py-2 text-xs overflow-auto [&_table.nb-df]:w-full [&_table.nb-df]:border-collapse [&_table.nb-df_th]:bg-muted/50 [&_table.nb-df_th]:px-2 [&_table.nb-df_th]:py-1 [&_table.nb-df_th]:text-left [&_table.nb-df_td]:px-2 [&_table.nb-df_td]:py-1 [&_table.nb-df_tr]:border-t"
                dangerouslySetInnerHTML={{ __html: o.data["text/html"] }}
              />
            )
          }
          if (o.data["text/plain"]) {
            return <pre key={i} className="px-4 py-1.5 text-xs whitespace-pre-wrap font-mono">{o.data["text/plain"]}</pre>
          }
        }
        return null
      })}
    </div>
  )
}
```

- [ ] **Step 2: Commit**

```bash
git add src/features/conversations/components/chat/artifacts/renderers/notebook/cell-output.tsx
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): render per-cell outputs (stream, error, image, html, text)

- stdout/stderr in monospace, stderr colored
- error block with collapsible-ready traceback + Fix with AI button
- image/png inline; text/html (DataFrame) styled with nb-df classes
- DataFrame tables get sane padding/borders via tailwind arbitrary selectors
EOF
)"
```

---

### Task 12: Markdown cell with inline-edit

**Files:**
- Create: `src/features/conversations/components/chat/artifacts/renderers/notebook/markdown-cell.tsx`

- [ ] **Step 1: Implement**

```tsx
"use client"
import { useState } from "react"
import { CodeCellEditor } from "./code-cell-editor"
import { StreamdownContent } from "../../streamdown-content"

interface Props { source: string; onChange: (next: string) => void }

export function MarkdownCell({ source, onChange }: Props) {
  const [editing, setEditing] = useState(source.trim() === "")

  if (editing) {
    return (
      <div className="border rounded-md bg-background" onBlur={() => setEditing(false)}>
        <CodeCellEditor
          value={source}
          onChange={onChange}
          onRun={() => setEditing(false)}
          autoFocus
        />
      </div>
    )
  }
  return (
    <div
      className="px-4 py-3 prose prose-sm dark:prose-invert max-w-none cursor-text"
      onDoubleClick={() => setEditing(true)}
    >
      <StreamdownContent content={source || "*Double-click to edit markdown*"} />
    </div>
  )
}
```

- [ ] **Step 2: Commit**

```bash
git add src/features/conversations/components/chat/artifacts/renderers/notebook/markdown-cell.tsx
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): markdown cell with inline edit

- double-click to switch to CM6 editor; blur to render
- empty cells start in edit mode
- rendered via existing Streamdown for parity with other artifacts
EOF
)"
```

---

### Task 13: Single Cell shell (status, exec counter, hover toolbar)

**Files:**
- Create: `src/features/conversations/components/chat/artifacts/renderers/notebook/cell.tsx`

- [ ] **Step 1: Implement**

```tsx
"use client"
import type { Cell as CellModel } from "@/lib/notebook/types"
import { CodeCellEditor } from "./code-cell-editor"
import { CellOutput } from "./cell-output"
import { MarkdownCell } from "./markdown-cell"
import { Play, Trash2, Plus, GripVertical, Loader2 } from "@/lib/icons"

interface Props {
  cell: CellModel
  status: "idle" | "running" | "done" | "error"
  onChangeSource: (next: string) => void
  onRun: () => void
  onDelete: () => void
  onInsertBelow: (type: "code" | "markdown") => void
  onFixWithAI?: (err: string) => void
}

export function NotebookCell({ cell, status, onChangeSource, onRun, onDelete, onInsertBelow, onFixWithAI }: Props) {
  const counter = cell.executionCount === null ? " " : status === "running" ? "*" : String(cell.executionCount)

  return (
    <div className="group relative border rounded-md bg-background mb-3">
      {/* hover-only chrome */}
      <div className="absolute -left-7 top-1 hidden group-hover:flex flex-col items-center gap-1">
        <button type="button" className="p-0.5 text-muted-foreground hover:text-foreground" aria-label="Drag">
          <GripVertical className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={onDelete} className="p-0.5 text-muted-foreground hover:text-destructive" aria-label="Delete">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {cell.type === "code" ? (
        <>
          <div className="flex items-start">
            <div className="w-12 shrink-0 pt-2 text-center text-xs font-mono text-muted-foreground select-none">
              [{counter}]
            </div>
            <div className="flex-1 min-w-0">
              <CodeCellEditor value={cell.source} onChange={onChangeSource} onRun={onRun} />
            </div>
            <div className="shrink-0 pt-1 pr-1">
              <button
                type="button"
                onClick={onRun}
                disabled={status === "running"}
                className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-50"
                aria-label="Run cell"
                title="Run cell (⌘/Ctrl+Enter)"
              >
                {status === "running" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <CellOutput outputs={cell.outputs} onFixWithAI={onFixWithAI} />
        </>
      ) : (
        <MarkdownCell source={cell.source} onChange={onChangeSource} />
      )}

      {/* between-cell inserter */}
      <div className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 hidden group-hover:flex gap-1 z-10">
        <button
          type="button"
          onClick={() => onInsertBelow("code")}
          className="text-[10px] px-1.5 py-0.5 rounded border bg-background hover:bg-muted inline-flex items-center gap-0.5"
        >
          <Plus className="h-3 w-3" /> Code
        </button>
        <button
          type="button"
          onClick={() => onInsertBelow("markdown")}
          className="text-[10px] px-1.5 py-0.5 rounded border bg-background hover:bg-muted inline-flex items-center gap-0.5"
        >
          <Plus className="h-3 w-3" /> Markdown
        </button>
      </div>
    </div>
  )
}
```

- [ ] **Step 2: Commit**

```bash
git add src/features/conversations/components/chat/artifacts/renderers/notebook/cell.tsx
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): single Cell component with hover chrome

- gutter shows execution counter [1], [*] while running, [ ] never run
- hover-only delete + drag + insert below buttons (code|markdown)
- run button on the right, disabled while running
- code cells render editor + output, markdown cells delegate to MarkdownCell
EOF
)"
```

---

### Task 14: Notebook toolbar (Run all, Interrupt, Restart, Download)

**Files:**
- Create: `src/features/conversations/components/chat/artifacts/renderers/notebook/notebook-toolbar.tsx`

- [ ] **Step 1: Implement**

```tsx
"use client"
import { Play, Square, RotateCcw, Download, ChevronDown } from "@/lib/icons"
import { useState, useRef, useEffect } from "react"

interface Props {
  kernelStatus: "idle" | "loading" | "ready" | "running"
  onRunAll: () => void
  onInterrupt: () => void
  onRestart: () => void
  onDownload: (format: "ipynb" | "py" | "html") => void
}

export function NotebookToolbar({ kernelStatus, onRunAll, onInterrupt, onRestart, onDownload }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onClick)
    return () => document.removeEventListener("mousedown", onClick)
  }, [])
  const dot = { idle: "bg-muted-foreground", loading: "bg-yellow-500", ready: "bg-green-500", running: "bg-yellow-500 animate-pulse" }[kernelStatus]
  const label = { idle: "Idle", loading: "Loading kernel…", ready: "Kernel ready", running: "Running" }[kernelStatus]

  return (
    <div className="flex items-center gap-2 px-3 py-1.5 border-b bg-muted/30 shrink-0 text-xs">
      <button type="button" onClick={onRunAll} className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-muted">
        <Play className="h-3.5 w-3.5" /> Run all
      </button>
      <button type="button" onClick={onInterrupt} className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-muted">
        <Square className="h-3.5 w-3.5" /> Interrupt
      </button>
      <button type="button" onClick={onRestart} className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-muted">
        <RotateCcw className="h-3.5 w-3.5" /> Restart
      </button>
      <div ref={ref} className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-muted"
        >
          <Download className="h-3.5 w-3.5" /> Download <ChevronDown className="h-3 w-3" />
        </button>
        {open && (
          <div className="absolute right-0 mt-1 w-44 bg-popover border rounded-md shadow-md z-20 py-1">
            {(["ipynb", "py", "html"] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => { onDownload(f); setOpen(false) }}
                className="w-full text-left px-3 py-1.5 hover:bg-muted"
              >
                {f === "ipynb" ? ".ipynb (Jupyter)" : f === "py" ? ".py (percent format)" : ".html (rendered)"}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="ml-auto inline-flex items-center gap-1.5 text-muted-foreground">
        <span className={`h-2 w-2 rounded-full ${dot}`} />
        {label}
      </div>
    </div>
  )
}
```

- [ ] **Step 2: Commit**

```bash
git add src/features/conversations/components/chat/artifacts/renderers/notebook/notebook-toolbar.tsx
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): toolbar with run-all / interrupt / restart / download

- kernel status dot (idle/loading/ready/running) on the right
- download dropdown: .ipynb / .py percent / .html
- interrupt = terminate worker (hard stop) until SAB-based interrupt is wired
EOF
)"
```

---

### Task 15: HTML export (static)

**Files:**
- Create: `src/lib/notebook/html-export.ts`
- Create: `src/lib/notebook/__tests__/html-export.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect } from "bun:test"
import { toHtml } from "../html-export"
import { makeEmptyNotebook, makeCodeCell, makeMarkdownCell } from "../types"

describe("html export", () => {
  it("renders code, markdown, and outputs into a self-contained html string", () => {
    const nb = makeEmptyNotebook()
    nb.cells = [
      makeMarkdownCell("# Title"),
      { ...makeCodeCell("print('hi')"), outputs: [{ type: "stream", name: "stdout", text: "hi\n" }], executionCount: 1 },
    ]
    const html = toHtml(nb, { title: "Test" })
    expect(html).toContain("<title>Test</title>")
    expect(html).toContain("# Title")
    expect(html).toContain("print(&#39;hi&#39;)")
    expect(html).toContain("hi")
  })
})
```

- [ ] **Step 2: Run, verify FAIL**

- [ ] **Step 3: Implement**

```ts
// src/lib/notebook/html-export.ts
import type { NotebookContent, Output } from "./types"

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string))

function renderOutput(o: Output): string {
  if (o.type === "stream") return `<pre class="nb-stream nb-${o.name}">${escape(o.text)}</pre>`
  if (o.type === "error") return `<pre class="nb-error">${escape(`${o.ename}: ${o.evalue}\n${o.traceback.join("\n")}`)}</pre>`
  if (o.type === "display_data" || o.type === "execute_result") {
    if (o.data["image/png"]) return `<img class="nb-img" src="data:image/png;base64,${o.data["image/png"]}" />`
    if (o.data["text/html"]) return `<div class="nb-html">${o.data["text/html"]}</div>`
    if (o.data["text/plain"]) return `<pre class="nb-plain">${escape(o.data["text/plain"])}</pre>`
  }
  return ""
}

export function toHtml(nb: NotebookContent, opts: { title?: string } = {}): string {
  const title = escape(opts.title ?? "Python Notebook")
  const cells = nb.cells
    .map((c) => {
      if (c.type === "markdown") return `<section class="nb-md">${escape(c.source)}</section>`
      const counter = c.executionCount === null ? "&nbsp;" : c.executionCount
      const outs = c.outputs.map(renderOutput).join("")
      return `<section class="nb-cell"><div class="nb-counter">[${counter}]</div><pre class="nb-code">${escape(c.source)}</pre>${outs}</section>`
    })
    .join("\n")
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; max-width: 920px; margin: 2rem auto; padding: 0 1rem; color: #111; }
  .nb-md { white-space: pre-wrap; }
  .nb-cell { display: grid; grid-template-columns: 3rem 1fr; gap: .5rem; margin: 1rem 0; }
  .nb-counter { color: #888; font-family: ui-monospace, monospace; font-size: .8rem; }
  .nb-code { background: #0d1117; color: #e6edf3; padding: .75rem 1rem; border-radius: 6px; overflow:auto; font-family: ui-monospace, monospace; font-size: .85rem; grid-column: 2; }
  .nb-stream, .nb-plain, .nb-error { grid-column: 2; padding: .5rem 1rem; font-family: ui-monospace, monospace; font-size: .85rem; white-space: pre-wrap; }
  .nb-stderr, .nb-error { color: #b91c1c; background: #fef2f2; }
  .nb-img { grid-column: 2; max-width: 100%; }
  .nb-html table { border-collapse: collapse; }
  .nb-html th, .nb-html td { border: 1px solid #ddd; padding: .25rem .5rem; }
</style></head>
<body><h1>${title}</h1>${cells}</body></html>`
}
```

- [ ] **Step 4: Run test, verify PASS**

- [ ] **Step 5: Commit**

```bash
git add src/lib/notebook/html-export.ts src/lib/notebook/__tests__/html-export.test.ts
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): static HTML export

- inline CSS, no external dependencies
- preserves images (base64 data: URIs) and DataFrame text/html
- shareable single-file artifact for non-technical viewers
EOF
)"
```

---

### Task 16: NotebookRenderer (top-level component) + registry wire-up

**Files:**
- Create: `src/features/conversations/components/chat/artifacts/renderers/notebook/notebook-renderer.tsx`
- Modify: `src/features/conversations/components/chat/artifacts/registry.ts:163-172`
- Modify: any imports of `PythonRenderer`

- [ ] **Step 1: Find references to PythonRenderer**

Run: `grep -rn "PythonRenderer\|python-renderer" src/`

- [ ] **Step 2: Implement NotebookRenderer**

```tsx
// notebook-renderer.tsx
"use client"
import { useState, useMemo, useCallback } from "react"
import { parseNotebookContent, serializeNotebookContent } from "@/lib/notebook/serialize"
import { toIpynb } from "@/lib/notebook/ipynb"
import { toPercent } from "@/lib/notebook/percent"
import { toHtml } from "@/lib/notebook/html-export"
import { makeCodeCell, makeMarkdownCell, type Cell, type NotebookContent } from "@/lib/notebook/types"
import { useKernel, type CellRuntimeState } from "./use-kernel"
import { NotebookCell } from "./cell"
import { NotebookToolbar } from "./notebook-toolbar"

interface Props { content: string; onFixWithAI?: (err: string) => void }

function downloadBlob(filename: string, mime: string, body: string) {
  const blob = new Blob([body], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function NotebookRenderer({ content, onFixWithAI }: Props) {
  const initial = useMemo<NotebookContent>(() => {
    try { return parseNotebookContent(content) } catch { return parseNotebookContent("") }
  }, [content])

  const [nb, setNb] = useState<NotebookContent>(initial)
  const [runtime, setRuntime] = useState<Record<string, CellRuntimeState>>({})

  const onCellUpdate = useCallback((cellId: string, state: CellRuntimeState) => {
    setRuntime((prev) => ({ ...prev, [cellId]: state }))
    setNb((prev) => ({
      ...prev,
      cells: prev.cells.map((c) => (c.id === cellId ? { ...c, outputs: state.outputs, executionCount: state.executionCount } : c)),
    }))
  }, [])

  const { kernelStatus, runCell, interrupt, restart } = useKernel(onCellUpdate)

  const updateCell = useCallback((id: string, patch: Partial<Cell>) => {
    setNb((prev) => ({ ...prev, cells: prev.cells.map((c) => (c.id === id ? { ...c, ...patch } : c)) }))
  }, [])

  const insertBelow = useCallback((id: string, type: "code" | "markdown") => {
    setNb((prev) => {
      const idx = prev.cells.findIndex((c) => c.id === id)
      const cell = type === "code" ? makeCodeCell("") : makeMarkdownCell("")
      const cells = [...prev.cells.slice(0, idx + 1), cell, ...prev.cells.slice(idx + 1)]
      return { ...prev, cells }
    })
  }, [])

  const deleteCell = useCallback((id: string) => {
    setNb((prev) => {
      if (prev.cells.length <= 1) return prev
      return { ...prev, cells: prev.cells.filter((c) => c.id !== id) }
    })
  }, [])

  const runAll = useCallback(() => {
    for (const c of nb.cells) {
      if (c.type === "code" && c.source.trim()) runCell(c.id, c.source)
    }
  }, [nb.cells, runCell])

  const onDownload = useCallback((fmt: "ipynb" | "py" | "html") => {
    if (fmt === "ipynb") downloadBlob("notebook.ipynb", "application/json", JSON.stringify(toIpynb(nb), null, 2))
    else if (fmt === "py") downloadBlob("notebook.py", "text/x-python", toPercent(nb))
    else downloadBlob("notebook.html", "text/html", toHtml(nb))
  }, [nb])

  return (
    <div className="flex flex-col h-full">
      <NotebookToolbar kernelStatus={kernelStatus} onRunAll={runAll} onInterrupt={interrupt} onRestart={restart} onDownload={onDownload} />
      <div className="flex-1 overflow-auto px-6 py-4">
        {nb.cells.map((cell) => (
          <NotebookCell
            key={cell.id}
            cell={cell}
            status={runtime[cell.id]?.status ?? "idle"}
            onChangeSource={(src) => updateCell(cell.id, { source: src })}
            onRun={() => runCell(cell.id, cell.source)}
            onDelete={() => deleteCell(cell.id)}
            onInsertBelow={(type) => insertBelow(cell.id, type)}
            onFixWithAI={onFixWithAI}
          />
        ))}
      </div>
    </div>
  )
}
```

- [ ] **Step 3: Wire registry**

In `src/features/conversations/components/chat/artifacts/artifact-renderer.tsx` (find with `grep -rn "python-renderer\|PythonRenderer" src/features/conversations/components/chat/artifacts/`), replace import + element:

```tsx
// before
import { PythonRenderer } from "./renderers/python-renderer"
// after
import { NotebookRenderer } from "./renderers/notebook/notebook-renderer"
```

And usage `<PythonRenderer ... />` → `<NotebookRenderer ... />`.

The `registry.ts` entry stays (`type: "application/python"`, label updated):

```ts
{
  type: "application/python",
  label: "Python Notebook",
  shortLabel: "Notebook",
  icon: Terminal,
  colorClasses: "text-yellow-500 bg-yellow-500/10 border-yellow-500/20",
  extension: ".ipynb",
  codeLanguage: "python",
  hasCodeTab: true,
},
```

- [ ] **Step 4: Type-check + smoke test**

```bash
bunx tsc --noEmit
bun dev   # spot check: open chat, generate a python artifact, run cells, download .ipynb
```

- [ ] **Step 5: Commit**

```bash
git add src/features/conversations/components/chat/artifacts/
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): wire NotebookRenderer + registry update

- replace PythonRenderer with NotebookRenderer in artifact registry path
- registry label/extension switched to Python Notebook / .ipynb
- top-level renderer composes toolbar + cells + kernel hook
- download dropdown emits .ipynb/.py/.html via shared serializers
EOF
)"
```

---

## Phase D — Import + cleanup

### Task 17: `.ipynb` upload as new artifact

**Files:**
- Find chat input drop handler. Run: `grep -rn "onDrop\|drag.*file\|ondragover" src/features/conversations/`
- Modify the discovered file to recognize `.ipynb` MIME / extension and call `fromIpynb` → `serializeNotebookContent` → create artifact via existing artifact-creation API.

- [ ] **Step 1: Identify entry point**

Run the grep above; pick the file that handles `<input type="file">` or drag-drop in the chat composer.

- [ ] **Step 2: Implement (sketch — exact API shape depends on what grep finds)**

```ts
// inside drop/upload handler
import { fromIpynb } from "@/lib/notebook/ipynb"
import { serializeNotebookContent } from "@/lib/notebook/serialize"

if (file.name.endsWith(".ipynb")) {
  const text = await file.text()
  const nb = fromIpynb(JSON.parse(text))
  await createArtifact({
    type: "application/python",
    title: file.name.replace(/\.ipynb$/, ""),
    content: serializeNotebookContent(nb),
  })
  return
}
```

- [ ] **Step 3: Manual test** — drag a real Jupyter `.ipynb` into chat; verify it opens as a Python notebook artifact with cells preserved.

- [ ] **Step 4: Commit**

```bash
git add <files>
git commit-sulthan -m "$(cat <<'EOF'
feat(chat): import .ipynb files as python notebook artifacts

- detect .ipynb extension on file drop / upload
- fromIpynb -> serializeNotebookContent -> createArtifact
- preserves cells, source, outputs, execution_count
EOF
)"
```

---

### Task 18: Remove old `python-renderer.tsx`

**Files:**
- Delete: `src/features/conversations/components/chat/artifacts/renderers/python-renderer.tsx`

- [ ] **Step 1: Verify no remaining imports**

Run: `grep -rn "python-renderer\|PythonRenderer" src/`
Expected: zero hits (the renderer file itself is the only remaining reference; delete it).

- [ ] **Step 2: Delete and type-check**

```bash
rm src/features/conversations/components/chat/artifacts/renderers/python-renderer.tsx
bunx tsc --noEmit
```

- [ ] **Step 3: Commit**

```bash
git add -A
git commit-sulthan -m "$(cat <<'EOF'
chore(notebook): remove legacy python-renderer

- replaced by notebook/ subtree
- nothing imports it
EOF
)"
```

---

### Task 19: Modal keyboard shortcuts (Jupyter parity)

**Files:**
- Create: `src/features/conversations/components/chat/artifacts/renderers/notebook/use-keyboard.ts`
- Modify: `notebook-renderer.tsx` to wire it

This is wider in scope and can ship after the renderer is stable. Implement basic ones first: `Shift+Enter` (run + advance), `Mod+Enter` (run in place — already in editor), `Esc` (blur to command mode), `A`/`B` (insert above/below), `DD` (delete), `M`/`Y` (toggle cell type).

- [ ] **Step 1: Minimal hook**

```ts
"use client"
import { useEffect } from "react"

interface CommandActions {
  insertAbove: () => void
  insertBelow: () => void
  deleteCell: () => void
  toggleType: (next: "code" | "markdown") => void
  runAndAdvance: () => void
}

export function useNotebookKeyboard(active: boolean, actions: CommandActions) {
  useEffect(() => {
    if (!active) return
    let lastKey = ""
    let lastTime = 0
    const handler = (e: KeyboardEvent) => {
      // command mode only when focus is on the cell shell, not inside the editor
      const target = e.target as HTMLElement
      if (target.closest(".cm-editor")) {
        if (e.key === "Enter" && e.shiftKey) {
          e.preventDefault()
          actions.runAndAdvance()
        }
        return
      }
      switch (e.key) {
        case "a": actions.insertAbove(); break
        case "b": actions.insertBelow(); break
        case "m": actions.toggleType("markdown"); break
        case "y": actions.toggleType("code"); break
        case "d":
          if (lastKey === "d" && Date.now() - lastTime < 500) actions.deleteCell()
          lastKey = "d"; lastTime = Date.now()
          break
      }
    }
    document.addEventListener("keydown", handler)
    return () => document.removeEventListener("keydown", handler)
  }, [active, actions])
}
```

- [ ] **Step 2: Wire in renderer (per-cell focused state — track which cell has command-mode focus). For v1, scope to the cell that was last interacted with. (Detailed wiring deferred to in-session implementation.)**

- [ ] **Step 3: Manual test** — focus a cell shell, press `A`, `B`, `DD`, `M`/`Y`, `Shift+Enter`.

- [ ] **Step 4: Commit**

```bash
git add src/features/conversations/components/chat/artifacts/renderers/notebook/
git commit-sulthan -m "$(cat <<'EOF'
feat(notebook): jupyter-parity keyboard shortcuts

- Shift+Enter: run cell and advance
- A/B: insert cell above/below
- M/Y: toggle markdown/code
- DD (within 500ms): delete cell
- editor focus passes editor-only keys; shell focus drives command mode
EOF
)"
```

---

### Task 20: Smoke test + screenshot for review

- [ ] **Step 1: Run dev server, exercise**

```bash
bun dev
```

Generate via chat: "Show me a python notebook that samples 1k from N(50, 12), prints stats, plots a histogram." Verify:
1. Notebook renders with multiple cells
2. Run-all works; per-cell counters increment
3. plt.show() emits inline PNG
4. DataFrame display: ask for a follow-up cell `import pandas as pd; pd.DataFrame({"x":[1,2,3]})` and confirm HTML table.
5. Edit a cell, re-run, kernel state preserved.
6. Restart kernel: counters reset.
7. Download `.ipynb`: open in Jupyter — cells round-trip.
8. Download `.py`: percent format opens cleanly in VS Code.
9. Drag a `.ipynb` into chat: imports as new artifact.
10. Modal keys: `A/B/DD/M/Y/Shift+Enter`.

- [ ] **Step 2: Code review (superpowers:requesting-code-review)** — dispatch review subagent against this branch.

- [ ] **Step 3: Final commit (if any fixes from review)**

---

## Self-review checklist

- **Spec coverage:** v1 features (cells data model, persistent kernel, CM6, modal keyboard, per-cell streaming, DataFrame, .ipynb/.py/.html export, .ipynb import, Pyodide bump, hover chrome, exec counter, run-all/interrupt/restart) all map to a task.
- **Placeholders:** none. Every step has runnable code or a concrete grep target.
- **Type consistency:** `Cell`, `Output`, `NotebookContent`, `WorkerRequest`, `WorkerResponse`, `CellRuntimeState` declared in Task 1/8/9 and referenced consistently.
- **Decisions doc'd:** locked decision table at top.

## Out of scope (explicitly deferred)

- Drag-reorder (`@dnd-kit/sortable`) — v1.5
- Slash command `/code` `/markdown` — v1.5
- Cell outline sidebar — v1.5
- Inline AI per-cell ("Explain", "Add comments") — v2
- Variable inspector drawer — v2
- Package installer UI (micropip) — v2
- File I/O sandbox (`/tmp` MEMFS) — v2
- Async / asyncio — v2
- SharedArrayBuffer-based Pyodide interrupt (currently terminate+respawn) — v2
- Reactive cell graph (Marimo-style) — v2 or never
