import { expect, mock, test } from "bun:test"
import { investigate } from "../src/adapters/review/opencode"
import type { GitSource } from "../src/adapters/review/git-source"
import { AgentError, type AgentContext } from "../src/application/review"
import { liveTrace, type LiveEvent } from "../src/live-trace"

test("a single steer reserves steps 22–24 and delivery must match its inbox ID", async () => {
  const previous = process.env.REVIEW_MODEL
  process.env.REVIEW_MODEL = "opencode-go/mock"
  let step = 0
  let blocked: number | undefined
  const prompts: [number, string | undefined][] = []
  const sessionID = "review"
  const host = {
    async [Symbol.asyncDispose]() {},
    sessions: {
      create: async () => ({ id:sessionID }),
      prompt: async ({delivery}: {delivery?:string}) => {
        prompts.push([step, delivery])
        return {id:"msg-" + prompts.length}
      },
      context: async () => [],
    },
    events: {
      async *subscribe({types}: {types:string[]}) {
        expect(types).toContain("session.tool.input.started")
        expect(types).toContain("session.tool.called")
        expect(types).toContain("session.tool.success")
        expect(types).toContain("session.tool.failed")
        yield {type:"ready"}
        if (blocked) {
          yield {type:blocked === 429 ? "session.retry.scheduled" : "session.execution.failed",
            data:{sessionID,error:{status:blocked}},created:Date.now()}
          throw Error("must stop before another step")
        }
        for (step=1;step<=24;step++) {
          yield {type:"session.step.started",data:{sessionID,started:Date.now()}}
          if (step === 1) {
            const read = {sessionID,assistantMessageID:"a",id:"private-call"}
            const submit = {...read,id:"private-submit"}
            yield {type:"session.tool.input.started",created:1,data:{...read,name:"read"}}
            yield {type:"session.tool.input.started",created:2,data:{...submit,name:"result_submit_result"}}
            yield {type:"session.tool.called",created:3,data:{...read,input:{path:"src/ledger.py",offset:20,limit:10}}}
            yield {type:"session.tool.called",created:4,data:{...submit,input:{question:"private question"}}}
            yield {type:"session.tool.success",created:5,data:{...read,sessionID:"other"}}
            yield {type:"session.tool.failed",created:6,data:{...submit,error:{message:"private [review:citation]"}}}
            yield {type:"session.tool.success",created:8,data:{...read,content:[{type:"text",text:"private code"}]}}
          }
          if (step === 21) for (const inboxID of ["msg-1","msg-2"]) {
            yield {type:"session.inbox.delivered",created:Date.now(),data:{sessionID,inboxID}}
          }
          yield {type:"session.step.streamed",created:Date.now(),data:{sessionID}}
          yield {type:"session.step.ended",created:Date.now(),data:{sessionID}}
        }
        yield {type:"session.execution.succeeded",data:{sessionID}}
      }
    }
  }
  mock.module("@opencode/sdk", () => ({OpenCode:{create:async ({config}: {config:{directory:string}}) => {
    const profile = await Bun.file(config.directory + "/opencode.json").json()
    expect(profile.agents["architecture-reviewer"].system).toBe("{file:reviewer.md}")
    const skill = await Bun.file(config.directory + "/reviewer.md").text()
    expect(skill).toContain("Review only architectural effects")
    expect(skill).not.toContain("Load architecture-evidence")
    expect(skill).not.toContain("name: architecture-evidence")
    expect(skill.split("# Architecture review")).toHaveLength(2)
    expect(skill.split("# Как искать архитектурные нарушения в PR")).toHaveLength(2)
    expect(skill).toContain("one finding per independently violated obligation")
    expect(skill).toContain("Database per Service")
    expect(skill).not.toContain("Разметка.")
    return host
  }}}))
  try {
    const source = {path:"/tmp",materialize:async () => {}} as unknown as GitSource
    const context: AgentContext = {
      input: {description:"", labels:[], base_sha:"a".repeat(40), head_sha:"b".repeat(40)},
      diff:"", aact:[], policy:{corporate:{version:"test",rules:[]},project:null},
    }
    const events: LiveEvent[] = []
    const live = liveTrace("review-"+"a".repeat(48), {
      repository:"ilyascw/UnitKeeperBot",pull_number:38,base_sha:context.input.base_sha,head_sha:context.input.head_sha,
    }, line => events.push(JSON.parse(line)))
    const failure = await investigate(source,context,live).catch(e => e)
    expect(events.slice(0,5)).toMatchObject([
      {tool:"sdk",status:"step.started",step:1},
      {tool:"read",call_id:"1",status:"running",path:"src/ledger.py",offset:20,limit:10},
      {tool:"result_submit_result",call_id:"2",status:"running"},
      {tool:"result_submit_result",call_id:"2",status:"error",error_code:"citation",duration_ms:2},
      {tool:"read",call_id:"1",status:"completed",duration_ms:5},
    ])
    expect(JSON.stringify(events)).not.toContain("private")
    expect(events.map(e => e.seq)).toEqual(events.map((_,i) => i+1))
    expect(events.filter(e => e.status.startsWith("warning.")).map(e => e.status))
      .toEqual(["warning.steps","warning.delivered"])
    expect(failure).toBeInstanceOf(AgentError)
    expect(failure.code).toBe("verdict_missing")
    expect(failure.trace[0]).toMatchObject({tool:"sdk", status:"system.configured", skill:"architecture-evidence"})
    expect(prompts).toEqual([[0,undefined],[21,"steer"]])
    expect((failure as AgentError).trace.filter(t=>t.status.startsWith("warning.")).map(t=>t.status))
      .toEqual(["warning.steps","warning.delivered"])
    for (blocked of [402,429]) {
      const error = await investigate(source,context).catch(e => e)
      expect(error).toBeInstanceOf(AgentError)
      expect(error.code).toBe(blocked === 402 ? "provider_payment_required" : "provider_rate_limited")
    }
  } finally {
    mock.restore()
    if (previous === undefined) delete process.env.REVIEW_MODEL
    else process.env.REVIEW_MODEL = previous
  }
})
