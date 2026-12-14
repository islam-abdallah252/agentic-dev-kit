# Phase 7 — ADK End-to-End Qualification Report

**Repository:** `agentic-dev-kit`  
**Branch:** `feat/agents-md-customizable-ownership` (preserved; not switched)  
**HEAD:** `978c7ec03d522641da0419fad206b9db98e2fadb`  
**CORE_VERSION:** `2.0.0` (unchanged)  
**Runtime:** Cursor  
**Codex runtime:** unavailable  
**Generated:** 2026-12-14  

---

## A. Executive verdict

### PASS WITH LIMITATIONS — RUNTIME QUALIFICATION PENDING

ADK Phases 1–6 compose correctly under deterministic policy and simulated orchestration tests. Fresh install, update, dependency rejection, capability rollback, and Phase 7 integration fixtures all pass in this environment.

Limitations that keep the verdict short of full release qualification:

- Codex spawn-time model selection, escalation, and sandbox enforcement are **NOT VERIFIED — CODEX RUNTIME UNAVAILABLE**.
- Orchestration paths are **simulated calculators**, not proof of independent subagent execution.
- Context budgets use fixture token metrics, not measured host savings.
- Cursor Task spawn / permission enforcement remains host-dependent and is not claimed as proven here.

No owner decision is required to continue using the core contracts as opt-in calculators. A new ADK release still needs Codex runtime qualification before claiming host-enforced routing/escalation.

---

## B. Integration architecture

### Module dependency map (consumes → contract)

```text
ai/core/agent-registry.json
  └─ validated by ai/lib/agent-registry.mjs
       ↑
ai/lib/orchestration-engine.mjs  → registry + lifecycle stage contracts
       ↑
ai/lib/handoff-integrity.mjs     → orchestration evaluateWorkflow + registry
       ↑
ai/lib/model-routing.mjs         → handoff provenance UNAVAILABLE helpers
       ↑
ai/lib/escalation-engine.mjs     → model-routing select/shouldEscalate + provenance
ai/lib/context-assembler.mjs     → handoff-integrity manifests/handoffs/identities

Parent contracts:
  ai/core/lifecycle.md           → capability activation rules
  ai/project/profile.json        → workflowCapabilities opt-in list
  ai/adapters/cursor.md          → Cursor parent integration notes
  ai/adapters/codex.md           → Codex parent integration notes
  ai/install/bootstrap.mjs       → copies files; does NOT auto-enable opt-ins
  ai/validate.mjs                → validates capability dependency closure
```

### Execution boundaries

| Layer | What it does | What it does not do |
| --- | --- | --- |
| Registry | Declares roles, artifacts, vocabularies | Spawn, route, escalate, enforce FS ACLs |
| Orchestration engine | Calculates legal transitions / resume / rework | Spawn agents or run commands |
| Handoff integrity | Hashes, structured handoffs, final verification | Prove semantic correctness |
| Model routing | Selects candidate model/effort from catalog | Guarantee model availability |
| Escalation engine | Decides escalate/retry/rework/block with budgets | Change models mid-invocation |
| Context assembler | Builds stage context packages | Control host prompt packing |
| Installer | Copies owned files; writes default caps | Auto-enable Phases 2–6 capabilities |
| Adapters | Instruct parent how to call calculators | Automatically enforce calculator output |

### Audit findings (non-blocking)

1. **Duplicate sources of truth (intentional duplication):** `DEFAULT_REPORT_ARTIFACTS` / stage id lists appear in orchestration and integrity; agent id lists appear in routing, escalation, and context. Kept consistent by focused self-tests; not a circular import.
2. **No circular module imports detected** among Phase 1–6 libraries.
3. **Capability dependency gaps are validated** by `validate.mjs` and portability fixtures (missing deps fail validation).
4. **Layered status vocabularies:** registry execution uses `PASS|FAIL|BLOCKED`; orchestration stage lifecycle adds `pending|running|NOT APPLICABLE|invalidated`. Documented as layered, not merged.
5. **Missing validation boundaries:** calculators return structured blocked/reject results; they do not throw on expected policy failures. Failure-injection fixtures confirm this.
6. **Runtime assumptions:** adapters and policies label Codex behavior as unverified; disabled capabilities preserve legacy inheritance.
7. **Parent contract integration:** Cursor/Codex adapters reference all six capabilities; possessing files alone does not activate them.

---

## C. Scenario matrix

Fixture: `ai/phase7-qualification-self-test.mjs`  
Evidence: `ai/phase7-qualification-results.json`  
Overall exit code: **0** (215/215 PASS)

| Scenario | Expected | Actual | Exit | Evidence |
| --- | --- | --- | --- | --- |
| A Successful feature task | Full UI path → READY FOR QA; final verification eligible | PASS | 0 | `P7 A *` |
| B Non-UI task | UI Reviewer NOT APPLICABLE only with applicability evidence; unjustified N/A rejected | PASS | 0 | `P7 B *` |
| C Review failure / rework | FAIL → REWORK_REQUIRED; downstream invalidated; investigation preserved; new attempt identity | PASS | 0 | `P7 C *` |
| D Test failure | FAIL not PASS; actionable escalate/retry/rework/block; final refuses | PASS | 0 | `P7 D *` |
| E Model unavailable | Explicit fallback; requested≠resolved; no fallback → BLOCKED; no silent sub | PASS | 0 | `P7 E *` |
| F Escalation limits | Max stage attempts/escalations/task escalations; identical-route block; no loop | PASS | 0 | `P7 F *` |
| G Missing/corrupted evidence | Missing artifact / hash / stale revision block; provenance stays unavailable; final refuses incomplete | PASS | 0 | `P7 G *` |
| H Resume after interruption | Correct next stage after each checkpoint; stale rejected; missing artifacts ≠ success | PASS | 0 | `P7 H *` |
| I Context optimization | Per-role packages; dedupe; mandatory overflow blocks; deterministic working summary | PASS | 0 | `P7 I *` |

---

## D. Capability compatibility matrix

### Valid combinations

| Capability | Requires | In-process helper | Installer auto-enable |
| --- | --- | --- | --- |
| `handoff-v1` | — | profile field | yes (fresh/update default) |
| `verification-gates-v1` | typically with handoff | profile field | yes (fresh/update default) |
| `agent-registry-v1` | — | registry present | yes (fresh/update default) |
| `orchestration-engine-v1` | handoff + gates + registry | `isOrchestrationCapabilityEnabled` | **no** |
| `handoff-integrity-v1` | handoff + gates + registry | `requiredIntegrityDependenciesPresent` | **no** |
| `model-routing-v1` | handoff + gates + registry | `requiredModelRoutingDependenciesPresent` | **no** |
| `dynamic-escalation-v1` | base three + `model-routing-v1` | `requiredDynamicEscalationDependenciesPresent` | **no** |
| `context-optimization-v1` | base three + `handoff-integrity-v1` | `requiredContextOptimizationDependenciesPresent` | **no** |

### Invalid combinations (must fail validation / helpers)

- Opt-in capability without base triad
- `dynamic-escalation-v1` without `model-routing-v1`
- `context-optimization-v1` without `handoff-integrity-v1`
- Orchestration task-state claiming capability without required workflowCapabilities

### Capability-disabled / legacy

- Disabled engines return structured inactive/INHERIT/DISABLED/NO_ESCALATION outcomes
- Missing `workflowCapabilities` remains legacy; new gates/roles are not inferred
- No silent migrations of Markdown task state into JSON templates

### Install / update / rollback (from `ai/portability-self-test.mjs`)

| Check | Result |
| --- | --- |
| Fresh install copies Phase 1–6 files + Phase 7 self-test | PASS |
| Fresh install does **not** auto-enable orch/integrity/routing/escalation/context | PASS |
| Opt-in each capability validates when deps present | PASS |
| Missing-deps profiles fail `validate.mjs` | PASS |
| Capability rollback removes activation and still validates | PASS |
| Failed update / transaction rollback restores prior state | PASS |
| Installer interruption / rollback failure handling | PASS (portability fixtures) |

---

## E. Failure injection results

From `P7 FAILINJ *` (all PASS) plus portability:

| Injected failure | Handling |
| --- | --- |
| Invalid JSON/policy objects | Structured validation error lists |
| Invalid state transitions | `rejectedTransition` with reasons |
| Missing registry role | `blockedReasons` naming the role |
| Missing capability dependency | Helper returns false; validate fails |
| Corrupted artifact | `hash-mismatch` / verify fails |
| Stale handoff revision | `incorrect-revision` |
| Invalid / incomplete catalog | Structured SELECTED or BLOCKED (no throw) |
| Missing fallback | `BLOCKED` + `no-valid-fallback` |
| Escalation budget exhaustion | `BLOCKED` with budget reason codes |
| Context manifest mismatch | Package `status: BLOCKED` |
| Working summary corruption | Validation errors |
| Installer interruption / rollback | Portability transaction fixtures |

No unhandled exceptions observed for expected failure paths.

---

## F. Regression results

| Command | Result | Exit |
| --- | --- | --- |
| `node ai/agent-registry-self-test.mjs` | AGENT REGISTRY SELF-TEST OK | 0 |
| `node ai/orchestration-engine-self-test.mjs` | ORCHESTRATION ENGINE SELF-TEST OK | 0 |
| `node ai/handoff-integrity-self-test.mjs` | HANDOFF INTEGRITY SELF-TEST OK | 0 |
| `node ai/model-routing-self-test.mjs` | MODEL ROUTING SELF-TEST OK | 0 |
| `node ai/escalation-engine-self-test.mjs` | ESCALATION ENGINE SELF-TEST OK | 0 |
| `node ai/context-assembler-self-test.mjs` | CONTEXT ASSEMBLER SELF-TEST OK | 0 |
| `node ai/phase7-qualification-self-test.mjs` | PHASE 7 QUALIFICATION SELF-TEST OK (215/215) | 0 |
| `node ai/validate.mjs` | VALIDATION OK | 0 |
| `node ai/validate.mjs --self-test` | SELF-TEST + PORTABILITY cleaned; includes Phase 7 copy check | 0 |

Formatting / static checks: no dedicated format/lint script in this kit root; validate + self-tests are the authoritative static gate.

`.qa/final-assessment/git/03-dirty` and `15-existing-dirty-task` remain present as dirty fixtures (0-byte content diffs; not modified by Phase 7).

Vehicle Inspection Frontend was not modified. Global Cursor/Codex configuration was not modified. No commit/push/merge/tag/publish/release performed. `CORE_VERSION` remains `2.0.0`.

---

## G. Runtime qualification

| Class | Status |
| --- | --- |
| Pure ADK policy tests | **VERIFIED** (Phases 1–6 + Phase 7) |
| Simulated orchestration tests | **VERIFIED** as calculators only |
| Cursor execution evidence | Phase 7 ran under Cursor; **does not** prove Task spawn enforcement |
| Codex runtime evidence | **NOT VERIFIED — CODEX RUNTIME UNAVAILABLE** |
| Host-dependent behavior | File permissions, sandbox, prompt packing, real token usage — host-owned |

### Explicit non-claims

- Actual Codex spawn-time model selection
- Real Codex escalation execution
- Codex sandbox enforcement
- Real token savings
- Runtime provenance availability unless the host supplies it
- Simulated agent execution as proof of independent subagents

---

## H. Remaining defects and risks

| Severity | Item | Blocks release? |
| --- | --- | --- |
| High (runtime) | Codex runtime qualification pending | Blocks **runtime-enforcement** release claims; does not block ADK core calculator packaging |
| Medium | Duplicate stage/report constants across libs | No — covered by tests; optional later consolidation |
| Medium | Calculators require disciplined parent adapters | No — by design; adapters document the contract |
| Low | Generated `phase7-qualification-results.json` is local evidence | No |
| Low | Branch is behind `origin/main` by 10 commits | No for qualification; reconcile before release merge |

No Phase 7 architectural defects requiring correction were found. No CORE_VERSION bump recommended without owner approval.

---

## I. Changed files (Phase 7 session)

### New

| File | Justification |
| --- | --- |
| `ai/phase7-qualification-self-test.mjs` | Deterministic E2E qualification harness for scenarios A–I, caps, failure injection, runtime labels |
| `ai/phase7-qualification-results.json` | Machine-readable evidence emitted by the harness |
| `ai/phase7-qualification-report.md` | This report |

### Modified (minimal Phase 7 wiring)

| File | Justification |
| --- | --- |
| `ai/install/bootstrap.mjs` | Include Phase 7 self-test in portable/required owned files |
| `ai/portability-self-test.mjs` | Assert fresh install copies Phase 7 self-test |

### Preserved pre-existing Phase 1–6 work (unchanged by Phase 7 logic)

All prior Phase 1–6 libraries, policies, templates, adapters, validate wiring, and focused self-tests remain as already present on the working tree. Phase 7 did not redesign them.

---

## J. Release recommendation

**Ready now**

- ADK core calculator stack for Phases 1–6 as **explicit opt-in** capabilities
- Installer copy/update/rollback behavior without silent capability migration
- Deterministic policy + integration qualification evidence (this Phase 7)

**Still unverified**

- Codex runtime selection, escalation, sandbox
- Real host prompt packing / token economics
- Independent multi-agent spawn fidelity under Cursor or Codex

**Before a new ADK release that claims runtime enforcement**

1. Restore Codex runtime and run spawn-time routing/escalation qualification.
2. Capture host provenance samples where available (leave unavailable explicit otherwise).
3. Reconcile this branch with `main` without discarding Phase 1–7 work.
4. Owner approval for any `CORE_VERSION` bump, commit, tag, or publish.

**Stop point:** Phase 7 complete. Awaiting owner review. No Phase 8 / new feature work started.
