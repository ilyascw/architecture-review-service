import type { AactCheck, ReviewInput, ReviewDetails, ReviewRoute, TraceEvent, Verdict } from "../contracts"
import { policies, PolicyError, projectPath, type Policies, type Selection, validateSelection } from "./policy"
import { selectReview } from "./review-route"
import type { LiveSink } from "../live-trace"

export type Usage = {
  usd: number | null
  source: "opencode-sdk" | null
  tokens: { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number } | null
}
export class AgentError extends Error {
  constructor(readonly code: string, readonly trace: TraceEvent[] = [], readonly usage?: Usage) { super(code) }
}
type DeltaFinding = { rule_id: string; target: string | null; reason: string }
type PairedEvidence = {
  source: string; version: string; paths: string[]; rules: string[]
  added: DeltaFinding[]; removed: DeltaFinding[]; preserved: DeltaFinding[]
}
export type AgentContext = { input: ReviewInput; diff: string; aact: AactCheck[] | [PairedEvidence]; policy: Policies }
export type AgentResult = { verdict: Verdict; trace: TraceEvent[]; selection: Selection; usage: Usage }
export type Ports = {
  live?: LiveSink
  diff(input: ReviewInput): Promise<string>
  changedPaths(input: ReviewInput): Promise<string[]>
  readFile(sha: string, path: string): Promise<string | null>
  corporate(): Promise<string>
  check(): Promise<AactCheck[]>
  investigate(context: AgentContext): Promise<AgentResult>
}

export async function prepareAgent(input: ReviewInput, diff: string, aact: AgentContext["aact"],
  ports: Pick<Ports, "corporate" | "readFile" | "investigate">) {
  const policy = policies(await ports.corporate(), await ports.readFile(input.base_sha, projectPath))
  const context = { input, diff, aact, policy }
  return {
    context,
    async run() {
      const result = await ports.investigate(context)
      try {
        validateSelection(policy, result.selection)
      } catch (error) {
        if (!(error instanceof PolicyError)) throw error
        throw new AgentError("invalid_policy_or_selection", result.trace, result.usage)
      }
      return result
    },
  }
}

type Stage = "route" | "aact" | "policy" | "agent"
export async function review(input: ReviewInput, ports: Ports) {
  const started = performance.now()
  const durations: Partial<Record<Stage, number>> = {}
  let stage: Stage = "route"
  let since = started
  function advance(next: Stage) {
    const now = performance.now()
    durations[stage] = now - since
    since = now
    stage = next
  }
  const trace: TraceEvent[] = []
  let route: ReviewRoute | undefined
  let aact: AactCheck[] = []
  let versions: { corporate: string; project: string | null } | undefined
  let usage: Usage | undefined
  const finish = () => {
    advance(stage)
    return { version: 2, duration_ms: since - started, stages_ms: durations, versions, usage, trace, aact }
  }
  try {
    const diff = await ports.diff(input)
    route = selectReview(await ports.changedPaths(input), diff, input.labels)
    ports.live?.({ tool: "route", ...route })
    trace.push({ tool: "route", status: route.status })
    if (route.status === "not_selected")
      return { ...finish(), route, outcome: "skipped" as const, coverage: { agent: "not_selected", aact: "not_run" as const } }
    advance("aact")
    aact = await ports.check()
    for (const { source, status, diagnostics, reason } of aact) {
      ports.live?.({ tool: "aact:" + source, status, diagnostics, reason })
    }
    trace.push(...aact.map(check => ({ tool: "aact:" + check.source, status: check.status })))
    advance("policy")
    const agent = await prepareAgent(input, diff, aact, ports)
    const { policy } = agent.context
    ports.live?.({ tool: "policy", status: "loaded",
      corporate_version: policy.corporate.version,
      corporate_count: policy.corporate.rules.length, project_count: policy.project?.rules.length ?? 0 })
    versions = { corporate: policy.corporate.version, project: policy.project?.version ?? null }
    advance("agent")
    const result = await agent.run()
    usage = result.usage
    trace.push(...result.trace)
    return { ...finish(), route, coverage: coverageOf(aact), outcome: "reviewed" as const,
      verdict: result.verdict, selection: result.selection }
  } catch (error) {
    if (error instanceof AgentError) {
      trace.push(...error.trace)
      usage = error.usage
    }
    return { ...finish(), route, coverage: aact.length ? coverageOf(aact) : undefined,
      outcome: "failed" as const, stage, error: error instanceof AgentError ? error.code
        : error instanceof PolicyError ? "invalid_policy_or_selection"
        : stage === "route" ? "invalid_source_revision_or_diff" : stage + "_failed" }
  }
}

function coverageOf(aact: AactCheck[]): ReviewDetails["coverage"] {
  return { agent: "github_pr_diff_and_pinned_sources",
    aact: aact.some(c => c.status === "error") ? "error"
      : aact.every(c => c.status === "not_covered") ? "not_covered" : "checked" }
}
