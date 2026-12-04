import { z } from "zod"

const sha = z.string().regex(/^[0-9a-f]{40}$/)
const brief = z.string().trim().min(1).max(1000)
export const runIdSchema = z.string().regex(/^review-[0-9a-f]{48}$/)
export const reviewRequestSchema = z.strictObject({
  repository: z.string().max(140).regex(/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/),
  pull_number: z.number().int().min(1).max(2_147_483_647),
  base_sha: sha,
  head_sha: sha,
}).refine(({ repository, base_sha, head_sha }) =>
  !/\/\.{1,2}$/.test(repository) && base_sha !== head_sha)

const citationSchema = z.strictObject({
  path: z.string().min(1).max(400).refine((path) =>
    !/[\\\x00-\x1f]/.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== ".." && part !== ".git")),
  line: z.number().int().min(1).max(1_000_000),
  quote: brief.refine((quote) => !/[\r\n]/.test(quote)),
})
export const verdictPayloadSchema = z.strictObject({
  status: z.enum(["findings", "no_findings", "needs_context"]),
  findings: z.array(z.strictObject({
    rule: brief,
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
export type TraceEvent = { tool: string; status: string }
export type ReviewResult = { request: ReviewRequest } & (
  | { error: string }
  | { verdict: Verdict; trace: TraceEvent[]; coverage: { agent: string; aact: string } }
)
