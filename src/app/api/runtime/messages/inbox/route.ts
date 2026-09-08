import { NextResponse } from "next/server"
import { bindRuntimeEmployeeId, requireRuntimeIdentity } from "@/lib/digital-employee/runtime-auth"
import { RuntimeInboxQuerySchema } from "@/features/runtime/messages/schema"
import { getRuntimeInboxMessages } from "@/features/runtime/messages/service"

export async function GET(req: Request) {
  try {
    const auth = await requireRuntimeIdentity(req)
    if (auth.response) return auth.response

    const parsed = RuntimeInboxQuerySchema.safeParse({
      employeeId: new URL(req.url).searchParams.get("employeeId") ?? undefined,
    })
    const employeeId = bindRuntimeEmployeeId(parsed.success ? parsed.data.employeeId : undefined, auth.identity)
    if (!employeeId) {
      return NextResponse.json({ error: "Token mismatch" }, { status: 403 })
    }

    const messages = await getRuntimeInboxMessages(employeeId)
    return NextResponse.json({ messages })
  } catch (error) {
    console.error("Failed to fetch inbox:", error)
    return NextResponse.json({ error: "Failed to fetch inbox" }, { status: 500 })
  }
}
