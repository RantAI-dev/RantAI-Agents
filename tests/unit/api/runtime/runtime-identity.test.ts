/**
 * CG-X1/X2 regression: runtime routes must act as the employee named in the
 * verified runtime JWT, never as an `employeeId` supplied in the body/query.
 * Services are mocked so this exercises only the route-level identity binding.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { createRuntimeToken } from "@/lib/digital-employee/runtime-auth"
import { POST as sendPOST } from "@/app/api/runtime/messages/send/route"
import { GET as inboxGET } from "@/app/api/runtime/messages/inbox/route"
import { POST as storeCredentialsPOST } from "@/app/api/runtime/integrations/store-credentials/route"
import * as messagesService from "@/features/runtime/messages/service"
import * as integrationsService from "@/features/runtime/integrations/service"

vi.mock("@/features/runtime/messages/service", () => ({
  sendRuntimeMessage: vi.fn(),
  getRuntimeInboxMessages: vi.fn(),
}))
vi.mock("@/features/runtime/integrations/service", () => ({
  storeRuntimeIntegrationCredentials: vi.fn(),
}))

const EMPLOYEE_A = "emp_a"
const EMPLOYEE_B = "emp_b"

async function bearer(employeeId: string) {
  return { authorization: `Bearer ${await createRuntimeToken(employeeId, "run_1")}` }
}

function jsonRequest(url: string, headers: Record<string, string>, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("runtime routes bind identity to the runtime token", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(messagesService.sendRuntimeMessage).mockResolvedValue({ success: true, messageId: "msg_1" })
    vi.mocked(messagesService.getRuntimeInboxMessages).mockResolvedValue([] as never)
    vi.mocked(integrationsService.storeRuntimeIntegrationCredentials).mockResolvedValue({
      success: true,
      integrationId: "slack",
      status: "connected",
      connectedAt: null,
    })
  })

  describe("messages/send", () => {
    const body = { toEmployeeId: "emp_c", type: "message", subject: "s", content: "c" }

    it("rejects a body employeeId that differs from the token (403) and never calls the service", async () => {
      const res = await sendPOST(
        jsonRequest("http://x/api/runtime/messages/send", await bearer(EMPLOYEE_A), {
          ...body,
          employeeId: EMPLOYEE_B,
        })
      )
      expect(res.status).toBe(403)
      expect(messagesService.sendRuntimeMessage).not.toHaveBeenCalled()
    })

    it("positive control: matching employeeId passes auth and sends as the token employee", async () => {
      const res = await sendPOST(
        jsonRequest("http://x/api/runtime/messages/send", await bearer(EMPLOYEE_A), {
          ...body,
          employeeId: EMPLOYEE_A,
        })
      )
      expect(res.status).toBe(200)
      expect(messagesService.sendRuntimeMessage).toHaveBeenCalledWith(
        expect.objectContaining({ employeeId: EMPLOYEE_A })
      )
    })

    it("fills employeeId from the token when the body omits it", async () => {
      const res = await sendPOST(jsonRequest("http://x/api/runtime/messages/send", await bearer(EMPLOYEE_A), body))
      expect(res.status).toBe(200)
      expect(messagesService.sendRuntimeMessage).toHaveBeenCalledWith(
        expect.objectContaining({ employeeId: EMPLOYEE_A })
      )
    })
  })

  describe("integrations/store-credentials", () => {
    const body = { integrationId: "slack", credentials: { token: "t" } }

    it("rejects a body employeeId that differs from the token (403) and never writes", async () => {
      const res = await storeCredentialsPOST(
        jsonRequest("http://x/api/runtime/integrations/store-credentials", await bearer(EMPLOYEE_A), {
          ...body,
          employeeId: EMPLOYEE_B,
        })
      )
      expect(res.status).toBe(403)
      expect(integrationsService.storeRuntimeIntegrationCredentials).not.toHaveBeenCalled()
    })

    it("positive control: matching employeeId stores for the token employee", async () => {
      const res = await storeCredentialsPOST(
        jsonRequest("http://x/api/runtime/integrations/store-credentials", await bearer(EMPLOYEE_A), {
          ...body,
          employeeId: EMPLOYEE_A,
        })
      )
      expect(res.status).toBe(200)
      expect(integrationsService.storeRuntimeIntegrationCredentials).toHaveBeenCalledWith(
        expect.objectContaining({ employeeId: EMPLOYEE_A })
      )
    })
  })

  describe("messages/inbox", () => {
    it("rejects a foreign ?employeeId (403) and never reads the inbox", async () => {
      const res = await inboxGET(
        new Request(`http://x/api/runtime/messages/inbox?employeeId=${EMPLOYEE_B}`, {
          headers: await bearer(EMPLOYEE_A),
        })
      )
      expect(res.status).toBe(403)
      expect(messagesService.getRuntimeInboxMessages).not.toHaveBeenCalled()
    })

    it("positive control: reads the token employee's inbox (query param optional)", async () => {
      const res = await inboxGET(
        new Request("http://x/api/runtime/messages/inbox", { headers: await bearer(EMPLOYEE_A) })
      )
      expect(res.status).toBe(200)
      expect(messagesService.getRuntimeInboxMessages).toHaveBeenCalledWith(EMPLOYEE_A)
    })
  })

  it("rejects a missing token with 401", async () => {
    const res = await sendPOST(jsonRequest("http://x/api/runtime/messages/send", {}, {}))
    expect(res.status).toBe(401)
  })
})
