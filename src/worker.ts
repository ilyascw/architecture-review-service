import { loadGitHubRevision } from "./adapters/github-pull-request"
import { Results } from "./adapters/postgres"
import { analyzePullRequest } from "./adapters/review/analyze"
import { runReview } from "./application/run-review"
import { requiredEnv } from "./config"
import { reviewRequestSchema, runIdSchema } from "./contracts"
import { liveTrace } from "./live-trace"

if (import.meta.main) {
  const request = reviewRequestSchema.parse(JSON.parse(requiredEnv("REVIEW_REQUEST")))
  const runId = runIdSchema.parse(requiredEnv("REVIEW_RUN_ID"))
  const results = new Results(requiredEnv("REVIEW_DATABASE_URL"))
  const live = liveTrace(runId, request, line => console.log(line))
  try {
    await runReview(runId, request, {
      live,
      loadRevision: loadGitHubRevision,
      analyze: (request, revision) => analyzePullRequest(request, revision, { live }),
      save: (id, repository, result) => results.save(id, repository, result),
    })
  } finally {
    await results.close()
  }
}
