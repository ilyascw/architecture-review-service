import type { ReviewRequest, ReviewResult } from "../contracts"

export type ReviewStatus =
  | { status: "queued" | "running" }
  | { status: "failed"; error?: string; result?: ReviewResult }
  | { status: "completed"; result: ReviewResult }

export type JobState = "queued" | "running" | "failed" | "succeeded"

export interface ReviewJobs {
  create(request: ReviewRequest, callerRun: string): Promise<string>
  state(runId: string, repository: string): Promise<JobState | null>
}

export interface ReviewResultReader {
  get(runId: string, repository: string): Promise<ReviewResult | null>
}

export class RepositoryForbidden extends Error {}

export class ReviewDependencyUnavailable extends Error {}

export function reviewRuns(jobs: ReviewJobs, results: ReviewResultReader) {
  return {
    async create(request: ReviewRequest, caller: { repository: string; run: string }): Promise<string> {
      if (request.repository !== caller.repository) throw new RepositoryForbidden()
      return jobs.create(request, caller.run)
    },

    async status(runId: string, repository: string): Promise<ReviewStatus | null> {
      const state = await jobs.state(runId, repository)
      if (state === null) return null
      if (state !== "succeeded") return { status: state }

      const result = await results.get(runId, repository)
      if (!result) return { status: "failed", error: "result_missing" }
      if ("error" in result) return { status: "failed", error: result.error, result }
      return { status: "completed", result }
    },
  }
}

export type ReviewRuns = ReturnType<typeof reviewRuns>
