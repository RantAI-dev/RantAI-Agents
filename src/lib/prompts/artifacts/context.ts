import {
  ALL_ARTIFACTS,
  ARTIFACT_TYPE_INSTRUCTIONS,
  ARTIFACT_TYPE_SUMMARIES,
} from "./index"
import { getDesignSystemContext } from "../design-system"

function getExamples(type: string, count = 1): string {
  const artifact = ALL_ARTIFACTS.find((a) => a.type === type)
  if (!artifact?.examples?.length) return ""
  const selected = artifact.examples.slice(0, count)
  const formatted = selected
    .map(
      (ex, i) =>
        `### Example ${i + 1} — ${ex.label}\n\`\`\`\n${ex.code}\n\`\`\``,
    )
    .join("\n\n")
  return `## Few-Shot Examples\n${formatted}`
}

export function assembleArtifactContext(
  type: string | null,
  mode: "summary" | "full",
): string {
  if (mode === "summary") {
    const lines = Object.entries(ARTIFACT_TYPE_SUMMARIES)
      .map(([key, summary]) => `- \`${key}\` — ${summary}`)
      .join("\n")
    return `Choose the right artifact type:\n${lines}`
  }
  if (!type) return ""
  const parts: string[] = []
  const rules = ARTIFACT_TYPE_INSTRUCTIONS[type]
  if (rules) parts.push(rules)
  // Design tokens (palette, typography, spacing) only matter for visual
  // artifact types — injecting them into Python/code/markdown/sheet/latex
  // wastes tokens and confuses the LLM about what it's generating.
  if (VISUAL_ARTIFACT_TYPES.has(type)) {
    const designTokens = getDesignSystemContext(type)
    if (designTokens) parts.push(designTokens)
  }
  const examples = getExamples(type, 2)
  if (examples) parts.push(examples)
  return parts.join("\n\n---\n\n")
}

const VISUAL_ARTIFACT_TYPES = new Set([
  "text/html",
  "application/react",
  "image/svg+xml",
  "application/slides",
  "application/3d",
])

/**
 * Concatenated full rules for EVERY registered artifact type. Used by
 * `buildToolInstruction` to seed the LLM's context with comprehensive
 * per-type guidance whenever `create_artifact` is available, mirroring
 * the Claude.ai skill pattern (full skill content in context once
 * triggered). Each type's section is separated by a horizontal rule so
 * the LLM can clearly tell where one type's rules end and the next
 * begin.
 *
 * Token cost is non-trivial (~15k tokens for all 12 types). The trade-
 * off is accepted because smaller models reliably fail on complex
 * types (text/document especially) without the full rules in context.
 */
export function assembleAllArtifactsDetailed(): string {
  const sections: string[] = []
  for (const artifact of ALL_ARTIFACTS) {
    const detailed = assembleArtifactContext(artifact.type, "full")
    if (detailed) sections.push(`## ${artifact.type}\n\n${detailed}`)
  }
  return sections.join("\n\n---\n\n")
}
