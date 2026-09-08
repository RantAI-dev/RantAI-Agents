import { NextResponse } from "next/server"
import { bindRuntimeEmployeeId, requireRuntimeIdentity } from "@/lib/digital-employee/runtime-auth"
import { RuntimeEmployeeListQuerySchema } from "@/features/runtime/employees/schema"
import { listRuntimeEmployees } from "@/features/runtime/employees/service"
import { isHttpServiceError } from "@/features/shared/http-service-error"

export async function GET(req: Request) {
  try {
    const auth = await requireRuntimeIdentity(req)
    if (auth.response) return auth.response

    const parsed = RuntimeEmployeeListQuerySchema.safeParse({
      employeeId: new URL(req.url).searchParams.get("employeeId") ?? undefined,
    })
    const employeeId = bindRuntimeEmployeeId(parsed.success ? parsed.data.employeeId : undefined, auth.identity)
    if (!employeeId) {
      return NextResponse.json({ error: "Token mismatch" }, { status: 403 })
    }

    const result = await listRuntimeEmployees(employeeId)
    if (isHttpServiceError(result)) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json({ employees: result })
  } catch (error) {
    console.error("Failed to list employees:", error)
    return NextResponse.json({ error: "Failed to list employees" }, { status: 500 })
  }
}
