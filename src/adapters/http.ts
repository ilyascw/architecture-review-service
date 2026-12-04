import { Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { HTTPException } from "hono/http-exception"
import { RepositoryForbidden, ReviewDependencyUnavailable, type ReviewRuns } from "../application/reviews"
import { reviewRequestSchema, runIdSchema } from "../contracts"
import type { Identity } from "./github-identity"

export function buildApp(reviews: ReviewRuns, identity: Identity) {
  const app = new Hono<{ Variables: { callerRun: string } }>()
  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ detail: error.message }, error.status)
    if (error instanceof RepositoryForbidden) return c.json({ detail: "repository is not authorized" }, 403)
    if (error instanceof ReviewDependencyUnavailable) return c.json({ detail: error.message }, 503)
    console.error(error.name)
    return c.json({ detail: "internal server error" }, 500)
  })
  app.get("/healthz", (c) => c.json({ status: "ok" }))
  app.use("/v1/reviews/*", async (c, next) => {
    c.set("callerRun", await identity.authenticate(c.req.header("authorization")))
    await next()
  })
  app.post("/v1/reviews", bodyLimit({
    maxSize: 4096,
    onError: (c) => c.json({ detail: "request too large" }, 413),
  }), async (c) => {
    if (c.req.header("content-type")?.split(";")[0].trim() !== "application/json") {
      return c.json({ detail: "application/json required" }, 415)
    }
    const input = reviewRequestSchema.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ detail: "invalid review request" }, 422)
    const runId = await reviews.create(input.data, { repository: identity.repository, run: c.get("callerRun") })
    return c.json({ run_id: runId, status_url: `/v1/reviews/${runId}` }, 202)
  })
  app.get("/v1/reviews/:runId", async (c) => {
    const runId = runIdSchema.safeParse(c.req.param("runId"))
    if (!runId.success) return c.json({ detail: "review not found" }, 404)
    const review = await reviews.status(runId.data, identity.repository)
    if (!review) return c.json({ detail: "review not found" }, 404)
    return c.json(review)
  })
  return app
}
