/**
 * Every number, list and product claim the landing page makes, in one place,
 * each with the file it comes from. Change the source, then change it here.
 * Nothing on the page may claim what is not listed below.
 */

/** LICENSE: GNU General Public License v3. */
export const LICENSE = { name: "GPL-3.0", url: "https://www.gnu.org/licenses/gpl-3.0.html" } as const

/** `git remote -v` of this repository. */
export const REPO_URL = "https://github.com/RantAI-dev/RantAI-Agents"

export const CONTACT_EMAIL = "contacts@rantai.dev" // rantai-page src/lib/config.ts siteConfig.links.email

/** site/public/CNAME (agents.rantai.dev) + site/next.config.mjs `contentDirBasePath: "/docs"`. */
export const DOCS_URL = "https://agents.rantai.dev/docs/"

/** README.md "Quick Start", the steps the footer's install command copies. */
export const SELF_HOST_GUIDE_URL = `${REPO_URL}#quick-start`

/** The other RantAI products (rantai-page footer). */
export const FAMILY = [
  { name: "RantAI Claw", href: "https://claw.rantai.dev/" },
  { name: "RantAI LLMOps", href: "https://llmops.rantai.dev/" },
  { name: "RantAI Lakehouse", href: "https://lakehouse.rantai.dev/" },
] as const

/**
 * src/lib/digital-employee/trust.ts AUTONOMY_LEVELS: the four trust levels,
 * the score each needs, and which tool risk classes run without a human.
 */
export const AUTONOMY_LEVELS = [
  { code: "L1", label: "Observer", minScore: 0, autoApprove: [] as Risk[], summary: "Every action waits for you." },
  { code: "L2", label: "Assistant", minScore: 30, autoApprove: ["low"] as Risk[], summary: "Low-risk actions run on their own." },
  { code: "L3", label: "Collaborator", minScore: 60, autoApprove: ["low", "medium"] as Risk[], summary: "Only high-risk actions wait." },
  { code: "L4", label: "Autonomous", minScore: 85, autoApprove: ["low", "medium", "high"] as Risk[], summary: "Only critical exceptions come to you." },
] as const

export type Risk = "low" | "medium" | "high"

/** src/lib/digital-employee/trust.ts TOOL_RISK_CLASSIFICATIONS (a selection, names verbatim). */
export const TOOL_RISKS: { tool: string; risk: Risk; what: string }[] = [
  { tool: "knowledge_search", risk: "low", what: "Search the knowledge base" },
  { tool: "web_search", risk: "low", what: "Search the web" },
  { tool: "write_note", risk: "medium", what: "Write a note" },
  { tool: "create_artifact", risk: "medium", what: "Create a document" },
  { tool: "channel_dispatch", risk: "high", what: "Message a customer" },
  { tool: "request_credentials", risk: "high", what: "Ask for credentials" },
]

/**
 * src/lib/digital-employee/templates/employee-templates.ts EMPLOYEE_TEMPLATES:
 * names, suggested trust level, integrations, schedules and goals verbatim.
 */
export const EMPLOYEE_TEMPLATES = [
  {
    id: "customer-support",
    name: "Customer Support Agent",
    role: "Support",
    level: "L2",
    integrations: ["Slack", "Gmail"],
    schedule: null,
    goals: ["Tickets Resolved · 20 a day", "Response Time · under 5 minutes"],
    tasks: ["Respond to new support tickets", "Escalate complex issues to supervisor"],
  },
  { id: "code-reviewer", name: "Code Reviewer", role: "Engineering", level: "L2", integrations: ["GitHub"], schedule: null, goals: ["PRs Reviewed · 10 a week"], tasks: [] },
  { id: "content-writer", name: "Content Writer", role: "Marketing", level: "L2", integrations: [], schedule: "Weekly Content Plan · Mondays 09:00", goals: ["Articles Written · 3 a week"], tasks: [] },
  { id: "data-analyst", name: "Data Analyst", role: "Analytics", level: "L2", integrations: [], schedule: "Daily Report · every day 08:00", goals: ["Reports Generated · 5 a week"], tasks: [] },
  { id: "devops-monitor", name: "DevOps Monitor", role: "Operations", level: "L2", integrations: [], schedule: "Health Check · every 15 minutes", goals: ["Incidents Detected", "Uptime"], tasks: [] },
  { id: "meeting-assistant", name: "Meeting Assistant", role: "Productivity", level: "L2", integrations: [], schedule: null, goals: ["Meetings Summarized · 10 a week"], tasks: [] },
] as const

/**
 * src/lib/digital-employee/integrations.ts INTEGRATION_REGISTRY: exactly 14
 * entries. (README.md still says "20+"; the registry is the truth.)
 */
export const INTEGRATIONS = [
  "Slack",
  "GitHub",
  "Gmail",
  "Google Calendar",
  "Google Drive",
  "Linear",
  "Notion",
  "Telegram",
  "WhatsApp Business",
  "WhatsApp Web",
  "Discord",
  "SMTP Email",
  "Custom API",
  "Custom MCP Server",
] as const

/**
 * src/lib/models/providers.ts TRACKED_PROVIDERS: 16 slugs synced from
 * OpenRouter, 15 distinct labs (Meta is listed twice, as `meta-llama` and `meta`).
 */
export const MODEL_LABS = [
  "Anthropic",
  "OpenAI",
  "Google",
  "Meta",
  "Mistral",
  "DeepSeek",
  "Qwen",
  "Moonshot",
  "Z.AI",
  "Cohere",
  "xAI",
  "Microsoft",
  "MiniMax",
  "Xiaomi",
  "NVIDIA",
] as const

/**
 * Where conversations happen. src/lib/channels/types.ts ChannelType
 * (PORTAL, SALESFORCE, WHATSAPP, EMAIL) plus the embeddable widget
 * (src/features/embed-keys/components/embed-code-dialog.tsx, public/widget).
 * WhatsApp goes through the Meta Cloud API (README "Multi-Channel Deployment").
 */
export const CHANNELS = ["Web portal", "Website widget", "WhatsApp", "Email", "Salesforce"] as const

/** prisma/schema.prisma Conversation.status, in order. */
export const HANDOFF_STATES = ["AI_ACTIVE", "HANDOFF_REQUESTED", "WAITING_FOR_AGENT", "AGENT_CONNECTED", "RESOLVED"] as const

/** src/lib/workflow/types.ts NODE_CATEGORIES (labels verbatim). */
export const WORKFLOW_NODE_GROUPS = [
  { group: "Triggers", nodes: ["Manual Trigger", "Webhook", "Schedule", "Event"] },
  { group: "AI", nodes: ["Agent", "LLM"] },
  { group: "Tools", nodes: ["Tool", "MCP Tool", "Code", "HTTP Request"] },
  { group: "Flow Control", nodes: ["Condition", "Switch", "Loop", "Parallel", "Merge", "Error Handler", "Sub-Workflow"] },
  { group: "Human", nodes: ["Human Input", "Approval", "Handoff"] },
  { group: "Data", nodes: ["Transform", "Filter", "Aggregate", "Output Parser"] },
  { group: "Integration", nodes: ["RAG Search", "Database", "Storage"] },
  { group: "Output", nodes: ["Stream Output"] },
] as const

/** src/features/assistants/components/builder/agent-editor-layout.tsx TABS (labels verbatim). */
export const BUILDER_TABS = [
  "Configure",
  "Model",
  "Tools",
  "Skills",
  "Workflows",
  "MCP",
  "Knowledge",
  "Memory",
  "Guard Rails",
  "Chat",
  "Test",
  "Deploy",
] as const

/** src/app/dashboard/_components/app-sidebar.tsx mainNavItems (titles verbatim, Design is dev-only). */
export const CONSOLE_NAV = ["Chat", "Agent Builder", "Workflows", "Digital Employees", "Live Chat", "Media Studio", "Files", "Marketplace"] as const

/**
 * README.md "Workspace Files" table, the four the day's 09:00 moment shows
 * (descriptions verbatim).
 */
export const WORKSPACE_FILE_ROLES = [
  { file: "SOUL.md", what: "Behavioral philosophy and values" },
  { file: "IDENTITY.md", what: "Name, avatar, description" },
  { file: "MEMORY.md", what: "Curated long-term facts" },
  { file: "TEAM.md", what: "Coworkers and communication guide" },
] as const

/** README.md "Workspace Files": each employee's persistent workspace. */
export const WORKSPACE_FILES = ["SOUL.md", "IDENTITY.md", "MEMORY.md", "BOOTSTRAP.md", "HEARTBEAT.md", "TEAM.md", "TOOLS.md", "AGENTS.md"] as const

/** src/features/digital-employees/components/detail/tab-activity.tsx: pending approvals offer Approve and Reject. */
export const APPROVAL_ACTIONS = ["Approve", "Reject"] as const

/**
 * src/lib/digital-employee/trust.ts computeTrustScore: base 50, then
 * EVENT_WEIGHTS per event (decaying with a ~30-day half-life), clamped 0–100.
 * suggestPromotion offers the next level once the score reaches its minimum.
 */
export const TRUST = { base: 50, approvalAccepted: 2, approvalRejected: -3, runSuccess: 1, runFailure: -2, promotion: 5 } as const

/** The level a trust score earns (AUTONOMY_LEVELS minScore, highest that fits). */
export function levelFor(score: number) {
  return [...AUTONOMY_LEVELS].reverse().find((l) => score >= l.minScore) ?? AUTONOMY_LEVELS[0]
}

/**
 * src/lib/digital-employee/audit.ts: AUDIT_ACTIONS names the page's log rows
 * use (also the action filter in src/features/audit/components/audit-page.tsx),
 * and classifyActionRisk, which rates every `credential.*` action "critical".
 * Resources are written `<type>:<id>`, e.g. `integration:<id>` (interactions/service.ts).
 * Not claimed: export. README says it exists, site/content/audit/index.mdx
 * lists it as planned, and no code exports the log.
 */
export const AUDIT_ACTION_NAMES = ["tool.execute", "approval.respond", "credential.access", "run.start"] as const
export type AuditRisk = Risk | "critical"

/** prisma/schema.prisma model AuditLog: what each row records. */
export const AUDIT_FIELDS = ["action", "resource", "riskLevel", "employeeId", "userId", "ipAddress", "createdAt"] as const

/** docker-compose.yml + README "Docker Services": what self-hosting runs. */
export const SELF_HOST_SERVICES = [
  { name: "PostgreSQL 16", what: "Database" },
  { name: "SurrealDB", what: "Vectors for RAG" },
  { name: "SeaweedFS", what: "S3-compatible files" },
  { name: "Ollama", what: "Local OCR models" },
  { name: "Piston", what: "Sandboxed code" },
  { name: "SearXNG", what: "Private web search" },
] as const

/**
 * Install commands, verbatim from README.md "Quick Start" and "TUI Installer".
 * Only change: the README's `<repository-url>` placeholder is the repo URL above.
 */
export const INSTALL = {
  quick: [
    `git clone ${REPO_URL}.git`,
    "cd RantAI-Agents",
    "git submodule update --init --recursive",
    "bun install",
    "cp .env.example .env",
    "bun setup",
    "bun dev",
  ],
  installer: ["cd installer", "cargo build --release", "./target/release/rantai-agents-installer"],
  /** README "Docker Services" + "Quick Start": the app at http://localhost:3000. */
  url: "http://localhost:3000",
} as const

/**
 * Air-gapped: .github/workflows/build-airgap-bundle.yml builds one
 * self-extracting bundle (`rantai-agents-airgap-<version>.run`) with the
 * installer, the built app, Bun, Ubuntu 24.04 packages and the Docker images.
 * ONPREM_DEPLOYMENT.md: "Zero external API calls", models served by vLLM / TEI
 * with OpenAI-compatible endpoints, `WEB_SEARCH_MODE=local`.
 */
export const AIRGAP = {
  bundle: "rantai-agents-airgap-<version>.run",
  contains: ["Installer", "Built app", "Bun", "Ubuntu 24.04 packages", "Docker images"],
} as const

/**
 * src/lib/pricing.ts PRICING_TIERS: names and IDR prices only. The per-plan
 * limits there (agents, messages, knowledge base size, SSO) have no quota or
 * SSO in the product, so they are not shown. Pending a product decision.
 */
export const PLANS = [
  { slug: "lite", name: "Lite", monthly: 49000, annual: 39000, blurb: "For solo builders trying things out." },
  { slug: "pro", name: "Pro", monthly: 199000, annual: 159000, blurb: "For teams running real workloads.", highlighted: true },
  { slug: "max", name: "Max", monthly: 999000, annual: 799000, blurb: "For serious deployments." },
] as const

/** What every plan and every self-hosted install includes: the features above. */
export const EVERY_PLAN = [
  "Digital employees with trust levels L1–L4",
  "Agent builder, workflows and knowledge base",
  "Web, widget, WhatsApp and email channels",
  "Human handoff and approvals",
  "Audit log",
] as const
