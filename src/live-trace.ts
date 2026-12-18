import type { Citation, ReviewRequest, ReviewResult, TraceEvent } from "./contracts"

type Reference = Pick<Citation, "path" | "line">
type Action = Omit<TraceEvent, "elapsed_ms"> & {
  step?: number
  call_id?: string
  reason?: string
  diagnostics?: number
  corporate_count?: number
  corporate_version?: string
  project_count?: number
  findings?: { rule: string; policy: Reference; change: Reference }[]
}

export type LiveEvent = ReviewRequest & Action & { run_id: string; seq: number; elapsed_ms: number }
export type LiveSink = (action: Action) => void

// The live stream contains repository paths and search patterns. Limit it to the public demo.
export function liveTrace(runId: string, request: ReviewRequest, write: (line: string) => void): LiveSink | undefined {
  if (request.repository.toLowerCase() !== "ilyascw/unitkeeperbot") return
  const start = performance.now()
  let seq = 0
  return action => {
    const event: LiveEvent = {
      ...request, ...action, run_id: runId, seq: ++seq, elapsed_ms: Math.round(performance.now() - start),
    }
    write(JSON.stringify(event))
  }
}

function reference({ path, line }: Citation): Reference {
  return { path, line }
}

export function savedVerdict(result: ReviewResult): Action {
  if ("error" in result) return { tool: "run", status: "error", error_code: result.error }
  if (result.route.status === "not_selected") return { tool: "run", status: "not_selected" }
  return {
    tool: "run", status: result.verdict.status,
    findings: result.verdict.findings.map(({ rule, policy, change }) => ({
      rule, policy: reference(policy), change: reference(change),
    })),
  }
}
