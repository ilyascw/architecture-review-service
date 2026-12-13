import { createHash } from "node:crypto"
import { z } from "zod"

export const projectPath = ".agents/skills/architecture/SKILL.md"
export const corporatePath = "@corporate/SKILL.md"
export const classes = z.enum(["data", "transaction", "dependency", "contract", "deployment", "policy", "mechanical"])
export const selection = z.object({
  classes: z.array(classes).min(1).max(7),
  rules: z.array(z.string().regex(/^[A-Z][A-Z0-9-]{1,63}$/)).max(80),
})
export type Selection = z.infer<typeof selection>
export class PolicyError extends Error {}

function parse(text: string, corporate: boolean) {
  if (text.length > 16000) throw new PolicyError()
  const rules = text.split(/\r?\n/).flatMap((line, index) => {
    if (!line.startsWith("- ")) return []
    const match = /^- ([A-Z][A-Z0-9-]{1,63}) \[([a-z]+)\] (.{1,500})$/.exec(line)
    if (!match || match[1].startsWith("CORP-") !== corporate || !classes.safeParse(match[2]).success)
      throw new PolicyError()
    return [{ id: match[1], category: match[2], line: index + 1, text: match[3] }]
  })
  if (!rules.length || rules.length > 40 || new Set(rules.map(r => r.id)).size !== rules.length)
    throw new PolicyError()
  return { version: createHash("sha256").update(text).digest("hex"), rules }
}

export function policies(corporate: string, project: string | null) {
  return { corporate: parse(corporate, true), project: project === null ? null : parse(project, false) }
}
export type Policies = ReturnType<typeof policies>

// Project rules are additive. A repository cannot replace or deselect a corporate rule.
export function selectRules(policy: Policies, selected: Selection["classes"]): Selection {
  if (new Set(selected).size !== selected.length) throw new PolicyError("duplicate_class")
  if (selected.includes("mechanical") && selected.length !== 1) throw new PolicyError("mixed_mechanical")
  const rules = [...policy.corporate.rules, ...policy.project?.rules ?? []]
    .filter(r => selected.some(c => c === r.category)).map(r => r.id)
  return { classes: selected, rules }
}

export function validateSelection(policy: Policies, input: Selection) {
  const required = selectRules(policy, input.classes).rules
  if (required.length !== input.rules.length ||
      required.some(id => !input.rules.includes(id))) throw new PolicyError()
}
