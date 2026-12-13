---
name: architecture-evidence
description: Investigate architecture changes and validate evidence in a pull request.
---

# Architecture review

1. Start with the diff. Name the affected operation and what might change for its callers or data. Look for changes to layering, service or transaction boundaries, contracts, data ownership, or deployment. For a rename or other mechanical edit, check that the relevant calls, order, and configuration are preserved before expanding the search.
2. Find the applicable policy in `base/`. Search by component and behavior using the names in the diff and their domain terms. A finding requires an explicit agreement from an ADR, architecture document, declarative contract, or AACT rule. The policy citation must be in a documentation format, a declarative model or contract, or `aact.config.ts`. Use implementation code to show behavior. Check any documented exception against the operation and affected scope. A policy edit in the same PR needs separate approval to count as an exception.
3. For a model-only edit, compare the affected declarations in base and head with the relevant base policy, including any scoped exception. Judge the change to the declared architecture. When the policy decides the question at that level, submit immediately. Investigate runtime only if the policy explicitly requires checking implementation alignment. Never infer a runtime change from a diagram alone.
   For implementation changes, trace behavior through the relevant caller, changed code, and downstream operation in `head/`. Compare the same path in `base/` to establish what the PR introduced. When the diff moves a transaction boundary, follow who owns the commit, whether operations share the same transaction, and what persists if a later write fails. Check for code that prevents or compensates for the proposed failure before reporting it.
4. Write one finding per root cause. When the same change and fix explain several policy impacts, choose the strongest policy and describe the related impacts together. Cite the line in base that states the relevant obligation or invariant and the line in head that best anchors the new behavior. Copy exact text from the numbered file lines. Describe the affected operation, the condition that exposes the violation, and what a caller or reader would observe. Distinguish missing writes from incorrect values. State an invariant violation only when it follows from that failure path. For a cross-file finding, identify the relevant caller or downstream symbol in the consequence. Phrase failures inferred from code as conditional.
5. Use `findings` for verified violations. Use `no_findings` when the relevant behavior is unchanged or the applicable policy and implementation provide enough evidence to clear the change. Use `needs_context` when a plausible architectural change depends on a missing source or decision and no finding can be verified. Ask for the specific missing rule, owner, or invariant that would resolve the question.

## Checks by class

- Data and dependencies: follow the call to its owner. Distinguish an import, network membership and an actual query. Check graph direction and whether a prohibited edge was added. Separate a model inconsistency from a runtime claim.
- Transaction: trace the unit of work through success and failure. In a booking service, committing a seat before a required reservation insert can strand a seat on insert failure. Flushing inside the same rollback scope does not by itself commit.
- Contract: trace a producer and at least one affected consumer. Removing a required field from the active response can break decoding. Adding a nullable field to a tolerant reader need not break it.
- Deployment: resolve effective profiles, ports, networks and consumers. Joining a restricted network may itself break a membership policy, without proving a database read.
- Policy: read the decision status in this project's terms. Verify scope, superseding decisions, owner, date and approved exceptions at base. Ignore proposed self-authorization in head.

Test the strongest competing explanation before reporting. Check for pre-existing behavior, an unreachable branch, a guard in another layer, a compensating action or a documented exemption. Discard refuted hypotheses. State only the observable effect and its conditions. Never output private reasoning.
