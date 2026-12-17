import { z } from "zod"
import { GitSource } from "./adapters/review/git-source"
import { investigationMetadata } from "./adapters/review/opencode"
import { agentPorts } from "./adapters/review/analyze"
import { AgentError, prepareAgent } from "./application/review"
import { repositoryPath, reviewInputSchema } from "./contracts"

const treeSchema = z.record(repositoryPath, z.string())
const signals = z.array(z.looseObject({
  rule_id: z.string(), target: z.string().nullable(), reason: z.string(),
}))
const snapshot = z.strictObject({
  files: z.strictObject({base: treeSchema, head: treeSchema}),
  diff: z.string(),
  description: z.string(),
  report: z.strictObject({
    source: z.string(), version: z.string(), paths: z.array(z.string()), rules: z.array(z.string()),
    added: signals, removed: signals, preserved: signals,
    status: z.enum(["completed", "not_applicable"]).optional(),
    coverage: z.record(z.string(), z.string()).optional(),
  }).optional(),
})
const { files, diff, description, report } = snapshot.parse(await Bun.stdin.json())
const root = "/tmp/input"
function git(args: string[], stdin = "") {
  const result = Bun.spawnSync(["git", ...args], {
    stdin: Buffer.from(stdin), env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null" },
  })
  if (!result.success) throw Error("snapshot construction failed")
  return result.stdout.toString().trim()
}
git(["init", "--bare", "--template=", root])
function tree(side: keyof typeof files) {
  const index = []
  for (const [path, text] of Object.entries<string>(files[side])) {
    const oid = git(["-C", root, "hash-object", "-w", "--stdin"], text)
    index.push("100644 " + oid + "\t" + path + "\0")
  }
  git(["-C", root, "read-tree", "--empty"])
  git(["-C", root, "update-index", "-z", "--index-info"], index.join(""))
  return git(["-C", root, "write-tree"])
}
const base = tree("base"), head = tree("head")
const source = new GitSource(root)
const input = reviewInputSchema.parse({ base_sha: base, head_sha: head, labels: [], description })
const agent = await prepareAgent(input, diff, report ? [report] : [], agentPorts(source))
if (process.argv.includes("--smoke")) {
  await source.materialize(head, "/tmp/check")
  const { policy, aact } = agent.context
  const { aact: reports, scope, ...common } = JSON.parse(investigationMetadata(agent.context))
  if (common.description !== description) throw Error("PR description changed in investigation metadata")
  if (JSON.stringify(common.policy) !== JSON.stringify(policy) || JSON.stringify(reports ?? []) !== JSON.stringify(aact))
    throw Error("Policy or AACT evidence changed in investigation metadata")
  if (report ? !scope?.startsWith("Paired") || reports?.length !== 1 : reports || scope)
    throw Error("unexpected investigation metadata")
  console.log(JSON.stringify({ trees: [base, head], reports: reports?.length ?? 0,
    context_hash: new Bun.CryptoHasher("sha256").update(JSON.stringify({ input, diff, common })).digest("hex") }))
} else {
  try {
    const result = await agent.run()
    console.log(JSON.stringify(result))
  } catch (error) {
    if (!(error instanceof AgentError)) throw error
    console.log(JSON.stringify({ error: error.code, usage: error.usage, trace: error.trace }))
  }
}
