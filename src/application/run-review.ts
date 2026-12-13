import type { ReviewAnalysis, ReviewRequest, ReviewResult } from "../contracts"

export type PullRequestRevision = { repository: string; base: string; head: string; labels: string[]; description?: string }

interface ReviewWorkerPorts {
  loadRevision(request: ReviewRequest): Promise<PullRequestRevision | null>
  analyze(request: ReviewRequest, revision: PullRequestRevision): Promise<ReviewAnalysis>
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

  return { request, ...await ports.analyze(request, revision) }
}
