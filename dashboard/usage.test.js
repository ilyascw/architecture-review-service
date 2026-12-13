import { test, expect } from "bun:test"
import { timing, usage } from "./usage"

test("parallel calls inside and outside a step count once", () => {
  expect(timing({ duration_ms: 100, trace: [
    { tool: "sdk", status: "step.started", elapsed_ms: 10 },
    { tool: "read", elapsed_ms: 20, duration_ms: 40 },
    { tool: "grep", elapsed_ms: 40, duration_ms: 25 },
    { tool: "sdk", status: "step.ended", elapsed_ms: 80 },
    { tool: "read", elapsed_ms: 90, duration_ms: 20 },
  ]})).toEqual({total:100, model:25, overlap:45, tool:55, rest:20, steps:1})
})
test("open spans are not billed to the model or tools", () => {
  expect(timing({ duration_ms: 90, trace: [
    { tool: "sdk", status: "step.started", elapsed_ms: 55 },
    { tool: "read", elapsed_ms: 70, status: "running" },
  ]}).rest).toBe(90)
  expect(timing({})).toBeNull()
})
test("cache reads, writes and reasoning are distinct from regular input and output", () => {
  const data = usage([{usage:{tokens:{input:3,cacheRead:5,cacheWrite:1,output:2,reasoning:4}}},
    {error:"agent_deadline_exceeded"}, {error:"invalid_source_revision_or_diff"}])
  expect([data.input,data.output,data.recorded,data.skipped]).toEqual([9,6,1,1])
})
test("use the stream boundary and count concurrent tools only once", () => {
  expect(timing({duration_ms:120,trace:[
    {tool:"sdk",status:"step.started",elapsed_ms:10},
    {tool:"sdk",status:"warning.time",elapsed_ms:20},
    {tool:"read",elapsed_ms:50,duration_ms:20},
    {tool:"sdk",status:"step.streamed",elapsed_ms:60},
    {tool:"sdk",status:"step.ended",elapsed_ms:80},
    {tool:"sdk",status:"step.started",elapsed_ms:90},
  ]})).toEqual({total:120,model:40,tool:20,overlap:10,rest:60,steps:1})
})
