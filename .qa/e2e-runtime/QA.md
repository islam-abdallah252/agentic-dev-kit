# Runtime QA execution record

Kit under test: installed 2.0.0. Environment: Windows Codex desktop collaboration tool. CLI identified by parent as codex-cli 0.173.0-alpha.4.1. Installed custom Investigator discovery failed: `collaboration.spawn_agent(agent_type="task-investigator")` returned `unknown agent_type 'task-investigator'`. A default agent explicitly reading the installed role was used and disclosed. Existing Implementer, Code Reviewer and Test Engineer types were accepted.

Canonical kit files were never edited by this QA. All changes are isolated fixture data. Task and profile are reproducible in TASK.md and ai/project/profile.*. Successful installer command `node ai/install/bootstrap.mjs --target .qa/e2e-runtime` exited 0 with migrationStatus succeeded; capabilities active.

## Invocation and transition ledger

1. `investigate_label` custom type rejected; no runtime role discovered.
2. `investigate_label_fallback` default agent launched. Read installed Task Investigator role, actual task/profile/source. Returned report and state. Parent persisted actual `.agentic/tasks/qa-label/01-investigation.md` and task-state. Fixture `node ai/validate.mjs` exited0 VALIDATION OK. Gate PASS.
3. Parent explicitly launched `implement_label` agent_type implementer. Actual report inputs read. Implemented strict empty-string fallback and 3 cases. `node --test` exit0:4 pass. Wrote 02-implementation.md and state. Gate PASS.
4. Parent injected trim condition deliberately (INJECTION.md). Explicitly launched `review_label_fail` agent_type code-reviewer. Actual source inspected, regression identified; `node --test` exit1:3 pass/1 fail. Returned FAIL report. Parent persisted 03-code-review.md. No Test Engineer launch on FAIL.
5. Parent resumed Implementer with actual failed report. Corrected only B1, preserved old reports, wrote 02-implementation-r2.md, tests exit0:4 pass. Parent resumed Reviewer; actual correction read, tests exit0:4 pass. Returned PASS 03-code-review-r2.md, parent persisted. No autonomous launch.
6. Parent launched `test_label_fail` agent_type test-engineer with controlled qa-injected.test.mjs. Agent noticed stale task-state despite existing review-r2 PASS, refused tests BLOCKED and wrote 04-test-entry-blocked.md. Parent corrected exact reviewer state, agent re-read it.
7. Test Engineer executed node --test:exit1,5 tests,4 pass,1 controlled injected failure (all 3 product tests passed). Persisted 04-test-report.md and state FAIL. Final Verification did not start.
8. Parent removed only injected test file, preserving report evidence, then resumed Test Engineer for 04-test-report-r2.md. Production remained unchanged after review PASS. Actual rerun exit0:4 pass,0 fail. Test gate PASS.
9. Parent inspected actual latest reports and performed Final Verification, persisted 06-delivery.md; isolated task READY FOR QA. No other runtime performed this task.

Every transition here is explicitly parent/tool-directed. No agent-to-agent automatic invocation or hard lock was demonstrated. Runtime role reasoning respected gate inputs and stopped on observed FAIL/BLOCKED. Read-only roles used parent persistence.

## Other actual negative inputs

The default-role investigator was resumed to inspect actual missing `.agentic/tasks/qa-missing/01-investigation.md` (Test-Path false), actual invalid `.agentic/tasks/qa-invalid/task-state.md` (unsupported final PASS), and absent `unavailable-repository` dependency (Test-Path false). Returned BLOCKED for each, did not invoke downstream agents or edit production. This was one combined real gate-verifier invocation, not three independent platform sessions. Fixture validator also rejected qa-invalid with exit1 `FAIL task state records PASS without a stage report`.

## Classifications and limits

- Parent-driven sequential agent execution: VERIFIED WITH TOOL-SPECIFIC SUPPORT.
- Read-only artifact transfer/persistence: VERIFIED WITH MANUAL HANDOFF.
- Review FAIL/rework evidence preservation: VERIFIED WITH TOOL-SPECIFIC SUPPORT.
- Test FAIL and initial stale-state BLOCKED: VERIFIED WITH TOOL-SPECIFIC SUPPORT.
- Missing artifact/invalid state/BLOCKED dependency: VERIFIED WITH TOOL-SPECIFIC SUPPORT for actual combined verifier invocation; no hard lock established.
- Automatic next-agent launch: NOT VERIFIED; observed parents explicitly launched/resumed each role.
- New task-investigator custom discovery: failed in this runtime, default fallback only.
- Cursor same-task comparison: NOT VERIFIED. Parent found a Cursor shim but missing executable; no Cursor runtime test performed. TASK.md/profile provide the same input for a future test.
- Node --test loads installed ai/portability-self-test.mjs as a test module; that extra pass does not execute the kit's own self-test suite. Product cases are separately identifiable.
