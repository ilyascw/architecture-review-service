import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PullRequestRevision } from "../../application/run-review"
import { selectReview } from "../../application/review-route"
import type { ReviewAnalysis, ReviewDetails, ReviewRequest, TraceEvent } from "../../contracts"
import { checkArchitecture } from "./aact"
import { GitSource, SourceError } from "./git-source"
import { AgentError, review } from "./opencode"

export async function analyzePullRequest(
  request: ReviewRequest,
  revision: PullRequestRevision,
  loadSource = GitSource.fetch,
): Promise<ReviewAnalysis> {
  const directory = await mkdtemp(join(tmpdir(), "archreview-source-"))
  try {
    const git = await loadSource(directory, request)
    const diff = await git.diff(request)
    const route = selectReview(await git.changedPaths(request), diff, revision.labels)
    const trace: TraceEvent[] = [{ tool: "route", status: route.status }]
    if (route.status === "not_selected") {
      return {
        route, aact: [], trace, coverage: { agent: "not_selected", aact: "not_run" },
        verdict: { status: "no_findings", findings: [], question: null },
      }
    }
    const aact = await checkArchitecture(git, request.head_sha, directory)
    const details: ReviewDetails = {
      route, aact,
      coverage: {
        agent: "github_pr_diff_and_pinned_sources",
        aact: aact.some(({ status }) => status === "error") ? "error"
          : aact.every(({ status }) => status === "not_covered") ? "not_covered" : "checked",
      },
    }
    trace.push(...aact.map((check) => ({ tool: `aact:${check.source}`, status: check.status })))
    try {
      const result = await review(git, request, { diff, aact })
      return { ...details, ...result, trace: [...trace, ...result.trace] }
    } catch (error) {
      if (error instanceof AgentError) return { ...details, error: error.code, trace: [...trace, ...error.trace] }
      throw error
    }
  } catch (error) {
    if (error instanceof SourceError) return { error: "invalid_source_revision_or_diff" }
    throw error
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
