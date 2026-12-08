# Regression and static portability QA

Date: 2026-12-08. Kit: 2.0.0 working tree. Host: Windows; Node v24.22.3; Git 2.54.0.windows.1. This QA changed only `.qa/regression/` evidence and generated fixtures. No kit edits, commits, pushes, or MRs.

## Executed checks

| Command | Exit | Result |
| --- | --- | --- |
| `node ai/validate.mjs` | 0 | `VALIDATION OK` |
| `node ai/validate.mjs --self-test` | 0 | All expected/actual cases matched; `PORTABILITY FIXTURES CLEANED`, `SELF-TEST FIXTURES CLEANED` |
| `node .qa/regression/probe.mjs` | 0 | All five historical installers and their unupdated installed validators exit 0; byte snapshots unchanged after validation |
| `node .qa/regression/state-probe.mjs` | 0 | Probe process succeeds; individual validator outcomes below |

Full validator/selftest output is in `validation.log`. Historical output is in `historical-validation.json`; the retained consumers and source snapshots are under each commit directory. The probe scripts record exact invocation arguments.

## Historical installation coverage

| Version | Complete source commit | Historical install | Unupdated installed validator | Validation modified files? | Update to 2.0 + capabilities + repeat |
| --- | --- | --- | --- | --- | --- |
| 1.3.0 | aee9b2b | 0 | 0 / VALIDATION OK | No | Selftest PASS |
| 1.2.0 | ce57ec1 | 0 | 0 / VALIDATION OK | No | Selftest PASS |
| 1.2.0 | 22f8769 | 0 | 0 / VALIDATION OK | No | Selftest PASS |
| 1.2.0 | 581a5af | 0 | 0 / VALIDATION OK | No | Selftest PASS |
| 1.2.0 | 7692467 | 0 | 0 / VALIDATION OK | No | Selftest PASS |

The historical probe uses `git ls-tree` and `git show` for every historical file, runs that snapshot's own installer, then executes the installed historical validator before any update. No new capabilities are present. This verifies unchanged installed validators and instructions remain usable; it does not demonstrate live legacy Cursor/Codex agents running a feature task.

The existing full selftest separately executed successful historical updates, capability activation, repeat-idempotence, customization conflicts for canonical/Codex/Cursor/AGENTS/profile/consumer files, conflict preflight applying no files, injected apply rollback, failed-rollback truthful reporting and next-run recovery, interruption recovery, profile-last ordering, and complete migration report fields. These capabilities are VERIFIED AUTOMATICALLY at installer/validator level. They are not runtime IDE orchestration tests.

## Additional task-state probes

Each case runs the installed 2.0 validator against a QA-only consumer and a report containing all required fields.

| Probe | Validator exit | Output | Assessment |
| --- | --- | --- | --- |
| State says Final Verification / previous PASS / READY FOR QA, linked review report says FAIL | 0 | VALIDATION OK | Gate/state consistency is not machine-enforced |
| Same state, linked review report says BLOCKED | 0 | VALIDATION OK | Gate/state consistency is not machine-enforced |
| State omits scope, criteria, stage, agent, completed/pending stages, results, findings, blockers, delivery status | 0 | VALIDATION OK | Required task-state content is not validated |
| Report evidence is `none` | 1 | FAIL task state references report without usable evidence: 03-code-review.md | Placeholder rejected |
| Report evidence is `yes` | 0 | VALIDATION OK | Text heuristic does not substantiate evidence |

These results do not prove an obedient parent agent advances after FAIL. They prove the validator is not a runtime transition guard, and its success cannot certify gate/state consistency. The lifecycle explicitly states no tool hard-locks its sequence (`ai/core/lifecycle.md:136`).

## Static platform audit

This matrix describes the kit's files. Runtime conclusions must be combined with the separate parent/runtime QA evidence; no external platform was launched by this regression agent.

| Environment | Kit adapter/files | Static Core/profile/handoff access | Invocation and persistence transport | Classification in this audit |
| --- | --- | --- | --- | --- |
| Cursor | ai/adapters/cursor.md; five generated agent templates and rules | Canonical paths referenced, installed by tested Node installer | Task tool / slash invocation documented; parent saves read-only role artifacts; no scheduler supplied | PARTIALLY SUPPORTED; runtime NOT TESTED here |
| Codex | ai/adapters/codex.md; AGENTS.md; five TOML agent configs | Canonical paths referenced, installed by tested Node installer | Tool-specific spawn documented; parent saves read-only role artifacts; no scheduler supplied | PARTIALLY SUPPORTED; runtime NOT TESTED here |
| Claude Code | No dedicated adapter, agent definitions, or registration | Generic manual pointer possible, not demonstrated | No native invocation/config integration supplied | NOT SUPPORTED as native integration; runtime NOT TESTED |
| GitHub Copilot | No dedicated adapter, agent definitions, or registration | Generic manual pointer possible, not demonstrated | No native invocation/config integration supplied | NOT SUPPORTED as native integration; runtime NOT TESTED |
| ChatGPT Projects | ai/adapters/chatgpt.md upload/manual instructions | Uploaded snapshots and profile require operator refresh | Operator applies edits, supplies diffs/results, persists reports; no native separate agent mechanism supplied | MANUAL HANDOFF REQUIRED; runtime NOT TESTED |
| Cloud coding environments | No distinct cloud adapter beyond Codex/generic | Depends on checkout/file access and configured tools | Cannot infer all cloud environments from one adapter | NOT TESTED |
| Generic | ai/adapters/generic.md | Explicit manual canonical file pointers | Delegation when tool supports it, otherwise Single-agent fallback | MANUAL HANDOFF REQUIRED / tool-dependent; runtime NOT TESTED |

The same Node installer writes canonical Core once plus thin adapters; selftests verify generated files and links without duplicating Core logic. This verifies installation packaging on this Windows/Node host, not each vendor's discovery or agent runtime. No platform-specific dependency was added to Core by this QA.

## Confirmed consistency findings

1. `ai/adapters/generic.md:17` says to map delegation to "the three role names", while its Load section lists all five roles and the complete lifecycle requires Investigator first. This stale execution guidance can cause non-equivalent generic behavior.
2. `ai/adapters/chatgpt.md:64-71` supplies a concrete per-task procedure that starts implementation after branch preparation and proceeds directly through review/test/report. It omits the new Investigator stage, artifact-backed handoffs/state persistence, and explicit gate verification. The uploaded Core remains authoritative, but this procedure is incomplete for a 2.0 capable profile.
3. `ai/core/lifecycle.md:9` still refers to "the three roles". This is stale terminology rather than proof of runtime failure; the complete-workflow section correctly lists the new sequence.
4. `ai/validate.mjs:185-230` checks referenced report field syntax, identity, status and limited evidence text, but does not reconcile report verdicts with state stage/final status or require all task-state fields. The probes above reproduce the boundary.

No fixes were made, per the initial-QA constraint. Recommended follow-up: correct stale adapter procedures and strengthen task-state semantic validation; approval for kit changes belongs to the user after QA.

## Scope limits

No capability is FULLY SUPPORTED on static evidence alone. No automated agent-to-agent invocation was demonstrated by this regression suite. Historical regressions establish installer/validator compatibility, not live legacy agent behavior. Runtime failure/rework preservation must be assessed from actual agent invocations separately. Exact word-for-word reports are not required for cross-platform equivalence, but that equivalence cannot be established without running both environments.
