# Cursor adapter

Cursor loads `.cursor/rules/*.mdc` and `.cursor/agents/*.md`. Those files are compatibility layers. The standards live in `ai/`.

Root `AGENTS.md` is not Cursor's primary entry; Codex and other tools may still read it. When present, its managed/project ownership follows `ai/install/QUICKSTART.md` and `ai/adapters/codex.md`. Do not paste `ai/rules/` into `AGENTS.md`.

## Rules

Each `.mdc` file keeps Cursor metadata (`description`, `alwaysApply`, `globs`) and points at one canonical file. Cursor injects the adapter, not the canonical file. Before applying a rule, read the canonical path named in that adapter.

| Adapter                                              | Canonical file                          | Scope           |
| ---------------------------------------------------- | --------------------------------------- | --------------- |
| `.cursor/rules/project-context.mdc`                  | `ai/rules/project-context.md`           | Every task      |
| `.cursor/rules/angular-typescript.mdc`               | `ai/profiles/angular-typescript.md`     | `src/**/*.ts`   |
| `.cursor/rules/ui-html.mdc`                          | `ai/profiles/angular-html.md`           | `src/**/*.html` |
| `.cursor/rules/ui-scss.mdc`                          | `ai/profiles/angular-scss.md`           | `src/**/*.scss` |
| `.cursor/rules/testing-and-quality.mdc`              | `ai/rules/testing-and-quality.md`       | `**/*.spec.ts`  |
| `.cursor/rules/jira-and-branch-workflow.mdc`         | `ai/core/issue-tracker.md`              | Every task      |
| `.cursor/rules/git-and-delivery.mdc`                 | `ai/rules/git-and-delivery.md`          | Every task      |
| `.cursor/rules/minimal-implementation.mdc`           | `ai/rules/minimal-implementation.md`    | Every task      |
| `.cursor/rules/multi-agent-development-workflow.mdc` | `ai/core/lifecycle.md`                  | Every task      |

File-scoped rules apply when a matching file is in context. They are not a second copy of the standard.

The shared definitions are `ai/templates/cursor/`. `ai/install/bootstrap.mjs` writes those definitions into `.cursor/rules/` and `.cursor/agents/`. It does not read a source `.cursor/` directory. Machine-local files that are not in the template set stay only on the machine where they were created.

## Jira tools in Cursor

Use this section only when the project profile sets `tickets.provider` to `jira` and the user supplied a Jira URL or issue key. Do not call these tools for a pasted story that has no ticket, or for a profile whose provider is `none`, `unknown`, or a different tracker. A pasted story is a valid task source without Jira.

When the Atlassian connector is available:

1. Call `getAccessibleAtlassianResources` once for the cloud ID.
2. Call `getJiraIssue` for the summary, description, and acceptance criteria.
3. `getJiraIssue` does not return comment bodies. Load them with the issue-comments read operation from `discover`, or open the ticket in the browser.

If those tools fail, stop and ask. Do not invent the ticket.

## Delegation

Follow `ai/core/lifecycle.md`, including the parent execution sequence. Read `ai/project/profile.json` before the first application edit. The parent Cursor session remains the Orchestrator; do not invent a dedicated Orchestrator agent.

Launch each enabled phase with the Task tool. Set `subagent_type` to `task-investigator`, `implementer`, `code-reviewer`, `test-engineer`, or conditional `ui-reviewer`. Pass actual artifact paths from `ai/core/handoff-contract.md`; do not substitute a chat summary. Do not load new roles when the installed profile lacks the corresponding workflow capability. Leave `run_in_background` false. Keep Implementer, Code Reviewer, Test Engineer, and conditional UI Reviewer sequential for the same task; do not parallelize dependent writer or reviewer stages.

The subagent does not see the parent conversation. When `handoff-v1` is enabled, pass the Context Handoff Contract minimum fields for the target phase from `ai/core/handoff-contract.md`, plus the required artifact paths; do not paste full prior reports. When `handoff-v1` is not enabled, put the user story, acceptance criteria, ticket ID when one exists, branch name, retrieved ticket text when retrieval ran, constraints, paths, and the prior verdict in the prompt.

Manual invocation also works: `/task-investigator`, `/implementer`, `/code-reviewer`, `/test-engineer`, `/ui-reviewer`.

`code-reviewer` is `readonly: true`, which blocks that subagent from editing. It does not stop the parent or another subagent from editing. Cursor does not hard-lock the sequence. If a separate subagent was not launched, label the report **Single-agent fallback**.

## Model routing integration

When the profile enables `model-routing-v1`, the parent must use `ai/core/model-routing.json` and `ai/lib/model-routing.mjs` as a spawn-time decision contract before each Task invocation:

1. Read and validate the routing policy (and optional consumer overrides at `ai/project/model-routing.overrides.json`, templated by `ai/templates/model-routing.overrides.json`).
2. Classify complexity from explicit signals; do not escalate solely because a task is long.
3. Call `selectModelAndEffort` for the next agent invocation, including parent overrides when supplied.
4. Use the returned routing decision when constructing the Cursor Task invocation.
5. Pass the selected model through the Task `model` parameter only when the actual Cursor Task API supports that parameter and accepts the model identifier. Do not invent Task parameters that the host API does not expose. Do not assume Codex spawn parameters apply to Cursor.
6. If reasoning effort is selected by policy but the Cursor Task API does not expose an effort parameter, record the requested effort in provenance and omit the unsupported parameter; do not invent an effort API.
7. On unavailable or unsupported primary models, follow the configured fallback sequence deterministically and record `fallbackReason`.
8. If no valid fallback exists, or the host cannot accept any selected model, treat the spawn attempt as routing `BLOCKED` (distinct from agent execution `FAIL`). Never silently pretend routing succeeded.
9. Record requested and resolved policy model and effort values in task provenance when `handoff-integrity-v1` is enabled. Leave unavailable host values explicit.
10. Never claim that Cursor actually used the selected model unless runtime evidence from the host confirms it. Never invent Token Usage, cost, or latency.

When `model-routing-v1` is disabled, preserve current Cursor behavior exactly: omit the Task `model` parameter so the agent uses `inherit`, do not call `selectModelAndEffort`, and do not require candidate model availability. A user-requested model remains allowed as an explicit parent override outside ADK routing.

## Context optimization integration

When the profile enables `context-optimization-v1`, the parent must use `ai/core/context-policy.json` and `ai/lib/context-assembler.mjs` before each next-stage Task prompt:

1. Call `assembleContextPackage` for the next stage.
2. Include mandatory handoff fields from `ai/core/handoff-contract.md`.
3. Prefer artifact references and AC IDs over pasting complete previous reports.
4. Pass the assembled package as the basis for the next Task prompt while preserving required acceptance criteria, constraints, risks, and verification instructions.
5. Respect budget decisions, including `BLOCKED` outcomes for mandatory context overflow. Do not silently truncate required evidence.
6. Distinguish the ADK context package from the prompt Cursor actually sends and from any runtime token metrics Cursor exposes. Do not invent token counts or claim savings without real host measurements. Do not infer Codex context behavior from Cursor.

When `context-optimization-v1` is disabled, preserve the current handoff contract and legacy behavior. Do not silently activate context optimization.

## Git approval

Read and follow `ai/rules/git-and-delivery.md`. Cursor has no platform hard-lock that guarantees approval before staging or committing, so the agent must enforce the canonical approval gate and must not duplicate it here.

## What stays Cursor-specific

YAML frontmatter, `alwaysApply`, `globs`, the Task tool, and `/name` invocation. None of those belong in `ai/rules/` or `ai/agents/`.
