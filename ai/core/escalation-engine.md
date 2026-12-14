# Dynamic escalation and retry control

Applies only when `ai/project/profile.json` enables `dynamic-escalation-v1`.

## Purpose

Provide a dependency-free, deterministic escalation lifecycle and decision engine that builds on `model-routing-v1` without duplicating candidate models, complexity criteria, or fallback sequences.

`ai/core/escalation-engine.json` is the generic ADK policy. `ai/lib/escalation-engine.mjs` validates budgets and trigger maps, decides among escalation / retry / rework / blocked outcomes, and records additive provenance.

The engine does **not** spawn agents, execute commands, change an active agent's model, or bypass workflow gates.

## Distinct event kinds

These events must not be conflated:

| Event | Meaning |
| --- | --- |
| Model fallback | Requested model unavailable; routing selected a configured fallback or blocked |
| Escalation | Complexity or evidence requires stronger reasoning via a **new** parent-controlled invocation |
| Retry | An operation failed; retry the same route with new evidence |
| Rework | Implementation or verification found a defect; use existing invalidation rules |
| BLOCKED | Runtime or prerequisites prevent safe continuation |

## Capability activation

`dynamic-escalation-v1` is opt-in. Merely possessing these files does not activate it. It requires:

- `handoff-v1`
- `verification-gates-v1`
- `agent-registry-v1`
- `model-routing-v1`

`orchestration-engine-v1` and `handoff-integrity-v1` are recommended companions but are not hard requirements for the decision calculator. Profiles without `dynamic-escalation-v1` keep existing routing and lifecycle behavior. Installation and update copy the files but do **not** auto-enable the capability. Existing task states are never silently migrated.

## Decision vocabulary

| Decision | Meaning |
| --- | --- |
| `NO_ESCALATION` | Evidence is sufficient or the condition is explicitly non-escalating |
| `ESCALATE` | Start a new invocation with the escalated model/effort from model-routing |
| `RETRY_SAME_ROUTE` | Retry the same route with new evidence |
| `REWORK_REQUIRED` | Authorize rework through existing orchestration invalidation rules |
| `BLOCKED` | Stop safely with a precise reason code |

Every decision includes reason code, explanation, current/proposed model and effort when applicable, evidence references, attempt number, remaining budget, and whether a new invocation is required.

## Evidence-based triggers

Escalate for explicit evidence triggers such as repeated implementation failure, complex cross-module impact, security-sensitive changes, architectural review findings, contradictory evidence, non-trivial test diagnosis, incomplete evidence beyond the current role, and complex UI/RTL/accessibility/interaction defects.

Do **not** escalate for task length alone, cosmetic wording, missing user input, missing permissions, unavailable external services, known baseline failures without regression evidence, or a runtime failure that prevents the agent from starting. Those conditions map to retry, rework, `NO_ESCALATION`, or `BLOCKED` as defined in the policy.

Complexity classification continues to use `model-routing-v1` criteria through `shouldEscalate` / `selectModelAndEffort`. Phase 5 does not redefine those criteria.

## Budgets

Conservative defaults:

- maximum attempts per stage
- maximum model escalations per stage
- maximum total escalations per task
- maximum repeated identical-route retries

Validated project overrides may change these limits. Reaching a limit returns `BLOCKED` with a precise reason. There are no infinite escalation loops, no automatic downgrade after escalation, and no repeated identical route when evidence is unchanged unless explicitly authorized. ADK does not invent time or monetary budgets.

## Invocation lifecycle

Escalation and same-route retry require a **new** parent-controlled agent invocation. The decision preserves:

- original requested model
- previously resolved model
- newly requested model
- new reasoning effort
- escalation reason
- previous attempt reference
- new attempt identifier when the parent provides one

An active agent must never claim it changed its own model unless the host explicitly supports that behavior. The parent remains responsible for spawning the new invocation.

## Workflow integration

- Escalation does not bypass orchestration or verification gates.
- A stronger model does not convert `FAIL` into `PASS`.
- Retry must produce new evidence and a new stage attempt.
- Rework continues to use existing downstream invalidation rules.
- Code Reviewer and Test Engineer independence is preserved.

## Provenance

When recording provenance, attach an additive `escalationAudit` record. Distinguishing fallback versus escalation is mandatory. Unavailable runtime metadata remains explicit. Never invent model identity, token usage, cost, or execution timestamps.

`NOT VERIFIED — CODEX RUNTIME UNAVAILABLE` applies to all Codex spawn-time escalation and mid-invocation model-change behavior until a Codex environment qualifies it.

## Non-goals

- This capability does not spawn agents.
- It does not modify global Codex or Cursor configuration.
- It does not replace `model-routing-v1` selection or fallback.
- It does not silently migrate Markdown or JSON task state.
