import { Server as IOServer } from "socket.io"
import type { Server as HTTPServer } from "http"
import { prisma } from "./prisma"
import {
  ConversationStatus,
  MessageRole,
  AgentStatus,
  type QueueConversation,
} from "@/types/socket"
import { getPrimaryChannel, dispatchToChannel, getChannelCustomerMessage } from "./channels"
import type { ConversationData } from "./channels/types"
import { authenticateAgentApiKey } from "@/features/agent-api-keys/service"

// Store for online agents
const onlineAgents = new Map<string, string>() // agentId -> socketId

// Conversation.organizationId is nullable (see the CG-X1 migration note on the
// Prisma model): legacy/customer-created rows without an org signal stay
// null and are never matched here, so they can't be joined by any agent.
// `agentId` on these socket events is client-supplied and not otherwise
// verified — this check stops a caller from attaching to another org's
// conversation by id even while that broader gap remains.
async function agentBelongsToConversationOrg(
  agentId: string | undefined,
  conversationId: string
): Promise<boolean> {
  if (!agentId) return false
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { organizationId: true },
  })
  if (!conversation?.organizationId) return false
  const membership = await prisma.organizationMember.findFirst({
    where: {
      userId: agentId,
      organizationId: conversation.organizationId,
      acceptedAt: { not: null },
    },
    select: { id: true },
  })
  return membership !== null
}

// Share IO instance via globalThis so API routes can access it.
// Next.js bundler (Turbopack/webpack) may create separate module instances
// for the custom server vs API routes, so module-level vars aren't shared.
// This pattern mirrors how Prisma shares its client via globalThis.
declare global {
  // eslint-disable-next-line no-var
  var __socketIO: IOServer | undefined
}

let ioInstance: IOServer | null = null

export function getIOInstance(): IOServer | null {
  return ioInstance || globalThis.__socketIO || null
}

export function initSocketServer(httpServer: HTTPServer): IOServer {
  const io = new IOServer(httpServer, {
    path: "/api/socket",
    addTrailingSlash: false,
    cors: {
      origin: process.env.NEXTAUTH_URL || "http://localhost:3000",
      methods: ["GET", "POST"],
    },
  })

  ioInstance = io
  globalThis.__socketIO = io

  // Multi-instance realtime: when REDIS_URL is set, attach the Redis adapter so
  // events emitted on one app instance reach sockets connected to any other
  // instance. When it's unset we keep the default in-memory adapter — behaviour
  // is identical to single-instance deployments. Adapter setup is best-effort:
  // if it fails we log and continue WITHOUT it (degrade to single-instance)
  // rather than crash the server. The pub/sub clients are closed by wrapping
  // io.close() (see below) so graceful shutdown stays clean.
  const redisUrl = process.env.REDIS_URL
  if (redisUrl) {
    // Attach the adapter asynchronously (dynamic import, matching this file's
    // lazy-load style) so initSocketServer stays synchronous and OSS consumers
    // without ioredis / the adapter installed never load them. There are no
    // connections at init time, so attaching the adapter a tick later is safe.
    void (async () => {
      try {
        const { default: Redis } = await import("ioredis")
        const { createAdapter } = await import("@socket.io/redis-adapter")

        const pub = new Redis(redisUrl)
        const sub = pub.duplicate()

        // Don't let a Redis blip take down the process — log and let ioredis
        // reconnect on its own.
        pub.on("error", (err: Error) => console.error("[socket] redis pub error:", err))
        sub.on("error", (err: Error) => console.error("[socket] redis sub error:", err))

        io.adapter(createAdapter(pub, sub))

        // Close the pub/sub clients when the io server closes so graceful
        // shutdown (server.ts calls io.close()) doesn't leave the two Redis
        // connections holding the process open past server.close(). The Server
        // exposes no public "close" event, so we wrap io.close() to quit the
        // clients after the underlying close resolves, preserving its async
        // signature and optional callback.
        const originalClose = io.close.bind(io)
        io.close = ((fn?: (err?: Error) => void) => {
          return originalClose(async (err?: Error) => {
            await Promise.allSettled([pub.quit(), sub.quit()])
            fn?.(err)
          })
        }) as typeof io.close

        console.log("[socket] Redis adapter enabled — multi-instance broadcast active")
      } catch (error) {
        // Degrade to the in-memory adapter (single-instance broadcast only).
        console.error(
          "[socket] Redis adapter setup failed, falling back to in-memory (single-instance) mode:",
          error
        )
      }
    })()
  } else {
    console.log("[socket] REDIS_URL not set — in-memory adapter (single-instance) mode")
  }

  // API key authentication middleware for external connections
  io.use(async (socket, next) => {
    const apiKey = socket.handshake.auth?.apiKey as string | undefined
    if (!apiKey) return next() // No API key = dashboard/widget connection (existing behavior)

    try {
      const result = await authenticateAgentApiKey(apiKey)
      if (!result) return next(new Error("Invalid API key"))

      socket.data.apiKeyId = result.apiKey.id
      socket.data.assistantId = result.apiKey.assistantId
      socket.data.isExternalApi = true
      next()
    } catch {
      next(new Error("Authentication failed"))
    }
  })

  io.on("connection", (socket) => {
    console.log("Client connected:", socket.id)

    // External API chat via WebSocket
    if (socket.data.isExternalApi) {
      socket.on("api:chat", async ({ messages, stream }: { messages: Array<{ role: string; content: string }>; stream?: boolean }) => {
        try {
          const { runV1ChatCompletion, authenticateV1Request } = await import("@/features/agent-api/service")
          const { V1ChatCompletionSchema } = await import("@/features/agent-api/schema")

          const parsed = V1ChatCompletionSchema.safeParse({
            messages,
            stream: stream ?? true,
          })
          if (!parsed.success) {
            socket.emit("api:error", { error: "Invalid message format" })
            return
          }

          // Build auth result from socket data
          const authResult = {
            apiKey: {
              id: socket.data.apiKeyId,
              assistantId: socket.data.assistantId,
              scopes: ["chat", "chat:stream"],
              ipWhitelist: [],
            },
            assistant: { id: socket.data.assistantId, name: "", emoji: null },
          }

          const response = await runV1ChatCompletion(authResult, parsed.data)

          if (parsed.data.stream && response.body) {
            const reader = response.body.getReader()
            const decoder = new TextDecoder()
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              const text = decoder.decode(value, { stream: true })
              // Parse SSE lines and emit chunks
              for (const line of text.split("\n")) {
                if (line.startsWith("data: ") && line !== "data: [DONE]") {
                  try {
                    const data = JSON.parse(line.slice(6))
                    socket.emit("api:chunk", data)
                  } catch { /* skip unparseable lines */ }
                } else if (line === "data: [DONE]") {
                  socket.emit("api:done")
                }
              }
            }
          } else {
            const text = await response.text()
            socket.emit("api:response", JSON.parse(text))
          }
        } catch (err) {
          console.error("[Socket API] api:chat error:", err)
          socket.emit("api:error", { error: "Internal server error" })
        }
      })
    }

    // Customer joins a conversation room
    socket.on("chat:join", async ({ sessionId }) => {
      socket.join(`conversation:${sessionId}`)
      console.log(`Socket ${socket.id} joined conversation:${sessionId}`)
    })

    // Customer sends a message
    socket.on("chat:message", async ({ content, sessionId }) => {
      try {
        // Find or create conversation
        let conversation = await prisma.conversation.findUnique({
          where: { sessionId },
        })

        if (!conversation) {
          conversation = await prisma.conversation.create({
            data: {
              sessionId,
              status: ConversationStatus.AI_ACTIVE,
            },
          })
        }

        // Save message
        const message = await prisma.message.create({
          data: {
            conversationId: conversation.id,
            role: MessageRole.USER,
            content,
          },
        })

        // Broadcast to the conversation room (customer will receive this)
        io.to(`conversation:${sessionId}`).emit("chat:message", {
          id: message.id,
          role: message.role,
          content: message.content,
          createdAt: message.createdAt.toISOString(),
        })

        // If agent is connected (Portal), notify them via conversation:message
        if (
          conversation.agentId &&
          conversation.status === ConversationStatus.AGENT_CONNECTED
        ) {
          io.to(`conversation:${sessionId}`).emit("conversation:message", {
            conversationId: conversation.id,
            id: message.id,
            role: message.role,
            content: message.content,
            createdAt: message.createdAt.toISOString(),
          })
        }
      } catch (error) {
        console.error("Error handling chat message:", error)
        socket.emit("chat:error", { message: "Failed to send message" })
      }
    })

    // Customer typing indicator
    socket.on("chat:typing", async ({ sessionId }) => {
      const conversation = await prisma.conversation.findUnique({
        where: { sessionId },
      })

      if (conversation?.agentId) {
        io.to(`agent:${conversation.agentId}`).emit("conversation:typing", {
          conversationId: conversation.id,
        })
      }
    })

    // Customer requests agent handoff
    socket.on(
      "chat:request-agent",
      async ({ sessionId, customerName, customerEmail, productInterest }) => {
        try {
          // Check if there's an existing conversation for this session
          let existingConversation = await prisma.conversation.findUnique({
            where: { sessionId },
            include: {
              _count: { select: { messages: true } },
            },
          })

          let conversation
          let effectiveSessionId = sessionId

          // Create a new conversation if:
          // 1. The existing conversation was resolved, OR
          // 2. The existing conversation has an agent assigned (previous session not cleaned up)
          const shouldCreateNew =
            existingConversation?.status === ConversationStatus.RESOLVED ||
            (existingConversation?.agentId && existingConversation?._count?.messages > 0)

          if (shouldCreateNew) {
            // Generate a new unique session by appending timestamp
            const newSessionId = `${sessionId.split("-")[0]}-${Date.now()}`
            effectiveSessionId = newSessionId

            console.log(`[Socket] Creating new conversation. Old sessionId: ${sessionId}, New: ${newSessionId}`)

            // Update the socket room
            socket.leave(`conversation:${sessionId}`)
            socket.join(`conversation:${newSessionId}`)

            conversation = await prisma.conversation.create({
              data: {
                sessionId: newSessionId,
                status: ConversationStatus.WAITING_FOR_AGENT,
                customerName,
                customerEmail,
                productInterest,
                handoffAt: new Date(),
              },
              include: {
                messages: {
                  orderBy: { createdAt: "desc" },
                  take: 1,
                },
              },
            })

            // Notify customer about the new session
            socket.emit("chat:new-session", { sessionId: newSessionId })
          } else if (existingConversation) {
            // Update existing conversation that's still in progress
            conversation = await prisma.conversation.update({
              where: { sessionId },
              data: {
                status: ConversationStatus.WAITING_FOR_AGENT,
                customerName,
                customerEmail,
                productInterest,
                handoffAt: new Date(),
                agentId: null, // Clear any previous agent
              },
              include: {
                messages: {
                  orderBy: { createdAt: "desc" },
                  take: 1,
                },
              },
            })
          } else {
            // Create new conversation
            conversation = await prisma.conversation.create({
              data: {
                sessionId,
                status: ConversationStatus.WAITING_FOR_AGENT,
                customerName,
                customerEmail,
                productInterest,
                handoffAt: new Date(),
              },
              include: {
                messages: {
                  orderBy: { createdAt: "desc" },
                  take: 1,
                },
              },
            })
          }

          // Add system message
          await prisma.message.create({
            data: {
              conversationId: conversation.id,
              role: MessageRole.SYSTEM,
              content: `Customer requested to speak with an agent. Product interest: ${productInterest || "Not specified"}`,
            },
          })

          // Check the configured primary channel
          const channelConfig = await getPrimaryChannel()
          const channel = channelConfig?.channel || "PORTAL"

          console.log(`[Socket] Primary channel: ${channel}`)

          if (channel === "PORTAL") {
            // PORTAL: Use existing queue behavior
            socket.emit("chat:status-update", {
              status: ConversationStatus.WAITING_FOR_AGENT,
            })

            // Get queue position
            const queuePosition = await getQueuePosition(conversation.id)
            socket.emit("chat:queue-position", { position: queuePosition })

            // Notify all online agents about new conversation in queue
            const queueConversation: QueueConversation = {
              id: conversation.id,
              sessionId: conversation.sessionId,
              customerName: conversation.customerName,
              customerEmail: conversation.customerEmail,
              customerPhone: conversation.customerPhone,
              productInterest: conversation.productInterest,
              channel: conversation.channel,
              createdAt: conversation.createdAt.toISOString(),
              handoffAt: conversation.handoffAt?.toISOString() || null,
              messagePreview: conversation.messages[0]?.content || null,
            }

            io.to("agents").emit("conversation:new", queueConversation)

            // Update queue for all agents
            await broadcastQueueUpdate(io)
          } else {
            // OTHER CHANNELS: Dispatch to configured channel
            // Fetch full conversation data with messages
            const fullConversation = await prisma.conversation.findUnique({
              where: { id: conversation.id },
              include: {
                messages: {
                  orderBy: { createdAt: "asc" },
                },
              },
            })

            if (fullConversation && channelConfig) {
              const conversationData: ConversationData = {
                id: fullConversation.id,
                sessionId: fullConversation.sessionId,
                customerName: fullConversation.customerName,
                customerEmail: fullConversation.customerEmail,
                customerPhone: fullConversation.customerPhone,
                productInterest: fullConversation.productInterest,
                messages: fullConversation.messages.map((m) => ({
                  role: m.role,
                  content: m.content,
                  createdAt: m.createdAt,
                })),
              }

              // Dispatch to the channel
              const result = await dispatchToChannel(conversationData, channelConfig)

              if (result.success) {
                // Update conversation with channel info
                await prisma.conversation.update({
                  where: { id: conversation.id },
                  data: {
                    channel,
                    externalId: result.externalId,
                    status: ConversationStatus.WAITING_FOR_AGENT,
                  },
                })

                // Add system message about the channel
                await prisma.message.create({
                  data: {
                    conversationId: conversation.id,
                    role: MessageRole.SYSTEM,
                    content: result.customerMessage || getChannelCustomerMessage(channel),
                  },
                })

                // Notify customer about the channel response
                socket.emit("chat:status-update", {
                  status: ConversationStatus.WAITING_FOR_AGENT,
                })

                socket.emit("chat:channel-response", {
                  channel,
                  message: result.customerMessage || getChannelCustomerMessage(channel),
                  externalId: result.externalId,
                  metadata: result.metadata,
                })
              } else {
                // Channel dispatch failed, fall back to Portal queue
                console.error(`[Socket] Channel dispatch failed: ${result.message}`)

                socket.emit("chat:status-update", {
                  status: ConversationStatus.WAITING_FOR_AGENT,
                })

                const queuePosition = await getQueuePosition(conversation.id)
                socket.emit("chat:queue-position", { position: queuePosition })

                const queueConversation: QueueConversation = {
                  id: conversation.id,
                  sessionId: conversation.sessionId,
                  customerName: conversation.customerName,
                  customerEmail: conversation.customerEmail,
                  customerPhone: conversation.customerPhone,
                  productInterest: conversation.productInterest,
                  channel: conversation.channel,
                  createdAt: conversation.createdAt.toISOString(),
                  handoffAt: conversation.handoffAt?.toISOString() || null,
                  messagePreview: conversation.messages[0]?.content || null,
                }

                io.to("agents").emit("conversation:new", queueConversation)
                await broadcastQueueUpdate(io)
              }
            }
          }
        } catch (error) {
          console.error("Error requesting agent:", error)
          socket.emit("chat:error", { message: "Failed to request agent" })
        }
      }
    )

    // Customer leaves
    socket.on("chat:leave", async ({ sessionId }) => {
      socket.leave(`conversation:${sessionId}`)

      const conversation = await prisma.conversation.findUnique({
        where: { sessionId },
      })

      if (conversation) {
        // Notify portal agent if connected
        if (conversation.agentId) {
          io.to(`agent:${conversation.agentId}`).emit("conversation:ended", {
            conversationId: conversation.id,
          })
        }
      }
    })

    // Agent goes online
    socket.on("agent:online", async ({ agentId }) => {
      socket.data.agentId = agentId
      onlineAgents.set(agentId, socket.id)
      socket.join("agents")
      socket.join(`agent:${agentId}`)

      await prisma.user.update({
        where: { id: agentId },
        data: { status: AgentStatus.ONLINE },
      })

      // Send current queue to the agent
      await broadcastQueueUpdate(io)

      console.log(`Agent ${agentId} is now online`)
    })

    // Agent goes offline
    socket.on("agent:offline", async ({ agentId }) => {
      onlineAgents.delete(agentId)
      socket.leave("agents")
      socket.leave(`agent:${agentId}`)

      await prisma.user.update({
        where: { id: agentId },
        data: { status: AgentStatus.OFFLINE },
      })

      console.log(`Agent ${agentId} is now offline`)
    })

    // Agent changes status
    socket.on("agent:status-change", async ({ agentId, status }) => {
      await prisma.user.update({
        where: { id: agentId },
        data: { status },
      })
    })

    // Agent accepts a conversation
    socket.on("agent:accept", async ({ agentId, conversationId }) => {
      try {
        if (!(await agentBelongsToConversationOrg(agentId, conversationId))) {
          console.warn(`Agent ${agentId} denied accept on conversation ${conversationId}: cross-org or unowned`)
          return
        }
        const conversation = await prisma.conversation.update({
          where: { id: conversationId },
          data: {
            status: ConversationStatus.AGENT_CONNECTED,
            agentId,
          },
        })

        const agent = await prisma.user.findUnique({
          where: { id: agentId },
        })

        // Leave any previous conversation rooms first (except agent-specific rooms)
        const rooms = Array.from(socket.rooms)
        for (const room of rooms) {
          if (room.startsWith("conversation:") && room !== `conversation:${conversation.sessionId}`) {
            socket.leave(room)
          }
        }

        // Join the conversation room
        socket.join(`conversation:${conversation.sessionId}`)

        // Add system message
        await prisma.message.create({
          data: {
            conversationId: conversation.id,
            role: MessageRole.SYSTEM,
            content: `${agent?.name || "An agent"} has joined the conversation.`,
          },
        })

        // Notify customer
        io.to(`conversation:${conversation.sessionId}`).emit(
          "chat:agent-joined",
          {
            agentName: agent?.name || "Agent",
          }
        )

        io.to(`conversation:${conversation.sessionId}`).emit(
          "chat:status-update",
          {
            status: ConversationStatus.AGENT_CONNECTED,
          }
        )

        // Update queue for all agents
        await broadcastQueueUpdate(io)

        console.log(`Agent ${agentId} accepted conversation ${conversationId}`)
      } catch (error) {
        console.error("Error accepting conversation:", error)
      }
    })

    // Agent sends a message
    socket.on("agent:message", async ({ agentId, conversationId, content }) => {
      try {
        const senderId = agentId ?? socket.data.agentId
        if (!(await agentBelongsToConversationOrg(senderId, conversationId))) {
          console.warn(`Agent ${senderId} denied message on conversation ${conversationId}: cross-org or unowned`)
          return
        }

        const conversation = await prisma.conversation.findUnique({
          where: { id: conversationId },
        })

        if (!conversation) return

        // Save message
        const message = await prisma.message.create({
          data: {
            conversationId,
            role: MessageRole.AGENT,
            content,
          },
        })

        // Send to customer based on channel
        if (conversation.channel === "WHATSAPP" && conversation.customerPhone) {
          // Send via Twilio WhatsApp API
          try {
            const { twilioWhatsApp } = await import("./twilio-whatsapp")
            await twilioWhatsApp.sendMessage({
              to: conversation.customerPhone,
              message: content,
            })
            console.log(`[Socket] Sent WhatsApp message to ${conversation.customerPhone}`)
          } catch (waError) {
            console.error("[Socket] Failed to send WhatsApp message:", waError)
          }
        } else {
          // Send via socket for Portal/web chat (customer receives this)
          io.to(`conversation:${conversation.sessionId}`).emit("chat:message", {
            id: message.id,
            role: message.role,
            content: message.content,
            createdAt: message.createdAt.toISOString(),
          })
        }

        // Also emit conversation:message so the agent dashboard gets the DB-confirmed message
        // (replaces the optimistic pending message in the agent UI)
        io.to(`conversation:${conversation.sessionId}`).emit("conversation:message", {
          conversationId: conversation.id,
          id: message.id,
          role: message.role,
          content: message.content,
          createdAt: message.createdAt.toISOString(),
        })
      } catch (error) {
        console.error("Error sending agent message:", error)
      }
    })

    // Agent rejoins a conversation room (after page refresh / reconnect)
    socket.on("agent:rejoin-conversation", async ({ agentId, conversationId }) => {
      try {
        if (!(await agentBelongsToConversationOrg(agentId, conversationId))) {
          console.warn(`Agent ${agentId} denied rejoin on conversation ${conversationId}: cross-org or unowned`)
          return
        }

        const conversation = await prisma.conversation.findUnique({
          where: { id: conversationId },
        })

        if (
          conversation &&
          conversation.agentId === agentId &&
          conversation.status === ConversationStatus.AGENT_CONNECTED
        ) {
          socket.join(`conversation:${conversation.sessionId}`)
          console.log(`Agent ${agentId} rejoined conversation ${conversationId}`)
        }
      } catch (error) {
        console.error("Error rejoining conversation:", error)
      }
    })

    // Agent typing indicator
    socket.on("agent:typing", async ({ conversationId }) => {
      if (!(await agentBelongsToConversationOrg(socket.data.agentId, conversationId))) {
        return
      }

      const conversation = await prisma.conversation.findUnique({
        where: { id: conversationId },
      })

      if (conversation) {
        io.to(`conversation:${conversation.sessionId}`).emit("chat:agent-typing")
      }
    })

    // Agent leaves conversation view (goes back without resolving). Leaving a
    // socket.io room is not itself sensitive (no data is read or written), so
    // this stays unscoped — the room join it undoes is what's guarded above.
    socket.on("agent:leave-conversation", async ({ conversationId }) => {
      try {
        const conversation = await prisma.conversation.findUnique({
          where: { id: conversationId },
        })

        if (conversation) {
          socket.leave(`conversation:${conversation.sessionId}`)
          console.log(`Agent left conversation view: ${conversationId}`)
        }
      } catch (error) {
        console.error("Error leaving conversation:", error)
      }
    })

    // Agent resolves conversation
    socket.on("agent:resolve", async ({ agentId, conversationId }) => {
      try {
        if (!(await agentBelongsToConversationOrg(agentId, conversationId))) {
          console.warn(`Agent ${agentId} denied resolve on conversation ${conversationId}: cross-org or unowned`)
          return
        }

        const conversation = await prisma.conversation.update({
          where: { id: conversationId },
          data: {
            status: ConversationStatus.RESOLVED,
            resolvedAt: new Date(),
          },
        })

        // Add system message
        await prisma.message.create({
          data: {
            conversationId,
            role: MessageRole.SYSTEM,
            content: "Conversation has been resolved. Thank you!",
          },
        })

        // Notify customer
        io.to(`conversation:${conversation.sessionId}`).emit("chat:status-update", {
          status: ConversationStatus.RESOLVED,
        })

        // Leave the conversation room
        socket.leave(`conversation:${conversation.sessionId}`)

        console.log(`Conversation ${conversationId} resolved by agent ${agentId}`)
      } catch (error) {
        console.error("Error resolving conversation:", error)
      }
    })

    // Dashboard clients join their org room to receive org-scoped events (e.g. media:job:update)
    socket.on("org:join" as string, ({ organizationId }: { organizationId: string }) => {
      socket.join(`org:${organizationId}`)
    })

    socket.on("org:leave" as string, ({ organizationId }: { organizationId: string }) => {
      socket.leave(`org:${organizationId}`)
    })

    // Workflow execution: join/leave run room for real-time updates
    socket.on("workflow:join" as string, ({ runId }: { runId: string }) => {
      socket.join(`workflow:${runId}`)
    })

    socket.on("workflow:leave" as string, ({ runId }: { runId: string }) => {
      socket.leave(`workflow:${runId}`)
    })

    // Handle disconnect
    socket.on("disconnect", () => {
      // Find and remove agent if this was an agent socket
      for (const [agentId, socketId] of onlineAgents.entries()) {
        if (socketId === socket.id) {
          onlineAgents.delete(agentId)
          prisma.user
            .update({
              where: { id: agentId },
              data: { status: AgentStatus.OFFLINE },
            })
            .catch(console.error)
          break
        }
      }

      console.log("Client disconnected:", socket.id)
    })
  })

  return io
}

async function getQueuePosition(conversationId: string): Promise<number> {
  const waitingConversations = await prisma.conversation.findMany({
    where: { status: ConversationStatus.WAITING_FOR_AGENT },
    orderBy: { handoffAt: "asc" },
    select: { id: true },
  })

  const position = waitingConversations.findIndex((c) => c.id === conversationId)
  return position + 1
}

export async function broadcastQueueUpdate(io: IOServer) {
  const conversations = await prisma.conversation.findMany({
    where: { status: ConversationStatus.WAITING_FOR_AGENT },
    orderBy: { handoffAt: "asc" },
    include: {
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  })

  const queueConversations: QueueConversation[] = conversations.map((c) => ({
    id: c.id,
    sessionId: c.sessionId,
    customerName: c.customerName,
    customerEmail: c.customerEmail,
    customerPhone: c.customerPhone,
    productInterest: c.productInterest,
    channel: c.channel,
    createdAt: c.createdAt.toISOString(),
    handoffAt: c.handoffAt?.toISOString() || null,
    messagePreview: c.messages[0]?.content || null,
  }))

  io.to("agents").emit("queue:update", { conversations: queueConversations })
}

export function getOnlineAgentsCount(): number {
  return onlineAgents.size
}

/**
 * Emit an event to all sockets subscribed to an organization room.
 * Safe to call from any server context (API routes, service layer, LLM tools).
 * No-op if Socket.io is not initialized. Never throws.
 */
export function emitToOrgRoom(organizationId: string, event: string, payload: unknown): void {
  try {
    const io = getIOInstance()
    if (!io) return
    io.to(`org:${organizationId}`).emit(event, payload)
  } catch (error) {
    console.warn("[socket] emitToOrgRoom failed:", error)
  }
}
