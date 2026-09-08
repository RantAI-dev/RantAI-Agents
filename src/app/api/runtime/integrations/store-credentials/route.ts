import { NextResponse } from "next/server"
import { bindRuntimeEmployeeId, requireRuntimeIdentity } from "@/lib/digital-employee/runtime-auth"
import { RuntimeStoreIntegrationCredentialsSchema } from "@/features/runtime/integrations/schema"
import { storeRuntimeIntegrationCredentials } from "@/features/runtime/integrations/service"
import { isHttpServiceError } from "@/features/shared/http-service-error"

export async function POST(req: Request) {
  try {
    const auth = await requireRuntimeIdentity(req)
    if (auth.response) return auth.response

    const parsed = RuntimeStoreIntegrationCredentialsSchema.safeParse(await req.json())
    if (!parsed.success) {
      return NextResponse.json({ error: "Failed" }, { status: 500 })
    }

    const employeeId = bindRuntimeEmployeeId(parsed.data.employeeId, auth.identity)
    if (!employeeId) {
      return NextResponse.json({ error: "Token mismatch" }, { status: 403 })
    }

    const result = await storeRuntimeIntegrationCredentials({ ...parsed.data, employeeId })
    if (isHttpServiceError(result)) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error("Store credentials failed:", error)
    return NextResponse.json({ error: "Failed to store credentials" }, { status: 500 })
  }
}
