import type { ReviewRoute } from "../contracts"

const architecturePath = /(?:^|\/)(?:architecture\.[^/]+|aact\.config\.[^/]+|(?:docker-)?compose(?:\.[^/]+)?\.ya?ml|Dockerfile(?:\.[^/]+)?|adr\/|migrations\/)|\.(?:proto|graphql|dsl|puml)$/i
const transactionChange = /^[+-](?![+-]).*\b(?:commit|rollback|flush|begin_nested|UnitOfWork)\s*\(/m
const editorialPath = /^(?:CHANGELOG(?:\.md)?|LICENSE(?:\.md)?|docs\/assets\/[^/]+\.(?:png|jpe?g|webp))$/i

export function selectReview(paths: string[], diff: string, labels: string[]): ReviewRoute {
  if (!paths.length) return { status: "not_selected", reason: "The pinned diff is empty." }
  if (labels.includes("architecture-review")) return { status: "manual", reason: "The PR has the architecture-review label." }
  if (transactionChange.test(diff)) return { status: "significant", reason: "The diff changes a transaction operation." }
  if (paths.some((path) => architecturePath.test(path))) {
    return { status: "significant", reason: "The diff changes an architecture, deployment, migration, or contract source." }
  }
  if (paths.every((path) => editorialPath.test(path))) {
    return { status: "not_selected", reason: "Only changelog, license, or documentation image files changed." }
  }
  return { status: "uncertain", reason: "The diff has changes whose architectural impact needs review." }
}
