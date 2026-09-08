import { SignJWT, jwtVerify } from "jose"

const RUNTIME_SECRET = new TextEncoder().encode(
  process.env.EMPLOYEE_RUNTIME_SECRET || "rantai-employee-runtime-secret-change-me"
)

export async function createRuntimeToken(
  employeeId: string,
  runId: string,
  options?: { expiresIn?: string }
): Promise<string> {
  return new SignJWT({ employeeId, runId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(options?.expiresIn || "30d")
    .sign(RUNTIME_SECRET)
}

export async function verifyRuntimeToken(
  token: string
): Promise<{ employeeId: string; runId: string }> {
  const { payload } = await jwtVerify(token, RUNTIME_SECRET)
  return {
    employeeId: payload.employeeId as string,
    runId: payload.runId as string,
  }
}

export type RuntimeIdentity = { employeeId: string; runId: string }

/**
 * Resolves the caller's identity from the runtime bearer token. Routes must act
 * as *this* employee; a body/query `employeeId` is never a source of identity.
 * Returns a 401 response when the token is missing or invalid.
 */
export async function requireRuntimeIdentity(
  req: Request
): Promise<{ identity: RuntimeIdentity; response?: undefined } | { identity?: undefined; response: Response }> {
  const token = req.headers.get("authorization")?.replace("Bearer ", "")
  if (!token) {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) }
  }
  try {
    return { identity: await verifyRuntimeToken(token) }
  } catch {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) }
  }
}

/**
 * Binds a caller-supplied employeeId (body/query) to the token identity.
 * Absent → token id; equal → token id; different → null (caller must 403).
 */
export function bindRuntimeEmployeeId(
  claimed: string | undefined | null,
  identity: RuntimeIdentity
): string | null {
  if (claimed && claimed !== identity.employeeId) return null
  return identity.employeeId
}
