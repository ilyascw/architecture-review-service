import type { ReviewRequest, ReviewResult, TraceEvent, Verdict } from "../contracts"

export type PullRequestRevision = { repository: string; base: string; head: string }

export type ReviewAnalysis = { verdict: Verdict; trace: TraceEvent[] } | { error: string }

interface ReviewWorkerPorts {
  loadRevision(request: ReviewRequest): Promise<PullRequestRevision | null>
  analyze(request: ReviewRequest): Promise<ReviewAnalysis>
  save(runId: string, repository: string, result: ReviewResult): Promise<void>
}

export async function runReview(runId: string, request: ReviewRequest, ports: ReviewWorkerPorts): Promise<void> {
  const result = await analyzeReview(request, ports)
  await ports.save(runId, request.repository, result)
}

async function analyzeReview(request: ReviewRequest, ports: ReviewWorkerPorts): Promise<ReviewResult> {
  const revision = await ports.loadRevision(request)
  if (!revision) return { request, error: "github_source_unavailable" }
  if (
    revision.head !== request.head_sha || revision.base !== request.base_sha ||
    revision.repository.toLowerCase() !== request.repository.toLowerCase()
  ) return { request, error: "invalid_source_revision_or_diff" }

  const analysis = await ports.analyze(request)
  if ("error" in analysis) return { request, error: analysis.error }
  return {
    request, ...analysis,
    coverage: { agent: "github_pr_diff_and_pinned_sources", aact: "not_run" },
  }
}
