import { NextResponse } from "next/server"
import { bindRuntimeEmployeeId, requireRuntimeIdentity } from "@/lib/digital-employee/runtime-auth"
import { RuntimeOnboardingReportSchema } from "@/features/runtime/onboarding-report/schema"
import { reportRuntimeOnboardingStatus } from "@/features/runtime/onboarding-report/service"
import { isHttpServiceError } from "@/features/shared/http-service-error"

export async function POST(req: Request) {
  try {
    const auth = await requireRuntimeIdentity(req)
    if (auth.response) return auth.response

    const parsed = RuntimeOnboardingReportSchema.safeParse(await req.json())
    if (!parsed.success) {
      return NextResponse.json({ error: "Failed" }, { status: 500 })
    }

    const employeeId = bindRuntimeEmployeeId(parsed.data.employeeId, auth.identity)
    if (!employeeId) {
      return NextResponse.json({ error: "Token mismatch" }, { status: 403 })
    }

    const result = await reportRuntimeOnboardingStatus({ ...parsed.data, employeeId })
    if (isHttpServiceError(result)) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error("Onboarding report failed:", error)
    return NextResponse.json({ error: "Failed" }, { status: 500 })
  }
}
