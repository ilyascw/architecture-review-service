import { relative, resolve, sep } from "node:path"
import type { TraceEvent } from "../../contracts"

function publicPath(work: string, value: unknown): string | undefined {
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value)) return
  const path = relative(work, resolve(work, value)).split(sep).join("/") || "."
  if (path !== "." && path !== "diff.txt" && !/^(?:base|head)(?:\/|$)/.test(path)) return
  if (path.length <= 240) return path
}

function searchQuery(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim() || value.length > 120 ||
    /[\x00-\x1f\x7f]|[A-Za-z0-9_-]{28,}|(?:bearer\s+|(?:secret|token|password|api[_-]?key)\s*[:=])/i.test(value)) return
  return value
}

export function toolTrace(
  work: string,
  tool: string,
  status: string,
  input: Record<string, unknown> | string,
): TraceEvent {
  const event: TraceEvent = { tool, status }
  if (typeof input === "string") return event
  switch (tool) {
    case "read":
      event.path = publicPath(work, input.path)
      if (typeof input.offset === "number" && Number.isSafeInteger(input.offset) && input.offset >= 0) {
        event.offset = input.offset
      }
      if (typeof input.limit === "number" && Number.isSafeInteger(input.limit) && input.limit > 0) {
        event.limit = input.limit
      }
      break
    case "grep":
    case "glob":
      event.path = publicPath(work, input.path ?? ".")
      event.query = searchQuery(input.pattern)
      break
    case "skill":
      if (input.id === "architecture-evidence") event.skill = input.id
      break
  }
  return event
}

export function toolFailure(tool: string, message: string): string {
  if (tool === "result_submit_result") {
    const code = /\[review:(duplicate_class|mixed_mechanical|missing_class|unknown_rule|citation|verdict)\]/.exec(message)?.[1]
    if (code) return code
    if (/invalid (input|arguments)|schema|validation error/i.test(message)) return "invalid_input"
  }
  if (/timed? ?out/i.test(message)) return "timeout"
  if (/permission denied/i.test(message)) return "permission_denied"
  return "unclassified"
}
