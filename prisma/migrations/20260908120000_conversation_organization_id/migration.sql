-- Conversation had no tenant column: every signed-in user could read every
-- org's handoff conversations. Add organizationId and backfill it from the
-- best available signals: (1) productInterest carries the assistantId for
-- dashboard handoffs, (2) an assigned agent with exactly one accepted
-- membership. Rows that match neither stay NULL and are invisible to the
-- dashboard (reads filter on organizationId).
ALTER TABLE "Conversation" ADD COLUMN "organizationId" TEXT;

CREATE INDEX "Conversation_organizationId_status_idx" ON "Conversation"("organizationId", "status");

UPDATE "Conversation" c
SET "organizationId" = a."organizationId"
FROM "Assistant" a
WHERE c."organizationId" IS NULL
  AND c."productInterest" = a."id";

UPDATE "Conversation" c
SET "organizationId" = m."organizationId"
FROM (
  SELECT "userId", MIN("organizationId") AS "organizationId"
  FROM "OrganizationMember"
  WHERE "acceptedAt" IS NOT NULL
  GROUP BY "userId"
  HAVING COUNT(*) = 1
) m
WHERE c."organizationId" IS NULL
  AND c."agentId" = m."userId";
