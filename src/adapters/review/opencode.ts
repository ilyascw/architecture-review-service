import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { verdictSchema, type AactCheck, type ReviewRequest, type TraceEvent, type Verdict } from "../../contracts"
import { requiredEnv } from "../../config"
import { GitSource } from "./git-source"
import { toolTrace } from "./trace"

export class AgentError extends Error {
  constructor(readonly code: string, readonly trace: TraceEvent[] = []) {
    super(code)
  }
}

export async function review(
  source: GitSource,
  request: ReviewRequest,
  context: { diff: string; aact: AactCheck[] },
): Promise<{ verdict: Verdict; trace: TraceEvent[] }> {
  const model = requiredEnv("REVIEW_MODEL")
  const separator = model.indexOf("/")
  const provider = model.slice(0, separator)
  if (!["opencode", "opencode-go"].includes(provider) || !model.slice(separator + 1)) {
    throw new AgentError("invalid_model_configuration")
  }
  const directory = await mkdtemp(join(tmpdir(), "archreview-"))
  const config = join(directory, "config", "opencode")
  const work = join(directory, "work")
  const result = join(directory, "result.json")
  const diff = join(work, "diff.txt")
  const env = {
    XDG_CONFIG_HOME: join(directory, "config"),
    XDG_DATA_HOME: join(directory, "data"),
    XDG_CACHE_HOME: join(directory, "cache"),
    XDG_STATE_HOME: join(directory, "state"),
    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
    OPENCODE_DISABLE_EXTERNAL_SKILLS: "1",
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    REVIEW_PROVIDER: provider,
    REVIEW_BUN: process.execPath,
    REVIEW_MCP_ENTRY: join(import.meta.dir, "mcp.ts"),
    REVIEW_GIT_DIR: source.path,
    REVIEW_REQUEST: JSON.stringify(request),
    REVIEW_RESULT: result,
  }
  const previous = new Map(Object.keys(env).map((key) => [key, process.env[key]]))
  const signal = AbortSignal.timeout(180000)
  try {
    await cp(join(import.meta.dir, ".opencode"), config, { recursive: true })
    await mkdir(work)
    await source.materialize(request.base_sha, join(work, "base"))
    await source.materialize(request.head_sha, join(work, "head"))
    await writeFile(diff, context.diff)
    Object.assign(process.env, env)

    const { OpenCode } = await import("@opencode/sdk")
    await using host = await OpenCode.create({ config: { directory: config, project: false, claude: false } })
    const session = await host.sessions.create({
      location: { directory: work }, agent: "architecture-reviewer",
    }, { signal })
    const sessionID = session.id
    const stream = host.events.subscribe({
      signal,
      types: ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"],
    })[Symbol.asyncIterator]()
    try {
      if ((await stream.next()).done) throw new AgentError("agent_event_stream_closed")
      await host.sessions.prompt({
        sessionID, text: `Review the attached diff. AACT coverage for head (ACL and cycles only): ${JSON.stringify(context.aact)}`,
        files: [{ uri: pathToFileURL(diff).href, name: "diff.txt" }],
      }, { signal })
      while (true) {
        const next = await stream.next()
        if (next.done) throw new AgentError("agent_event_stream_closed")
        const event = next.value
        if (event.type === "session.execution.succeeded" && event.data.sessionID === sessionID) break
        if (event.type === "session.execution.failed" && event.data.sessionID === sessionID) {
          throw new AgentError(event.data.error.status === 429 ? "provider_rate_limited" : "agent_failed")
        }
        if (event.type === "session.execution.interrupted" && event.data.sessionID === sessionID) {
          throw new AgentError("agent_interrupted")
        }
      }
    } finally {
      await stream.return?.()
    }
    const messages = await host.sessions.context({ sessionID }, { signal })
    const trace: TraceEvent[] = messages.flatMap((message) => message.type === "assistant"
      ? message.content.flatMap((part) => part.type === "tool"
        ? [toolTrace(work, part.name, part.state.status, part.state.input)] : [])
      : [])
    const saved = Bun.file(result)
    if (!await saved.exists()) throw new AgentError("verdict_missing", trace)
    const verdict = verdictSchema.parse(await saved.json())
    return { verdict, trace }
  } catch (error) {
    if (signal.aborted) throw new AgentError("agent_deadline_exceeded")
    throw error
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(directory, { recursive: true, force: true })
  }
}
