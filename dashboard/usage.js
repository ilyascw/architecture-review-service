// SDK steps can contain parallel tool calls. Count elapsed wall time once.
function union(intervals) {
  let end = 0, total = 0
  for (const [a, b] of intervals.sort(([a], [b]) => a - b)) {
    total += Math.max(0, b - Math.max(end, a))
    end = Math.max(end, b)
  }
  return total
}

export function timing(result) {
  const total = result.duration_ms
  if (!Number.isFinite(total)) return null
  const steps = [], tools = []
  const streamed = result.trace?.some(t => t.status === "step.streamed")
  let start
  for (const t of result.trace ?? []) {
    const at = t.elapsed_ms
    if (!Number.isFinite(at)) continue
    if (t.tool === "sdk") {
      if (t.status === "step.started") start = at
      if (t.status === (streamed ? "step.streamed" : "step.ended") && start != null) {
        steps.push([start, Math.min(total, at)])
        start = undefined
      }
    } else if (t.tool !== "validation" && t.tool !== "route" && !t.tool.startsWith("aact:") &&
               Number.isFinite(t.duration_ms)) {
      tools.push([at, Math.min(total, at + t.duration_ms)])
    }
  }
  const measured = union([...steps, ...tools])
  const tool = union(tools)
  return { total, model: measured - tool, tool, overlap: union(steps) + tool - measured, rest: total - measured, steps: steps.length }
}

export function usage(results) {
  const times = results.map(timing).filter(Boolean)
  const tokens = results.map(r => r.usage?.tokens).filter(Boolean)
  const sum = (items, field) => items.reduce((n, item) => n + item[field], 0)
  const time = Object.fromEntries(["total","model","tool","overlap","rest","steps"].map(k => [k, sum(times, k)]))
  const counts = Object.fromEntries(["cacheRead","input","cacheWrite","output","reasoning"].map(k => [k, sum(tokens, k)]))
  const input = counts.input + counts.cacheRead + counts.cacheWrite
  const output = counts.output + counts.reasoning
  return { time, counts, input, output, timed: times.length, recorded: tokens.length,
    partial: results.filter(r => r.error === "agent_deadline_exceeded" && r.usage?.tokens).length,
    skipped: results.filter(r => r.error === "invalid_source_revision_or_diff").length }
}
