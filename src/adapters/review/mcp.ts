import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { revisionsSchema, verdictPayloadSchema, verdictSchema } from "../../contracts"
import { requiredEnv } from "../../config"
import { GitSource, SourceError } from "./git-source"
import { corporatePath, policies, PolicyError, projectPath, selection, selectRules } from "../../application/policy"

const request = revisionsSchema.parse(JSON.parse(requiredEnv("REVIEW_REQUEST")))
const source = new GitSource(requiredEnv("REVIEW_GIT_DIR"))
const corporate = await Bun.file(join(import.meta.dir, "corporate/SKILL.md")).text()
const policy = policies(corporate, await source.readFile(request.base_sha, projectPath))
const resultPath = requiredEnv("REVIEW_RESULT")
const server = new McpServer({ name: "architecture-review-result", version: "1.0.0" })
const policyPath = /(?:\.(?:md|mdx|rst|adoc|txt|dsl|ya?ml|json|toml|proto|graphql|gql|rego)|(?:^|\/)aact\.config\.ts)$/i

const catalog = [...policy.corporate.rules, ...policy.project?.rules ?? []]
const ruleIndex = catalog.map(r => r.id + "=" + r.category).join(", ")
server.registerTool("submit_result", {
  description: "Submit with exact base and head citations. Each finding.rule requires its class in selection.classes. " + ruleIndex,
  inputSchema: verdictPayloadSchema.extend({ selection: selection.pick({ classes: true }).strict() }),
}, async (input) => {
  try {
    const { selection: requested, ...payload } = input
    const selected = selectRules(policy, requested.classes)
    const verdict = verdictSchema.parse(payload)
    for (const finding of verdict.findings) {
      if (!selected.rules.includes(finding.rule)) {
        throw new PolicyError(catalog.some(r => r.id === finding.rule) ? "missing_class" : "unknown_rule")
      }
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
    const code = error instanceof PolicyError ? error.message : error instanceof SourceError ? "citation" : "verdict"

    const message = error instanceof SourceError ? error.message : error instanceof PolicyError
      ? "Use unique classes. Use mechanical alone. Each finding.rule requires its class: " + ruleIndex : "Invalid or already submitted verdict."
    return { isError: true, content: [{ type: "text", text: `[review:${code}] ${message}` }] }
  }
})

await server.connect(new StdioServerTransport())
