# Codex adapter

Codex reads the root `AGENTS.md` before work. It does not automatically read `ai/`. `AGENTS.md` is a pointer that tells Codex to read `ai/README.md`, `ai/core/lifecycle.md`, and `ai/project/profile.json` before the first application edit.

The managed region between `<!-- ADK-MANAGED:BEGIN -->` and `<!-- ADK-MANAGED:END -->` is that kit pointer. The project region between `<!-- ADK-PROJECT:BEGIN -->` and `<!-- ADK-PROJECT:END -->` holds repository-specific instructions. Updates preserve the project region verbatim and refresh the managed region only when it is still an owned kit copy. Put project instructions in the project region. Do not edit the managed region or paste `ai/rules/` into either region.

Codex concatenates `AGENTS.md` files from the repo root down to the working directory and stops at `project_doc_max_bytes` (32 KiB by default). Keep `AGENTS.md` short so the pointer is not truncated. Do not paste `ai/rules/` into `AGENTS.md`.

Nested `AGENTS.override.md` replaces `AGENTS.md` for that directory. Do not add an empty override; Codex still treats the file as present and then drops empty content, which can hide the root instructions for that directory.

## Custom agents

Project agents are `.codex/agents/*.toml`. Codex requires `name`, `description`, and `developer_instructions`. The instructions point at `ai/agents/` and do not restate the engineering standards.

| Agent           | File                               | Extra setting                                 |
| --------------- | ---------------------------------- | --------------------------------------------- |
| `implementer`   | `.codex/agents/implementer.toml`   | Can edit, because no read-only sandbox is set |
| `code-reviewer` | `.codex/agents/code-reviewer.toml` | `sandbox_mode = "read-only"`                  |
| `test-engineer` | `.codex/agents/test-engineer.toml` | Can edit test files                           |
| `task-investigator` | `.codex/agents/task-investigator.toml` | Read-only; planning only                  |
| `ui-reviewer` | `.codex/agents/ui-reviewer.toml` | Read-only; conditional UI verification          |

Spawn only roles enabled by the installed profile capabilities and only in the order in `ai/core/lifecycle.md`, including the parent execution sequence. The parent Codex session remains the Orchestrator; do not invent a dedicated Orchestrator agent. Pass actual artifact paths; do not substitute a chat summary. When `handoff-v1` is enabled, pass the Context Handoff Contract minimum fields for the target phase from `ai/core/handoff-contract.md`, plus the required artifact paths; do not paste full prior reports. When `handoff-v1` is not enabled, put the user story, acceptance criteria, ticket ID when one exists, branch name, retrieved ticket text when retrieval ran, constraints, paths, and the prior verdict in the prompt. Keep Implementer, Code Reviewer, Test Engineer, and conditional UI Reviewer sequential for the same task. `agents.enabled` defaults to true. If the user or the Codex config disables subagents, or the spawn fails, run **Single-agent fallback** and say so.

## Orchestration engine integration

When the profile enables `orchestration-engine-v1`, the parent should use `ai/lib/orchestration-engine.mjs` as a decision calculator. This is an integration contract, not proof of automatic runtime enforcement, and ADK itself does not spawn subagents.

1. Load and validate the JSON task state (`ai/templates/task-state.json` schema) alongside existing Markdown handoff artifacts.
2. Ask the engine for the next permitted stage.
3. Spawn only the permitted role.
4. Persist the returned report and evidence under `.agentic/tasks/<task-id>/`.
5. Validate the stage result against the handoff and gate contracts.
6. Update the task state with the engine-accepted transition.
7. Ask the engine for the next decision.
8. Stop on `BLOCKED` or rejected transitions.
9. Perform Final Verification only when the engine reports it is eligible.

Keep Implementer, Code Reviewer, and Test Engineer sequential and independent. Do not claim the engine controlled host spawning or model provenance.

## Handoff integrity integration

When the profile enables `handoff-integrity-v1`, the parent should use `ai/lib/handoff-integrity.mjs` together with the existing handoff and orchestration contracts:

1. Persist Markdown reports exactly as `handoff-v1` requires.
2. Create structured stage handoffs that reference those reports by path and record artifact SHA-256 digests from actual bytes.
3. Record runtime provenance only when the host exposes it; otherwise store explicit `unavailable` values. Never infer model identity from TOML or invent usage.
4. Use context manifests as descriptive stage intent, not as proof of runtime packing.
5. Run independent final verification before treating the task as complete. An agent `PASS` is never sufficient by itself.

This remains an integration contract, not proof of automatic host enforcement.

## Model routing integration

When the profile enables `model-routing-v1`, the parent should use `ai/core/model-routing.json` and `ai/lib/model-routing.mjs` as a spawn-time decision contract. Follow the same semantic parent sequence as Cursor (`selectModelAndEffort` before spawn, record requested versus resolved values, treat unsupported models as routing `BLOCKED`), but use Codex spawn APIs only. Do not infer Cursor Task `model` or effort parameters from this section.

1. Read and validate the routing policy (and optional consumer overrides at `ai/project/model-routing.overrides.json`, templated by `ai/templates/model-routing.overrides.json`).
2. Classify complexity from explicit signals; do not escalate solely because a task is long.
3. Call `selectModelAndEffort` for the next spawn, including parent overrides when supplied.
4. Inspect the runtime-supported model catalog when the host exposes one. Do not assume a model exists because it appears in the ADK policy.
5. Apply escalation only by starting a new agent invocation or parent-controlled stage attempt.
6. On unavailable primary models, follow the configured fallback sequence deterministically and record `fallbackReason`.
7. If no valid fallback exists, treat the spawn attempt as routing `BLOCKED` (distinct from agent execution `FAIL`). Never silently pretend routing succeeded.
8. Record requested versus resolved model and effort in handoff provenance when `handoff-integrity-v1` is enabled. Leave unavailable values explicit. Never invent Token Usage, cost, or latency. Never claim the host used the selected model unless runtime evidence confirms it.
9. Pass the resolved model and effort through the Codex spawn API when that API supports them. Omit unsupported parameters rather than inventing host APIs.

`NOT VERIFIED — CODEX RUNTIME UNAVAILABLE`: this repository has not verified live Codex catalog inspection, spawn-time model selection, mid-invocation model changes, or fallback under a real Codex runtime. A TOML declaration alone does not prove the runtime selected that model. Do not change global Codex configuration from ADK. Do not hardcode user-specific absolute paths.

When `model-routing-v1` is disabled, preserve existing host model inheritance and do not call `selectModelAndEffort` or require candidate GPT-6 availability.

## Dynamic escalation integration

When the profile enables `dynamic-escalation-v1`, the parent should use `ai/core/escalation-engine.json` and `ai/lib/escalation-engine.mjs` together with `model-routing-v1`:

1. Obtain the current routing decision from `selectModelAndEffort`.
2. Call `decideEscalation` with stage result, failure category, evidence triggers, complexity signals, attempt history, and remaining budget.
3. Distinguish model fallback, complexity/evidence escalation, retry, rework, and `BLOCKED`.
4. On `ESCALATE` or `RETRY_SAME_ROUTE`, start a **new** parent-controlled invocation; do not claim an active agent changed its own model.
5. On `REWORK_REQUIRED`, use existing orchestration `authorize-rework` and invalidation rules.
6. On `BLOCKED`, stop with the precise reason code.
7. Record additive `escalationAudit` provenance when `handoff-integrity-v1` is enabled. Leave unavailable runtime metadata explicit.

`NOT VERIFIED — CODEX RUNTIME UNAVAILABLE`: live Codex spawn-time escalation, mid-invocation model changes, and host retry execution have not been qualified in this repository. Policy tests with mocked catalogs are not runtime qualification. Do not change global Codex configuration from ADK.

When `dynamic-escalation-v1` is disabled, preserve existing `model-routing-v1` or host inheritance behavior.

## Context optimization integration

When the profile enables `context-optimization-v1`, the parent should use `ai/core/context-policy.json` and `ai/lib/context-assembler.mjs` together with existing context manifests and handoff integrity:

1. Load the context manifest and context policy (and Agent Registry contracts).
2. Request a stage-specific context package via `assembleContextPackage`.
3. Validate required artifacts and acceptance-criteria IDs; treat missing required context as `BLOCKED`.
4. Assemble the host prompt from references and only necessary content. Prefer paths and AC IDs over duplicating full report bodies or full AC text.
5. Preserve access to authoritative evidence. Never replace a required artifact with an unverified summary.
6. Record actual context/usage metrics only when the runtime exposes them. Distinguish estimated size, the ADK context package, the host prompt, and runtime-reported token usage.
7. On mandatory context overflow, stop with `BLOCKED` and require explicit parent intervention. Do not silently truncate required evidence.

Distinguish clearly:

- **Context package** generated by ADK
- **Prompt** actually sent by the host
- **Runtime-reported token usage** when available

ADK does not claim to control the actual prompt unless this adapter integration enforces packing. Cursor and Codex do not share identical context APIs; do not infer Codex context behavior from Cursor.

`NOT VERIFIED — CODEX RUNTIME UNAVAILABLE`: live Codex prompt packing, real token savings, and cross-host context API parity have not been qualified in this repository. Fixture token measurements in tests are not real runtime telemetry. Do not change global Codex configuration from ADK.

When `context-optimization-v1` is disabled, preserve existing handoff and task-state behavior.

`sandbox_mode` is the documented per-agent setting. The parent approval mode can still override it. The reviewer role also forbids edits, which remains in force when the sandbox does not.

Codex does not provide Cursor's Task tool or `/implementer` slash names. Use the custom agent `name` when asking Codex to delegate.

## Git approval

Read and follow `ai/rules/git-and-delivery.md`. Codex has no platform hard-lock that guarantees approval before staging or committing, so the agent must enforce the canonical approval gate and must not duplicate it here.

## Jira

Use a tracker connector only when the project profile sets `tickets.provider` to `jira` and the user supplied a URL or issue key. A pasted story is a valid task source without Jira. This adapter does not list Cursor's Atlassian tool calls. Those calls are in `ai/adapters/cursor.md` and have not been verified for Codex.

If this Codex session has an Atlassian connector configured, use that connector to read the ticket summary, description, acceptance criteria, and comments. Cloud Codex uses the MCP servers from its own environment, not the servers from a local Cursor session. If this session has no Jira connector, stop and ask for the ticket text. Do not invent a tool name or the ticket.

## What Codex will not do by itself

- It will not load `.cursor/rules/` as Cursor rules.
- It will not open every file under `ai/` unless `AGENTS.md` or the user asks it to.
- It will not guarantee a separate agent for review and testing when subagents are disabled.
