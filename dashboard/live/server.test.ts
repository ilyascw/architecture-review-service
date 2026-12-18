import { expect, test } from "bun:test"
import type { LiveEvent } from "../../src/live-trace"
import { Session } from "./server"

const start: LiveEvent = {
  tool: "run", status: "started", seq: 1, elapsed_ms: 0,
  repository: "ilyascw/UnitKeeperBot", pull_number: 38,
  run_id: "review-" + "0".repeat(48), base_sha: "a".repeat(40), head_sha: "b".repeat(40),
}

test("the viewer locks onto a single matching PR, revision and worker", () => {
  const session = new Session(38, "bbbbbbb")
  expect(session.accept({ ...start, repository: "x/y" })).toBe(false)
  expect(session.accept({ ...start, pull_number: 1 })).toBe(false)
  expect(session.accept({ ...start, head_sha: "c".repeat(40) })).toBe(false)
  expect(session.accept(start)).toBe(true)
  expect(session.accept({ ...start, run_id: "review-" + "1".repeat(48) })).toBe(false)
  expect(() => session.accept({ ...start, seq: 3 })).toThrow()
  expect(() => session.accept({ ...start, seq: 2, base_sha: "c".repeat(40) })).toThrow()
  expect(session.events).toEqual([start])
})

test("SSE replays the prefix, appends live events and signals interruption", async () => {
  const session = new Session(38)
  session.accept(start)
  const reader = session.stream().body!.getReader()
  const next = async () => new TextDecoder().decode((await reader.read()).value)
  expect(await next()).toBe("data: " + JSON.stringify(start) + "\n\n")
  const read = { ...start, seq: 2, tool: "read", status: "running" }
  session.accept(read)
  expect(await next()).toBe("data: " + JSON.stringify(read) + "\n\n")
  session.fail("stream lost")
  expect(await next()).toContain("event: interrupted")
  await reader.cancel()
  expect(session.send.size).toBe(0)
})
