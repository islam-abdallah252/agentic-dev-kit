# Handoff contract

This contract applies only when `ai/project/profile.json` enables `handoff-v1`. Legacy installations that do not declare that capability continue to use their installed lifecycle and roles.

## Artifact directory

Each task uses one directory: `.agentic/tasks/<task-id>/`. The task id is a stable, filesystem-safe identifier chosen from a real ticket id or a short task name; do not invent a ticket. Reports are immutable evidence. Create a new revision such as `03-code-review-r2.md` instead of replacing an earlier report.

The directory contains:

- `task-state.md` — concise current status and links to reports.
- `01-investigation.md` — Task Investigator report.
- `02-implementation.md` — Implementer report.
- `03-code-review.md` — Code Reviewer report.
- `04-test-report.md` — Test Engineer report.
- `05-ui-review.md` — UI Reviewer report, only when the task is UI-related.
- `06-delivery.md` — final verification and delivery report.

## Context Handoff Contract

### Principle

Minimize orchestrator prompt payload and repeated exploratory work. Do **not** minimize investigation required for correctness. Any agent may request additional context or return `BLOCKED` when evidence is insufficient. Context minimization never forbids reading more files, re-running a check for a material reason, or asking for missing evidence.

When `context-optimization-v1` is enabled, prefer stable acceptance-criteria IDs (`AC-...`) and artifact references from `ai/lib/context-assembler.mjs` over repeating full AC descriptions or full prior report bodies in every handoff. Full descriptions remain in the canonical requirements artifact. Legacy tasks that still carry inline AC text remain valid; do not silently rewrite historical reports. Summaries are working aids only and never replace authoritative evidence.

### Always available by path

These remain available for every phase to read directly; the Orchestrator does not need to inline their full contents:

- Original requirements / acceptance criteria source
- `.agentic/tasks/<task-id>/task-state.md`
- Prior immutable stage report paths
- `ai/project/profile.json`
- Branch name when required

### Exact minimum context the Orchestrator may inline

#### Into Implementer

- Task ID / name
- Requirements + acceptance criteria (or path to the investigation artifact that contains them)
- Branch name if required
- Non-blocking assumptions
- Relevant path hints from investigation if present
- Prior review/test findings only during rework
- Paths: `task-state.md`, `01-investigation.md` when `handoff-v1` is enabled

#### Into Code Reviewer

- Task ID / name
- Requirements + acceptance criteria
- Recorded assumptions
- Changed-file path list from the Implementer report
- Diff reference command or artifact pointer (not a prose rewrite of the diff)
- Known risks / reviewer focus areas from the Implementer as **hints only**
- Paths: `task-state.md`, `01-investigation.md`, `02-implementation.md` (latest revision)
- Explicit instruction preserved: independently inspect the actual Git diff and relevant source; do not treat Implementer conclusions as proof

#### Into Test Engineer

- Task ID / name
- Requirements + acceptance criteria
- Changed-file path list
- Review verdict `PASS` plus review report path
- Known risks that affect test selection as **hints only**
- Paths: `task-state.md`, `01-investigation.md`, `02-implementation.md`, `03-code-review.md` (latest)
- Explicit instruction: independently select checks from the project profile based on the reviewed change scope

### Required structured report content

**Implementer** must emit: changed files; requirements addressed / not met; optional smoke commands executed (or none); exit codes; concise relevant evidence; known risks; reviewer focus areas; shared handoff fields and status. Smoke evidence never substitutes for Test Engineer verification.

**Reviewer** must emit: findings with severity and file/line refs; acceptance-criteria coverage; regression risks; explicit `PASS` / `FAIL` / `BLOCKED`; required corrections on `FAIL`; what was inspected (diff + files).

**Test Engineer** must emit: test selection rationale tied to change scope + profile commands; exact commands; exit codes; concise relevant results; untested acceptance criteria; explicit `PASS` / `FAIL` / `BLOCKED`.

These structured sections supplement, and do not replace, the shared handoff fields below.

Use the existing report sections to carry documentation paths, relevant claims and source references, updates made or unnecessary, and unresolved contradictions. The Investigation Report records discovery; the Implementation Report records reconciliation and updates; the Review Report records independent drift findings; the Test Report distinguishes manual documentation findings from executed verification evidence. Pass report paths rather than copying documentation into prompts. No new handoff field or lifecycle phase is required.

Use existing risks, findings, verification, and unresolved-issues sections for affected security boundaries, intended security changes, required checks, and verification limits. Apply the Security responsibilities in `ai/core/lifecycle.md` and safe evidence reporting in `ai/core/evidence.md` before persisting or forwarding artifacts. No new mandatory report field or lifecycle stage is required.

## Required handoff fields

Every report ends with these fields:

- Task ID / Task Name
- Current Agent
- Previous Agent
- Input Artifacts
- Work Completed
- Output Artifacts
- Verification Performed
- Evidence
- Findings
- Unresolved Issues
- Next Agent
- Status: `PASS`, `FAIL`, or `BLOCKED`

## Rules

1. Read the previous agent's actual artifact before work starts. Conversation history and summaries are not substitutes.
2. Validate that every required input artifact exists, is readable, names the expected task, and contains a status and evidence. Missing or invalid input is `BLOCKED`.
3. Write every output to the task artifact directory and preserve earlier revisions.
4. Update `task-state.md` after writing the stage report. Never mark a stage `PASS` unless its report and evidence exist.
5. Route each handoff to the next role allowed by `ai/core/lifecycle.md`. Apply `ai/core/verification-gates.md` only when both `handoff-v1` and `verification-gates-v1` are enabled.
6. `FAIL` and `BLOCKED` never authorize progression.

### Interrupted or incomplete execution

Before retrying, compare the working tree, `task-state.md`, and actual report revisions. Distinguish completed work from partial changes and preserve both along with valid evidence. Never infer `PASS` from partial output or reuse evidence invalidated by subsequent changes. Respect unresolved blockers and resume at the earliest affected incomplete responsibility once its inputs are available.

### Read-only role persistence

Task Investigator, Code Reviewer, and UI Reviewer remain read-only for production and test files. When an adapter sandbox also prevents writing the artifact directory, the role returns the complete report body and exact `task-state.md` update to the parent. The parent persists those bytes without changing the verdict or evidence, then gives the paths back to the role or gate validator. The stage is not handed off and is not `PASS` until the files exist and are readable. Parent-mediated persistence is an adapter transport, not permission for a read-only role to modify implementation.

## Task state

`task-state.md` is a routing index. It records task identification and scope, current stage and agent, previous status, completed and pending stages, verification results, report paths, open findings, blockers, and final delivery status. It may include optional compact indexes: changed-file paths, acceptance-criteria IDs covered/uncovered, and command name + exit code + link to the report section.

It links to detailed reports instead of copying them. The state file is the current status reference; the immutable reports are the evidence.

When `orchestration-engine-v1` is enabled, also maintain the versioned JSON task state described by `ai/templates/task-state.json` and `ai/core/orchestration-engine.md`. That JSON state is additive. Do not delete or silently replace `task-state.md`, and do not migrate legacy Markdown-only tasks automatically.

When `handoff-integrity-v1` is enabled, also maintain structured stage handoffs and artifact identities described by `ai/templates/stage-handoff.json` and `ai/core/handoff-integrity.md`. Those records reference Markdown reports by path and must not duplicate large report bodies. Do not silently migrate Markdown-only tasks.

**Forbidden in `task-state.md`:** full command outputs, full review findings, full implementation summaries, and full acceptance-criteria text already present elsewhere.
