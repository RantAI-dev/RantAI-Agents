/**
 * Subject (mapel) detection for chat requests that name none.
 *
 * A grade assistant reads every subject of its grade. A request without
 * `mapel` or `knowledge_base_ids` therefore searches all of them, and the
 * excerpts — and the cited sources — can come from several books at once:
 * a question on "gaya" answered half from IPA and half from PJOK. UAT asked
 * for references that match the subject being discussed.
 *
 * The decision uses retrieval evidence only, no extra model call: the
 * grade-wide search already ran, and its reranked chunks are attributed to
 * subjects through the books they came from. When one subject clearly
 * leads, the caller searches again inside that subject alone, so the
 * excerpts and sources are one subject's. When two subjects are both
 * strong (a genuinely cross-subject question), or nothing is strong enough
 * to be grounded, the grade-wide answer stands — exactly today's behaviour.
 *
 * Follow-ups need no state: retrieval already runs on the standalone
 * rewrite of the conversation (query-rewrite.ts), so "kalau yang tadi?"
 * is attributed to the subject the conversation is about.
 *
 * Switched by AGENT_API_AUTO_MAPEL (default off).
 */
import { prisma } from "@/lib/prisma"
import type { AvailableMapel } from "./mapel"

/** A runner-up whose top-3 score sum reaches this share of the leader's
 *  makes the question ambiguous: both subjects stay in. */
export const AMBIGUOUS_SHARE = 0.75

export function autoMapelEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.AGENT_API_AUTO_MAPEL?.trim().toLowerCase()
  return v === "1" || v === "true" || v === "on"
}

export interface ScoredChunk {
  /** App document id: rantai-kb's externalRef, or the local engine's documentId. */
  docId: string | null | undefined
  /** The score grounding is judged on (rerank scale on the routed path). */
  score: number
}

export interface MapelEvidence {
  mapel: string
  knowledgeBaseId: string
  best: number
  top3: number
}

export type MapelDecision =
  | { pick: MapelEvidence; evidence: MapelEvidence[] }
  | { pick: null; reason: "single-subject" | "not-grounded" | "ambiguous" | "unattributed"; evidence: MapelEvidence[] }

/**
 * Which subject a grade-wide retrieval is about. Pure: the caller supplies
 * the chunks, the book→subject map and the grounding threshold.
 */
export function decideMapel(
  chunks: ScoredChunk[],
  mapelOfDoc: Map<string, AvailableMapel>,
  groundedMin: number,
): MapelDecision {
  const scores = new Map<string, { m: AvailableMapel; s: number[] }>()
  for (const c of chunks) {
    const m = c.docId ? mapelOfDoc.get(c.docId) : undefined
    if (!m || !Number.isFinite(c.score)) continue
    const entry = scores.get(m.knowledge_base_id) ?? { m, s: [] }
    entry.s.push(c.score)
    scores.set(m.knowledge_base_id, entry)
  }
  const evidence: MapelEvidence[] = [...scores.values()]
    .map(({ m, s }) => {
      const sorted = s.sort((a, b) => b - a)
      return {
        mapel: m.mapel,
        knowledgeBaseId: m.knowledge_base_id,
        best: sorted[0],
        top3: sorted.slice(0, 3).reduce((a, b) => a + b, 0),
      }
    })
    .sort((a, b) => b.top3 - a.top3 || b.best - a.best)

  if (evidence.length === 0) return { pick: null, reason: "unattributed", evidence }
  // One subject only: the answer is already single-subject, nothing to narrow.
  if (evidence.length === 1) return { pick: null, reason: "single-subject", evidence }
  const [lead, second] = evidence
  // Nothing strong enough to answer from: leave it to the grounding gate.
  if (lead.best < groundedMin) return { pick: null, reason: "not-grounded", evidence }
  if (second.best >= groundedMin && second.top3 >= AMBIGUOUS_SHARE * lead.top3) {
    return { pick: null, reason: "ambiguous", evidence }
  }
  return { pick: lead, evidence }
}

/** App document id → subject, for the subjects an assistant may read. */
export async function mapelOfDocuments(available: AvailableMapel[]): Promise<Map<string, AvailableMapel>> {
  const byGroup = new Map(available.map((a) => [a.knowledge_base_id, a]))
  if (byGroup.size === 0) return new Map()
  const links = await prisma.documentGroup.findMany({
    where: { groupId: { in: [...byGroup.keys()] } },
    select: { documentId: true, groupId: true },
  })
  const out = new Map<string, AvailableMapel>()
  for (const l of links) {
    const m = byGroup.get(l.groupId)
    if (m) out.set(l.documentId, m)
  }
  return out
}
