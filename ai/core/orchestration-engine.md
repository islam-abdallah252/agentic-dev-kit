# Orchestration engine

Applies only when `ai/project/profile.json` enables `orchestration-engine-v1`.

## Responsibilities

`ai/lib/orchestration-engine.mjs` calculates deterministic workflow decisions from:

- a validated `agent-registry-v1` registry
- a versioned JSON task state
- validated stage results and transitions
- task applicability
- optional artifact revision information

It returns the current state, next permitted stage, required predecessors, missing prerequisites, blocked reasons, invalid or stale results, final-verification eligibility, and task completion.

It does **not** spawn agents, execute shell commands, or enforce host runtime isolation. The parent Codex (or other host) remains responsible for spawning permitted roles and persisting artifacts.

## State schema

Machine-readable template: `ai/templates/task-state.json`.

Include schema version, task id, workflow capabilities, current stage, stage execution records, agent identity, input/output artifact references and revisions, applicability, rework history, optional timestamps, and final task status.

Preserve existing `handoff-v1` Markdown artifacts, including `task-state.md`. The JSON state is additive. Do not silently migrate legacy Markdown-only tasks.

Timestamps and Markdown summaries never prove execution by themselves.

## Stage execution status

`pending`, `running`, `PASS`, `FAIL`, `BLOCKED`, `NOT APPLICABLE`, `invalidated`

Do not confuse these with check statuses (`PASSED`, `FAILED`, …) or final task status (`READY FOR QA`, `BLOCKED`, `NOT READY`).

Only `ui-reviewer` may be `NOT APPLICABLE`, and only under the existing UI applicability contract.

## Transition table

| From | To | Rule |
| --- | --- | --- |
| `pending` / `invalidated` | `running` | `start` for the first incomplete permitted stage; predecessors must be satisfied |
| `running` | `PASS` | `complete` with output artifact references |
| `running` | `FAIL` | `complete`; progression stops; rework may be authorized |
| `running` | `BLOCKED` | `complete`; workflow stops until unblocked |
| UI conditional | `NOT APPLICABLE` | after Test Engineer `PASS` when investigation recorded no UI impact |
| completed stage | rework | explicit `authorize-rework`; creates a new revision and preserves history |
| all required gates passed | Final Verification eligible | parent may start `parent-final-verification` |
| Final Verification `PASS` | task complete | parent sets final task status (`READY FOR QA` when delivery criteria hold) |

Illegal transitions are rejected. Mandatory stages are never silently skipped. Implementer, Code Reviewer, and Test Engineer remain independent sequential writers—no parallel writer execution.

## Resume

Given trusted state, resume at the first incomplete permitted stage. Preserve valid completed evidence. Reject missing, corrupted, or stale required artifacts. Never infer success from a missing report. Never treat `FAIL` or `BLOCKED` as passed. Untrusted state returns blocked reasons.

## Rework and invalidation

Authorized rework records history, clears the active stage evidence pointers, and invalidates only affected downstream stages. Unaffected valid results remain. Historical reports are preserved. Stale `PASS` results are not reused silently.

## Capability activation

`orchestration-engine-v1` is opt-in. Merely possessing the engine files does not activate it. It requires `handoff-v1`, `verification-gates-v1`, and `agent-registry-v1`. Profiles without the capability remain valid and keep existing behavior.

## Parent integration

See `ai/adapters/codex.md` for the parent integration loop. That contract documents how the parent should ask the engine for decisions; it is not proof of automatic runtime enforcement.
