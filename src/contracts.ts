import { z } from "zod"
import testTypes from "./adapters/review/test-types.json"

const sha = z.string().regex(/^[0-9a-f]{40}$/)
const brief = z.string().trim().min(1).max(1000)
export const runIdSchema = z.string().regex(/^review-[0-9a-f]{48}$/)
export const revisionsSchema = z.strictObject({ base_sha: sha, head_sha: sha })
  .refine(r => r.base_sha !== r.head_sha)
export const reviewInputSchema = z.strictObject({
  ...revisionsSchema.shape, labels: z.array(z.string().max(256)).max(100),
  description: z.string().max(70000),
}).refine(r => r.base_sha !== r.head_sha)
export type ReviewInput = z.infer<typeof reviewInputSchema>
export type Revisions = z.infer<typeof revisionsSchema>
export const reviewRequestSchema = z.strictObject({
  repository: z.string().max(140).regex(/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/),
  pull_number: z.number().int().min(1).max(2_147_483_647),
  base_sha: sha,
  head_sha: sha,
}).refine(({ repository, base_sha, head_sha }) =>
  !/\/\.{1,2}$/.test(repository) && base_sha !== head_sha)

export const repositoryPath = z.string().min(1).max(400).refine((path) =>
    !/[\\\x00-\x1f]/.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git"))

const citationSchema = z.strictObject({
  path: repositoryPath,
  line: z.number().int().min(1).max(1_000_000),
  quote: brief.refine((quote) => !/[\r\n]/.test(quote)),
})
export const verdictPayloadSchema = z.strictObject({
  status: z.enum(["findings", "no_findings", "needs_context"]),
  findings: z.array(z.strictObject({
    rule: brief,
    test_type: z.enum(Object.keys(testTypes.types) as (keyof typeof testTypes.types)[]),
    policy: citationSchema,
    change: citationSchema,
    consequence: brief,
  })).max(10),
  question: brief.nullable(),
})
export const verdictSchema = verdictPayloadSchema.refine(({ status, findings, question }) =>
  (findings.length > 0) === (status === "findings") &&
  (question !== null) === (status === "needs_context"))

export type ReviewRequest = z.infer<typeof reviewRequestSchema>
export type Citation = z.infer<typeof citationSchema>
export type Verdict = z.infer<typeof verdictSchema>
export type TraceEvent = {
  elapsed_ms?: number
  duration_ms?: number
  error_code?: string
  tool: string
  status: string
  path?: string
  query?: string
  offset?: number
  limit?: number
  skill?: string
}
export type ReviewRoute = {
  status: "significant" | "uncertain" | "not_selected" | "manual"
  reason: string
}
export type AactCheck = {
  source: string
  status: "passed" | "violations" | "not_covered" | "error"
  rules: Record<string, number>
  diagnostics: number
  reason?: string
}
export type ReviewDetails = {
  route: ReviewRoute
  aact: AactCheck[]
  coverage: { agent: string; aact: "checked" | "not_covered" | "error" | "not_run" }
}
export type ReviewAnalysis = (
  | ({ error: string; trace?: TraceEvent[] } & Partial<ReviewDetails>)
  | ({ verdict: Verdict; trace: TraceEvent[] } & ReviewDetails)
)
export type ReviewResult = { request: ReviewRequest } & ReviewAnalysis
