# Model routing

Applies only when `ai/project/profile.json` enables `model-routing-v1`.

## Purpose

Provide a versioned, machine-readable policy for parent-controlled model and reasoning-effort selection at spawn time.

`ai/core/model-routing.json` is the generic ADK policy. `ai/lib/model-routing.mjs` validates the policy, classifies complexity, applies escalation and deterministic fallback, and maps decisions into handoff provenance.

Routing decisions stay separate from agent responsibilities. Agent Markdown files and Codex TOML adapters do not hard-lock model selection for every role.

## Capability activation

`model-routing-v1` is opt-in. Merely possessing these files does not activate it. It requires `handoff-v1`, `verification-gates-v1`, and `agent-registry-v1`. Profiles without the capability keep host runtime model inheritance. Installation and update copy the files but do **not** auto-enable the capability.

Legacy consumers do not require GPT-6 or any candidate model availability.

## Policy versus runtime

Separate these layers:

| Layer | Meaning |
| --- | --- |
| ADK policy | Candidate defaults, escalation criteria, fallback sequences in `model-routing.json` |
| Codex-supported configuration | Host-documented spawn parameters and catalog APIs |
| Runtime-resolved model/effort | Values the host actually selected and exposes after spawn |
| Cursor-specific behavior | Not a substitute for Codex verification |

Candidate model IDs in the policy are **not** proof of availability. Do not assume a model exists because it appears in documentation or an old report.

`NOT VERIFIED — CODEX RUNTIME UNAVAILABLE` applies to all Codex spawn, catalog, and fallback runtime behavior until a Codex environment qualifies it.

## Parent spawn contract

When enabled, the parent should:

1. Load and validate `ai/core/model-routing.json`.
2. Optionally merge `ai/project/model-routing.overrides.json` without editing generic contracts.
3. Classify complexity from explicit signal ids; do not escalate solely because a task is long.
4. Decide whether escalation is required. Escalation creates a **new** agent invocation or parent-controlled stage attempt.
5. Inspect the runtime model catalog when the host supports it.
6. Call `selectModelAndEffort` to obtain requested and resolved model/effort.
7. Pass the resolved model and effort at spawn time when the host API supports those parameters.
8. Record requested model, resolved model, requested effort, resolved effort, fallback reason, escalation reason, and runtime/thread id in handoff provenance when available.
9. On routing `BLOCKED` (no valid model/fallback), stop progression for that spawn attempt; do not confuse this with agent execution `FAIL`.

An active agent must not claim it changed its own model unless the runtime explicitly supports that operation.

## Fallback

Fallback is deterministic and uses only the configured `fallbackSequence`.

- Verify availability before selecting a model when a catalog is provided.
- Distinguish unavailable model (`BLOCKED` routing) from failed agent execution (`FAIL`).
- Never silently substitute a model.
- Preserve the originally requested model separately from the selected fallback.
- If no valid fallback exists, return `BLOCKED`.

When no catalog is provided, selection is policy-only and must be labeled as not runtime-qualified.

## Project overrides

Optional consumer file: `ai/project/model-routing.overrides.json` (template: `ai/templates/model-routing.overrides.json`).

Override agent entries replace matching defaults. Complexity criteria may append or replace by id. Unknown agent ids are rejected. Generic ADK contracts remain untouched.

## Handoff provenance

When `handoff-integrity-v1` is also enabled, use `provenanceFromRoutingDecision` together with `createProvenanceRecord`. Unavailable values remain explicit. Never invent Token Usage. If token telemetry is unavailable, leave `usage` as `unavailable`.

## Relationship to dynamic escalation

`model-routing-v1` owns candidate models, complexity criteria, escalation model/effort pairs, and fallback sequences. When `dynamic-escalation-v1` is also enabled, `ai/lib/escalation-engine.mjs` consumes those routing decisions and adds bounded lifecycle controls (retry, rework, budgets, blocked outcomes). Phase 5 must not duplicate Phase 4 routing rules.

## Non-goals

- This capability does not spawn agents.
- It does not modify global Codex or Cursor configuration.
- It does not hardcode user-specific absolute paths.
- A TOML `model` declaration alone does not prove runtime selection.
