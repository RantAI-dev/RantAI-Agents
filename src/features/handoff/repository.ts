import { prisma } from "@/lib/prisma"

export async function createConversation(data: {
  sessionId: string
  status: string
  channel: string
  customerName: string
  customerEmail?: string
  productInterest?: string
  handoffAt: Date
  organizationId: string
}) {
  return prisma.conversation.create({
    data,
  })
}

export async function createMessagesMany(
  data: Array<{ conversationId: string; role: string; content: string }>
) {
  return prisma.message.createMany({
    data,
  })
}

export async function createMessage(data: {
  conversationId: string
  role: string
  content: string
}) {
  return prisma.message.create({
    data,
  })
}

// Tenant-scoped: a conversation id from another org resolves to null (404),
// never to the row. `findFirst` because organizationId is not part of a
// unique index.
export async function findConversationById(conversationId: string, organizationId: string) {
  return prisma.conversation.findFirst({
    where: { id: conversationId, organizationId },
    include: {
      agent: { select: { name: true } },
    },
  })
}

export async function findConversationSessionId(conversationId: string, organizationId: string) {
  return prisma.conversation.findFirst({
    where: { id: conversationId, organizationId },
    select: { sessionId: true },
  })
}

export async function findMessagesAfterConversation(
  conversationId: string,
  organizationId: string,
  after?: Date
) {
  return prisma.message.findMany({
    where: {
      conversationId,
      conversation: { organizationId },
      role: { in: ["AGENT", "SYSTEM"] },
      ...(after ? { createdAt: { gt: after } } : {}),
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      role: true,
      content: true,
      createdAt: true,
    },
  })
}

export async function countWaitingConversations(organizationId: string) {
  return prisma.conversation.count({
    where: { status: "WAITING_FOR_AGENT", organizationId },
  })
}
