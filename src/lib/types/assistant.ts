export interface MemoryConfig {
  enabled: boolean
  workingMemory: boolean
  semanticRecall: boolean
  longTermProfile: boolean
  memoryInstructions?: string
}

export interface ModelConfig {
  temperature?: number        // 0-2
  topP?: number              // 0-1
  maxTokens?: number         // model-dependent
  presencePenalty?: number   // -2 to 2
  frequencyPenalty?: number  // -2 to 2
  reasoningEffort?: "low" | "medium" | "high"
  /**
   * Controls the "Thinking…" reasoning display for any model.
   * - "auto" (default when undefined): show ReasoningBlock only when the model
   *   natively emits reasoning_content (DeepSeek R1, Claude :thinking, models
   *   with reasoningEffort set).
   * - "always": ALSO inject a <think>…</think> instruction into the system
   *   prompt and parse the response stream for those tags. Brings the
   *   thinking display to models that don't have a native reasoning channel
   *   (Haiku, gpt-5-mini, Mimo, local Llama, etc.).
   * - "off": never show the ReasoningBlock, even if the model emits it.
   */
  thinkingDisplay?: "auto" | "always" | "off"
  responseFormat?: "default" | "json" | "markdown" | "concise" | "detailed"
}

export interface ChatConfig {
  autoCreateTopic?: boolean
  messageThreshold?: number   // auto-create topic after N messages
  limitHistory?: boolean
  historyCount?: number       // number of messages to carry
  autoSummary?: boolean
  autoScroll?: boolean
}

export interface GuardRailsConfig {
  blockedTopics?: string[]
  safetyInstructions?: string
  maxResponseLength?: number
  requireCitations?: boolean
}

export interface Assistant {
  id: string
  name: string
  description: string
  emoji: string
  systemPrompt: string
  model?: string
  useKnowledgeBase: boolean
  knowledgeBaseGroupIds?: string[]
  liveChatEnabled?: boolean
  avatarS3Key?: string
  modelConfig?: ModelConfig
  openingMessage?: string
  openingQuestions?: string[]
  chatConfig?: ChatConfig
  guardRails?: GuardRailsConfig
  memoryConfig?: MemoryConfig
  tags?: string[]
  isDefault?: boolean
  isEditable?: boolean
  toolCount?: number
  skillCount?: number
  createdAt: Date
}

export interface AssistantInput {
  name: string
  description: string
  emoji: string
  systemPrompt: string
  model?: string
  useKnowledgeBase: boolean
  knowledgeBaseGroupIds?: string[]
  liveChatEnabled?: boolean
  avatarS3Key?: string
  modelConfig?: ModelConfig
  openingMessage?: string
  openingQuestions?: string[]
  chatConfig?: ChatConfig
  guardRails?: GuardRailsConfig
  memoryConfig?: MemoryConfig
  tags?: string[]
}
