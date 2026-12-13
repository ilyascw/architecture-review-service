import { z } from "zod"
import type { PullRequestRevision } from "../application/run-review"
import type { ReviewRequest } from "../contracts"

const githubPull = z.object({
  head: z.object({ sha: z.string() }),
  base: z.object({ sha: z.string(), repo: z.object({ full_name: z.string() }) }),
  title: z.string(), body: z.string().nullable(),
  labels: z.array(z.object({ name: z.string() })),
})

export async function loadGitHubRevision(request: ReviewRequest): Promise<PullRequestRevision | null> {
  const url = `https://api.github.com/repos/${request.repository}/pulls/${request.pull_number}`
  try {
    const response = await fetch(url, {
      headers: { accept: "application/vnd.github+json", "user-agent": "architecture-review-service" },
      redirect: "error", signal: AbortSignal.timeout(12000),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return null
    }
    const pr = githubPull.parse(await response.json())
    return { repository: pr.base.repo.full_name, base: pr.base.sha, head: pr.head.sha, description: [pr.title, pr.body].filter(Boolean).join("\n\n"), labels: pr.labels.map(({ name }) => name) }
  } catch {
    return null
  }
}
