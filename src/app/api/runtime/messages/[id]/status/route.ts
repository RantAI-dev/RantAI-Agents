import { NextRequest, NextResponse } from "next/server"
import { bindRuntimeEmployeeId, requireRuntimeIdentity } from "@/lib/digital-employee/runtime-auth"
import {
  RuntimeMessageParamsSchema,
  RuntimeMessageStatusQuerySchema,
} from "@/features/runtime/messages/schema"
import { getRuntimeMessageStatus } from "@/features/runtime/messages/service"
import { isHttpServiceError } from "@/features/shared/http-service-error"

interface RouteParams {
  params: Promise<{ id: string }>
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const auth = await requireRuntimeIdentity(req)
    if (auth.response) return auth.response

    const parsedParams = RuntimeMessageParamsSchema.safeParse(await params)
    if (!parsedParams.success || !parsedParams.data.id) {
      return NextResponse.json({ error: "Invalid request payload" }, { status: 400 })
    }

    const parsedQuery = RuntimeMessageStatusQuerySchema.safeParse({
      employeeId: req.nextUrl.searchParams.get("employeeId") ?? undefined,
    })
    const employeeId = bindRuntimeEmployeeId(
      parsedQuery.success ? parsedQuery.data.employeeId : undefined,
      auth.identity
    )
    if (!employeeId) {
      return NextResponse.json({ error: "Token mismatch" }, { status: 403 })
    }

    const result = await getRuntimeMessageStatus(parsedParams.data.id, employeeId)
    if (isHttpServiceError(result)) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error("Failed to check message status:", error)
    return NextResponse.json({ error: "Failed to check message status" }, { status: 500 })
  }
}
