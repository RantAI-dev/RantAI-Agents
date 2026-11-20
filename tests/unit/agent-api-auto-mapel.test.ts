import { describe, expect, it } from "vitest"
import { AMBIGUOUS_SHARE, autoMapelEnabled, decideMapel } from "@/features/agent-api/auto-mapel"
import type { AvailableMapel } from "@/features/agent-api/mapel"

const ipa: AvailableMapel = { mapel: "IPA", knowledge_base_id: "g-ipa", document_count: 2 }
const pjok: AvailableMapel = { mapel: "PJOK", knowledge_base_id: "g-pjok", document_count: 1 }
const docs = new Map([["d-ipa-1", ipa], ["d-ipa-2", ipa], ["d-pjok", pjok]])
const T = 0.7

describe("auto mapel from retrieval evidence", () => {
  it("picks the subject that clearly leads", () => {
    const d = decideMapel(
      [{ docId: "d-ipa-1", score: 0.97 }, { docId: "d-ipa-2", score: 0.9 }, { docId: "d-pjok", score: 0.4 }],
      docs, T,
    )
    expect(d.pick?.mapel).toBe("IPA")
    expect(d.pick?.knowledgeBaseId).toBe("g-ipa")
  })

  it("keeps both when the runner-up is grounded and close (cross-subject question)", () => {
    const d = decideMapel(
      [{ docId: "d-ipa-1", score: 0.95 }, { docId: "d-pjok", score: 0.93 }],
      docs, T,
    )
    expect(d.pick).toBeNull()
    expect(d.pick === null && d.reason).toBe("ambiguous")
    expect(0.93 / 0.95).toBeGreaterThanOrEqual(AMBIGUOUS_SHARE)
  })

  it("does not narrow an ungrounded question; the refusal path handles it", () => {
    const d = decideMapel([{ docId: "d-ipa-1", score: 0.3 }, { docId: "d-pjok", score: 0.1 }], docs, T)
    expect(d.pick === null && d.reason).toBe("not-grounded")
  })

  it("does nothing when the results are already one subject's", () => {
    const d = decideMapel([{ docId: "d-ipa-1", score: 0.99 }, { docId: "d-ipa-2", score: 0.9 }], docs, T)
    expect(d.pick === null && d.reason).toBe("single-subject")
  })

  it("ignores chunks from books it cannot attribute", () => {
    const d = decideMapel([{ docId: "unknown", score: 0.99 }, { docId: null, score: 0.99 }], docs, T)
    expect(d.pick === null && d.reason).toBe("unattributed")
  })

  it("is off unless switched on", () => {
    expect(autoMapelEnabled({})).toBe(false)
    expect(autoMapelEnabled({ AGENT_API_AUTO_MAPEL: "true" })).toBe(true)
  })
})
