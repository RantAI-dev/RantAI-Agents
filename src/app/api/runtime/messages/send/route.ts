import { NextResponse } from "next/server"
import { bindRuntimeEmployeeId, requireRuntimeIdentity } from "@/lib/digital-employee/runtime-auth"
import { RuntimeSendMessageSchema } from "@/features/runtime/messages/schema"
import { sendRuntimeMessage } from "@/features/runtime/messages/service"
import { isHttpServiceError } from "@/features/shared/http-service-error"

export async function POST(req: Request) {
  try {
    const auth = await requireRuntimeIdentity(req)
    if (auth.response) return auth.response

    const parsed = RuntimeSendMessageSchema.safeParse(await req.json())
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request payload" }, { status: 400 })
    }

    const employeeId = bindRuntimeEmployeeId(parsed.data.employeeId, auth.identity)
    if (!employeeId) {
      return NextResponse.json({ error: "Token mismatch" }, { status: 403 })
    }

    const result = await sendRuntimeMessage({ ...parsed.data, employeeId })
    if (isHttpServiceError(result)) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error("Failed to send message:", error)
    return NextResponse.json({ error: "Failed to send message" }, { status: 500 })
  }
}
