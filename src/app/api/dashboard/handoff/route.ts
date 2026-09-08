import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { resolveActiveOrg } from "@/lib/org-context"
import { HandoffStatusQuerySchema } from "@/features/handoff/schema"
import {
  createDashboardHandoffRequest,
  getDashboardHandoffStatus,
} from "@/features/handoff/service"
import { isHttpServiceError } from "@/features/shared/http-service-error"

export async function POST(req: Request) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const orgContext = await resolveActiveOrg(req, session.user.id)
    if (!orgContext) {
      return NextResponse.json({ error: "Organization required" }, { status: 400 })
    }

    const body = await req.json()

    const result = await createDashboardHandoffRequest({
      actor: {
        userId: session.user.id,
        userName: session.user.name || null,
        userEmail: session.user.email || null,
        organizationId: orgContext.organizationId,
      },
      input: body,
    })

    if (isHttpServiceError(result)) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error("[Dashboard Handoff] POST error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

export async function GET(req: Request) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const orgContext = await resolveActiveOrg(req, session.user.id)
    if (!orgContext) {
      return NextResponse.json({ error: "Organization required" }, { status: 400 })
    }

    const parsedQuery = HandoffStatusQuerySchema.safeParse(
      Object.fromEntries(new URL(req.url).searchParams.entries())
    )
    if (!parsedQuery.success || !parsedQuery.data.conversationId) {
      return NextResponse.json({ error: "conversationId is required" }, { status: 400 })
    }

    const result = await getDashboardHandoffStatus({
      conversationId: parsedQuery.data.conversationId,
      organizationId: orgContext.organizationId,
      after: parsedQuery.data.after || null,
    })

    if (isHttpServiceError(result)) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error("[Dashboard Handoff] GET error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
