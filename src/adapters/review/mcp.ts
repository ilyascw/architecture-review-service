import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { revisionsSchema, verdictPayloadSchema, verdictSchema } from "../../contracts"
import { requiredEnv } from "../../config"
import { GitSource, SourceError } from "./git-source"
import { corporatePath, policies, PolicyError, projectPath, selection, validateSelection } from "../../application/policy"

const request = revisionsSchema.parse(JSON.parse(requiredEnv("REVIEW_REQUEST")))
const source = new GitSource(requiredEnv("REVIEW_GIT_DIR"))
const corporate = await Bun.file(join(import.meta.dir, "corporate/SKILL.md")).text()
const policy = policies(corporate, await source.readFile(request.base_sha, projectPath))
const resultPath = requiredEnv("REVIEW_RESULT")
const server = new McpServer({ name: "architecture-review-result", version: "1.0.0" })
const policyPath = /(?:\.(?:md|mdx|rst|adoc|txt|dsl|ya?ml|json|toml|proto|graphql|gql|rego)|(?:^|\/)aact\.config\.ts)$/i

server.registerTool("submit_result", {
  description: "Submit the final review exactly once, with exact citations from base and head.",
  inputSchema: verdictPayloadSchema.extend({ selection }),
}, async (input) => {
  try {
    const { selection: selected, ...payload } = input
    validateSelection(policy, selected)
    const verdict = verdictSchema.parse(payload)
    for (const finding of verdict.findings) {
      if (!selected.rules.includes(finding.rule)) throw new PolicyError()
      if (!policyPath.test(finding.policy.path)) {
        throw new SourceError(
          "The policy citation must come from documentation, a declarative contract, or aact.config.ts. " +
          "If no policy source is available, submit needs_context with a specific question.",
        )
      }
      if (finding.policy.path === corporatePath) {
        const rule = policy.corporate.rules.find(r => r.line === finding.policy.line)
        if (!rule || rule.id !== finding.rule || !rule.text.includes(finding.policy.quote))
          throw new SourceError("Invalid corporate policy citation")
      } else {
        if (finding.policy.path === projectPath && !policy.project?.rules.some(r =>
          r.id === finding.rule && r.line === finding.policy.line && r.text.includes(finding.policy.quote)))
          throw new SourceError("Invalid project policy citation")
        await source.confirm(request.base_sha, finding.policy)
      }
      await source.confirm(request.head_sha, finding.change)
    }
    await writeFile(resultPath, JSON.stringify({ verdict, selection: selected }), { flag: "wx", mode: 0o600 })
    return { content: [{ type: "text", text: "Review result accepted. End the review." }] }
  } catch (error) {
    const code = error instanceof PolicyError ? "selection" : error instanceof SourceError ? "citation" : "verdict"
    await writeFile(resultPath + ".errors", code + "\n", { flag: "a", mode: 0o600 })
    const message = error instanceof SourceError ? error.message : error instanceof PolicyError
      ? "Select all matching IDs from both catalogs and use a selected ID for each finding.rule." : "Invalid or already submitted verdict."
    return { isError: true, content: [{ type: "text", text: message }] }
  }
})

await server.connect(new StdioServerTransport())
