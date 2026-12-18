import { createInterface } from "node:readline"
import { spawn } from "node:child_process"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { reviewRequestSchema, runIdSchema } from "../../src/contracts"
import type { LiveEvent } from "../../src/live-trace"

const repository = "ilyascw/UnitKeeperBot"
const port = 4318
const host = "127.0.0.1"
const kubectl = ["--context", "construction-vm", "-n", "archreview"]

// A tab follows exactly one run. Refreshing replays the same ordered stream.
export class Session {
  events: LiveEvent[] = []
  send = new Set<(line: string) => void>()
  error = ""
  constructor(readonly pr: number, readonly sha?: string) {}

  accept(event: LiveEvent) {
    const first = this.events[0]
    if (event.repository?.toLowerCase() !== repository.toLowerCase() || event.pull_number !== this.pr ||
        (this.sha && !event.head_sha.startsWith(this.sha)) || (first && first.run_id !== event.run_id)) return false
    const { repository: repo, pull_number, head_sha, base_sha } = event
    reviewRequestSchema.parse({ repository: repo, pull_number, head_sha, base_sha })
    runIdSchema.parse(event.run_id)
    if (event.seq !== this.events.length + 1 || !Number.isFinite(event.elapsed_ms) ||
        (first ? first.head_sha !== head_sha || first.base_sha !== base_sha : event.tool !== "run" || event.status !== "started"))
      throw Error("Нарушена последовательность событий ревью")
    this.events.push(event)
    for (const send of this.send) send(frame(event))
    return true
  }

  fail(message: string) {
    this.error = message
    for (const send of this.send) send(failure(message))
  }

  stream() {
    let send: (line: string) => void
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      start: controller => {
        send = line => controller.enqueue(encoder.encode(line))
        for (const event of this.events) send(frame(event))
        if (this.error) send(failure(this.error))
        this.send.add(send)
      },
      cancel: () => { this.send.delete(send) },
    })
    return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } })
  }
}

const frame = (event: LiveEvent) => "data: " + JSON.stringify(event) + "\n\n"
const failure = (message: string) => "event: interrupted\ndata: " + JSON.stringify(message) + "\n\n"

async function watch(session: Session) {
  const processes = new Set<ReturnType<typeof spawn>>()
  function stop() { for (const p of processes) p.kill() }
  function abort(reason: string) { stop(); session.fail(reason) }
  process.once("exit", stop)
  process.once("SIGINT", () => { stop(); process.exit() })
  process.once("SIGTERM", () => { stop(); process.exit() })

  function run(args: string[]) {
    const p = spawn("kubectl", [...kubectl, ...args], { stdio: ["ignore", "pipe", "inherit"] })
    processes.add(p)
    p.once("error", () => abort("Не удалось запустить kubectl"))
    p.once("close", () => processes.delete(p))
    return p
  }

  const pods = run(["get", "pods", "--watch", "--field-selector=status.phase=Running",
    "--no-headers", "-o", "custom-columns=NAME:.metadata.name"])
  const seen = new Set<string>()
  async function follow(name: string, id: string) {
    const logs = run(["logs", "-f", name, "-c", "review"])
    for await (const line of createInterface({ input: logs.stdout })) {
      if (!line.startsWith("{")) continue
      const event = JSON.parse(line)
      if (event.run_id !== id) continue
      if (!session.accept(event)) { logs.kill(); return }
      if (!pods.killed) pods.kill()
      if (event.tool === "run" && event.status !== "started") { stop(); return }
    }
    if (!logs.killed && (!session.events.length || session.events[0].run_id === id))
      abort("Поток worker завершился без вердикта. Проверьте версию образа и журнал Job.")
  }
  for await (const row of createInterface({ input: pods.stdout })) {
    const name = row.trim()
    const match = /^(review-[a-f0-9]{48})-[a-z0-9]+$/.exec(name)
    if (!match || seen.has(name)) continue
    seen.add(name)
    follow(name, match[1]).catch(() => abort("Не удалось прочитать события worker"))
  }
  if (!pods.killed) abort("Прервано наблюдение за pod. Проверьте контекст и доступ kubectl.")
}

if (import.meta.main) {
  const [pr, sha] = process.argv.slice(2)
  if (!/^[1-9]\d{0,8}$/.test(pr ?? "") || (sha && !/^[a-f0-9]{7,40}$/.test(sha)))
    throw Error("bun run dashboard/live/server.ts <PR> [head SHA]")
  const session = new Session(Number(pr), sha)
  const dir = import.meta.dir
  const corporate = await Bun.file(join(dir, "../../src/adapters/review/corporate/SKILL.md")).text()
  const version = createHash("sha256").update(corporate).digest("hex")
  const bundle = await Bun.build({ entrypoints: [join(dir, "view.jsx")], target: "browser", minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") } })
  if (!bundle.success) throw new AggregateError(bundle.logs)
  const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>ArchReview · PR #${pr}</title><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/live.css">
    <div id="root" data-pr="${pr}"></div><script src="/view.js"></script></html>`
  Bun.serve({
    hostname: host, port, idleTimeout: 0,
    fetch(req) {
      if (req.headers.get("host") !== host + ":" + port || req.method !== "GET" ||
          req.headers.get("sec-fetch-site") === "cross-site") return new Response(null, { status: 403 })
      switch (new URL(req.url).pathname) {
        case "/": return new Response(html, { headers: { "Content-Type": "text/html;charset=utf-8",
          "Content-Security-Policy": "default-src 'self'; connect-src 'self' https://raw.githubusercontent.com; frame-ancestors 'none'" } })
        case "/style.css": return new Response(Bun.file(join(dir, "../style.css")))
        case "/live.css": return new Response(Bun.file(join(dir, "live.css")))
        case "/view.js": return new Response(bundle.outputs[0])
        case "/events": return session.stream()
        case "/corporate":
          if (session.events.find(e => e.tool === "policy")?.corporate_version !== version)
            return new Response(null, { status: 409 })
          return new Response(corporate, { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } })
        default: return new Response(null, { status: 404 })
      }
    },
  })
  console.log(`http://${host}:${port} · ${repository} #${pr}`)
  await watch(session)
}
