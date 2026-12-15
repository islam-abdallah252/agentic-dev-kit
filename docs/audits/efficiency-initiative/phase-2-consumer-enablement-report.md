# Phase 2 — Consumer Enablement Guide & QA Fixture

**Repository:** `agentic-dev-kit`  
**Kit version:** `2.1.1` (`package.json`, `ai/CORE_VERSION`)  
**Branch:** `feat/agents-md-customizable-ownership`  
**HEAD observed:** `494e699` (`chore(release): prepare ADK v2.1.1`)  
**Baselines:** Phase 0 + Phase 1 reports under `docs/audits/efficiency-initiative/`  
**Execution mode:** Single-agent fallback (no dedicated Orchestrator agent)  
**Generated:** 2026-12-15  

**Evidence classes used throughout**

| Label | Meaning |
| --- | --- |
| **Configuration validated by schema** | Profile JSON accepted by `ai/validate.mjs` / SCHEMA rules |
| **Capability dependencies validated by tests** | Dependency closure asserted by validate + enablement/portability tests |
| **Policy availability verified** | Policy/lib files present and policy validators pass when enabled |
| **Actual host execution verified** | Live Cursor Task / Codex spawn evidence available |
| **Runtime behavior still unverified or blocked** | Host APIs not exercised in this phase |

---

## 1. Executive Summary

Phase 2 documents and validates how a consumer enables existing ADK efficiency capabilities. No new orchestration engine was implemented.

Delivered:

1. Canonical consumer guide: `ai/install/consumer-enablement.md`
2. Isolated QA fixture: `.qa/efficiency-enablement/`
3. Focused tests: `ai/efficiency-enablement-self-test.mjs` (+ portability copy checks)
4. This report

Three recommended levels use **exact** capability IDs from the schema:

| Level | Activation |
| --- | --- |
| **A. Basic Workflow** | Omit `workflowCapabilities` (legacy) |
| **B. Complete Verification** | Fresh-install default: `handoff-v1`, `verification-gates-v1`, `agent-registry-v1` |
| **C. Efficiency-Enabled** | B + all five opt-in engines |

Installer defaults were **not** changed to auto-enable opt-ins. Fresh install remains Complete Verification only.

**One concrete validate defect** blocked documenting optional escalation overrides: `ai/project/escalation.overrides.json` was not treated as a consumer-owned optional path (unlike `model-routing.overrides.json`). Fixed by adding it to `consumerOwnedAiPaths` in `ai/validate.mjs`. No broader installer behavior change.

**Not claimed:** live Cursor/Codex runtime execution, model application, prompt packing, token/cost/latency savings.

---

## 2. Capability Levels and Their Exact Configurations

### A. Basic Workflow

```json
// omit workflowCapabilities, or use []
```

- Preserves legacy Implementer → Code Reviewer → Test Engineer → delivery behavior.
- No optional efficiency engines required.
- **Architecture note:** There is no `basic-workflow-v1` ID. Basic mode is intentional absence of capabilities. Supported cleanly.

### B. Complete Verification

```json
"workflowCapabilities": [
  "handoff-v1",
  "verification-gates-v1",
  "agent-registry-v1"
]
```

- Matches installer write defaults in `ai/install/bootstrap.mjs`.
- Preserves Investigator → Implementer → Reviewer → Test Engineer → conditional UI Reviewer → Final Verification.
- Preserves existing quality gates via `verification-gates-v1`.
- `agent-registry-v1` is declarative and does not change sequence by itself.

### C. Efficiency-Enabled Workflow

```json
"workflowCapabilities": [
  "handoff-v1",
  "verification-gates-v1",
  "agent-registry-v1",
  "orchestration-engine-v1",
  "handoff-integrity-v1",
  "model-routing-v1",
  "dynamic-escalation-v1",
  "context-optimization-v1"
]
```

Host-dependent (not runtime-qualified here): `model-routing-v1`, `dynamic-escalation-v1` spawn application, and parent packing of `context-optimization-v1` packages.

---

## 3. Profile Examples

Copy-ready examples live in:

- Guide: `ai/install/consumer-enablement.md`
- Fixture profiles: `.qa/efficiency-enablement/profiles/*.profile.json`
- Active Efficiency fixture: `.qa/efficiency-enablement/ai/project/profile.json`

Optional model-routing overrides example (valid empty agents):

`.qa/efficiency-enablement/ai/project/model-routing.overrides.json`

All examples use `coreVersion: "2.1.1"` matching `ai/CORE_VERSION`.

---

## 4. Capability Dependencies

Exact closure enforced by `ai/validate.mjs` and library helpers:

| Capability | Requires |
| --- | --- |
| `verification-gates-v1` | `handoff-v1` |
| `orchestration-engine-v1` | base three |
| `handoff-integrity-v1` | base three |
| `model-routing-v1` | base three |
| `dynamic-escalation-v1` | base three + `model-routing-v1` |
| `context-optimization-v1` | base three + `handoff-integrity-v1` |

Base three = `handoff-v1`, `verification-gates-v1`, `agent-registry-v1`.

Array order is not semantically significant; co-presence is. Recommended human activation order is documented in the guide.

Missing dependency or unknown capability → validation failure. Opt-in omitted → engines inactive (`DISABLED` / `INHERIT` / legacy path); consumer remains valid.

---

## 5. QA Fixture Design

**Path:** `.qa/efficiency-enablement/`

| Artifact | Purpose |
| --- | --- |
| `README.md` | Scope + non-claims |
| `ai/project/profile.json` | Efficiency-Enabled consumer profile |
| `ai/project/profile.md` | Matching human profile |
| `ai/project/model-routing.overrides.json` | Schema-valid optional overrides |
| `profiles/basic.profile.json` | Level A |
| `profiles/complete-verification.profile.json` | Level B |
| `profiles/efficiency-enabled.profile.json` | Level C copy |

**Isolation:** Not a product consumer; not under installer portable product trees as a default consumer; used only by focused tests that install a temp tree and overlay profiles.

**Default installer behavior preserved:** tests assert fresh install still writes only the base three capabilities.

---

## 6. Validation and Test Results

### Commands run

| Command | Result |
| --- | --- |
| `node ai/efficiency-enablement-self-test.mjs` | `EFFICIENCY ENABLEMENT SELF-TEST OK` (exit 0) |
| `node ai/validate.mjs` | `VALIDATION OK` (exit 0); kit source mode |
| `node ai/validate.mjs --self-test` | exit 0; includes portability; `SELF-TEST FIXTURES CLEANED` |

### Enablement self-test coverage (all PASS)

| Requirement | Check names (representative) | Evidence class |
| --- | --- | --- |
| Basic profile validity | `basic-profile-validates`, `basic-omits-workflow-capabilities` | Configuration validated by schema |
| Complete Verification validity | `complete-verification-profile-validates` | Configuration validated by schema |
| Efficiency-Enabled validity | `efficiency-enabled-profile-validates` | Configuration validated by schema |
| Missing dependency rejection | `missing-dependency-rejected`, `model-routing-missing-deps-rejected` | Capability dependencies validated by tests |
| Invalid capability rejection | `invalid-capability-rejected` | Capability dependencies validated by tests |
| Model-routing deps + overrides | `efficiency-model-routing-deps-closed`, `fixture-overrides-merge-errors` | Policy availability verified |
| Context-optimization activation | `context-optimization-activation-validates`, `efficiency-context-enabled` | Capability dependencies validated by tests |
| Handoff-integrity activation | `integrity-activation-validates`, `efficiency-integrity-enabled` | Capability dependencies validated by tests |
| Dynamic-escalation closure | `dynamic-escalation-activation-validates`, `dynamic-escalation-missing-routing-rejected` | Capability dependencies validated by tests |
| Fresh-install opt-ins disabled | `fresh-install-does-not-auto-enable-*` (5 checks) | Configuration validated by schema |
| Existing profile preservation | `existing-consumer-profile-*-preserved`, `reinstall-profile-action` | Configuration validated by schema |
| Policy availability | `*-policy-present`, `model-routing-policy-valid`, `context-policy-valid` | Policy availability verified |
| Disabled engine behavior | `disabled-routing-inherits`, `disabled-context-optimization`, `disabled-orchestration-capability` | Policy availability verified |

### Portability evidence (from `--self-test`)

| Check | Result |
| --- | --- |
| `fresh-install-copies-efficiency-enablement-self-test` | PASS |
| `fresh-install-copies-consumer-enablement-guide` | PASS |
| `fresh-install-does-not-auto-enable-orchestration` | PASS |
| `fresh-install-does-not-auto-enable-handoff-integrity` | PASS |
| `fresh-install-does-not-auto-enable-model-routing` | PASS |
| `fresh-install-does-not-auto-enable-dynamic-escalation` | PASS |
| `fresh-install-does-not-auto-enable-context-optimization` | PASS |
| `v200-exact-default-capabilities` = base three | PASS |
| `v200-exact-no-opt-in-caps` | PASS |
| `v200-failed-update-capabilities-unchanged` | PASS |

### Explicit non-results

| Topic | Class |
| --- | --- |
| Cursor Task model parameter application | **Runtime behavior still unverified or blocked** |
| Codex catalog / spawn / fallback | **Runtime behavior still unverified or blocked** (`NOT VERIFIED — CODEX RUNTIME UNAVAILABLE`) |
| Real token/cost/latency savings | **Runtime behavior still unverified or blocked** |
| Live multi-agent execution | **Runtime behavior still unverified or blocked** |

---

## 7. Installer Compatibility Results

| Requirement | Result | Evidence |
| --- | --- | --- |
| Fresh installs do not auto-enable optional capabilities | Pass | Enablement + portability checks |
| Existing consumer profiles unchanged unless explicitly updated | Pass | `reinstall-profile-action=left-existing`; name/base/capabilities preserved |
| Updates preserve consumer-owned settings | Pass | Existing portability update/preservation suite still PASS |
| Missing optional overrides do not break legacy consumers | Pass | Basic/Complete validate without overrides; consumer-owned path allowlist includes override paths |
| Guide does not imply install-alone activation | Pass | Guide + install README / QUICKSTART / ai README wording |

Installer default capability constant unchanged:

```js
const workflowCapabilities = ['handoff-v1', 'verification-gates-v1', 'agent-registry-v1'];
```

Portable inventory additions (copy only; no auto-enable):

- `ai/efficiency-enablement-self-test.mjs`
- `ai/install/consumer-enablement.md` (via `ai/install/` tree + requiredSourceFiles)

---

## 8. Host Runtime Limitations

Unchanged from Phase 0/1; restated for Phase 2 consumers:

1. Calculators do not spawn agents.
2. Model routing / escalation decisions require parent + host spawn support.
3. Context packages do not equal host prompts unless the parent packs them.
4. Candidate GPT-6 model IDs are policy candidates, not availability proof.
5. This fixture/guide prove configuration correctness, not runtime efficiency gains.

---

## 9. Risks and Open Questions

### Risks

1. Consumers may enable Efficiency capabilities and still ignore adapter parent contracts.
2. Host may inherit models silently if Task/Codex parameters are unsupported — parents must BLOCK rather than claim success.
3. Dual Markdown/JSON state overhead remains when orchestration/integrity are enabled.
4. Document references to optional override files require `consumerOwnedAiPaths` maintenance when new optional project paths are introduced.

### Open questions

1. Should new installs ever offer an interactive Efficiency opt-in, or remain docs-only?
2. Should `modelRoutingPolicyRef` in the registry become operative when routing is enabled?
3. What is the minimal measured harness for Phase 4 runtime qualification on Cursor vs Codex?

---

## 10. Recommended Next Phase

**Phase 3 (from Phase 0 plan):** Context packing discipline — parent template / checklist that maps `assembleContextPackage` outputs into host prompts without inventing tokens.

Then **Phase 4:** Runtime qualification harness for Cursor Task model echo and Codex spawn/fallback, before any policy tuning that claims savings.

Do **not** start Phase 3 until this Phase 2 report is reviewed and explicit approval is given.

---

## Files changed in Phase 2

| File | Reason |
| --- | --- |
| `ai/install/consumer-enablement.md` | Canonical consumer enablement guide |
| `ai/install/README.md` | Link + no-auto-enable reminder |
| `ai/install/QUICKSTART.md` | Post-install enablement pointer |
| `ai/README.md` | Authority pointer to guide |
| `ai/project/SCHEMA.md` | Pointer to recommended levels |
| `ai/install/bootstrap.mjs` | Copy new guide/self-test; defaults unchanged |
| `ai/efficiency-enablement-self-test.mjs` | Focused Level A/B/C + installer tests |
| `ai/portability-self-test.mjs` | Assert new files copy on fresh install |
| `ai/validate.mjs` | Allow optional `ai/project/escalation.overrides.json` as consumer-owned |
| `.qa/efficiency-enablement/**` | Isolated Efficiency-Enabled fixture + profile examples |
| `docs/audits/efficiency-initiative/phase-2-consumer-enablement-report.md` | This report |

**Pre-existing / untouched by design**

- `.qa/final-assessment/git/03-dirty` and `15-existing-dirty-task` (still pre-existing ` m` status; not edited for Phase 2 content)
- Phase 1 adapter/lifecycle/phase7 edits retained
- No commit / push / merge / tag / publish / release
- No `vehicle-inspection-frontend` access

---

## Distilled Verdict

Phase 2 delivers a **schema-valid, dependency-closed, installer-compatible activation path** for Efficiency-Enabled consumers, with an isolated fixture and focused tests. It does **not** deliver host runtime proof. Optional efficiency features remain **explicit opt-in**.

**Phase 2 complete. Stop here pending explicit approval before Phase 3.**
