import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Prisma } from "@prisma/client"
import { discoverPublicWorkflows, isWorkflowPublicServiceError } from "./service"
import * as repository from "./repository"

// CG-X1 regression: a workflow API key must only discover its own org's workflows.

vi.mock("./repository", () => ({
  findWorkflowById: vi.fn(),
  findWorkflowRunById: vi.fn(),
  findActiveWorkflows: vi.fn(),
  findApiEnabledWorkflowByKey: vi.fn(),
  findDiscoverableWorkflows: vi.fn(),
}))

vi.mock("@/lib/embed/rate-limiter", () => ({ checkRateLimit: vi.fn() }))
vi.mock("@/lib/workflow", () => ({ workflowEngine: { execute: vi.fn() } }))
vi.mock("@/lib/workflow/chatflow", () => ({ executeChatflow: vi.fn() }))

const OWN = { id: "wf_own", name: "Own", mode: "STANDARD", description: null, organizationId: "org_a" }
const FOREIGN = { id: "wf_foreign", name: "Foreign", mode: "STANDARD", description: null, organizationId: "org_b" }

describe("discoverPublicWorkflows tenancy", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(repository.findApiEnabledWorkflowByKey).mockResolvedValue({
      id: "wf_own",
      organizationId: "org_a",
    } as never)
    // Simulate the DB applying the where clause the service hands it.
    vi.mocked(repository.findDiscoverableWorkflows).mockImplementation(
      async (where: Prisma.WorkflowWhereInput) =>
        [OWN, FOREIGN].filter(
          (w) => !("organizationId" in where) || w.organizationId === where.organizationId,
        ) as never,
    )
  })

  it("does not return another org's workflows to a foreign key (negative)", async () => {
    const result = await discoverPublicWorkflows({ apiKey: "key_a", query: {} })

    if (isWorkflowPublicServiceError(result) || result.kind !== "json") {
      throw new Error("expected a json result")
    }
    expect(result.status).toBe(200)
    const ids = (result.body as Array<{ id: string }>).map((w) => w.id)
    expect(ids).not.toContain("wf_foreign")
    expect(repository.findDiscoverableWorkflows).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org_a" }),
    )
  })

  it("returns the key holder's own org workflows (positive control)", async () => {
    const result = await discoverPublicWorkflows({ apiKey: "key_a", query: {} })

    expect(result).toMatchObject({ kind: "json", status: 200, body: [expect.objectContaining({ id: "wf_own" })] })
  })
})
