import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { writeFile } from "node:fs/promises"
import { reviewRequestSchema, verdictPayloadSchema, verdictSchema } from "../../contracts"
import { requiredEnv } from "../../config"
import { GitSource, SourceError } from "./git-source"

const request = reviewRequestSchema.parse(JSON.parse(requiredEnv("REVIEW_REQUEST")))
const source = new GitSource(requiredEnv("REVIEW_GIT_DIR"))
const resultPath = requiredEnv("REVIEW_RESULT")
const server = new McpServer({ name: "architecture-review-result", version: "1.0.0" })
const policyPath = /(?:\.(?:md|mdx|rst|adoc|txt|dsl|ya?ml|json|toml|proto|graphql|gql|rego)|(?:^|\/)aact\.config\.ts)$/i

server.registerTool("submit_result", {
  description: "Submit the final review exactly once, with exact citations from base and head.",
  inputSchema: verdictPayloadSchema,
}, async (input) => {
  try {
    const verdict = verdictSchema.parse(input)
    for (const finding of verdict.findings) {
      if (!policyPath.test(finding.policy.path)) {
        throw new SourceError(
          "The policy citation must come from documentation, a declarative contract, or aact.config.ts. " +
          "If no policy source is available, submit needs_context with a specific question.",
        )
      }
      await source.confirm(request.base_sha, finding.policy)
      await source.confirm(request.head_sha, finding.change)
    }
    await writeFile(resultPath, JSON.stringify(verdict), { flag: "wx", mode: 0o600 })
    return { content: [{ type: "text", text: "Review result accepted. End the review." }] }
  } catch (error) {
    const message = error instanceof SourceError ? error.message : "Invalid or already submitted verdict."
    return { isError: true, content: [{ type: "text", text: message }] }
  }
})

await server.connect(new StdioServerTransport())
