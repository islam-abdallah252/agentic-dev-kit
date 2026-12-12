# Generic tool contract

Use this contract for any coding assistant that is not Cursor, Codex, or ChatGPT.

## Load

1. Read `ai/README.md`.
2. Read `ai/core/lifecycle.md` before the first application edit on a development task.
3. Read `ai/project/profile.json`, `ai/core/issue-tracker.md`, `ai/rules/git-and-delivery.md`, and `ai/rules/minimal-implementation.md`. Treat a pasted story as a valid task source. Use the profile-driven branch procedure in `ai/core/lifecycle.md` for every story source.
4. Read the file-scoped rule that matches the files being changed.
5. Read only the role files enabled by the installed profile's `workflowCapabilities`. Complete-workflow installs use Task Investigator, Implementer, Code Reviewer, Test Engineer, and the conditional UI Reviewer.

Do not copy those files into a vendor prompt library. Point the tool at them. If the tool can only store one instruction file, store a pointer that names these paths and tell the operator to have the tool read them. When that pointer is root `AGENTS.md`, keep kit instructions in the managed region and put repository-specific text in the project region; see `ai/adapters/codex.md` and `ai/install/QUICKSTART.md`.

## Execute

- If the tool can start separate agents, delegate every applicable agent role in lifecycle order. Follow the active workflow’s evidence and handoff rules, including minimum inline context and artifact paths when `handoff-v1` is enabled.
- If it cannot, disclose **Single-agent fallback** and perform the same applicable responsibilities as labeled sequential steps in lifecycle order, preserving required evidence and handoffs.
- Record the execution mode in the final report.

## Evidence

- Do not invent ticket text, diffs, or test results. Do not assume a tracker the profile does not name.
- A check that did not run is `NOT RUN` or `BLOCKED`.
- Do not edit `ai/` during a feature task unless the user authorizes instruction maintenance.

## Git approval

Read and follow `ai/rules/git-and-delivery.md`. A generic tool may not provide a hard-lock that guarantees approval before staging or committing; enforce the canonical approval gate when Git operations are available, and do not duplicate it here.

## Drift

After a change to `ai/core/lifecycle.md` or `ai/agents/`, run `node ai/validate.mjs`. Fix adapters that no longer point at the canonical files. Do not add engineering requirements to the adapter.
