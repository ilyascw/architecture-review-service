import { reviewInputSchema } from "./contracts"
import { GitSource } from "./adapters/review/git-source"
import { reviewSource } from "./adapters/review/analyze"
import type { Ports } from "./application/review"

export function localReview(path: string, payload: unknown, agent?: Ports["investigate"]) {
  return reviewSource(new GitSource(path), reviewInputSchema.parse(payload), agent)
}

if (import.meta.main) {
  const [path] = process.argv.slice(2)
  if (!path || process.argv.length !== 3) {
    console.error("Usage: bun run review:local <git-dir> < request.json")
    process.exit(2)
  }
  try {
    const analysis = await localReview(path, JSON.parse(await Bun.stdin.text()))
    console.log(JSON.stringify(analysis))
    if (analysis.outcome === "failed") process.exitCode = 1
  } catch {
    console.error("Invalid review input or local workspace unavailable")
    process.exitCode = 2
  }
}
