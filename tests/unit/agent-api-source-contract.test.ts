/**
 * The wire contract of a chat response's `sources` entries (public
 * contract, docs/OpenAPI version 1.3.0):
 *
 *   title, section, documentId, assetKey, page, chunkType, number, cited,
 *   page_url
 *
 * and NOTHING else. The retrieved source objects internally carry more —
 * kbOrigin (where a figure's bytes live), chunkIndex, anchorChunkIndex, and
 * the scoring fields bestChunkScore/passesFloor — all of which are load-
 * bearing before the response exists (attachPageUrls mints page_url onto
 * them, the inline-figure feed routes downloads by kbOrigin) but none of
 * which the client ever needs to see.
 *
 * These tests pin the strip at the wire boundary:
 *  - the streaming path's final SSE frame,
 *  - the non-streaming JSON body,
 *  - and the no-selection pass-through of both builders,
 * assert the EXACT key set of an emitted source, and prove the strip is a
 * copy: the internal objects keep every internal field afterwards.
 *
 * The response builders' runtime import graph is response.ts +
 * source-selection.ts only (everything else is a type import), so no
 * database, provider or model is anywhere near this file.
 */
import { describe, expect, it } from "vitest"
import { createJsonResponse, createSSEStreamResponse, type RagSource } from "@/features/agent-api/response"
import { scoreSources, type ScoredSource, type SourceSelection } from "@/features/agent-api/source-selection"

/** The contract's fields, the order asserted against. */
const CONTRACT_KEYS = [
  "assetKey",
  "chunkType",
  "cited",
  "documentId",
  "number",
  "page",
  "page_url",
  "section",
  "title",
]

/** Every internal field a scored source can carry at the moment the
 *  response is built. */
function scoredFixture(): ScoredSource[] {
  const sources: RagSource[] = [
    {
      title: "Buku IPA",
      section: "Bab 4",
      documentId: "doc-1",
      assetKey: null,
      page: 39,
      chunkType: "text",
      // Internal — must never reach the wire:
      kbOrigin: "remote",
      chunkIndex: 7,
      anchorChunkIndex: 3,
    },
  ]
  const scored = scoreSources(sources, [{ documentTitle: "Buku IPA", section: "Bab 4" }], () => 0.9, 0.4)
  // What attachPageUrls left on the internal object before the response:
  scored[0].page_url = "/api/v1/sources/page?t=abc.def#page=40"
  return scored
}

/** A stand-in for the SDK's streamText result: the three members the
 *  builders read. */
function fakeResult(deltas: string[]) {
  return {
    textStream: (async function* () {
      for (const d of deltas) yield d
    })(),
    text: Promise.resolve(deltas.join("")),
    finishReason: Promise.resolve("stop"),
    totalUsage: Promise.resolve({ inputTokens: 11, outputTokens: 7, totalTokens: 18 }),
  } as never
}

async function frames(res: Response): Promise<Array<Record<string, any>>> {
  const body = await res.text()
  return body
    .split("\n\n")
    .filter((l) => l.startsWith("data: "))
    .map((l) => l.slice(6))
    .filter((p) => p !== "[DONE]")
    .map((p) => JSON.parse(p))
}

const SELECTION: SourceSelection = { mode: "cited", grounded: true, ungroundedKeep: false }
const GROUNDING = { grounded: true, retrieval_score: 0.9 }

describe("the sources wire contract (version 1.3.0)", () => {
  it("streaming: a cited source in the final SSE frame carries exactly the contract's keys", async () => {
    const scored = scoredFixture()
    const out = await frames(
      createSSEStreamResponse(fakeResult(["Suhu adalah derajat kepanasan [1]."]), "id1", "m", scored, undefined, GROUNDING, SELECTION),
    )
    const final = out.find((f) => Array.isArray(f.sources))

    expect(final).toBeDefined()
    expect(final!.sources).toHaveLength(1)
    // The exact key set — no internal field among them, nothing missing.
    expect(Object.keys(final!.sources[0]).sort()).toEqual(CONTRACT_KEYS)
    expect(final!.sources[0]).toEqual({
      title: "Buku IPA",
      section: "Bab 4",
      documentId: "doc-1",
      assetKey: null,
      page: 39,
      chunkType: "text",
      number: 1,
      cited: true,
      page_url: "/api/v1/sources/page?t=abc.def#page=40",
    })
  })

  it("non-streaming: the JSON body's cited source carries exactly the same keys", async () => {
    const scored = scoredFixture()
    const body = await (
      await createJsonResponse(fakeResult(["Suhu adalah derajat kepanasan [1]."]), "id1", "m", scored, undefined, GROUNDING, SELECTION)
    ).json()

    expect(body.sources).toHaveLength(1)
    expect(Object.keys(body.sources[0]).sort()).toEqual(CONTRACT_KEYS)
    expect(body.sources[0].cited).toBe(true)
    expect(body.sources[0].number).toBe(1)
  })

  it("a source with no page_url has the contract's keys minus that one — never an internal filler", async () => {
    const scored = scoredFixture()
    delete scored[0].page_url
    const body = await (
      await createJsonResponse(fakeResult(["Suhu adalah derajat kepanasan [1]."]), "id1", "m", scored, undefined, GROUNDING, SELECTION)
    ).json()

    expect(Object.keys(body.sources[0]).sort()).toEqual(CONTRACT_KEYS.filter((k) => k !== "page_url"))
  })

  it("the no-selection pass-through strips too, on both paths", async () => {
    // Builders called without a selection emit the list they were given —
    // that path must not become a leak either.
    const scored = scoredFixture()

    const out = await frames(createSSEStreamResponse(fakeResult(["teks [1]."]), "id1", "m", scored))
    const finalFrame = out.find((f) => Array.isArray(f.sources))
    expect(finalFrame!.sources[0]).not.toHaveProperty("kbOrigin")
    expect(finalFrame!.sources[0]).not.toHaveProperty("chunkIndex")
    expect(finalFrame!.sources[0]).not.toHaveProperty("anchorChunkIndex")

    const body = await (await createJsonResponse(fakeResult(["teks [1]."]), "id1", "m", scored)).json()
    expect(body.sources[0]).not.toHaveProperty("kbOrigin")
    expect(body.sources[0]).not.toHaveProperty("chunkIndex")
    expect(body.sources[0]).not.toHaveProperty("anchorChunkIndex")
    // The fixture carries number and page_url but no cited flag — the exact
    // set is the contract minus cited.
    expect(Object.keys(body.sources[0]).sort()).toEqual(CONTRACT_KEYS.filter((k) => k !== "cited"))
  })

  it("the strip is a copy: the internal objects keep kbOrigin and the chunk indexes afterwards", async () => {
    // attachPageUrls and the inline-figure feed read the SAME objects after
    // the response is built (a stream is consumed lazily) — stripping must
    // not mutate what they still need.
    const scored = scoredFixture()
    await createJsonResponse(fakeResult(["Suhu adalah derajat kepanasan [1]."]), "id1", "m", scored, undefined, GROUNDING, SELECTION)

    expect(scored[0].kbOrigin).toBe("remote")
    expect(scored[0].chunkIndex).toBe(7)
    expect(scored[0].anchorChunkIndex).toBe(3)
    expect(scored[0].bestChunkScore).toBe(0.9)
    expect(scored[0].passesFloor).toBe(true)
    expect(scored[0].page_url).toBe("/api/v1/sources/page?t=abc.def#page=40")
  })
})
