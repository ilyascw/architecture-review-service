import { HTTPException } from "hono/http-exception"
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose"

export const issuer = "https://token.actions.githubusercontent.com"

export interface Identity {
  repository: string
  authenticate(authorization?: string): Promise<string>
}

export class GitHubIdentity implements Identity {
  constructor(
    private readonly audience: string,
    readonly repository: string,
    private readonly repositoryId: string,
    private readonly workflowRef: string,
    private readonly keys: JWTVerifyGetKey = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks"), {
      timeoutDuration: 5000,
    }),
  ) {}

  async authenticate(authorization?: string): Promise<string> {
    if (!authorization?.startsWith("Bearer ") || authorization.length > 16000) {
      throw new HTTPException(401, { message: "Bearer token required" })
    }
    const payload = await jwtVerify(authorization.slice(7), this.keys, {
      algorithms: ["RS256"], issuer, audience: this.audience,
      requiredClaims: ["exp", "iat", "nbf"],
    }).then(({ payload }) => payload).catch((error: unknown) => {
      if (error instanceof errors.JWKSTimeout || error instanceof TypeError) {
        throw new HTTPException(503, { message: "identity provider unavailable" })
      }
      throw new HTTPException(401, { message: "invalid GitHub identity" })
    })
    if (typeof payload.iat !== "number" || payload.iat > Math.floor(Date.now() / 1000)) {
      throw new HTTPException(401, { message: "invalid GitHub identity" })
    }
    if (
      payload.repository_id !== this.repositoryId || payload.repository !== this.repository ||
      payload.job_workflow_ref !== this.workflowRef ||
      payload.job_workflow_sha !== this.workflowRef.split("@").at(-1) ||
      !["pull_request", "workflow_dispatch"].includes(String(payload.event_name))
    ) throw new HTTPException(403, { message: "workflow is not authorized" })

    const run = String(payload.run_id)
    const attempt = String(payload.run_attempt)
    if (!/^\d+$/.test(run) || !/^\d+$/.test(attempt)) {
      throw new HTTPException(401, { message: "invalid GitHub run identity" })
    }
    return `${run}/${attempt}`
  }
}
