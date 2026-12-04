import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ReviewAnalysis } from "../../application/run-review"
import type { ReviewRequest } from "../../contracts"
import { GitSource, SourceError } from "./git-source"
import { AgentError, review } from "./opencode"

export async function analyzePullRequest(request: ReviewRequest): Promise<ReviewAnalysis> {
  const directory = await mkdtemp(join(tmpdir(), "archreview-source-"))
  try {
    return await review(await GitSource.fetch(directory, request), request)
  } catch (error) {
    if (error instanceof AgentError) return { error: error.code }
    if (error instanceof SourceError) return { error: "invalid_source_revision_or_diff" }
    throw error
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
