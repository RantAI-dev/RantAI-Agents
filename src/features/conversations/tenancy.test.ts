/**
 * Cross-tenant (IDOR) contract tests for handoff `Conversation` rows.
 *
 * `Conversation` had no `organizationId` at all, so every signed-in user could
 * list, read and post into every org's handoff conversations
 * (customerName/email/phone). These tests drive the two services that back the
 * dashboard routes — `chat-public` (GET/POST /api/conversations, .../messages,
 * .../status) and `handoff` (GET/POST /api/dashboard/handoff[/message]) —
 * through a tenant-aware Prisma stand-in. Every negative case has a positive
 * owner control so a broken code path cannot pass as "denied".
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({
  prisma: {
    conversation: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
    },
    message: { findMany: vi.fn(), create: vi.fn(), createMany: vi.fn() },
  },
}))
vi.mock("@/lib/socket", () => ({
  getIOInstance: vi.fn(() => null),
  broadcastQueueUpdate: vi.fn(),
}))
vi.mock("@/lib/chat/file-processor", () => ({ processChatFile: vi.fn() }))

import { prisma } from "@/lib/prisma"
import {
  getConversationStatus,
  listConversationMessages,
  listConversations,
} from "@/features/chat-public/service"
import {
  getDashboardHandoffStatus,
  sendDashboardHandoffMessage,
} from "@/features/handoff/service"

const OWNER = "org_owner"
const FOREIGN = "org_foreign"

type Row = {
  id: string
  sessionId: string
  status: string
  organizationId: string | null
  agent?: null
  messages?: unknown[]
}

const own: Row = { id: "conv_own", sessionId: "s_own", status: "WAITING_FOR_AGENT", organizationId: OWNER, agent: null, messages: [] }
const foreign: Row = { id: "conv_foreign", sessionId: "s_foreign", status: "WAITING_FOR_AGENT", organizationId: FOREIGN, agent: null, messages: [] }
const rows = [own, foreign]

const messagesByConversation: Record<string, Array<{ id: string; role: string; content: string; createdAt: Date }>> = {
  conv_own: [{ id: "m_own", role: "AGENT", content: "hi", createdAt: new Date(0) }],
  conv_foreign: [{ id: "m_foreign", role: "AGENT", content: "secret", createdAt: new Date(0) }],
}

type Where = Record<string, unknown>

/** Models Postgres: an unscoped query returns the row regardless of tenant (the bug). */
function matches(row: Row, where: Where): boolean {
  if (where.id !== undefined && where.id !== row.id) return false
  if (where.sessionId !== undefined && where.sessionId !== row.sessionId) return false
  if (where.status !== undefined) {
    const s = where.status as { in?: string[] } | string
    if (typeof s === "string" ? s !== row.status : !s.in?.includes(row.status)) return false
  }
  if ("organizationId" in where && where.organizationId !== row.organizationId) return false
  return true
}

describe("handoff conversation tenancy", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.conversation.findFirst).mockImplementation((async (args: { where: Where }) =>
      rows.find((r) => matches(r, args.where)) ?? null) as never)
    vi.mocked(prisma.conversation.findUnique).mockImplementation((async (args: { where: Where }) =>
      rows.find((r) => matches(r, args.where)) ?? null) as never)
    vi.mocked(prisma.conversation.findMany).mockImplementation((async (args: { where: Where }) =>
      rows.filter((r) => matches(r, args.where))) as never)
    vi.mocked(prisma.message.findMany).mockImplementation((async (args: {
      where: { conversationId: string; conversation?: { organizationId?: string } }
    }) => {
      const conv = rows.find((r) => r.id === args.where.conversationId)
      if (!conv) return []
      const orgFilter = args.where.conversation?.organizationId
      if (orgFilter !== undefined && orgFilter !== conv.organizationId) return []
      return messagesByConversation[conv.id] ?? []
    }) as never)
    vi.mocked(prisma.message.create).mockImplementation((async (args: { data: Record<string, unknown> }) => ({
      id: "m_new",
      createdAt: new Date(0),
      ...args.data,
    })) as never)
  })

  // ---- GET /api/conversations -------------------------------------------
  it("listConversations: owner sees only its own conversations", async () => {
    const result = await listConversations(OWNER)
    expect(Array.isArray(result)).toBe(true)
    const ids = (result as Row[]).map((r) => r.id)
    expect(ids).toContain("conv_own")
    expect(ids).not.toContain("conv_foreign")
  })

  it("listConversations: an org with no conversations sees none", async () => {
    expect(await listConversations("org_third")).toEqual([])
  })

  // ---- GET /api/conversations/[id]/status --------------------------------
  it("getConversationStatus: foreign org gets 404", async () => {
    expect(await getConversationStatus({ conversationId: "conv_own", organizationId: FOREIGN })).toEqual({
      status: 404,
      error: "Not found",
    })
  })

  it("getConversationStatus: owner gets the row", async () => {
    expect(await getConversationStatus({ conversationId: "conv_own", organizationId: OWNER })).toEqual({
      status: "WAITING_FOR_AGENT",
    })
  })

  // ---- GET /api/conversations/[id]/messages ------------------------------
  it("listConversationMessages: foreign org gets 404 and no messages", async () => {
    const result = await listConversationMessages({ conversationId: "conv_own", organizationId: FOREIGN })
    expect(result).toEqual({ status: 404, error: "Not found" })
  })

  it("listConversationMessages: owner gets the messages", async () => {
    const result = await listConversationMessages({ conversationId: "conv_own", organizationId: OWNER })
    expect(result).toMatchObject({ messages: [{ id: "m_own" }] })
  })

  // ---- GET /api/dashboard/handoff ----------------------------------------
  it("getDashboardHandoffStatus: foreign org gets 404", async () => {
    const result = await getDashboardHandoffStatus({ conversationId: "conv_own", organizationId: FOREIGN })
    expect(result).toEqual({ status: 404, error: "Conversation not found" })
  })

  it("getDashboardHandoffStatus: owner gets status and messages", async () => {
    const result = await getDashboardHandoffStatus({ conversationId: "conv_own", organizationId: OWNER })
    expect(result).toMatchObject({ status: "WAITING_FOR_AGENT", messages: [{ id: "m_own" }] })
  })

  // ---- POST /api/dashboard/handoff/message --------------------------------
  it("sendDashboardHandoffMessage: foreign org gets 404 and nothing is written", async () => {
    const result = await sendDashboardHandoffMessage({
      organizationId: FOREIGN,
      input: { conversationId: "conv_own", content: "hello" },
    })
    expect(result).toEqual({ status: 404, error: "Conversation not found" })
    expect(prisma.message.create).not.toHaveBeenCalled()
  })

  it("sendDashboardHandoffMessage: owner posts the message", async () => {
    const result = await sendDashboardHandoffMessage({
      organizationId: OWNER,
      input: { conversationId: "conv_own", content: "hello" },
    })
    expect(result).toEqual({ messageId: "m_new" })
    expect(prisma.message.create).toHaveBeenCalledTimes(1)
  })
})
