import { streamText, convertToModelMessages, tool, zodSchema, stepCountIs } from "ai"
import { z } from "zod"
import { getChatProvider, resolveModelId } from "@/lib/llm/provider"
import {
  smartRetrieve,
  formatContextForPrompt,
  smartHybridRetrieve,
  formatHybridContextForPrompt,
} from "@/lib/rag"
import type { HybridSearchStats } from "@/lib/rag/hybrid-search"
import { retrieveR3FContext } from "@/lib/rag/r3f-retriever"
import { searchByDocumentIds } from "@/lib/rag/vector-store"
import { DEFAULT_MODEL_ID, isValidModelAsync, getModelByIdAsync } from "@/lib/models"
import { getPlatformDefaultModel } from "@/lib/llm/provider-registry"
import { resolveToolsForAssistant, resolveToolsByNames } from "@/lib/tools"
import {
  LANGUAGE_INSTRUCTION,
  LIVE_CHAT_HANDOFF_INSTRUCTION,
  CORRECTION_INSTRUCTION_WITH_TOOL,
  OUTPUT_HYGIENE_INSTRUCTION,
  buildToolInstruction,
} from "@/lib/prompts/instructions"
import {
  resolveRequiredToolNamesForSkills,
  resolveSkillsForAssistant,
} from "@/lib/skills/resolver"
import { executeChatflow, type ChatflowMemoryContext } from "@/lib/workflow/chatflow"
import { resolveMaxSteps } from "@/features/chat-public/step-budget"
import { extractAndSaveFacts, stripSources } from "@/lib/workflow/chatflow-memory"
import {
  loadWorkingMemory,
  updateWorkingMemory,
  loadUserProfile,
  updateUserProfile,
  semanticRecall,
  storeForSemanticRecall,
  buildPromptWithMemory,
  getMemoryStats,
  getMastraMemory,
  MEMORY_CONFIG,
  getMemoryConfigSummary,
  WorkingMemory,
  SemanticRecallResult,
  UserProfile,
} from "@/lib/memory"
import { CHAT_ATTACHMENT_MIME_TYPES } from "@/lib/files/mime-types"
import { processChatFile } from "@/lib/chat/file-processor"
import type { ChatRequestInput } from "./schema"
import { detectArtifactInText } from "./artifact-recovery"
import { consumeSseChunk } from "@/features/conversations/components/chat/transports/sse"
import {
  applyUiStreamEvent,
  timelineToPersisted,
  timelineText,
  timelineTools,
  stripRecoveredFence,
  type TimelinePart,
  type ToolPart,
} from "@/features/conversations/components/chat/message-timeline"
import {
  createConversation,
  findActiveChatflowByAssistantId,
  findActiveConversations,
  findAssistantById,
  findConversationMessages,
  findConversationStatus,
  findDocumentsByIds,
  readChatAttachment,
  saveChatAttachment,
  validateOwnedSessionId,
} from "./repository"

// Debug logging — only active in development
const debug = process.env.NODE_ENV !== "production"
  ? (...args: unknown[]) => console.log("[Chat API]", ...args)
  : () => {}

// RAG_TRACE=1 emits a single structured trace per request for end-to-end timing
// + chunk-score stats. Off by default. Read once at module load.
const RAG_TRACE_ENABLED = process.env.RAG_TRACE === "1"

interface RagTrace {
  traceId: string
  t0: number
  marks: Record<string, number>
  mark(name: string): void
}

function createRagTrace(): RagTrace {
  const traceId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  const t0 = Date.now()
  const marks: Record<string, number> = {}
  return {
    traceId,
    t0,
    marks,
    mark(name: string) { marks[name] = Date.now() - t0 },
  }
}

// Memory queue for tool calls (threadId -> queued items)
const memoryQueue = new Map<
  string,
  Array<{ facts?: unknown[]; preferences?: unknown[]; entities?: unknown[] }>
>()

/** Generic fallback prompt — used when no assistant is selected */
const BASE_SYSTEM_PROMPT = `You are a helpful AI assistant. Answer questions accurately, concisely, and helpfully. Be friendly and professional.`
const MAX_FILE_SIZE = 10 * 1024 * 1024
const ALLOWED_TYPES: readonly string[] = CHAT_ATTACHMENT_MIME_TYPES

export interface ChatPublicServiceError {
  status: number
  error: string
  code?: string
}

export function isChatPublicServiceError(
  value: unknown
): value is ChatPublicServiceError {
  if (typeof value !== "object" || value === null) return false
  const candidate = value as { status?: unknown; error?: unknown }
  return typeof candidate.status === "number" && typeof candidate.error === "string"
}

function appendSourcesEventToUiStreamResponse(
  response: Response,
  ragSources: Array<{ title: string; section: string | null; documentId?: string | null; assetKey?: string | null; page?: number | null; chunkType?: string | null }>,
  traceId: string | null = null,
  hooks?: {
    /** Sees every UI-stream event as it is forwarded to the client. */
    onEvent?: (event: Record<string, unknown>) => void
    /**
     * Runs once the model stream has fully drained (or the client went away);
     * whatever UI-stream events it returns are appended before the response
     * closes. Used by artifact recovery to emit a synthetic create_artifact
     * call after the fact.
     */
    afterStream?: (ended: "drained" | "cancelled") => Promise<Array<Record<string, unknown>>>
  },
) {
  const needsSources = ragSources.length > 0 && response.body
  const needsTrailer = Boolean(response.body && (hooks?.afterStream || hooks?.onEvent))
  if (!needsSources && !traceId && !needsTrailer) {
    return response
  }

  const headers = new Headers(response.headers)
  if (traceId) headers.set("X-RAG-Trace", traceId)

  if (!needsSources && !needsTrailer) {
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    })
  }

  const reader = response.body!.getReader()
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  let sseBuffer = ""
  let finished = false
  const stream = new ReadableStream({
    async start(controller) {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        controller.enqueue(value)
        if (hooks?.onEvent && value) {
          const consumed = consumeSseChunk(sseBuffer, decoder.decode(value, { stream: true }))
          sseBuffer = consumed.buffer
          for (const event of consumed.parts) hooks.onEvent(event)
        }
      }
      finished = true

      if (hooks?.afterStream) {
        try {
          for (const event of await hooks.afterStream("drained")) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
          }
        } catch (err) {
          console.error("[Chat API] afterStream hook failed:", err)
        }
      }

      if (needsSources) {
        // Structured metadata event for sources (SSE protocol line)
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ type: "sources", sources: ragSources })}\n\n`)
        )
      }
      controller.close()
    },
    cancel() {
      // Client disconnected mid-stream. Let the persistence path settle on
      // whatever was forwarded so far instead of waiting forever.
      reader.cancel().catch(() => {})
      if (!finished && hooks?.afterStream) {
        finished = true
        hooks.afterStream("cancelled").catch(() => {})
      }
    },
  })

  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/**
 * Title for a recovered artifact: the first markdown heading or bold line in
 * the reply, else the user's request trimmed, else a type label. Must pass
 * `validateArtifactTitle` (3+ chars, not generic).
 */
function deriveArtifactTitle(text: string, userQuery: string, type: string, content?: string): string {
  const clean = (s: string) => s.replace(/[`*_#]/g, "").replace(/[:：]\s*$/, "").trim()
  const trim = (s: string) => (s.length > 60 ? s.slice(0, 57).trimEnd() + "…" : s)
  // A slides deck names itself on its title slide.
  if (type === "application/slides" && content) {
    try {
      const deck = JSON.parse(content) as { slides?: Array<{ title?: unknown }> }
      const t = deck.slides?.[0]?.title
      if (typeof t === "string" && clean(t).length >= 3) return trim(clean(t))
    } catch {
      // fall through to prose heuristics
    }
  }
  const heading = text.match(/^\s*#{1,3}\s+(.+?)\s*$/m)?.[1]
    ?? text.match(/^\s*\*\*(.+?)\*\*\s*$/m)?.[1]
  if (heading && clean(heading).length >= 3) return trim(clean(heading))
  // First prose line before any fence ("Berikut deck slides tentang kopi:").
  const firstLine = text.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("```") && !l.startsWith("{"))
  if (firstLine && clean(firstLine).length >= 3 && clean(firstLine).length <= 120) return trim(clean(firstLine))
  const query = clean(userQuery)
  if (query.length >= 3 && query.length <= 120) return trim(query)
  const label = type.split("/").pop() || "artifact"
  return `Generated ${label}`
}

export async function runChat(params: {
  body: ChatRequestInput
  userId: string
  userName?: string | null
  headers: {
    assistantId: string | null
    systemPromptB64: string | null
    useKnowledgeBase: string | null
  }
  /** Forwarded from the HTTP request — used to bail out of background memory
   * work when the client disconnects. Optional so non-HTTP callers still work. */
  abortSignal?: AbortSignal
  /** When set, overrides the assistant's stored model (e.g. cloud free-tier fallback). */
  modelOverride?: string
  /** Server-resolved organization for tool execution (artifact/KB/tool scoping).
   * The trusted org for the acting user — must NOT come from the request body,
   * which is client-controlled. When set it takes precedence over the assistant's
   * org so built-in agents (org = null) still scope artifacts to the user's org. */
  organizationId?: string | null
  /** Called once with the real token usage after generation finishes — used by
   * the cloud edition to deduct credits accurately. Optional so OSS callers skip it. */
  onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void | Promise<void>
}) {
  const ragTrace: RagTrace | null = RAG_TRACE_ENABLED ? createRagTrace() : null
  try {
    const session = {
      user: {
        id: params.userId,
        name: params.userName ?? undefined,
      },
    }

    // Get assistant config from headers (most reliable method)
    const headerAssistantId = params.headers.assistantId
    const headerSystemPromptB64 = params.headers.systemPromptB64
    const headerUseKnowledgeBase = params.headers.useKnowledgeBase

    // Decode base64 system prompt from header
    let headerSystemPrompt: string | null = null
    if (headerSystemPromptB64) {
      try {
        headerSystemPrompt = Buffer.from(headerSystemPromptB64, "base64").toString(
          "utf-8"
        )
      } catch {
        debug("Failed to decode system prompt from header")
      }
    }

    // Validate the inbound sessionId at the request boundary. If it doesn't
    // point at a DashboardSession owned by this user (deleted row, stale
    // localStorage cuid, race-condition tempId UUID, foreign user), drop it
    // to undefined so downstream tools that FK against `Document.sessionId`
    // don't blow up with P2003. The chat still completes; artifacts persist
    // orphan rather than failing.
    const validatedSessionId = await validateOwnedSessionId(
      params.body.sessionId,
      params.userId,
    )
    if (params.body.sessionId && !validatedSessionId) {
      debug(
        "[runChat] dropping unknown sessionId",
        params.body.sessionId,
        "for user",
        params.userId,
      )
    }
    const body = { ...params.body, sessionId: validatedSessionId ?? undefined }
    const { messages: rawMessages, fileContext, fileDocumentIds } = body

    // Extract threadId for memory tracking (generate one if not provided)
    const threadId = body.threadId || body.sessionId || `thread_${Date.now()}`

    debug("===== REQUEST DEBUG =====")
    debug("Body keys:", Object.keys(body))
    debug(
      "Body assistantId:",
      body.assistantId
    )
    debug(
      "Body systemPrompt:",
      body.systemPrompt ? body.systemPrompt.substring(0, 40) + "..." : "null"
    )
    debug("Body useKnowledgeBase:", body.useKnowledgeBase)
    debug("Header assistantId:", headerAssistantId)
    if (MEMORY_CONFIG.debug) {
      debug("Memory config:", getMemoryConfigSummary())
    }

    // Normalize messages to UIMessage format (with parts array)
    // Our manual fetch sends { id, role, content } but convertToModelMessages expects { id, role, parts }
    const uiMessages = rawMessages.map((msg: { id: string; role: string; content?: string; parts?: Array<{ type: string; text?: string }> }) => {
      if (msg.parts) {
        // Already in UIMessage format
        return msg;
      }
      // Convert simple format to UIMessage format
      return {
        id: msg.id,
        role: msg.role,
        parts: [{ type: 'text', text: msg.content || '' }],
      };
    });

    // Use body first, then headers as fallback
    const assistantId = body.assistantId || headerAssistantId;
    const customSystemPrompt = body.systemPrompt || headerSystemPrompt;
    const useKnowledgeBaseParam = body.useKnowledgeBase !== undefined
      ? body.useKnowledgeBase
      : (headerUseKnowledgeBase !== null ? headerUseKnowledgeBase === 'true' : undefined);
    // Strip the client-only "all documents" sentinel → empty list means no
    // group filter (search everything). Safety net in case it reaches the API.
    const knowledgeBaseGroupIds: string[] | undefined = Array.isArray(body.knowledgeBaseGroupIds)
      ? body.knowledgeBaseGroupIds.filter((id) => id !== "__all__")
      : body.knowledgeBaseGroupIds;
    const knowledgeBaseGroupsRequested = Array.isArray(knowledgeBaseGroupIds) && knowledgeBaseGroupIds.length > 0

    // Per-assistant memory configuration (null = all enabled for backward compatibility)
    interface AssistantMemoryConfig {
      enabled: boolean
      workingMemory: boolean
      semanticRecall: boolean
      longTermProfile: boolean
      memoryInstructions?: string
    }
    let assistantMemoryConfig: AssistantMemoryConfig = {
      enabled: true,
      workingMemory: true,
      semanticRecall: true,
      longTermProfile: true,
    }

    // Determine system prompt, model, and knowledge base setting
    // Priority: database assistant > custom prompt from request > fallback generic
    let systemPrompt: string
    let useKnowledgeBase: boolean
    let modelId: string = getPlatformDefaultModel(DEFAULT_MODEL_ID)
    let assistantModelConfig: Record<string, unknown> | null = null
    let assistantGuardRails: Record<string, unknown> | null = null
    let assistantOrganizationId: string | null = null

    if (assistantId) {
      // Look up assistant from database (all assistants including built-in are seeded there)
      try {
        const dbAssistant = await findAssistantById(assistantId)

        if (dbAssistant) {
          assistantOrganizationId = dbAssistant.organizationId
          systemPrompt = dbAssistant.systemPrompt
          // Respect explicit per-request KB override from chat toolbar.
          // If groups are explicitly selected, force KB on for this request.
          useKnowledgeBase =
            useKnowledgeBaseParam ??
            (knowledgeBaseGroupsRequested ? true : dbAssistant.useKnowledgeBase)
          modelId = dbAssistant.model || getPlatformDefaultModel(DEFAULT_MODEL_ID)
          // Read per-assistant memory config (null = all enabled)
          if (dbAssistant.memoryConfig && typeof dbAssistant.memoryConfig === "object") {
            const mc = dbAssistant.memoryConfig as Record<string, unknown>
            assistantMemoryConfig = {
              enabled: mc.enabled !== false,
              workingMemory: mc.workingMemory !== false,
              semanticRecall: mc.semanticRecall !== false,
              longTermProfile: mc.longTermProfile !== false,
              memoryInstructions:
                typeof mc.memoryInstructions === "string"
                  ? mc.memoryInstructions
                  : undefined,
            }
          }
          // Append live chat handoff instruction if enabled for this assistant
          if (dbAssistant.liveChatEnabled) {
            systemPrompt += LIVE_CHAT_HANDOFF_INSTRUCTION
          }
          // Read per-assistant model config (temperature, topP, etc.)
          if (dbAssistant.modelConfig && typeof dbAssistant.modelConfig === "object") {
            assistantModelConfig = dbAssistant.modelConfig as Record<string, unknown>
          }
          // Read per-assistant guard rails
          if (dbAssistant.guardRails && typeof dbAssistant.guardRails === "object") {
            assistantGuardRails = dbAssistant.guardRails as Record<string, unknown>
          }
          debug("Using database assistant:", dbAssistant.name, "with model:", modelId)
        } else if (customSystemPrompt) {
          systemPrompt = customSystemPrompt
          useKnowledgeBase = useKnowledgeBaseParam ?? false
          debug("Using custom system prompt")
        } else {
          systemPrompt = BASE_SYSTEM_PROMPT
          systemPrompt += LANGUAGE_INSTRUCTION
          systemPrompt += OUTPUT_HYGIENE_INSTRUCTION
          useKnowledgeBase = true
          debug("Assistant not found in DB, fallback to generic prompt")
        }
      } catch (error) {
        console.error("[Chat API] Error fetching assistant from database:", error)
        systemPrompt = customSystemPrompt || BASE_SYSTEM_PROMPT
        systemPrompt += LANGUAGE_INSTRUCTION
        useKnowledgeBase = useKnowledgeBaseParam ?? true
      }
    } else if (customSystemPrompt) {
      // Custom system prompt from request
      systemPrompt = customSystemPrompt;
      useKnowledgeBase = useKnowledgeBaseParam ?? false;
      debug("Using custom/user-created assistant prompt");
    } else {
      // Fallback to generic prompt
      systemPrompt = BASE_SYSTEM_PROMPT;
      systemPrompt += LANGUAGE_INSTRUCTION;
      systemPrompt += OUTPUT_HYGIENE_INSTRUCTION;
      useKnowledgeBase = true;
      debug("Fallback to generic prompt");
    }

    // Cloud may force a specific model (e.g. free-tier fallback) regardless of the assistant.
    if (params.modelOverride) {
      modelId = params.modelOverride
    }

    // Validate model ID (DB-aware: synced models are valid, not just the static list)
    if (!(await isValidModelAsync(modelId))) {
      console.warn(`[Chat API] Invalid model ID "${modelId}", falling back to default`);
      modelId = getPlatformDefaultModel(DEFAULT_MODEL_ID);
    }

    debug("System prompt preview:", systemPrompt.substring(0, 60) + "...");
    debug("useKnowledgeBase:", useKnowledgeBase);

    // Use session from auth guard at the top
    const userId = session.user.id

    // ===== CHATFLOW CHECK =====
    // If this assistant has an active CHATFLOW workflow, execute it instead of normal chat.
    // If chatflow returns fallback (no STREAM_OUTPUT reached), continues to normal agent below.
    if (assistantId) {
      try {
        const chatflowWorkflow = await findActiveChatflowByAssistantId(assistantId)

        if (chatflowWorkflow) {
          debug("Chatflow workflow found:", chatflowWorkflow.name);
          // Extract the last user message
          const lastMsg = [...rawMessages].reverse().find((m: { role: string }) => m.role === "user");
          const userText = lastMsg?.content || lastMsg?.parts?.find((p: { type: string; text?: string }) => p.type === "text")?.text || "";

          // Load memory (respect per-assistant memory config — same as normal chat)
          let memoryContext: ChatflowMemoryContext | undefined
          if (assistantMemoryConfig.enabled) {
            try {
              const wm = assistantMemoryConfig.workingMemory
                ? await loadWorkingMemory(threadId) : null

              let sr: SemanticRecallResult[] = []
              if (assistantMemoryConfig.semanticRecall && userId !== 'anonymous' && userText) {
                if (MEMORY_CONFIG.useMastraMemory) {
                  try {
                    const mastraMemory = getMastraMemory()
                    sr = await mastraMemory.recall(userText, { resourceId: userId, threadId, topK: 5 })
                  } catch (err) {
                    if (MEMORY_CONFIG.gracefulDegradation) {
                      sr = await semanticRecall(userText, userId, threadId)
                    }
                  }
                } else {
                  sr = await semanticRecall(userText, userId, threadId)
                }
              }

              const up = (assistantMemoryConfig.longTermProfile && userId !== 'anonymous')
                ? await loadUserProfile(userId) : null

              memoryContext = { workingMemory: wm, semanticResults: sr, userProfile: up }
              debug("Memory loaded for chatflow:", {
                workingMemory: wm ? wm.entities.size + " entities, " + wm.facts.size + " facts" : "disabled",
                semanticResults: sr.length,
                userProfile: up ? "yes" : "no",
              })
            } catch (err) {
              console.error("[Chat API] Memory load for chatflow error:", err)
            }
          }

          // Execute chatflow with memory
          const { response: chatflowResponse, fallback } = await executeChatflow(chatflowWorkflow, userText, systemPrompt, memoryContext)

          // Fallback: chatflow path didn't reach a STREAM_OUTPUT node (e.g. Switch default)
          // Continue to normal agent processing below
          if (fallback || !chatflowResponse) {
            debug("Chatflow fallback — continuing with normal agent")
            // Fall through to normal chat processing below
          } else {
            // Stream tee: fork stream for client + background memory save
            const chatBody = chatflowResponse.body
            if (chatBody && assistantMemoryConfig.enabled) {
              const [clientStream, saveStream] = chatBody.tee()
              const effectiveUserId = userId === 'anonymous' ? 'anon_' + threadId : userId

                ; (async () => {
                  try {
                    const reader = saveStream.getReader()
                    const decoder = new TextDecoder()
                    let fullResponse = ""
                    while (true) {
                      const { done, value } = await reader.read()
                      if (done) break
                      fullResponse += decoder.decode(value, { stream: true })
                    }

                    // Strip ---SOURCES--- delimiter before saving to memory
                    const cleanResponse = stripSources(fullResponse)
                    const messageId = `msg_${Date.now()}`

                    // Working memory (session)
                    if (assistantMemoryConfig.workingMemory) {
                      await updateWorkingMemory(effectiveUserId, threadId, userText, cleanResponse, messageId, [], [])
                    }

                    // Semantic recall (vector DB)
                    if (assistantMemoryConfig.semanticRecall && userId !== 'anonymous') {
                      await storeForSemanticRecall(userId, threadId, userText, cleanResponse)
                    }

                    // Mastra dual-write
                    if (MEMORY_CONFIG.dualWrite && userId !== 'anonymous') {
                      const mastraMemory = getMastraMemory()
                      await mastraMemory.saveMessage(threadId, { role: 'user', content: userText, metadata: { userId, messageId, timestamp: new Date().toISOString() } })
                      await mastraMemory.saveMessage(threadId, { role: 'assistant', content: cleanResponse, metadata: { userId, messageId, timestamp: new Date().toISOString() } })
                    }

                    // Extract facts to user profile (non-blocking LLM call)
                    if (userId !== 'anonymous') {
                      await extractAndSaveFacts(effectiveUserId, threadId, userText, cleanResponse)
                    }

                    console.log(`[Chat API] Chatflow memory saved for ${effectiveUserId} (thread: ${threadId})`)
                  } catch (err) {
                    console.error("[Chat API] Chatflow memory save error:", err)
                  }
                })()

              return new Response(clientStream, { headers: chatflowResponse.headers })
            } else {
              return chatflowResponse
            }
          }
        }
      } catch (error) {
        console.error("[Chat API] Chatflow check error (continuing with normal chat):", error);
      }
    }

    // Convert UIMessage format (with parts array) to ModelMessage format (with content string)
    const messages = await convertToModelMessages(uiMessages as never)

    // ===== FILE ATTACHMENT CONTEXT =====
    // Inline file context: prepend to system prompt instead of modifying typed messages
    if (fileContext && typeof fileContext === "string") {
      systemPrompt += `\n\n## Attached File Content\n${fileContext}`;
      debug("Inline file context appended to system prompt");
    }

    // RAG file attachments: retrieve relevant chunks from uploaded documents
    if (fileDocumentIds && Array.isArray(fileDocumentIds) && fileDocumentIds.length > 0) {
      try {
        // Always fetch document titles so the AI knows which files are attached
        const fileDocs = await findDocumentsByIds(fileDocumentIds)
        const fileListText = fileDocs.map((d) => `- ${d.title}`).join("\n");

        const lastUserMsg = [...messages].reverse().find((m) => m.role === "user");
        const fileQuery = lastUserMsg
          ? typeof lastUserMsg.content === "string"
            ? lastUserMsg.content
            : lastUserMsg.content.filter((p): p is { type: "text"; text: string } => p.type === "text").map((p) => p.text).join(" ")
          : "";

        let fileChunks: Awaited<ReturnType<typeof searchByDocumentIds>> = [];
        if (fileQuery) {
          fileChunks = await searchByDocumentIds(fileQuery, fileDocumentIds, 10, 0.15);
        }

        if (fileChunks.length > 0) {
          const fileContextText = fileChunks
            .map((c) => `[From: ${c.documentTitle}]\n${c.content}`)
            .join("\n\n");
          systemPrompt += `\n\n## Attached Files\nThe user attached these files:\n${fileListText}\n\nHere are the most relevant sections:\n\n${fileContextText}`;
          debug(`File RAG: retrieved ${fileChunks.length} chunks from ${fileDocumentIds.length} documents`);
        } else {
          // No similarity matches — provide introductory content from each document
          const summaryParts = fileDocs.map((d) => {
            const preview = d.content ? d.content.substring(0, 2000) : "(no text extracted)"
            return `[From: ${d.title}]\n${preview}`
          });
          systemPrompt += `\n\n## Attached Files\nThe user attached these files:\n${fileListText}\n\nHere is the beginning of each file:\n\n${summaryParts.join("\n\n---\n\n")}`;
          debug(`File RAG: no similarity matches, using document previews for ${fileDocumentIds.length} documents`);
        }
      } catch (error) {
        console.error("[Chat API] File RAG retrieval error:", error);
      }
    }

    // Store RAG sources to send with response
    let ragSources: Array<{ title: string; section: string | null; documentId?: string | null; assetKey?: string | null; page?: number | null; chunkType?: string | null }> = [];
    // Retrieved chunks kept for selective VLM-at-answer (figure kind + assetKey).
    let vlmResults: import("@/lib/rag/vlm-figures").FigureCandidate[] = [];

    // Trace data captured during RAG retrieval, emitted later in the structured log.
    let ragTraceData: {
      path: "hybrid" | "vector-fallback" | "empty" | "skipped"
      chunkCount: number
      scoreMin: number | null
      scoreMax: number | null
      scoreMean: number | null
      intent?: string
      intentReason?: string
      /**
       * Heuristic post-retrieval flag: true when retrieval ran but all chunks
       * came back with low cosine similarity (scoreMax < 0.4). Doesn't change
       * routing — the model still gets the chunks and decides whether to
       * refuse. Purely observability for "this query looks out-of-scope vs
       * the corpus." Detected here rather than in the intent classifier
       * because confidence isn't known until embeddings are scored.
       */
      oosLikely?: boolean
      hybridStats?: HybridSearchStats
    } = {
      path: "skipped",
      chunkCount: 0,
      scoreMin: null,
      scoreMax: null,
      scoreMean: null,
    }

    // Only perform RAG retrieval if knowledge base is enabled
    if (useKnowledgeBase) {
      ragTrace?.mark("ragStart")

      // Directory injection: give the model the full list of documents it has
      // access to so enumerate-style queries ("list semua PSAK") don't depend
      // on whether semantic retrieval surfaced one chunk per doc. Capped at
      // 200 documents; beyond that we skip — the listing would dominate the
      // prompt and the model would ignore it anyway.
      if (knowledgeBaseGroupIds && knowledgeBaseGroupIds.length > 0) {
        try {
          const { listDocumentsInKnowledgeGroups } = await import("@/features/knowledge/groups/service")
          const directory = await listDocumentsInKnowledgeGroups(knowledgeBaseGroupIds, 200)
          if (directory.length > 0 && directory.length < 200) {
            const lines = directory.map((d) => {
              const cats = d.categories?.length ? ` [${d.categories.join(", ")}]` : ""
              const sub = d.subcategory ? ` — ${d.subcategory}` : ""
              return `- ${d.title}${sub}${cats}`
            }).join("\n")
            systemPrompt += `\n\n## Available Documents in Knowledge Base\nThis assistant has access to ${directory.length} documents. Use the list when the user asks to enumerate, list, or count available documents; for specific questions, rely on the retrieved excerpts below.\n\n${lines}`
            console.log(`[RAG] Directory injected: ${directory.length} documents`)
          } else if (directory.length >= 200) {
            console.log(`[RAG] Directory skipped: ${directory.length}+ documents exceed cap`)
          }
        } catch (err) {
          console.warn("[RAG] Directory injection failed:", err)
        }
      }

      // Get the latest user message for RAG retrieval
      const lastUserMessage = [...messages]
        .reverse()
        .find((msg) => msg.role === "user");

      if (lastUserMessage) {
        try {
          // Extract text content from the user message
          const rawUserQuery =
            typeof lastUserMessage.content === "string"
              ? lastUserMessage.content
              : lastUserMessage.content
                .filter((part): part is { type: "text"; text: string } => part.type === "text")
                .map((part) => part.text)
                .join(" ");

          // Rewrite short follow-ups into self-contained queries before retrieval.
          // No-ops on first turn / long messages / disabled flag — see standalone-query.ts.
          ragTrace?.mark("rewriteStart")
          const { rewriteStandaloneQuery } = await import("@/lib/rag/standalone-query")
          const userQuery = await rewriteStandaloneQuery(messages as Array<{ role: string; content: unknown }>)
          ragTrace?.mark("rewriteEnd")
          if (userQuery !== rawUserQuery) {
            console.log(
              `[RAG] standalone-query rewrite: "${rawUserQuery.slice(0, 60)}" -> "${userQuery.slice(0, 80)}"`
            )
          }

          // Intent classification (observability-first; env-gated). The intent
          // is just emitted in RAG_TRACE today — actually routing per intent
          // (enumerate→directory-only, compare→raise maxChunks) comes after
          // the eval harness has a baseline to measure against.
          const { classifyIntent } = await import("@/lib/rag/intent-classifier")
          const intent = classifyIntent(userQuery, messages.length)
          if (!intent.disabled) {
            ragTraceData.intent = intent.intent
            ragTraceData.intentReason = intent.reason
          }

          // Retrieve context using hybrid search (vector + entity/graph), then
          // safely fall back to vector-only retrieval if needed.
          // maxResults is left unset so it picks up KB_DEFAULT_MAX_CHUNKS via config.
          const hybridResult = await smartHybridRetrieve(userQuery, {
            enableEntitySearch: true,
            groupIds: knowledgeBaseGroupIds,
          })

          if (hybridResult.context) {
            const formattedContext = formatHybridContextForPrompt(hybridResult)
            systemPrompt = `${systemPrompt}\n\n${formattedContext}`

            ragSources = hybridResult.sources.map((s) => ({
              title: s.documentTitle,
              section: s.section,
              documentId: s.documentId ?? null,
              assetKey: s.assetKey ?? null,
              page: s.page ?? null,
              chunkType: s.chunkType ?? null,
              chunkIndex: s.chunkIndex ?? null,
              anchorChunkIndex: s.anchorChunkIndex ?? null,
            }))
            vlmResults = hybridResult.results

            console.log(
              `[RAG] Hybrid retrieved ${hybridResult.results.length} chunks (vector=${hybridResult.stats.vectorResults}, graph=${hybridResult.stats.graphResults}) for "${userQuery.substring(0, 50)}..."`
            )
            console.log(
              `[RAG] Sources: ${hybridResult.sources.map((s) => s.documentTitle).join(", ")}`
            )

            if (ragTrace) {
              // vectorScore = raw cosine similarity (the diagnostic signal we
              // actually want). combinedScore is RRF on rank position which is
              // identical across queries by construction and tells us nothing.
              const scores = hybridResult.results.map((r) => r.vectorScore).filter((s) => s > 0)
              ragTraceData = {
                path: "hybrid",
                chunkCount: hybridResult.results.length,
                scoreMin: scores.length ? Math.min(...scores) : null,
                scoreMax: scores.length ? Math.max(...scores) : null,
                scoreMean: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
                hybridStats: hybridResult.stats,
              }
            }
          } else {
            const retrievalResult = await smartRetrieve(userQuery, {
              minSimilarity: 0.30,
              groupIds: knowledgeBaseGroupIds,
            })

            if (retrievalResult.context) {
              const formattedContext = formatContextForPrompt(retrievalResult)
              systemPrompt = `${systemPrompt}\n\n${formattedContext}`

              ragSources = retrievalResult.sources.map((s) => ({
                title: s.documentTitle,
                section: s.section,
                documentId: s.documentId ?? null,
                assetKey: s.assetKey ?? null,
                page: s.page ?? null,
                chunkType: s.chunkType ?? null,
                chunkIndex: s.chunkIndex ?? null,
                anchorChunkIndex: s.anchorChunkIndex ?? null,
              }))
              vlmResults = retrievalResult.chunks

              console.log(
                `[RAG] Retrieved ${retrievalResult.chunks.length} chunks for query: "${userQuery.substring(0, 50)}..."`
              )
              console.log(
                `[RAG] Sources: ${retrievalResult.sources.map((s) => s.documentTitle).join(", ")}`
              )

              if (ragTrace) {
                const scores = retrievalResult.chunks.map((c) => c.similarity)
                ragTraceData = {
                  path: "vector-fallback",
                  chunkCount: scores.length,
                  scoreMin: scores.length ? Math.min(...scores) : null,
                  scoreMax: scores.length ? Math.max(...scores) : null,
                  scoreMean: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
                }
              }
            } else {
              if (ragTrace) ragTraceData = { ...ragTraceData, path: "empty" }
              console.log(`[RAG] No results for query: "${userQuery.substring(0, 50)}..." (groupIds: ${JSON.stringify(knowledgeBaseGroupIds)})`)
            }
          }
        } catch (error) {
          // Log error but continue without RAG context
          console.error("[RAG] Error during retrieval:", error);
        }

        // Post-retrieval OOS signal: retrieval ran (chunks > 0) but max
        // similarity is low → query likely doesn't have good coverage in
        // the corpus. Threshold 0.4 picks up clear out-of-scope queries
        // (the eval baseline OOS canaries sat at 0.27-0.34) without
        // false-positiving on borderline-but-valid queries (those run
        // 0.55+ even on the worst lookup).
        if (ragTrace && ragTraceData.chunkCount > 0 && ragTraceData.scoreMax !== null) {
          ragTraceData.oosLikely = ragTraceData.scoreMax < 0.4
        }
      }
      ragTrace?.mark("ragEnd")
    }

    // ===== SKILL RESOLUTION =====
    if (assistantId && body.enableSkills !== false) {
      try {
        const selectedSkillIds = Array.isArray(body.enabledSkillIds)
          ? body.enabledSkillIds
          : undefined
        const skillPrompt = await resolveSkillsForAssistant(
          assistantId,
          selectedSkillIds,
          session.user.id
        );
        if (skillPrompt) {
          systemPrompt += "\n\n" + skillPrompt;
          debug("Skills appended to prompt:", skillPrompt.substring(0, 80) + "...");
        }
      } catch (error) {
        console.error("[Chat API] Skill resolution error:", error);
      }
    }

    // ===== MEMORY SYSTEM INTEGRATION =====
    let workingMemory: WorkingMemory | null = null;
    let semanticResults: SemanticRecallResult[] = [];
    let userProfile: UserProfile | null = null;

    // Get the latest user message for memory operations
    const lastUserMessage = [...messages].reverse().find((msg) => msg.role === "user");
    const userQuery = lastUserMessage
      ? typeof lastUserMessage.content === "string"
        ? lastUserMessage.content
        : lastUserMessage.content
          .filter((part): part is { type: "text"; text: string } => part.type === "text")
          .map((part) => part.text)
          .join(" ")
      : "";

    ragTrace?.mark("memoryStart")
    try {
      if (!assistantMemoryConfig.enabled) {
        console.log("[Memory] Memory disabled for this assistant, skipping all memory operations");
      }

      // 1. Load working memory for current session
      if (assistantMemoryConfig.enabled) {
        workingMemory = await loadWorkingMemory(threadId);
        console.log(`[Memory] Loaded working memory for thread ${threadId}: ${workingMemory.entities.size} entities, ${workingMemory.facts.size} facts`);
      }

      // 2. Semantic recall of relevant past messages (only for logged-in users)
      if (assistantMemoryConfig.enabled && assistantMemoryConfig.semanticRecall && userId !== 'anonymous' && userQuery) {
        if (MEMORY_CONFIG.useMastraMemory) {
          try {
            const mastraMemory = getMastraMemory();
            if (MEMORY_CONFIG.debug) {
              console.log("[Memory] Using Mastra Memory for semantic recall");
            }
            semanticResults = await mastraMemory.recall(userQuery, {
              resourceId: userId,
              threadId,
              topK: 5,
            });
            console.log(`[Memory] Mastra recall found ${semanticResults.length} relevant messages`);
          } catch (error) {
            if (MEMORY_CONFIG.gracefulDegradation) {
              console.error("[Memory] Mastra recall error, using fallback:", error);
              semanticResults = await semanticRecall(userQuery, userId, threadId);
              console.log(`[Memory] Fallback recall found ${semanticResults.length} messages`);
            } else {
              throw error;
            }
          }
        } else {
          semanticResults = await semanticRecall(userQuery, userId, threadId);
          console.log(`[Memory] Semantic recall found ${semanticResults.length} relevant messages`);
        }
      }

      // 3. Load long-term user profile (only for logged-in users)
      if (assistantMemoryConfig.enabled && assistantMemoryConfig.longTermProfile && userId !== 'anonymous') {
        userProfile = await loadUserProfile(userId);
        if (userProfile) {
          console.log(`[Memory] Loaded user profile: ${userProfile.facts.length} facts, ${userProfile.preferences.length} preferences`);
        }
      }

      // 4. Inject memory context into system prompt
      if (assistantMemoryConfig.enabled) {
        systemPrompt = buildPromptWithMemory(systemPrompt, workingMemory, semanticResults, userProfile);
        // Ensure corrections/updates are saved so "ganti X jadi Y" works
        systemPrompt += CORRECTION_INSTRUCTION_WITH_TOOL;
        // Append per-assistant memory instructions if set
        if (assistantMemoryConfig.memoryInstructions) {
          systemPrompt += `\n\nMemory Instructions:\n${assistantMemoryConfig.memoryInstructions}`;
        }
      }

      // Log memory stats
      const memoryStats = getMemoryStats(workingMemory, semanticResults, userProfile);
      console.log("[Memory] Stats:", JSON.stringify(memoryStats));
    } catch (error) {
      console.error("[Memory] Error loading memories:", error);
      // Continue without memory - graceful degradation
    }
    ragTrace?.mark("memoryEnd")

    debug("Using model:", modelId);

    // ===== TOOL RESOLUTION =====
    ragTrace?.mark("toolsStart")
    // Trusted org for tool execution. Prefer the server-resolved org passed by
    // the caller; fall back to the assistant's own org. NEVER use
    // body.organizationId — it's client-controlled, and relying on it let
    // built-in agents (org = null) save artifacts with a null org, which the
    // dashboard scope query treats as global => visible to every account.
    const effectiveOrgId: string | null =
      params.organizationId ?? assistantOrganizationId ?? null
    const selectedSkillIds =
      body.enableSkills !== false && Array.isArray(body.enabledSkillIds)
        ? body.enabledSkillIds
        : []
    const skillRequiredToolNames =
      selectedSkillIds.length > 0
        ? await resolveRequiredToolNamesForSkills(
            selectedSkillIds,
            effectiveOrgId,
            session.user.id
          ).catch(() => [])
        : []
    const selectedToolNames = Array.isArray(body.enabledToolNames)
      ? body.enabledToolNames
      : []
    const effectiveSelectedToolNames = Array.from(
      new Set([...selectedToolNames, ...skillRequiredToolNames])
    )
    const shouldForceToolsForSkills =
      selectedSkillIds.length > 0 && skillRequiredToolNames.length > 0

    // Resolve assistant-configured tools (builtin, custom, MCP)
    const { tools: resolvedTools, toolNames } = assistantId
      ? await resolveToolsForAssistant(assistantId, modelId, {
        userId: session?.user?.id,
        assistantId,
        sessionId: body.sessionId || undefined,
        organizationId: effectiveOrgId ?? undefined,
      })
      : { tools: {}, toolNames: [] as string[] };

    // ===== TOOLBAR OVERRIDES =====
    // Honor per-message enableTools toggle — strip all assistant tools when disabled
    if (body.enableTools === false && !shouldForceToolsForSkills) {
      for (const key of Object.keys(resolvedTools)) {
        delete resolvedTools[key];
      }
      toolNames.length = 0;
      debug("All tools disabled by user toggle");
    } else if (effectiveSelectedToolNames.length > 0) {
      const missingToolNames = effectiveSelectedToolNames.filter(
        (name) => !Object.prototype.hasOwnProperty.call(resolvedTools, name)
      )
      if (missingToolNames.length > 0) {
        const onDemand = await resolveToolsByNames(
          missingToolNames,
          assistantId ?? null,
          modelId,
          {
            userId: session?.user?.id,
            assistantId: assistantId ?? undefined,
            sessionId: body.sessionId || undefined,
            organizationId: effectiveOrgId ?? undefined,
          }
        )
        Object.assign(resolvedTools, onDemand.tools)
        for (const name of onDemand.toolNames) {
          if (!toolNames.includes(name)) {
            toolNames.push(name)
          }
        }
      }

      const unresolvedToolNames = effectiveSelectedToolNames.filter(
        (name) => !Object.prototype.hasOwnProperty.call(resolvedTools, name)
      )
      if (unresolvedToolNames.length > 0) {
        console.warn(
          `[Chat API] Missing selected tools for assistant ${assistantId ?? "none"}: ${unresolvedToolNames.join(", ")}`
        )
      }

      // Select mode: only keep tools whose names are in the allowlist
      for (const key of Object.keys(resolvedTools)) {
        if (!effectiveSelectedToolNames.includes(key)) {
          delete resolvedTools[key];
        }
      }
      toolNames.length = 0;
      toolNames.push(...Object.keys(resolvedTools));
      debug("Tools filtered to:", toolNames.join(", "));
    }

    // Honor per-message enableWebSearch toggle from the toolbar
    const enableWebSearch = body.enableWebSearch;
    if (enableWebSearch === false && resolvedTools.web_search) {
      delete resolvedTools.web_search;
      const idx = toolNames.indexOf("web_search");
      if (idx !== -1) toolNames.splice(idx, 1);
      debug("Web search disabled by user toggle");
    } else if (enableWebSearch === true && !resolvedTools.web_search) {
      // Dynamically add web search tool even if not bound to assistant
      const { BUILTIN_TOOLS } = await import("@/lib/tools/builtin");
      const wsTool = BUILTIN_TOOLS.web_search;
      if (wsTool) {
        resolvedTools.web_search = tool({
          description: wsTool.description,
          inputSchema: zodSchema(wsTool.parameters),
          execute: async (params) => wsTool.execute(params as Record<string, unknown>, {
            userId: session?.user?.id,
            assistantId: assistantId ?? undefined,
            sessionId: body.sessionId || undefined,
          }),
        });
        toolNames.push("web_search");
        debug("Web search enabled by user toggle");
      }
    }

    // Honor per-message enableCodeInterpreter toggle from the toolbar
    const enableCodeInterpreter = body.enableCodeInterpreter;
    if (enableCodeInterpreter === false && resolvedTools.code_interpreter) {
      delete resolvedTools.code_interpreter;
      const idx = toolNames.indexOf("code_interpreter");
      if (idx !== -1) toolNames.splice(idx, 1);
      debug("Code interpreter disabled by user toggle");
    } else if (enableCodeInterpreter === true && !resolvedTools.code_interpreter) {
      // Dynamically add code interpreter tool even if not bound to assistant
      const { BUILTIN_TOOLS } = await import("@/lib/tools/builtin");
      const ciTool = BUILTIN_TOOLS.code_interpreter;
      if (ciTool) {
        resolvedTools.code_interpreter = tool({
          description: ciTool.description,
          inputSchema: zodSchema(ciTool.parameters),
          execute: async (params) => ciTool.execute(params as Record<string, unknown>, {
            userId: session?.user?.id,
            assistantId: assistantId ?? undefined,
            sessionId: body.sessionId || undefined,
          }),
        });
        toolNames.push("code_interpreter");
        debug("Code interpreter enabled by user toggle");
      }
    }

    // ===== AUTO ARTIFACT TOOLS =====
    // Only inject artifact tools when canvas mode is enabled (auto or specific type)
    const modelInfo = await getModelByIdAsync(modelId);
    if (body.canvasMode && modelInfo?.capabilities.functionCalling && !resolvedTools.create_artifact) {
      const { BUILTIN_TOOLS } = await import("@/lib/tools/builtin");
      const createTool = BUILTIN_TOOLS.create_artifact;
      const updateTool = BUILTIN_TOOLS.update_artifact;
      if (createTool) {
        resolvedTools.create_artifact = tool({
          description: createTool.description,
          inputSchema: zodSchema(createTool.parameters),
          execute: async (params) => createTool.execute(params as Record<string, unknown>, {
            userId: session?.user?.id,
            assistantId: assistantId ?? undefined,
            organizationId: effectiveOrgId ?? undefined,
            sessionId: body.sessionId || undefined,
            canvasMode: body.canvasMode ?? undefined,
          }),
        });
        toolNames.push("create_artifact");
      }
      if (updateTool) {
        resolvedTools.update_artifact = tool({
          description: updateTool.description,
          inputSchema: zodSchema(updateTool.parameters),
          execute: async (params) => updateTool.execute(params as Record<string, unknown>, {
            userId: session?.user?.id,
            assistantId: assistantId ?? undefined,
            organizationId: effectiveOrgId ?? undefined,
            sessionId: body.sessionId || undefined,
            canvasMode: body.canvasMode ?? undefined,
          }),
        });
        toolNames.push("update_artifact");
      }
      debug("Artifact tools auto-injected for capable model");
    }

    // Models flagged as non-tool-capable in the catalog (e.g. small local GGUF
    // models) get NO tools and no tool instructions: sending tools to them
    // yields malformed calls, refusals, or empty replies instead of text.
    const modelSupportsTools = modelInfo?.capabilities.functionCalling !== false;

    const hasAssistantTools = modelSupportsTools && Object.keys(resolvedTools).length > 0;
    if (hasAssistantTools) {
      debug("Tools enabled:", toolNames.join(", "));
      // Instruct the model to use its tools instead of hallucinating
      systemPrompt += buildToolInstruction(toolNames, {
        targetArtifactId: body.targetArtifactId,
        canvasMode: body.canvasMode,
      });
    }

    // ===== R3F/DREI RAG CONTEXT =====
    // When generating 3D artifacts, retrieve relevant R3F/Drei documentation
    if (body.canvasMode === "application/3d" && userQuery) {
      try {
        const r3fContext = await retrieveR3FContext(userQuery);
        if (r3fContext) {
          systemPrompt += `\n\n## R3F/Drei Reference Documentation\nHere is relevant React Three Fiber and @react-three/drei documentation for the user's request:\n\n${r3fContext}`;
          console.log("[R3F RAG] Injected Drei/R3F context for 3D artifact");
        }
      } catch (error) {
        console.error("[R3F RAG] Error during retrieval:", error);
      }
    }

    // Define schema for memory tool
    const memorySchema = z.object({
      facts: z.array(z.object({
        category: z.string().describe("Category of fact (e.g. 'bio', 'work', 'family')"),
        label: z.string().describe("Label/Predicate (e.g. 'age', 'occupation')"),
        value: z.string().describe("Value/Object (e.g. '30', 'Engineer')"),
        confidence: z.number().min(0).max(1).default(0.9),
      })).optional(),
      preferences: z.array(z.object({
        category: z.string().describe("Category (e.g. 'communication', 'product')"),
        preference: z.string().describe("Key (e.g. 'channel', 'insurance_type')"),
        value: z.string().describe("Value (e.g. 'email', 'life')"),
      })).optional(),
      entities: z.array(z.object({
        name: z.string().describe("Name of entity (person, organization, etc.)"),
        type: z.string().describe("Type of entity (Person, Organization, Date, Location)"),
      })).optional(),
    });

    // Combine all tools: assistant tools + memory saveMemory tool
    const allTools = {
      ...resolvedTools,
      saveMemory: tool({
        description: "Save important facts, preferences, and entities about the user from the conversation.",
        inputSchema: zodSchema(memorySchema),
        execute: async (
          input: z.infer<typeof memorySchema>,
          _options
        ) => {
          const { facts, preferences, entities } = input ?? {};
          if (!memoryQueue.has(threadId)) {
            memoryQueue.set(threadId, []);
          }
          memoryQueue.get(threadId)!.push({ facts, preferences, entities });
          console.log("[Memory Tool] Queued memory for saving:", {
            facts: facts?.length || 0,
            preferences: preferences?.length || 0,
            entities: entities?.length || 0,
          });
          return {
            success: true,
            queued: true,
            items: {
              facts: facts?.length || 0,
              preferences: preferences?.length || 0,
              entities: entities?.length || 0,
            },
          };
        },
      }),
    };

    // Resolve prompt variables ({{user_name}}, {{date}}, etc.)
    {
      const { resolvePromptVariables } = await import("@/lib/prompts/variables");
      systemPrompt = resolvePromptVariables(systemPrompt, {
        userName: session.user.name || undefined,
        assistantName: undefined, // Already in the prompt context
      });
    }

    // Append guard rails instructions if configured
    if (assistantGuardRails) {
      const { buildGuardRailsPrompt } = await import("@/lib/prompts/guard-rails");
      const guardRailsPrompt = buildGuardRailsPrompt(assistantGuardRails as any);
      if (guardRailsPrompt) systemPrompt += guardRailsPrompt;
    }

    // Append response format instruction if configured
    if (assistantModelConfig?.responseFormat && assistantModelConfig.responseFormat !== "default") {
      const { getResponseFormatInstruction } = await import("@/lib/prompts/response-format");
      const formatInstruction = getResponseFormatInstruction(assistantModelConfig.responseFormat as string);
      if (formatInstruction) systemPrompt += formatInstruction;
    }

    ragTrace?.mark("toolsEnd")

    if (ragTrace) {
      const m = ragTrace.marks
      const between = (a: string, b: string) =>
        m[a] != null && m[b] != null ? m[b] - m[a] : null
      console.log(
        "[RAG_TRACE]",
        JSON.stringify({
          traceId: ragTrace.traceId,
          path: ragTraceData.path,
          assistantId,
          model: modelId,
          hasTools: hasAssistantTools,
          kbGroupIds: knowledgeBaseGroupIds ?? null,
          queryLen: userQuery?.length ?? 0,
          intent: ragTraceData.intent ?? null,
          intentReason: ragTraceData.intentReason ?? null,
          oosLikely: ragTraceData.oosLikely ?? null,
          chunks: {
            count: ragTraceData.chunkCount,
            scoreMin: ragTraceData.scoreMin,
            scoreMax: ragTraceData.scoreMax,
            scoreMean: ragTraceData.scoreMean,
          },
          timingMs: {
            preStreamTotal: Date.now() - ragTrace.t0,
            retrieveTotal: between("ragStart", "ragEnd"),
            rewrite: between("rewriteStart", "rewriteEnd"),
            memoryTotal: between("memoryStart", "memoryEnd"),
            toolsTotal: between("toolsStart", "toolsEnd"),
            // Sub-stage retrieval timings come from the hybrid search itself.
            embed: ragTraceData.hybridStats?.embeddingTimeMs ?? null,
            vector: ragTraceData.hybridStats?.vectorSearchTimeMs ?? null,
            entity: ragTraceData.hybridStats?.entitySearchTimeMs ?? null,
            graph: ragTraceData.hybridStats?.graphSearchTimeMs ?? null,
            fusion: ragTraceData.hybridStats?.fusionTimeMs ?? null,
            hybridTotal: ragTraceData.hybridStats?.totalTimeMs ?? null,
          },
        })
      )
    }

    // ===== SELECTIVE VLM-AT-ANSWER =====
    // Attach figure crop(s) to the call ONLY when enabled, the model has vision,
    // and a retrieved chunk is a trigger-kind figure (charts by default). Charts
    // carry the answer in pixels; tables/prose stay text-only.
    try {
      const { getRagConfig } = await import("@/lib/rag/config")
      const { vlmAtAnswerEnabled, vlmAtAnswerTypes, vlmAtAnswerMaxImages } = getRagConfig()
      const modelHasVision = (modelInfo?.capabilities as { vision?: boolean } | undefined)?.vision === true
      if (vlmAtAnswerEnabled && modelHasVision && vlmResults.length > 0) {
        const { selectVlmFigures, buildFigureParts } = await import("@/lib/rag/vlm-figures")
        const selected = selectVlmFigures(vlmResults, ragSources, {
          types: vlmAtAnswerTypes,
          maxImages: vlmAtAnswerMaxImages,
        })
        const figureParts = await buildFigureParts(selected)
        if (figureParts.length > 0) {
          messages.push({ role: "user", content: figureParts })
          console.log(`[RAG] VLM-at-answer: attached ${selected.length} figure image(s)`)
        }
      }
    } catch (err) {
      console.warn(`[RAG] VLM-at-answer skipped: ${err instanceof Error ? err.message.slice(0, 120) : err}`)
    }

    const { createExtractThinkTransform } = await import("@/lib/llm/strip-think")
    const result = streamText({
      model: getChatProvider()(resolveModelId(modelId)),
      system: systemPrompt,
      messages,
      tools: modelSupportsTools ? allTools : undefined,
      stopWhen: stepCountIs(resolveMaxSteps(assistantModelConfig, hasAssistantTools)),
      // Surface <think>...</think> blocks from reasoning models (MiniMax-M2.7,
      // etc.) as AI SDK v6 reasoning parts so the dashboard chat can render
      // a collapsible "Thinking" disclosure above the answer. Chatflow and
      // the public v1 API still use the strip variant because their consumers
      // don't render reasoning.
      experimental_transform: createExtractThinkTransform(),
      // Forward the request abort signal — when the client disconnects mid-
      // stream, streamText cancels its in-flight LLM call and result.text
      // rejects, which the background memory IIFE then catches and skips.
      ...(params.abortSignal && { abortSignal: params.abortSignal }),
      // Per-assistant model parameters
      ...(assistantModelConfig?.temperature != null && { temperature: Number(assistantModelConfig.temperature) }),
      ...(assistantModelConfig?.topP != null && { topP: Number(assistantModelConfig.topP) }),
      ...(assistantModelConfig?.maxTokens != null && { maxTokens: Number(assistantModelConfig.maxTokens) }),
      ...(assistantModelConfig?.presencePenalty != null && { presencePenalty: Number(assistantModelConfig.presencePenalty) }),
      ...(assistantModelConfig?.frequencyPenalty != null && { frequencyPenalty: Number(assistantModelConfig.frequencyPenalty) }),
    });

    // Report real token usage (aggregate across steps) so the cloud edition can
    // deduct credits from actual usage instead of estimating from the stream.
    if (params.onUsage) {
      (async () => {
        try {
          const u = await result.totalUsage
          await params.onUsage!({
            inputTokens: u?.inputTokens ?? 0,
            outputTokens: u?.outputTokens ?? 0,
          })
        } catch (err) {
          console.error("[Credits] Failed to report usage:", err)
        }
      })()
    }

    // If userId is 'anonymous', we still want working memory (session based) but maybe not long-term
    const effectiveUserId = userId === 'anonymous' ? 'anon_' + threadId : userId;

    // Use a self-executing async function to handle background memory updates
    if (assistantMemoryConfig.enabled) {
      (async () => {
        try {
          console.log(`[Memory] Waiting for response to finish for thread ${threadId}...`);

          // Wait for generation to complete
          const fullResponse = await result.text;

          // If the client disconnected mid-stream, streamText was aborted and
          // result.text rejects above; the catch below handles it. Belt-and-
          // suspenders: short-circuit if the signal aborted for any other reason
          // before we start touching the DB.
          if (params.abortSignal?.aborted) {
            console.log(`[Memory] Skipping background update — request aborted for thread ${threadId}`);
            return;
          }
          const toolCalls = await result.toolCalls as any[];

          console.log(`[Memory] Response finished. Text len: ${fullResponse.length}. Tool calls: ${toolCalls.length}`);

          // Citation grounding pass — observability only, gated.
          if (process.env.KB_CITATION_GROUNDING_ENABLED === "true") {
            try {
              const { checkGrounding } = await import("@/lib/rag/citation-grounding")
              const retrievedTitles = ragSources.map((s) => s.title)
              const report = checkGrounding(fullResponse, retrievedTitles)
              if (!report.disabled) {
                console.log(
                  "[RAG_GROUND]",
                  JSON.stringify({
                    traceId: ragTrace?.traceId ?? null,
                    citationCount: report.citations.length,
                    unsupportedCount: report.unsupported.length,
                    groundedRatio: Number(report.groundedRatio.toFixed(3)),
                    unsupported: report.unsupported.slice(0, 10).map((u) => u.title),
                  })
                )
              }
            } catch (err) {
              console.warn("[RAG_GROUND] grounding check failed:", err)
            }
          }

          // Retrieve and process queued memories from tool calls
          const queuedMemories = memoryQueue.get(threadId) || [];
          memoryQueue.delete(threadId);

          let extractedFacts: any[] = [];
          let extractedPreferences: any[] = [];
          let extractedEntities: any[] = [];

          if (queuedMemories.length > 0) {
            console.log(`[Memory] Processing ${queuedMemories.length} queued memory items`);
            for (const mem of queuedMemories) {
              if (mem.facts) extractedFacts.push(...(mem.facts as any[]));
              if (mem.preferences) extractedPreferences.push(...(mem.preferences as any[]));
              if (mem.entities) extractedEntities.push(...(mem.entities as any[]));
            }
            console.log(`[Memory] Total extracted: ${extractedFacts.length} facts, ${extractedPreferences.length} preferences, ${extractedEntities.length} entities`);
          }

          // Also extract from tool call args (backward compatibility)
          for (const call of toolCalls) {
            if (call.toolName === 'saveMemory') {
              const args = call.args as any;
              if (args?.facts) extractedFacts.push(...args.facts);
              if (args?.preferences) extractedPreferences.push(...args.preferences);
              if (args?.entities) extractedEntities.push(...args.entities);
            }
          }

          // Conversion utilities
          // We need robust type conversion here to match internal interfaces

          // Fact conversion
          const finalFacts = extractedFacts.map(f => ({
            id: `fact_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
            subject: 'user',
            predicate: f.label || 'unknown',
            object: f.value || 'unknown',
            confidence: typeof f.confidence === 'number' ? f.confidence : 0.9,
            source: threadId,
            createdAt: new Date(),
          }));

          // Entity conversion
          const finalEntities = extractedEntities.map(e => ({
            id: `ent_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
            name: e.name || 'unknown',
            type: e.type || 'unknown',
            source: threadId,
            createdAt: new Date(),
            attributes: {}, // Required by Entity interface
            confidence: 0.9, // Required by Entity interface
          }));

          // Preference conversion
          const finalPreferences = extractedPreferences.map(p => ({
            id: `pref_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
            category: p.category || 'general',
            key: p.preference || 'unknown',
            value: p.value || 'unknown',
            confidence: 0.9,
            source: threadId,
          }));

          const messageId = `msg_${Date.now()}`;

          // 1. Update working memory (Session based)
          // Pass extracted data directly to avoid redundant regex extraction
          await updateWorkingMemory(
            effectiveUserId,
            threadId,
            userQuery,
            fullResponse,
            messageId,
            finalEntities,
            finalFacts
          );

          // 2. Update Long-term & Semantic (Only for logged in users)
          if (userId !== 'anonymous' && (assistantMemoryConfig.semanticRecall || assistantMemoryConfig.longTermProfile)) {
            console.log(`[Memory] Updating long-term memory for user ${userId}`);

            // Store for semantic recall (vector db)
            if (assistantMemoryConfig.semanticRecall) {
              await storeForSemanticRecall(userId, threadId, userQuery, fullResponse);
            }

            // Update user profile (Postgres) with extracted facts/prefs
            if (assistantMemoryConfig.longTermProfile) {
              await updateUserProfile(
                userId,
                userQuery,
                fullResponse,
                threadId,
                finalFacts,
                finalPreferences
              );
            }
          } else {
            console.log(`[Memory] Skipping long-term memory for anonymous user`);
          }

          // Optional: dual-write to Mastra Memory (same storage, for migration verification)
          if (MEMORY_CONFIG.dualWrite && userId !== 'anonymous') {
            try {
              const mastraMemory = getMastraMemory();
              if (MEMORY_CONFIG.debug) {
                console.log('[Memory] Dual-writing to Mastra Memory');
              }
              await mastraMemory.saveMessage(threadId, {
                role: 'user',
                content: userQuery,
                metadata: { userId, messageId, timestamp: new Date().toISOString() },
              });
              await mastraMemory.saveMessage(threadId, {
                role: 'assistant',
                content: fullResponse,
                metadata: { userId, messageId, timestamp: new Date().toISOString() },
              });
              console.log('[Memory] Saved to Mastra Memory (dual-write)');
            } catch (mastraError) {
              console.error('[Memory] Mastra save error (non-fatal):', mastraError);
            }
          }
        } catch (err) {
          console.error('[Memory] Error in background memory update:', err);
        }
      })();
    } // end assistantMemoryConfig.enabled

    // Server-authoritative persistence of the assistant response. We can't
    // rely on the client to write the row at stream end — the client may
    // disconnect (tab close, mobile context switch, hot reload, network
    // blip), and any tokens generated after that point are charged to us
    // but lost to the user. Mirror them to the DB here, server-side, where
    // we have ground truth regardless of client state.
    //
    // Upsert is idempotent: the client's own /messages POST still runs in
    // parallel for in-session UX, and both paths key on the same id. If
    // they race, last-writer-wins on content — and they're writing the
    // same final value either way. Best-effort: log and swallow errors so
    // a DB hiccup doesn't fail the streaming response that's already in
    // flight on the wire.
    // ===== FINAL TIMELINE + ARTIFACT RECOVERY =====
    // One lazily-computed view of the finished turn, shared by the SSE
    // trailer (synthetic tool events) and the persistence path below, so
    // both see the same ordered parts and the same recovered artifact.
    //
    // Recovery: when the model wrote artifact source as chat text instead of
    // calling create_artifact (weaker models obey "content must be raw JSON"
    // in the reply rather than in the tool argument), promote that text into
    // a real artifact. Only when the tool was actually offered this turn.
    const artifactToolAvailable = Boolean(resolvedTools.create_artifact)
    const artifactToolContext = {
      userId: session?.user?.id,
      assistantId: assistantId ?? undefined,
      organizationId: effectiveOrgId ?? undefined,
      sessionId: body.sessionId || undefined,
      canvasMode: body.canvasMode ?? undefined,
    }
    // The timeline is built from the UI-stream events actually forwarded to
    // the client, not from `result.steps` — that promise rejects whenever the
    // provider stream ends in an error (idle timeout after the full answer
    // had already streamed is the common case), and the turn would then be
    // neither recovered nor persisted.
    let observedTimeline: TimelinePart[] = []
    let resolveStreamEnd!: () => void
    const streamEnded = new Promise<void>((resolve) => {
      resolveStreamEnd = resolve
    })
    let finalTurnPromise: Promise<{
      timeline: TimelinePart[]
      text: string
      recoveryEvents: Array<Record<string, unknown>>
    }> | null = null
    const getFinalTurn = () => {
      if (finalTurnPromise) return finalTurnPromise
      finalTurnPromise = (async () => {
        await streamEnded
        let timeline = observedTimeline
        const text = timelineText(timeline)
        const recoveryEvents: Array<Record<string, unknown>> = []

        const artifactSucceeded = timelineTools(timeline).some((t) => {
          if (t.toolName !== "create_artifact" && t.toolName !== "update_artifact") return false
          const out = t.output as Record<string, unknown> | null | undefined
          return Boolean(out && (out.persisted === true || out.updated === true))
        })
        if (!artifactSucceeded && !params.abortSignal?.aborted) {
          const detected = detectArtifactInText(text, {
            canvasMode: body.canvasMode ?? null,
            toolAvailable: artifactToolAvailable,
          })
          if (detected) {
            try {
              const { BUILTIN_TOOLS } = await import("@/lib/tools/builtin")
              const createTool = BUILTIN_TOOLS.create_artifact
              const title = deriveArtifactTitle(text, userQuery, detected.type, detected.content)
              const input = {
                title,
                type: detected.type,
                content: detected.content,
                ...(detected.language ? { language: detected.language } : {}),
              }
              const toolCallId = `recovered-${crypto.randomUUID()}`
              const startedAt = Date.now()
              const rawOutput = await createTool.execute(input, artifactToolContext)
              const output: Record<string, unknown> = {
                ...(rawOutput as Record<string, unknown>),
                recoveredFromText: true,
              }
              const part: ToolPart = {
                type: "tool",
                toolCallId,
                toolName: "create_artifact",
                state: "done",
                input,
                output,
                startedAt,
                endedAt: Date.now(),
              }
              // Only when the artifact actually persisted do we drop the
              // duplicated source from the text — on a validation failure
              // the fence is the only copy the user has.
              if (output.persisted === true) {
                timeline = timeline.map((p) =>
                  p.type === "text" ? { ...p, text: stripRecoveredFence(p.text, detected.content) } : p,
                )
              }
              timeline = [...timeline, part]
              recoveryEvents.push(
                { type: "tool-input-start", toolCallId, toolName: "create_artifact" },
                { type: "tool-input-available", toolCallId, toolName: "create_artifact", input },
                { type: "tool-output-available", toolCallId, output },
              )
              console.log(
                `[Chat API] artifact recovery: promoted ${detected.type} from text (${detected.content.length} chars, persisted=${String(output.persisted)})`,
              )
            } catch (err) {
              console.error("[Chat API] artifact recovery failed:", err)
            }
          }
        }
        return { timeline, text: timelineText(timeline), recoveryEvents }
      })()
      return finalTurnPromise
    }

    const persistAssistantMessageId = params.body.assistantMessageId
    if (persistAssistantMessageId && validatedSessionId) {
      const lastUserMessage = [...rawMessages].reverse().find(
        (m) => m.role === "user",
      )
      void (async () => {
        try {
          const finalTurn = await getFinalTurn()
          const finalText = finalTurn.text
          const tools = timelineTools(finalTurn.timeline)
          if (!finalText && tools.length === 0) {
            // Nothing useful to write — model produced no text and called
            // no tool. Skip rather than overwriting whatever placeholder
            // the client may have already persisted.
            return
          }
          const reasoningText = finalTurn.timeline
            .filter((p): p is Extract<TimelinePart, { type: "reasoning" }> => p.type === "reasoning")
            .map((p) => p.text)
            .join("\n")
          const artifactIds = tools
            .map((t) => t.output as Record<string, unknown> | null | undefined)
            .filter((o) => o && typeof o.id === "string" && (o.persisted === true || o.updated === true))
            .map((o) => o!.id as string)
          const { createDashboardMessages } = await import(
            "@/features/conversations/sessions/repository"
          )
          const rowsToPersist: Parameters<typeof createDashboardMessages>[0] = []
          if (lastUserMessage?.id && lastUserMessage.content) {
            // editHistory deliberately omitted — the row may already have
            // edit history from a prior client-side PATCH and Prisma's
            // update path leaves undefined fields untouched.
            rowsToPersist.push({
              id: lastUserMessage.id,
              sessionId: validatedSessionId,
              role: "user",
              content: lastUserMessage.content,
            })
          }
          // Full metadata every time. Prisma replaces the JSON column, so a
          // partial write here ({ reasoning } only) used to clobber the
          // client's toolCalls/artifactIds when it landed second.
          rowsToPersist.push({
            id: persistAssistantMessageId,
            sessionId: validatedSessionId,
            role: "assistant",
            content: finalText,
            metadata: {
              parts: timelineToPersisted(finalTurn.timeline),
              ...(tools.length > 0 && {
                toolCalls: tools.map((t) => ({
                  toolCallId: t.toolCallId,
                  toolName: t.toolName,
                  state: t.state === "error" ? "error" : "done",
                  input: t.input,
                  output: t.output,
                  errorText: t.errorText,
                })),
              }),
              ...(artifactIds.length > 0 && { artifactIds }),
              ...(reasoningText && { reasoning: reasoningText }),
            },
          })
          await createDashboardMessages(rowsToPersist)
        } catch (err) {
          // P2003 = the DashboardSession was deleted between request-boundary
          // validation and this post-stream write. Expected race; client-side
          // syncMessages is the fallback path, so don't spam a stack trace.
          if (
            err instanceof Error &&
            (err as { code?: string }).code === "P2003"
          ) {
            debug(
              "[runChat] skipping persist — session %s vanished mid-stream",
              validatedSessionId,
            )
          } else {
            console.error("[runChat] server-side persistence failed:", err)
          }
        }
      })()
    }

    // Canonical stream mode for chat: always UI message SSE
    // (tools and non-tools share the same protocol).
    // Surface upstream failures as a readable message instead of a blank bubble:
    // free models (esp. OpenRouter) routinely 401 on a bad key or 429 when
    // rate-limited, and without onError the AI SDK ends the stream silently.
    const uiResponse = result.toUIMessageStreamResponse({
      onError: (error: unknown) => {
        console.error("[Chat API] stream error:", error)
        const msg = error instanceof Error ? error.message : String(error)
        if (/401|403|unauthor|api[_ ]?key|no auth|invalid.?key/i.test(msg)) {
          return "The model provider rejected the request — its API key may be missing or invalid. Try a different model."
        }
        if (/429|rate.?limit|quota|temporarily|overloaded|unavailable/i.test(msg)) {
          return "This model is busy or rate-limited right now. Please wait a moment or switch models."
        }
        return "The model didn't return a response. Please try again or switch models."
      },
    })
    return appendSourcesEventToUiStreamResponse(
      uiResponse,
      ragSources,
      ragTrace?.traceId ?? null,
      {
        onEvent: (event) => {
          observedTimeline = applyUiStreamEvent(observedTimeline, event)
        },
        afterStream: async (ended) => {
          resolveStreamEnd()
          if (ended === "cancelled") return []
          // Only pay for recovery when it can apply.
          if (!artifactToolAvailable && !body.canvasMode) return []
          return (await getFinalTurn()).recoveryEvents
        },
      },
    )
  } catch (error) {
    console.error("[Chat API] Error:", error)
    return {
      status: 500,
      error: "An internal error occurred. Please try again.",
    }
  }
}

export async function uploadChatAttachment(params: {
  file: File
  userId: string
  sessionId?: string | null
}) {
  try {
    // Buang parameter media-type (mis. "text/plain;charset=utf-8" -> "text/plain").
    // Klien yang sah (browser, React Native, curl) kerap menyertakan charset,
    // dan tanpa normalisasi ini file yang sebenarnya diizinkan ikut ditolak.
    const mimeType = params.file.type.split(";")[0].trim().toLowerCase()

    if (!ALLOWED_TYPES.includes(mimeType)) {
      return {
        status: 400,
        error: `File type not allowed. Allowed: ${ALLOWED_TYPES.join(", ")}`,
        code: "INVALID_FILE_TYPE",
      } satisfies ChatPublicServiceError
    }

    if (params.file.size > MAX_FILE_SIZE) {
      return {
        status: 400,
        error: `File too large. Maximum size: ${MAX_FILE_SIZE / 1024 / 1024}MB`,
        code: "FILE_TOO_LARGE",
      } satisfies ChatPublicServiceError
    }

    const arrayBuffer = await params.file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)
    const storedFileName = await saveChatAttachment({
      buffer,
      mimeType,
    })

    const result = await processChatFile(buffer, mimeType, params.file.name, {
      sessionId: params.sessionId || undefined,
      userId: params.userId,
    })

    return {
      success: true as const,
      result: { ...result, fileId: storedFileName },
    }
  } catch (error) {
    console.error("[Chat Upload API] Error:", error)
    return {
      status: 500,
      error: "Failed to process file",
      code: "PROCESSING_ERROR",
    } satisfies ChatPublicServiceError
  }
}

export async function getChatAttachment(fileId: string) {
  try {
    const { buffer, contentType } = await readChatAttachment(fileId)

    return new Response(buffer, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=86400",
      },
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { status: 404, error: "File not found" } satisfies ChatPublicServiceError
    }
    console.error("[Chat File Serve] Error:", error)
    return {
      status: 500,
      error: "Failed to serve file",
    } satisfies ChatPublicServiceError
  }
}

export async function listConversations(organizationId: string) {
  try {
    return await findActiveConversations(organizationId)
  } catch (error) {
    console.error("Error fetching conversations:", error)
    return {
      status: 500,
      error: "Failed to fetch conversations",
    } satisfies ChatPublicServiceError
  }
}

export async function createConversationRecord(params: {
  sessionId: string
  organizationId: string
}) {
  try {
    return await createConversation(params.sessionId, params.organizationId)
  } catch (error) {
    console.error("Error creating conversation:", error)
    return {
      status: 500,
      error: "Failed to create conversation",
    } satisfies ChatPublicServiceError
  }
}

export async function listConversationMessages(params: {
  conversationId: string
  organizationId: string
}) {
  try {
    // Resolve the conversation through the org first so a foreign id is a
    // 404, not an empty list that looks like a legitimate empty thread.
    const conversation = await findConversationStatus(
      params.conversationId,
      params.organizationId
    )
    if (!conversation) {
      return { status: 404, error: "Not found" } satisfies ChatPublicServiceError
    }
    const messages = await findConversationMessages(
      params.conversationId,
      params.organizationId
    )
    return {
      messages: messages.map((message) => ({
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt: message.createdAt.toISOString(),
      })),
    }
  } catch (error) {
    console.error("Error fetching messages:", error)
    return {
      status: 500,
      error: "Failed to fetch messages",
    } satisfies ChatPublicServiceError
  }
}

export async function getConversationStatus(params: {
  conversationId: string
  organizationId: string
}) {
  try {
    const conversation = await findConversationStatus(
      params.conversationId,
      params.organizationId
    )
    if (!conversation) {
      return { status: 404, error: "Not found" } satisfies ChatPublicServiceError
    }

    return { status: conversation.status }
  } catch (error) {
    console.error("Error fetching conversation status:", error)
    return {
      status: 500,
      error: "Failed to fetch status",
    } satisfies ChatPublicServiceError
  }
}
