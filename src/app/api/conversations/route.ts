import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { resolveActiveOrg } from "@/lib/org-context"
import { CreateConversationBodySchema } from "@/features/chat-public/schema"
import {
  createConversationRecord,
  isChatPublicServiceError,
  listConversations,
} from "@/features/chat-public/service"

export async function GET(request: Request) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const orgContext = await resolveActiveOrg(request, session.user.id)
  if (!orgContext) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 })
  }

  const result = await listConversations(orgContext.organizationId)
  if (isChatPublicServiceError(result)) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json(result)
}

export async function POST(request: Request) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const orgContext = await resolveActiveOrg(request, session.user.id)
  if (!orgContext) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 })
  }

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return NextResponse.json({ error: "Session ID is required" }, { status: 400 })
  }

  const parsedBody = CreateConversationBodySchema.safeParse(rawBody)
  if (!parsedBody.success) {
    return NextResponse.json({ error: "Session ID is required" }, { status: 400 })
  }

  const result = await createConversationRecord({
    sessionId: parsedBody.data.sessionId,
    organizationId: orgContext.organizationId,
  })
  if (isChatPublicServiceError(result)) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json(result)
}
