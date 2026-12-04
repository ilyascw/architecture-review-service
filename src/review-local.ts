import { reviewRequestSchema } from "./contracts"
import { GitSource } from "./adapters/review/git-source"
import { analyzePullRequest } from "./adapters/review/analyze"

const [path, repository, base_sha, head_sha] = process.argv.slice(2)
const request = reviewRequestSchema.safeParse({ repository, pull_number: 1, base_sha, head_sha })
if (!path || !request.success) {
  console.error("Usage: bun run review:local <git-dir> <owner/repo> <base-sha> <head-sha>")
  process.exit(2)
}
const analysis = await analyzePullRequest(request.data, {
  repository: request.data.repository, base: request.data.base_sha, head: request.data.head_sha, labels: [],
}, async () => new GitSource(path))
console.log(JSON.stringify(analysis, null, 2))
if ("error" in analysis) process.exitCode = 1
