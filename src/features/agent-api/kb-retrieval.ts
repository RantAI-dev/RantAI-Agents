/**
 * The one retrieval entry both v1 call sites (chat and Latihan) go through.
 *
 * It decides per request which engine serves it — rantai-kb for knowledge
 * bases the route table has switched (lib/kb-client/routing), the in-process
 * engine for everything else — and holds the failure policy for the
 * migration: if the remote errors or times out, the old engine answers
 * instead, so a KB outage can never return an empty answer.
 *
 * It also returns the grounding threshold to apply to that retrieval: the
 * route table's `groundedMinScore` when the request was routed (a switched KB
 * can calibrate against the remote engine's scores), else the deployment
 * default from grounding.ts, which is what both call sites used before.
 */
import { remoteKbConfig, resolveRemoteRoute } from "@/lib/kb-client/routing"
import {
  remoteHybridRetrieve,
  remoteHybridRetrieveMultiQuery,
  type RemoteSearchScope,
} from "@/lib/kb-client/remote-hybrid"
import type { HybridRetrievalResult } from "@/lib/rag/retriever"
import { groundingThreshold } from "./grounding"
import { ChapterScopeUnavailableError } from "./chapter-scope-error"
import { expandToChildren } from "./subtree-route"
import { multiqueryEnabled, translateQueryToEnglish } from "./query-rewrite"

export { ChapterScopeUnavailableError }

export interface RetrieveForGroupsOptions {
  /** The assistant's authorised knowledge-base group ids. Undefined means
   *  "no KB groups selected" and always runs the old engine, as today. */
  groupIds?: string[]
  organizationId?: string
  maxResults?: number
  /**
   * Search inside one part of one rantai-kb document (a request's resolved
   * `chapter`, chapter-scope.ts). Only the remote engine can honour it, so
   * with a scope there is NO fallback to the old engine: a route that is
   * missing, or a remote that fails, throws ChapterScopeUnavailableError
   * rather than answering from the whole subject.
   */
  scope?: RemoteSearchScope
}

/**
 * A hybrid result whose sources may be marked kbOrigin: "remote" (the remote
 * mapping always sets it; local results leave it unset) so the inline-figure
 * loader can tell where each figure's bytes live.
 */
export type RoutedHybridResult = Omit<HybridRetrievalResult, "sources"> & {
  sources: Array<HybridRetrievalResult["sources"][number] & { kbOrigin?: "remote" }>
}

export interface RoutedRetrieval {
  result: RoutedHybridResult
  /** Threshold groundingOf should be applied with for this retrieval. */
  groundedMinScore: number
}

/** Grounding threshold on the reranker's scale when the route table sets none. On the Kelas 7
 *  benchmark in-book questions scored 0.89–0.998 and off-book ones at most 0.23. */
export const DEFAULT_GROUNDED_MIN_RERANK = 0.5

/** One line per request: engine used, KB ids searched, ms, chunk count, and
 *  the remote arms that failed, when any did. */
function logRequest(
  engine: "local" | "remote" | "local-after-fallback",
  kbIds: string[],
  ms: number,
  chunks: number,
  degrades?: string[],
): void {
  const parts = [
    `engine=${engine}`,
    `kb=${kbIds.length > 0 ? kbIds.join(",") : "-"}`,
    `ms=${ms}`,
    `chunks=${chunks}`,
  ]
  if (degrades && degrades.length > 0) parts.push(`degrades=${degrades.join("+")}`)
  console.log(`[kb-route] ${parts.join(" ")}`)
}

/** One line per multi-query attempt: whether both languages were searched
 *  and, when not, why. The reason is a category, never the question — that
 *  is user content. */
function logMultiquery(ms: number, used: "both" | "original", reason: string): void {
  console.log(`[kb-route] multiquery: ms=${ms} used=${used} reason=${reason}`)
}

/**
 * Hybrid retrieval for a set of knowledge-base groups.
 *
 * Remote path: every groupId routed and enabled in the route table. Any
 * other mix — no groups, an unrouted group, a disabled route, no remote
 * config — runs the in-process engine exactly as both call sites called it
 * before, so an unswitched KB keeps today's behaviour bit for bit.
 */
export async function retrieveForGroups(
  query: string,
  options: RetrieveForGroupsOptions = {},
): Promise<RoutedRetrieval> {
  let route = resolveRemoteRoute(options.groupIds)
  if (options.scope && !route) {
    // chapter-scope.ts only hands out a scope for a routed group; reaching
    // here means the route was switched off in between. Never widen.
    throw new ChapterScopeUnavailableError("chapter scope requested but the group is not routed to rantai-kb")
  }
  // A grade group with no route of its own is searched through its subject
  // groups when they are all routed (subtree-route.ts): same scope, served
  // by rantai-kb instead of the old engine. Any failure keeps today's path.
  if (!route && !options.scope && options.groupIds && options.groupIds.length > 0 && remoteKbConfig() !== null) {
    try {
      const expanded = await expandToChildren(
        options.groupIds,
        options.organizationId,
        (id) => resolveRemoteRoute([id]) !== null,
      )
      if (expanded) route = resolveRemoteRoute(expanded)
    } catch (err) {
      console.warn(`[kb-route] subtree expansion skipped: ${err instanceof Error ? err.message.slice(0, 120) : err}`)
    }
  }

  /** The old engine, called exactly as today (lazy import so this module
   *  stays cheap and tests can substitute the engine). */
  const oldEngine = (): Promise<HybridRetrievalResult> =>
    import("@/lib/rag").then(({ smartHybridRetrieve }) =>
      smartHybridRetrieve(query, {
        groupIds: options.groupIds,
        organizationId: options.organizationId,
        ...(options.maxResults !== undefined ? { maxResults: options.maxResults } : {}),
      }),
    )

  if (!route) {
    const started = Date.now()
    const result = (await oldEngine()) as RoutedHybridResult
    logRequest("local", options.groupIds ?? [], Date.now() - started, result.results.length)
    return { result, groundedMinScore: groundingThreshold() }
  }

  const started = Date.now()
  try {
    // Multi-query for English-language KBs (route table "queryLanguage":
    // "en", flag AGENT_API_MULTIQUERY): translate the question with one
    // short base-model call, then search BOTH languages and merge by chunk
    // id with the max rerankScore. Cross-lingual questions ("apa itu
    // suhu?" against an English textbook) cannot embed-match otherwise.
    // Every failure — flag off, route without a language, a translation
    // that failed, timed out or came back empty, a translated arm that
    // errored — degrades to the original-only search, byte for byte.
    const remoteOptions = {
      remoteKbIds: route.remoteKbIds,
      ...(options.maxResults !== undefined ? { maxChunks: options.maxResults } : {}),
      ...(options.scope ? { scope: options.scope } : {}),
    }
    let remote: Awaited<ReturnType<typeof remoteHybridRetrieve>> & { bothSearched?: boolean }
    if (route.queryLanguage === "en" && multiqueryEnabled()) {
      const translated = await translateQueryToEnglish(query)
      if (translated.text) {
        const dual = await remoteHybridRetrieveMultiQuery(query, translated.text, remoteOptions)
        remote = dual
        logMultiquery(
          Date.now() - started,
          dual.bothSearched ? "both" : "original",
          dual.bothSearched ? "ok" : "english-search-failed",
        )
      } else {
        remote = await remoteHybridRetrieve(query, remoteOptions)
        logMultiquery(Date.now() - started, "original", `translation-${translated.reason}`)
      }
    } else {
      remote = await remoteHybridRetrieve(query, remoteOptions)
    }
    logRequest("remote", route.remoteKbIds, Date.now() - started, remote.results.length, remote.degrades)
    return {
      result: remote,
      groundedMinScore:
        remote.scoreScale === "rerank"
          ? (route.groundedMinRerank ?? DEFAULT_GROUNDED_MIN_RERANK)
          : (route.groundedMinScore ?? groundingThreshold()),
    }
  } catch (err) {
    // Never answer empty because the remote failed: the old engine still
    // holds every KB (switched ones too, until their local index is dropped),
    // so it answers instead. The reason is logged for the operator.
    const reason = err instanceof Error ? err.message : String(err)
    if (options.scope) {
      // The old engine cannot narrow to a chapter; answering from the whole
      // subject would silently ignore what the caller asked for.
      console.warn(`[kb-route] chapter-scoped search failed, no fallback: ${reason.slice(0, 200)}`)
      throw new ChapterScopeUnavailableError(`chapter-scoped search failed: ${reason.slice(0, 200)}`)
    }
    console.warn(`[kb-route] fallback: ${reason.slice(0, 200)}`)

    const result = (await oldEngine()) as RoutedHybridResult
    logRequest("local-after-fallback", options.groupIds ?? [], Date.now() - started, result.results.length)
    return { result, groundedMinScore: groundingThreshold() }
  }
}
