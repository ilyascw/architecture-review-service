import { expect, test } from "bun:test"
import { prepareAgent, review, type AgentContext, type Ports } from "../src/application/review"
import { projectPath, selectRules } from "../src/application/policy"
import { investigationMetadata } from "../src/adapters/review/opencode"

test("CI and snapshots share base policy, input and selection checks across evidence modes", async () => {
  const input = { base_sha: "a".repeat(40), head_sha: "b".repeat(40), labels: [], description: "approved?" }
  const diff = "+session.commit()"
  const seen: AgentContext[] = []
  const actions: unknown[] = []
  const ports: Ports = {
    live: event => actions.push(event),
    diff: async () => diff,
    changedPaths: async () => ["ledger.py"],
    check: async () => [{source:"architecture.dsl", status:"passed", rules:{acl:0}, diagnostics:0}],
    corporate: async () => "- CORP-TX [transaction] Atomic.",
    readFile: async (sha, path) => {
      expect([sha, path]).toEqual([input.base_sha, projectPath])
      return "- TEAM-TX [transaction] Commit once."
    },
    investigate: async context => {
      seen.push(context)
      return { verdict: {status:"no_findings", findings:[], question:null}, trace:[],
        selection: selectRules(context.policy, ["transaction"]), usage:{usd:null, source:null, tokens:null} }
    },
  }
  expect((await review(input, ports)).outcome).toBe("reviewed")
  expect(actions).toMatchObject([
    {tool:"route",status:"significant",reason:"The diff changes a transaction operation."},
    {tool:"aact:architecture.dsl",status:"passed",diagnostics:0},
    {tool:"policy",status:"loaded",corporate_version:expect.stringMatching(/^[0-9a-f]{64}$/),corporate_count:1,project_count:1},
  ])
  const agent = await prepareAgent(input, diff, [], ports)
  await agent.run()
  await (await prepareAgent(input, diff, [{source:"paired", version:"3.2.0", paths:[], rules:[],
    added:[], removed:[], preserved:[]}], ports)).run()
  expect(seen).toHaveLength(3)
  const metadata = seen.map(c => JSON.parse(investigationMetadata(c)))
  expect(metadata[0].scope).toStartWith("Head only")
  expect(metadata[1].aact).toBeUndefined()
  expect(metadata[2].scope).toStartWith("Paired")
  for (const {aact, scope, ...common} of metadata) expect(common).toEqual(metadata[1])
  const invalid = await prepareAgent(input, diff, [], {...ports, investigate: async c =>
    ({...await ports.investigate(c), selection:{classes:["transaction"], rules:["CORP-TX"]}})})
  await expect(invalid.run()).rejects.toMatchObject({
    code:"invalid_policy_or_selection", usage:{usd:null, source:null, tokens:null},
  })
})
