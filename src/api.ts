import { GitHubIdentity } from "./adapters/github-identity"
import { buildApp } from "./adapters/http"
import { Jobs, kubernetesRequest } from "./adapters/kubernetes"
import { Results } from "./adapters/postgres"
import { reviewRuns } from "./application/reviews"
import { requiredEnv } from "./config"

export async function createApp() {
  const image = requiredEnv("REVIEW_WORKER_IMAGE")
  const workflow = requiredEnv("REVIEW_GITHUB_WORKFLOW_REF")
  if (!/^\S+@sha256:[0-9a-f]{64}$/.test(image)) throw new Error("worker image must be pinned by digest")
  if (!/^\S+@[0-9a-f]{40}$/.test(workflow)) throw new Error("workflow must be pinned by SHA")

  const jobs = new Jobs(await kubernetesRequest(), requiredEnv("REVIEW_JOB_NAMESPACE"),
    image, requiredEnv("REVIEW_MODEL"), requiredEnv("REVIEW_MODEL_SECRET"))
  const results = new Results(requiredEnv("REVIEW_DATABASE_URL"))
  const identity = new GitHubIdentity(
    requiredEnv("REVIEW_OIDC_AUDIENCE"), requiredEnv("REVIEW_GITHUB_REPOSITORY"),
    requiredEnv("REVIEW_GITHUB_REPOSITORY_ID"), workflow,
  )
  return buildApp(reviewRuns(jobs, results), identity)
}

if (import.meta.main) {
  const app = await createApp()
  Bun.serve({ hostname: "0.0.0.0", port: 8080, maxRequestBodySize: 16384, fetch: app.fetch })
}
