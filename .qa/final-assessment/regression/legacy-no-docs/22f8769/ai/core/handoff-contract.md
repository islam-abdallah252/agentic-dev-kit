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
5. A handoff may name only the next stage allowed by `ai/core/verification-gates.md`.
6. `FAIL` and `BLOCKED` never authorize progression.

### Read-only role persistence

Task Investigator, Code Reviewer, and UI Reviewer remain read-only for production and test files. When an adapter sandbox also prevents writing the artifact directory, the role returns the complete report body and exact `task-state.md` update to the parent. The parent persists those bytes without changing the verdict or evidence, then gives the paths back to the role or gate validator. The stage is not handed off and is not `PASS` until the files exist and are readable. Parent-mediated persistence is an adapter transport, not permission for a read-only role to modify implementation.

## Task state

`task-state.md` records task identification and scope, acceptance criteria, current stage and agent, previous status, completed and pending stages, verification results, report paths, open findings, blockers, and final delivery status. It links to detailed reports instead of copying them. The state file is the current status reference; the immutable reports are the evidence.
