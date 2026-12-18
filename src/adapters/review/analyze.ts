import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PullRequestRevision } from "../../application/run-review"
import { review, type Ports } from "../../application/review"
import { reviewInputSchema, type ReviewInput, type ReviewRequest } from "../../contracts"
import { checkArchitecture } from "./aact"
import { GitSource, SourceError } from "./git-source"
import { investigate } from "./opencode"
import type { LiveSink } from "../../live-trace"

export function agentPorts(git: GitSource, agent?: Ports["investigate"], live?: LiveSink) {
  return {
    readFile: (sha: string, path: string) => git.readFile(sha, path),
    corporate: () => Bun.file(join(import.meta.dir, "corporate/SKILL.md")).text(),
    investigate: agent ?? (context => investigate(git, context, live)),
  } satisfies Pick<Ports, "readFile" | "corporate" | "investigate">
}

export async function reviewSource(git: GitSource, input: ReviewInput, agent?: Ports["investigate"], live?: LiveSink) {
  const directory = await mkdtemp(join(tmpdir(), "archreview-check-"))
  try {
    return await review(input, {
      diff: r => git.diff(r), changedPaths: r => git.changedPaths(r),
      live,
      ...agentPorts(git, agent, live),
      check: () => checkArchitecture(git, input.head_sha, directory),
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

export async function analyzePullRequest(
  request: ReviewRequest, revision: PullRequestRevision,
  { loadSource = GitSource.fetch, agent, live }: { loadSource?: typeof GitSource.fetch; agent?: Ports["investigate"]; live?: LiveSink } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "archreview-source-"))
  try {
    const git = await loadSource(directory, request)
    const input = reviewInputSchema.parse({ base_sha: request.base_sha, head_sha: request.head_sha,
      labels: revision.labels, description: revision.description ?? "" })
    const result = await reviewSource(git, input, agent, live)
    // Legacy HTTP clients expect a verdict on every successful response.
    if (result.outcome === "skipped") return { ...result,
      verdict: { status: "no_findings" as const, findings: [], question: null } }
    return result
  } catch (error) {
    if (error instanceof SourceError) return { error: "invalid_source_revision_or_diff" }
    throw error
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
