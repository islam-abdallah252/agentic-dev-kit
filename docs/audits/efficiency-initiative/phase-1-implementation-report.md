# Phase 1 — Cursor / Codex Adapter & Parent-Contract Consistency

**Repository:** `agentic-dev-kit`  
**Kit version:** `2.1.1` (`package.json`, `ai/CORE_VERSION`)  
**Branch:** `feat/agents-md-customizable-ownership`  
**HEAD at start:** `494e699` (`chore(release): prepare ADK v2.1.1`)  
**Baseline:** `docs/audits/efficiency-initiative/phase-0-baseline-audit.md`  
**Execution mode:** Single-agent fallback (parent session; no dedicated Orchestrator agent)  
**Generated:** 2026-12-15  

**Evidence classes used throughout**

| Label | Meaning |
| --- | --- |
| **Policy verified by tests** | Calculators / validate / self-tests assert the contract |
| **Adapter contract documented** | Instructional parent obligations in adapters / lifecycle |
| **Actual runtime behavior verified** | Live Cursor Task / Codex spawn evidence available |
| **Runtime behavior still blocked or unavailable** | Host APIs not qualified in this repository |

---

## 1. Changes Made

Phase 1 closed the Cursor vs Codex parent-integration gap identified in Phase 0 (P2 / R1): when `model-routing-v1` is enabled, Cursor no longer defaults to undocumented `inherit`-only Task behavior. Cursor now has explicit Model routing and Context optimization integration sections aligned semantically with Codex, while keeping host API differences explicit.

Shared parent execution sequence (9 steps) was added to `ai/core/lifecycle.md`. No new Orchestrator agent. Lifecycle role order and sequential writer/reviewer/test rules unchanged. Opt-in capabilities remain off by default.

---

## 2. Files Changed and Reasons

| File | Reason |
| --- | --- |
| `ai/adapters/cursor.md` | Replace inherit-only Task `model` guidance with enabled/disabled routing + context contracts; keep Task API caveats; forbid false host model/token claims |
| `ai/adapters/codex.md` | Semantic consistency with Cursor (`selectModelAndEffort`, no silent success, disabled no-call); keep Codex-only spawn APIs; parent remains Orchestrator |
| `ai/core/lifecycle.md` | Explicit parent execution sequence; no dedicated Orchestrator; no parallel dependent stages |
| `ai/validate.mjs` | Static + negative self-tests for Cursor/Codex/lifecycle contracts |
| `ai/phase7-qualification-self-test.mjs` | ARCH checks for Cursor routing/context enable/disable, Codex consistency, parent sequence |
| `ai/phase7-qualification-results.json` | Regenerated evidence from Phase 7 run (215 → 225 PASS) |
| `docs/audits/efficiency-initiative/phase-1-implementation-report.md` | This report |

**Untouched (required):**

- `.qa/final-assessment/git/03-dirty`
- `.qa/final-assessment/git/15-existing-dirty-task`
- Consumer projects / `vehicle-inspection-frontend`
- Public calculator APIs (`selectModelAndEffort`, `assembleContextPackage` signatures)
- Installer auto-enable policy

---

## 3. Cursor Behavior When Routing / Context Optimization Are Enabled

### `model-routing-v1` enabled — **Adapter contract documented**

Parent must, before each Task invocation:

1. Validate policy (+ optional overrides).
2. Call `selectModelAndEffort`.
3. Use the decision when constructing the Task invocation.
4. Pass Task `model` **only if** the live Cursor Task API supports it and accepts the identifier.
5. Omit unsupported effort parameters rather than inventing APIs.
6. Apply deterministic fallback; otherwise routing `BLOCKED`.
7. Record requested vs resolved policy values in provenance when integrity is enabled.
8. Never claim Cursor used the selected model without host evidence; never invent tokens/cost/latency.

### `context-optimization-v1` enabled — **Adapter contract documented**

Parent must:

1. Call `assembleContextPackage` for the next stage.
2. Include mandatory handoff fields.
3. Prefer artifact refs / AC IDs over full prior reports.
4. Use the package as the Task prompt basis while preserving AC, constraints, risks, verification instructions.
5. Honor budget `BLOCKED` on mandatory overflow (no silent truncation).
6. Distinguish ADK package vs Cursor prompt vs host token metrics.

**Policy verified by tests:** assembler mandatory overflow and disabled behavior; validate/Phase 7 require the adapter phrases.  
**Actual runtime behavior verified:** **No** — Cursor Task packing / model application not exercised as a harness in this phase.  
**Runtime still blocked/unavailable:** yes for live Task model echo and token telemetry.

---

## 4. Cursor Behavior When Disabled

### `model-routing-v1` disabled — **Adapter contract documented** + **Policy verified by tests**

- Omit Task `model` → `inherit`.
- Do not call `selectModelAndEffort`.
- Do not require candidate model availability.
- User-requested model remains an explicit parent override outside ADK routing.

Lib confirmation: `selectModelAndEffort({ capabilityEnabled: false })` → `status: 'INHERIT'` (`model-routing-self-test`, Phase 7 `disabled-routing-inherits`).

### `context-optimization-v1` disabled — **Adapter contract documented** + **Policy verified by tests**

- Preserve existing handoff / legacy prompt behavior.
- Do not silently activate context optimization.

Lib confirmation: `assembleContextPackage` with capability disabled → `DISABLED` / empty inclusions.

---

## 5. Codex Compatibility Findings

| Finding | Classification |
| --- | --- |
| Codex already instructed `selectModelAndEffort` and `assembleContextPackage` when enabled | Pre-existing; preserved |
| Codex text updated for parity: disabled no-call; never silently pretend routing succeeded; never invent cost/latency; never claim host model without evidence | **Adapter contract documented** |
| Explicit: do not infer Cursor Task parameters from Codex section | Host difference preserved |
| Codex orchestration / escalation / integrity sections left intact | No unjustified rewrite |
| Live Codex catalog/spawn/fallback | **Runtime still blocked** — `NOT VERIFIED — CODEX RUNTIME UNAVAILABLE` |

No evidence of a Codex behavioral regression in policy/self-tests.

---

## 6. Tests Executed and Exact Results

| Command | Result |
| --- | --- |
| `node ai/validate.mjs` | `VALIDATION OK` (exit 0) |
| `node ai/model-routing-self-test.mjs` | `MODEL ROUTING SELF-TEST OK` (exit 0) |
| `node ai/context-assembler-self-test.mjs` | `CONTEXT ASSEMBLER SELF-TEST OK` (exit 0); includes `mandatory-context-overflow` / `mandatory-overflow-requires-parent` PASS |
| `node ai/phase7-qualification-self-test.mjs` | `PHASE 7 QUALIFICATION SELF-TEST OK (225/225)` (exit 0) |
| `node ai/validate.mjs --self-test` | All MESSAGE-TEST / SELF-TEST / PORTABILITY checks PASS including new negatives; fixtures cleaned (exit 0) |

**New / strengthened contract coverage**

| Requirement | How covered | Class |
| --- | --- | --- |
| Cursor routing enabled → policy selection required before invocation | `cursor.md` + validate phrases + Phase 7 ARCH | Adapter contract documented + Policy verified by tests |
| Cursor routing disabled → model omitted/inherited | Adapter inherit phrase + lib `INHERIT` + Phase 7 | Same |
| Cursor context enabled → assembled context used | Adapter must-call `assembleContextPackage` + Phase 7 | Adapter contract documented + Policy verified by tests |
| Cursor context disabled → legacy handoff | Adapter + lib `DISABLED` | Same |
| Unsupported model/API → explicit, never successful routing | Adapter BLOCKED / no silent success; routing self-test blocked paths | Policy verified by tests; runtime still unavailable |
| Mandatory context overflow blocks | `context-assembler-self-test` + Phase 7 I | Policy verified by tests |
| Codex existing behavior remains valid | Codex phrase checks + Phase 7 ARCH + full suites green | Policy verified by tests |
| No opt-in auto-enable | Portability `fresh-install-does-not-auto-enable-*` PASS | Policy verified by tests |
| No false host model/token/cost/latency claims | Adapter forbid language + Phase 7 no-false-model-claim + existing provenance unavailable tests | Adapter contract documented + Policy verified by tests |

**New validate `--self-test` negatives (all PASS):**

- `cursor-adapter-model-routing-contract-missing`
- `cursor-adapter-routing-disabled-inherit-missing`
- `cursor-adapter-context-optimization-contract-missing`
- `lifecycle-parent-execution-sequence-missing`

---

## 7. Host API Limitations and Unverified Behavior

| Topic | Status |
| --- | --- |
| Cursor Task accepts ADK candidate model IDs | **Runtime still blocked / unavailable** — not harnessed |
| Cursor Task exposes reasoning-effort parameter | Unverified; adapter requires omit + provenance if unsupported |
| Cursor returns resolved model identity after spawn | Unverified |
| Cursor per-Task token / latency / cost telemetry | Unverified; inventing forbidden |
| Codex catalog inspection / spawn model+effort / fallback | **NOT VERIFIED — CODEX RUNTIME UNAVAILABLE** |
| ADK context package equals host prompt | Not claimed; packing is parent discipline |
| Independent multi-agent execution | Instructional; claim only with launch+result evidence |

---

## 8. Remaining Risks

1. **Documented contract ≠ enforced runtime** — parents can still ignore adapters; ADK cannot hard-lock Cursor/Codex.
2. **Candidate GPT-6 IDs may be unavailable** — correct path is fallback then routing `BLOCKED`; risk of operator confusion if misreported as execution `FAIL`.
3. **Silent host inheritance** — if Task ignores/rejects `model`, parent might still proceed unless BLOCKED discipline is followed.
4. **Context package unused** — without packing discipline, token waste remains (Phase 0 P4).
5. **Dual Markdown/JSON state** — unchanged overhead when orchestration/integrity enabled.
6. **Kit root has no consumer profile** — end-to-end enabled-capability demo still needs a consumer/fixture (Phase 2).

---

## 9. Recommended Next Phase

**Phase 2 (from Phase 0 plan):** Opt-in consumer enablement guide + QA fixture profile with recommended efficiency capability set, without installer auto-enable.

Then Phase 3 (context packing discipline / parent template) and Phase 4 (runtime qualification harness for Cursor Task model echo and Codex spawn) before any policy tuning that claims savings.

---

## Compatibility and Safety Checklist

| Check | Result |
| --- | --- |
| Pre-existing dirty QA paths untouched | Yes (`H` assume-unchanged; status still ` m` only) |
| No auto-enable of opt-in capabilities | Confirmed by portability self-test |
| No new Orchestrator agent | Confirmed; parent session remains Orchestrator |
| Investigator → Implementer → Reviewer → Test → conditional UI preserved | Yes |
| No parallel dependent writer/reviewer/test stages | Explicit in lifecycle + Cursor adapter |
| No commit / push / merge / tag / publish / release | Observed |
| No `vehicle-inspection-frontend` changes | Observed |
| Public calculator APIs unchanged | Observed |

---

## Distilled Verdict

Phase 1 delivers **adapter contract documentation** and **policy/validation coverage** for Cursor↔Codex parent consistency. It does **not** deliver **actual runtime verification** of Cursor Task model application or Codex spawn. That remains intentionally blocked pending a later qualification phase.

**Phase 1 complete. Stop here pending explicit approval before Phase 2.**
