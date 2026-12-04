import { reviewRequestSchema } from "./contracts"
import { GitSource } from "./adapters/review/git-source"
import { review } from "./adapters/review/opencode"

const [path, repository, base_sha, head_sha] = process.argv.slice(2)
const request = reviewRequestSchema.safeParse({ repository, pull_number: 1, base_sha, head_sha })
if (!path || !request.success) {
  console.error("Usage: bun run review:local <git-dir> <owner/repo> <base-sha> <head-sha>")
  process.exit(2)
}
console.log(JSON.stringify(await review(new GitSource(path), request.data), null, 2))
