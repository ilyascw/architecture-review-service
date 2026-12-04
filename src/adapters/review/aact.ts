import { aclRule, acyclicRule, composeFormat, structurizrFormat } from "aact"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { parseDocument } from "yaml"
import type { AactCheck } from "../../contracts"
import type { GitSource } from "./git-source"

const sources = [
  { name: "architecture.dsl", format: structurizrFormat },
  { name: "docker-compose.yml", format: composeFormat },
] as const

export async function checkArchitecture(git: GitSource, head: string, directory: string): Promise<AactCheck[]> {
  return Promise.all(sources.map(async ({ name: source, format }): Promise<AactCheck> => {
    const report = { source, rules: {}, diagnostics: 0 }
    try {
      const content = await git.readFile(head, source)
      if (content === null) return { ...report, status: "not_covered", reason: "source_missing" }
      if (source.endsWith(".dsl")) {
        if (/^\s*!include/im.test(content) || /^\s*workspace\s+extends\b/im.test(content)) {
          return { ...report, status: "not_covered", reason: "external_source" }
        }
      } else {
        const compose = parseDocument(content)
        if (compose.errors.length) return { ...report, status: "error", reason: "invalid_yaml" }
        if (compose.toJSON()?.include !== undefined) {
          return { ...report, status: "not_covered", reason: "external_source" }
        }
      }
      const path = join(directory, source)
      await writeFile(path, content, { mode: 0o400 })
      const { model, issues } = await format.load!(path)
      const rules = { acl: aclRule.check(model).length, acyclic: acyclicRule.check(model).length }
      if (issues.length) return { ...report, rules, diagnostics: issues.length, status: "error", reason: "model_diagnostics" }
      return { ...report, rules, status: Object.values(rules).some(Boolean) ? "violations" : "passed" }
    } catch {
      return { ...report, status: "error", reason: "aact_check_failed" }
    }
  }))
}
