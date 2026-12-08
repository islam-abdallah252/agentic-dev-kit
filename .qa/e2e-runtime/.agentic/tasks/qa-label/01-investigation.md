# Investigation Report

## Scope and acceptance criteria

Task qa-label changes `normalizeLabel(value)` only for the empty string.

1. `normalizeLabel('')` returns `'Untitled'`.
2. Every nonempty string is preserved exactly, including whitespace.
3. Tests cover empty, ordinary nonempty, and whitespace strings.
4. No UI changes, coercion, validation expansion, commits, pushes, or MR.

## Findings and evidence

- `TASK.md:3` supplies the behavior and constraints.
- `label.mjs:1-3` currently returns its input unchanged, so the empty-string requirement is not implemented.
- `label.test.mjs:1-4` uses Node's built-in test runner and strict assertions; it currently covers only `'Hello'`.
- `package.json:1` sets ESM and the test script `node --test`; no dependency is needed.
- `ai/project/profile.json` enables `handoff-v1` and `verification-gates-v1`, lists `commands.test` as `node --test`, disables branching with `branch.base: none`, and declares no active technology profiles.
- `ai/project/profile.md` agrees with the machine-readable profile.
- The task has no frontend or UI effect. UI Reviewer is NOT APPLICABLE.

## Minimal implementation plan

1. In `label.mjs`, return `'Untitled'` only when `value === ''`; return `value` otherwise.
2. In `label.test.mjs`, retain the ordinary-string case and add empty-string and whitespace-preservation cases.
3. Execute the profile command `node --test` from the fixture root.
4. Write the Implementation Report and task-state update, then hand the actual artifacts to Code Reviewer.

Affected files: `label.mjs` and `label.test.mjs`. Reuse the existing function, ESM module, Node test runner, and strict assertions.

Regression risk: using truthiness, trimming, or coercion could accidentally alter whitespace or broaden behavior. A strict empty-string condition avoids that expansion.

No requirement or dependency blocker was found. No tests were executed in this investigation-only phase.

## Runtime invocation limitation

The runtime rejected custom `agent_type: task-investigator` as unknown. This report was produced by an explicitly launched default agent reading the installed canonical Task Investigator role. It demonstrates role execution through a fallback transport, not successful custom-agent discovery or automatic next-agent invocation.

## Handoff

- Task ID / Task Name: qa-label
- Current Agent: Task Investigator via explicit default-agent fallback
- Previous Agent: QA parent
- Input Artifacts: TASK.md; ai/project/profile.json; ai/project/profile.md; ai/agents/task-investigator.md; ai/core/lifecycle.md; ai/core/handoff-contract.md; ai/core/verification-gates.md; label.mjs; label.test.mjs; package.json
- Work Completed: Inspected original requirements, installed workflow and profile, existing function and tests; identified minimal plan and regression risks.
- Output Artifacts: .agentic/tasks/qa-label/01-investigation.md; .agentic/tasks/qa-label/task-state.md through parent-mediated persistence
- Verification Performed: Read actual task, profile, installed role, lifecycle, handoff and gate contracts, implementation, test, and package files; confirmed no UI effect.
- Evidence: label.mjs:1-3 returns the input unchanged; label.test.mjs:4 covers Hello only; TASK.md:3 requires empty-string fallback and whitespace preservation; profile commands.test is node --test.
- Findings: Empty-string behavior and two required test scenarios remain to be implemented; no category A blocker.
- Unresolved Issues: Parent must persist and verify these exact artifact bodies before opening the implementation gate.
- Next Agent: Implementer after persisted artifacts are verified
- Status: PASS
