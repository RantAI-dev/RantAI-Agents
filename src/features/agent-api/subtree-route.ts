/**
 * Route a parent knowledge base through its children.
 *
 * Grade assistants are bound to the grade group ("SMP Kelas 8") and reach
 * the subjects through its children ("IPA — Kelas 8"). The route table
 * switches subject groups to rantai-kb one by one, so a request that names
 * no subject carries the grade group's id, which has no route — and the
 * whole request ran on the old engine even when every subject below it had
 * been switched.
 *
 * Selecting a group selects its subtree, so searching the children is the
 * same scope as searching the parent — provided the parent holds no book of
 * its own that no child holds. This returns the children in that case, and
 * null otherwise (the caller then keeps the original ids and today's
 * behaviour). Children are read within the same organisation, so the scope
 * can only stay the same, never widen.
 */
import { prisma } from "@/lib/prisma"

const CACHE_MS = 60_000
const cache = new Map<string, { at: number; ids: string[] | null }>()

/**
 * Each id that `isRouted` rejects is replaced by its child groups, when the
 * child groups together hold every document the parent holds. Ids that are
 * routed already pass through. Null when any id cannot be replaced.
 */
export async function expandToChildren(
  groupIds: string[],
  organizationId: string | null | undefined,
  isRouted: (groupId: string) => boolean,
): Promise<string[] | null> {
  const parents = groupIds.filter((id) => !isRouted(id))
  if (parents.length === 0) return null
  const key = `${organizationId ?? ""}|${[...groupIds].sort().join(",")}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.ids

  const children = await prisma.knowledgeBaseGroup.findMany({
    where: { parentId: { in: parents }, organizationId: organizationId ?? null },
    select: { id: true, parentId: true },
  })
  // Only searchable books count: a child holding nothing but failed ingests
  // (an archive of teacher books, say) adds nothing to the scope and must not
  // keep the whole grade on the old engine.
  const links = await prisma.documentGroup.findMany({
    where: { groupId: { in: [...parents, ...children.map((c) => c.id)] }, document: { status: "ready" } },
    select: { documentId: true, groupId: true },
  })

  let out: string[] | null = groupIds.filter((id) => isRouted(id))
  for (const parent of parents) {
    // Empty children add nothing to the scope and have no route of their own.
    const kids = children
      .filter((c) => c.parentId === parent && links.some((l) => l.groupId === c.id))
      .map((c) => c.id)
    const covered = new Set(links.filter((l) => kids.includes(l.groupId)).map((l) => l.documentId))
    const ownOnly = links.some((l) => l.groupId === parent && !covered.has(l.documentId))
    if (kids.length === 0 || ownOnly) {
      out = null
      break
    }
    for (const k of kids) if (!out.includes(k)) out.push(k)
  }
  cache.set(key, { at: Date.now(), ids: out })
  return out
}

/** Test seam. */
export function __resetSubtreeRouteCacheForTests(): void {
  cache.clear()
}
