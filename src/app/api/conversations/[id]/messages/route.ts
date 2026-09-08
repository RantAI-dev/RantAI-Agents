import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { resolveActiveOrg } from "@/lib/org-context"
import { ConversationIdParamsSchema } from "@/features/chat-public/schema"
import {
  isChatPublicServiceError,
  listConversationMessages,
} from "@/features/chat-public/service"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const orgContext = await resolveActiveOrg(request, session.user.id)
  if (!orgContext) {
    return NextResponse.json({ error: "Organization required" }, { status: 400 })
  }

  const parsedParams = ConversationIdParamsSchema.safeParse(await params)
  if (!parsedParams.success) {
    return NextResponse.json({ error: "Invalid conversation id" }, { status: 400 })
  }

  const result = await listConversationMessages({
    conversationId: parsedParams.data.id,
    organizationId: orgContext.organizationId,
  })

  if (isChatPublicServiceError(result)) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }

  return NextResponse.json(result)
}
