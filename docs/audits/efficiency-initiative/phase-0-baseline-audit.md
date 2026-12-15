# Phase 0 — Orchestrator Baseline & Architecture Audit

**Repository:** `agentic-dev-kit`  
**Kit version:** `2.1.1` (`package.json`, `ai/CORE_VERSION`)  
**Branch observed:** `feat/agents-md-customizable-ownership`  
**Audit mode:** Read-only (no source, config, test, workflow, or existing-doc modifications)  
**Runtime context:** Cursor parent session; Codex runtime not exercised in this audit  
**Generated:** 2026-12-15  

**Evidence classes used throughout**

| Label | Meaning |
| --- | --- |
| **Implemented and verified** | Code exists and focused/self-tests or Phase 7 fixtures exercise it |
| **Implemented but not verified** | Code/docs exist; host runtime behavior not proven |
| **Documented only** | Instructional contract without executable enforcement |
| **Missing** | No implementation found |
| **Blocked by runtime limitations** | Correct ADK design depends on host APIs not available/qualified here |

Facts cite paths and line ranges. Assumptions and recommendations are labeled explicitly.

---

## 1. Executive Summary

The “Orchestrator” in this repository is **not a standalone executable agent**. It is the **parent host session** (Cursor Task parent or Codex parent) instructed by `ai/core/lifecycle.md` and host adapters, optionally assisted by **opt-in deterministic calculators** under `ai/lib/*.mjs`.

| Capability | Role | Activation | Runtime spawn proof |
| --- | --- | --- | --- |
| Lifecycle + adapters | Instructional parent loop | Always (version-aware) | **Documented only** / host-dependent |
| `agent-registry-v1` | Declarative role contracts | Profile capability | Does not spawn |
| `orchestration-engine-v1` | Transition / resume / rework calculator | Explicit opt-in | Does not spawn |
| `handoff-integrity-v1` | Hashes, structured handoffs, final verification helpers | Explicit opt-in | Does not spawn |
| `model-routing-v1` | Per-agent model/effort selection + fallback policy | Explicit opt-in | **NOT VERIFIED — CODEX RUNTIME UNAVAILABLE** |
| `dynamic-escalation-v1` | Escalate / retry / rework / block budgets | Explicit opt-in | Same runtime caveat |
| `context-optimization-v1` | Stage context packages / budgets | Explicit opt-in | Does not pack host prompts |

**Most important gaps for efficiency, reliability, observability, and cost-awareness**

1. **No host-enforced orchestration loop** — calculators return decisions; adapters tell the parent what to do; nothing in-repo proves Task/Codex spawn, model parameter application, or prompt packing.
2. **Model routing is a solid policy layer, not a verified runtime router** — per-agent defaults exist; Cursor adapter still defaults to `inherit` unless the user requests a model.
3. **Context minimization is contractual** (`handoff-v1` minimum inline fields) with an optional assembler; **actual token/cost/latency telemetry is unavailable by design** unless the host exposes it.
4. **Writer stages must stay sequential**; safe parallel work is limited to independent read-only lookups — already documented; no parallel stage scheduler exists (and should not for Implementer/Review/Test).
5. **Observability is artifact-centric** (reports, provenance fields, Phase 7 JSON) — not a metrics pipeline for latency, cost, or duplicate work detection across live tasks.

**Verdict:** Architecture for efficient orchestration is largely **designed and unit/integration-tested as calculators**. The smallest safe improvements are mostly **parent-integration discipline, adapter consistency, opt-in capability activation in consumers, and runtime qualification** — not a rewrite of the engines.

---

## 2. Current Orchestrator Architecture

### 2.1 What “Orchestrator” means here

**Fact:** Lifecycle text names “the Orchestrator” as the parent that inlines minimum handoff fields and retains Final Verification (`ai/core/lifecycle.md` L67–71, L112–116; `ai/core/handoff-contract.md` L19–36).

**Fact:** There is **no** `ai/agents/orchestrator.md`, no Cursor `/orchestrator` template under `ai/templates/cursor/agents/`, and no Codex `.codex/agents/orchestrator.toml`. Role agents are: task-investigator, implementer, code-reviewer, test-engineer, ui-reviewer.

**Fact:** Calculators explicitly refuse to spawn:

```94:114:ai/lib/orchestration-engine.mjs
function decisionBase(overrides = {}) {
  return {
    engine: ORCHESTRATION_CAPABILITY,
    calculatesOnly: true,
    doesNotSpawnAgents: true,
    // ...
```

**Status:** Architecture is **parent + calculators**. Independent multi-agent execution is **host-dependent** and **not claimed as verified** by prior Phase 7 qualification (`ai/phase7-qualification-report.md` L19–24, L199–205).

### 2.2 Layered system

```text
Parent host (Cursor Task / Codex custom agents)
  │  reads adapters: ai/adapters/cursor.md | codex.md
  │  follows: ai/core/lifecycle.md
  ▼
Profile: ai/project/profile.json → workflowCapabilities
  ▼
Optional calculators (opt-in):
  agent-registry.mjs / agent-registry.json
  orchestration-engine.mjs
  handoff-integrity.mjs
  model-routing.mjs (+ overrides)
  escalation-engine.mjs
  context-assembler.mjs
  ▼
Artifacts: .agentic/tasks/<task-id>/* (+ optional JSON state/handoffs)
```

**Evidence:** Module map already documented in `ai/phase7-qualification-report.md` L30–67; authority table in `ai/README.md` L9–35.

### 2.3 Kit-source vs consumer install

**Fact:** This repository is the **kit source** (`package.json` name `agentic-dev-kit`). Root `ai/project/profile.json` is **absent** (only QA fixtures under `.qa/**` contain profiles). Schema lives at `ai/project/SCHEMA.md`.

**Implication (assumption for consumers):** Efficiency features that require opt-in capabilities are inactive until a consumer profile enables them. Fresh install does **not** auto-enable orchestration/routing/escalation/context/integrity (`ai/README.md` L55; `ai/portability-self-test.mjs` checks around L646–657).

**Confidence:** High for kit layout; consumer activation must be checked per installed project.

---

## 3. Current Agent Lifecycle

### 3.1 Mode selection

**Fact:** `workflowCapabilities` selects mode (`ai/core/lifecycle.md` L22–36):

| Mode | Capabilities | Sequence |
| --- | --- | --- |
| Legacy | missing/empty | Implementer → Code Reviewer → Test Engineer → delivery |
| Handoff | `handoff-v1` | Investigator → Implementer → Review → Test → UI? → parent delivery |
| Complete verification | `handoff-v1` + `verification-gates-v1` | Same + gates (`verification-gates.md`) |
| Registry | `agent-registry-v1` | Declarative contracts only; no sequence change |
| Opt-in engines | orchestration / integrity / routing / escalation / context | Calculators when enabled |

### 3.2 Complete verification path (canonical)

**Fact:** Order is Investigator → Implementer → Code Reviewer → Test Engineer → UI Reviewer (conditional) → Final Verification / `06-delivery.md` (`lifecycle.md` L56–71; `verification-gates.md` L13–24).

**Fact:** Check ownership: Test Engineer owns authoritative post-review checks; Implementer smoke is non-authoritative; Code Reviewer is independent (`lifecycle.md` L50–54).

### 3.3 Agent discovery and selection

| Concern | Mechanism | Status |
| --- | --- | --- |
| Role identity | `ai/core/agent-registry.json` roles[] | Implemented and verified (registry self-test + validate) |
| Behavioral instructions | `ai/agents/*.md` | Documented / instructional |
| Cursor discovery | `.cursor/agents/*.md` from `ai/templates/cursor/agents/` | Install-generated; kit root has no `.cursor/` |
| Codex discovery | `.codex/agents/*.toml` | Present; no `model =` hard-lock |
| Selection order | Lifecycle + optional `evaluateWorkflow` | Calculator verified; parent enforcement not verified |

**Registry self-description:** `"This registry is declarative and does not implement orchestration."` (`agent-registry.json` L3–4). Permission enforcement is `"instructional-and-host-dependent"` (L28–31).

### 3.4 Invocation

**Cursor (`ai/adapters/cursor.md` L39–51):**

- Launch phases with Task tool; `subagent_type` ∈ investigator/implementer/reviewer/test/ui.
- `run_in_background` false.
- **`model` only when user requests; otherwise omit → `inherit`.**
- Subagent does not see parent conversation.
- Fallback: label **Single-agent fallback** if not launched.

**Codex (`ai/adapters/codex.md` L11–23, L25–37):**

- Spawn custom agents by `name`; sequential parent loop when orchestration enabled.
- If spawn fails / agents disabled → Single-agent fallback.

**Verification method:** Static adapter + agent templates. **No live Task spawn evidence in this Phase 0 audit.**

**Status of “independent agent execution”:** **Documented only / Implemented but not verified** (policy forbids claiming launch without tool evidence — `lifecycle.md` L112–114; `validate.mjs` anti-claim patterns ~L852–856).

### 3.5 Handoff and artifacts

**Fact:** `.agentic/tasks/<task-id>/` with immutable reports `01`–`06` and `task-state.md` (`handoff-contract.md` L5–17, L84–126).

**Fact:** Orchestrator may inline only minimum fields; full reports via paths (`handoff-contract.md` L37–68).

**Fact:** Optional JSON task state (`ai/templates/task-state.json`) when orchestration enabled; additive to Markdown (`orchestration-engine.md` L19–25).

**Fact:** Optional structured handoffs + SHA-256 when integrity enabled (`handoff-integrity.md` L21–43).

---

## 4. Model Routing Findings

### 4.1 Does model routing already exist?

**Yes — as an opt-in ADK policy + library.**

| Artifact | Lines / notes | Status |
| --- | --- | --- |
| `ai/core/model-routing.json` | Full per-agent defaults, escalation, fallback | Implemented |
| `ai/lib/model-routing.mjs` | `selectModelAndEffort`, catalog checks, provenance | Implemented and verified (policy tests) |
| `ai/core/model-routing.md` | Parent spawn contract | Documented |
| `ai/templates/model-routing.overrides.json` | Consumer overrides template | Implemented |
| `ai/model-routing-self-test.mjs` | Explicit: **POLICY TESTS — NOT REAL RUNTIME QUALIFICATION** (L1–7) | Verified policy only |
| Phase 7 scenario E | Fallback / no silent substitution | Verified in fixtures |
| Live Codex/Cursor catalog + spawn | Labeled unavailable | **Blocked by runtime limitations** |

Policy itself records:

```20:24:ai/core/model-routing.json
  "runtimeVerification": {
    "status": "NOT VERIFIED — CODEX RUNTIME UNAVAILABLE",
    "candidateModelsOnly": true,
```

### 4.2 Where the model is configured

| Layer | Location | Operative? |
| --- | --- | --- |
| ADK defaults | `model-routing.json` → `agents.<id>.defaultModel` / effort / escalation / `fallbackSequence` (L99–199) | When capability enabled **and** parent calls library |
| Project overrides | `ai/project/model-routing.overrides.json` (optional) | Merge via `mergeProjectOverrides` |
| Parent spawn override | `parentOverride` in `selectModelAndEffort` (`model-routing.mjs` L345–346, L415–424) | Policy-level |
| Registry refs | `modelRoutingPolicyRef: "inherit-runtime-default"` on all roles (`agent-registry.json` ~L104+) | **Non-operative** pointers (`operative: false`, L33–52) |
| Codex TOML | No `model` field in sampled agents (e.g. `implementer.toml`, `code-reviewer.toml`) | Inherit host |
| Cursor agent MD | No model frontmatter in templates | Inherit |
| Cursor adapter default | Omit `model` → inherit (`cursor.md` L43) | Conflicts with routing-enabled intent |

### 4.3 Can each agent use a different model?

**Policy: yes.** Distinct defaults, e.g. investigator/test → `gpt-6-luna`; implementer/reviewer/ui/final → `gpt-6-sol` (`model-routing.json` L99–199).

**Runtime: unverified.** Candidate IDs are not availability proof (`model-routing.md` L30–32).

### 4.4 Configurable without code changes?

**Yes (policy):** overrides file + profile capability flag; no need to edit generic contracts (`model-routing.md` L62–66; `mergeProjectOverrides` L164–209).

**Caveat:** Enabling requires profile edit and parent that actually calls the library. Cursor adapter does not currently instruct calling `selectModelAndEffort` when capability is on (Codex adapter does — `codex.md` L53–69). **Cursor routing integration is thinner than Codex.**

### 4.5 Runtime model overrides?

**Policy supports** spawn-time `parentOverride` validated against catalog/efforts (`model-routing.mjs` L415–424).

**Mid-invocation change:** forbidden unless runtime exposes support (`model-routing.json` L28; escalation docs).

**Status:** Implemented in calculator; **not verified** on host.

### 4.6 Requested vs actual model identifiable?

**Policy yes:** decision returns `requestedModel`, `resolvedModel`, efforts, `fallbackUsed`, `fallbackReason`, `escalationReason` (`model-routing.mjs` L307–332, L445–486). Provenance mapper `provenanceFromRoutingDecision` (L513–544). Integrity provenance template requires those fields (`handoff-integrity.md` L45–49; `stage-handoff.json` usage unavailable pattern).

**Actual host-resolved model:** only if parent records what the host returns; ADK forbids inferring from TOML (`handoff-integrity.md` L47–48).

### 4.7 Unavailable models → fallback?

**Calculator yes:** deterministic `fallbackSequence`; else routing `BLOCKED` distinct from execution `FAIL` (`model-routing.mjs` L462–506; `model-routing.json` L90–98). Phase 7 E fixtures pass (`phase7-qualification-report.md` L93).

**Without catalog:** selection is policy-only, labeled not runtime-qualified (`model-routing.md` L60; `pickAvailable` L290–293).

### 4.8 Dynamic escalation?

**Yes as opt-in `dynamic-escalation-v1`:** `decideEscalation`, budgets, event kinds (fallback vs escalate vs retry vs rework vs blocked) — `escalation-engine.md` L15–44; `escalation-engine.mjs` exports L70–1058.

Requires `model-routing-v1`. Escalation = **new** parent-controlled invocation, not mid-flight model switch (`escalation-engine.md` L67–79).

**Status:** Implemented and verified in policy/self-tests + Phase 7 F; **runtime spawn of escalated invocations not verified**.

### 4.9 Token usage, latency, cost from runtime?

| Metric | ADK support | Status |
| --- | --- | --- |
| Token usage | Record only if host exposes; default `unavailable` | **Missing as telemetry**; field schema exists |
| Latency | `startedAt` / `endedAt` when host provides | Same |
| Cost | Explicitly not invented; no cost model | **Missing** |
| Reasoning effort | Policy select + provenance | Policy verified; runtime not |

`model-routing.json` L29–32; `context-policy.md` L31–33, L62; Phase 7 non-claims L199–205.

### 4.10 Model routing status matrix

| Question | Classification | Confidence |
| --- | --- | --- |
| Routing exists as ADK capability | Implemented and verified (policy) | High |
| Per-agent different models in policy | Implemented and verified | High |
| Config without code | Implemented (overrides + profile) | High |
| Host applies selected model | Implemented but not verified / blocked | High |
| Cursor parent uses routing by default | Documented conflict / effectively **Missing** in Cursor adapter path | High |
| Requested≠resolved recording | Implemented and verified in fixtures | High |
| Live cost/latency savings | Missing / blocked | High |

---

## 5. Context Management Findings

### 5.1 Baseline handoff minimization (`handoff-v1`)

**Fact:** Minimum inline context per phase; paths for full artifacts; forbid pasting full prior reports (`handoff-contract.md` L19–68; `lifecycle.md` L112).

**Fact:** `task-state.md` must not duplicate full outputs (`handoff-contract.md` L128).

**Status:** **Documented only** for actual prompt size — enforcement is parent discipline.

### 5.2 Context optimization (`context-optimization-v1`)

**Fact:** `assembleContextPackage`, budgets, AC ID refs, working summaries (`context-assembler.mjs`; `context-policy.md`).

**Fact:** Does **not** control host prompt unless adapter enforces packing (`context-policy.md` L7–9, L29–33).

**Fact:** Preferred budgets apply only when measurable token data provided; never invent counts; mandatory overflow → `BLOCKED` (`context-policy.md` L52–54; assembler budget helpers ~L353+).

**Cursor adapter:** may calculate package before Task prompts (`cursor.md` L47).

**Tests:** `context-assembler-self-test.mjs` labels fixture tokens as not real telemetry (header + Phase 7 I).

### 5.3 Efficiency risks (context)

| Risk | Evidence | Status |
| --- | --- | --- |
| Full conversation context to agents | Adapters say subagent does not see parent chat; still risk if parent pastes summaries | Mitigated by contract; not runtime-proven |
| Repeated instructions | Agents re-read canonical files by role; adapters point to same lifecycle | Expected instructional cost; not measured |
| Duplicated reports in prompts | Forbidden when handoff-v1; assembler prefers refs | Documented; packing unverified |
| AC text duplication | Assembler prefers AC IDs when enabled | Opt-in |

**Assumption:** Without `context-optimization-v1` + disciplined parent packing, consumers likely still over-inline.

---

## 6. Execution and Parallelism Findings

### 6.1 Sequential writers (required)

**Fact:** Do not run two writers on the same files concurrently; Implementer and Test Engineer both write — keep sequential (`lifecycle.md` L118). Orchestration engine: “no parallel writer execution” (`orchestration-engine.md` L50).

**Recommendation boundary:** Do **not** parallelize Implementer ∥ Review ∥ Test ∥ UI for the same task.

### 6.2 Allowed parallelism

**Fact:** “Independent read-only lookups may run in parallel” (`lifecycle.md` L118).

**Missing:** No calculator schedules parallel read-only fan-out; left to parent judgment.

### 6.3 Background execution

**Fact:** Cursor adapter requires `run_in_background` false (`cursor.md` L43) — stages wait for results before advancing.

### 6.4 Duplicate test execution

**Fact:** Implementer optional smoke ≠ Test Engineer gate (`lifecycle.md` L53–54; `verification-gates.md` L18; test-engineer agent forbids narrowing for tokens).

**Risk:** Smoke + full Test Engineer suite can duplicate work — **by design for independence**, not a bug. Efficiency improvement must not collapse independence.

**Rework path:** On test FAIL, Implementer → Review (if prod changes) → retest affected checks (`verification-gates.md` L27–31) — necessary sequential rework, not accidental duplication.

### 6.5 Unnecessary sequential work?

Within a single gated task, stage order is intentionally sequential for evidence integrity. Safe efficiency wins are more likely:

- Parallel **read-only** investigation lookups inside Investigator (parent/tool level)
- Avoiding re-paste of prior reports
- Skipping UI stage when `NOT APPLICABLE` with evidence (`verification-gates.md` L24)
- Not re-running unaffected stages after scoped rework (engine invalidates only downstream — `orchestration-engine.md` L56–58)

---

## 7. Verification and Quality Gate Findings

### 7.1 Gates

**Fact:** Entry/exit gates table in `verification-gates.md` L13–24; statuses PASS/FAIL/BLOCKED; no progression on FAIL/BLOCKED (L11).

**Fact:** Final status vocabulary READY FOR QA / BLOCKED / NOT READY with strict criteria (`lifecycle.md` L167–187).

### 7.2 Final verification

**Without integrity:** Parent writes `06-delivery.md` after required reports (`lifecycle.md` L71).

**With `handoff-integrity-v1`:** Independent recomputation of hashes, predecessors, stale evidence (`handoff-integrity.md` L59–73). Agent PASS insufficient alone.

**With orchestration:** `readyForFinalVerification` / `taskComplete` computed in `evaluateWorkflow` (`orchestration-engine.mjs` L748–758).

### 7.3 UI review

Conditional; unjustified N/A rejected in Phase 7 B fixtures.

### 7.4 Status

Gate **contracts** are Implemented and verified in validate/self-tests/Phase 7 simulations. Gate **enforcement at host** remains instructional (**Documented only** / host-dependent).

---

## 8. Observability and Handoff Findings

### 8.1 What exists

| Signal | Where | Verified? |
| --- | --- | --- |
| Stage reports + handoff fields | `.agentic/tasks/...` Markdown | Contract + templates |
| Task state index | `task-state.md` (+ optional JSON) | Contract + engine tests |
| Artifact SHA-256 | handoff-integrity | Policy/self-tests |
| Routing provenance fields | integrity + model-routing | Fixtures; values often `unavailable` |
| Escalation audit | `escalationAudit` | Policy/self-tests |
| Phase 7 results JSON | `ai/phase7-qualification-results.json` | Local qualification evidence |
| Execution metrics dashboard / cost ledger | — | **Missing** |
| Automatic detection of duplicate work / prompt bloat | — | **Missing** |

### 8.2 Handoff verification

**Instructional:** Next agent must validate prior artifacts before start (`handoff-contract.md` L101–105).

**Calculator:** `inspectArtifacts` / invalidOrStaleResults in `evaluateWorkflow` (`orchestration-engine.mjs` L704–712).

**Integrity:** Hash mismatch / missing required artifacts block final verification.

**Gap:** Without opt-in integrity + orchestration, handoff verification is mostly agent diligence.

### 8.3 Logging

No dedicated orchestrator logger. Observability is file artifacts + console self-test output. **Missing** structured run metrics (stage duration, model id, tokens, retries) as a first-class export format beyond provenance fields that default to unavailable.

---

## 9. Existing Tests and Evidence

### 9.1 Focused self-tests (kit)

| File | Scope |
| --- | --- |
| `ai/agent-registry-self-test.mjs` | Registry contracts |
| `ai/orchestration-engine-self-test.mjs` | Transitions, resume, rework |
| `ai/handoff-integrity-self-test.mjs` | Hashes, final verification helpers |
| `ai/model-routing-self-test.mjs` | Selection/fallback/provenance (mocked catalog) |
| `ai/escalation-engine-self-test.mjs` | Decisions/budgets |
| `ai/context-assembler-self-test.mjs` | Packages/budgets (fixture tokens) |
| `ai/phase7-qualification-self-test.mjs` | Scenarios A–I composition (215/215 PASS per report) |
| `ai/portability-self-test.mjs` | Install copy, no auto-enable opt-ins, capability deps |
| `ai/validate.mjs` | Static instruction + capability closure validation |

### 9.2 Prior qualification evidence

`ai/phase7-qualification-report.md` (2026-12-14): **PASS WITH LIMITATIONS — RUNTIME QUALIFICATION PENDING**. Explicitly does not prove independent subagents, Codex routing, or real token savings.

### 9.3 What Phase 0 did **not** re-run

This audit did not re-execute the self-test suite (read-only investigation). Prior report claims are cited as **existing evidence**, not re-verified here.

**Verification method for this audit:** static inspection of sources, adapters, policies, and prior reports.

**Confidence:** High for architecture facts; medium for “tests still green” without re-run.

### 9.4 Acceptance coverage gaps for orchestration efficiency

- No measured before/after token or cost baselines for real Task prompts  
- No host harness asserting Cursor `model` parameter equals `resolvedModel`  
- No harness asserting Codex spawn parameters  
- No consumer profile in this kit root to demonstrate enabled capabilities end-to-end on a product app  

---

## 10. Identified Problems

Problems are ordered by impact on efficiency / reliability / observability / cost. Each lists classification and confidence.

### P1 — Parent integration gap (calculators unused unless disciplined)

- **Fact:** Engines do not spawn; adapters describe loops (`orchestration-engine.md` L15–17; `codex.md` L25–39).
- **Impact:** Consumers can install files and still run ad-hoc single-agent flows with full context paste.
- **Status:** Architectural by design; efficiency gap in practice.
- **Confidence:** High.

### P2 — Cursor adapter vs model-routing contract mismatch

- **Fact:** `cursor.md` L43 defaults Task `model` to omit/inherit; `codex.md` L53–65 instructs `selectModelAndEffort` when enabled.
- **Impact:** Even with `model-routing-v1` enabled, Cursor parents may never apply per-agent models.
- **Status:** Documented inconsistency / partial missing integration.
- **Confidence:** High.

### P3 — Runtime model availability and GPT-6 candidates unverified

- **Fact:** Policy uses `gpt-6-luna` / `gpt-6-sol`; runtime status explicitly unverified (`model-routing.json` L20–24).
- **Impact:** Fallback/BLOCKED paths unproven on real catalogs; risk of routing BLOCKED or silent host inheritance.
- **Status:** Blocked by runtime limitations.
- **Confidence:** High.

### P4 — Context package ≠ host prompt

- **Fact:** Assembler does not pack prompts (`context-policy.md` L7–9).
- **Impact:** Token waste can persist despite “optimized” packages.
- **Status:** Implemented calculator; enforcement missing.
- **Confidence:** High.

### P5 — Observability defaults to `unavailable`

- **Fact:** Provenance forbids inventing usage; Phase 7 asserts usage unavailable not fabricated.
- **Impact:** Cost-aware routing/escalation cannot use real economics yet.
- **Status:** Missing telemetry bridge.
- **Confidence:** High.

### P6 — Opt-in capabilities off by default

- **Fact:** Installer does not auto-enable Phases 2–6 engines (`README.md` L55; portability checks).
- **Impact:** Efficiency features inactive in typical fresh installs.
- **Status:** Intentional compatibility; activation is an operational gap.
- **Confidence:** High.

### P7 — Dual Markdown + JSON state increases process overhead

- **Fact:** JSON state additive; Markdown preserved (`orchestration-engine.md` L25).
- **Impact:** Parent must maintain two representations when orchestration enabled — reliability risk if only one updated.
- **Status:** Implemented tradeoff.
- **Confidence:** Medium-High.

### P8 — No automated detection of repeated stage work

- **Missing:** Metrics for retries, identical-route retries (policy budgets exist in escalation engine, but no live aggregator).
- **Impact:** Excessive retries possible if parent ignores `decideEscalation` budgets.
- **Confidence:** High.

### P9 — Kit root lacks project profile

- **Fact:** No `ai/project/profile.json` at kit root.
- **Impact:** This repo cannot demonstrate a fully enabled consumer profile without fixtures; lifecycle bootstrap for app edits expects a profile.
- **Status:** Expected for kit source; note for auditors.
- **Confidence:** High.

### Non-problems (do not “fix”)

- Sequential Implementer → Review → Test is **required** for independence, not an accidental inefficiency.
- Implementer smoke + Test Engineer suite duplication is **intentional**.
- Claiming parallel stage execution for writers would **violate** lifecycle.

---

## 11. Prioritized Improvement Recommendations

Recommendations only — **not approved for implementation**.

### R1 — Highest leverage, smallest safe change: align Cursor adapter with routing/context when capabilities enabled

- When `model-routing-v1` enabled: parent should call `selectModelAndEffort` and pass Task `model` (and effort if API supports) per Codex contract.
- When disabled: keep inherit.
- Distinguish clearly in adapter text.
- **Depends on:** confirming Cursor Task API accepts the policy model IDs.
- **Risk:** Low to docs/adapter; runtime still host-bound.

### R2 — Consumer activation playbook (docs-only first)

- Document recommended capability sets for efficiency (e.g. handoff + gates + registry + integrity + context; add routing/escalation when host supports models).
- Do **not** auto-enable in installer (preserves compatibility).

### R3 — Parent checklist / thin orchestrator prompt template

- Enforce minimum-inline handoff fields, artifact path passing, Single-agent fallback labeling, and calculator call order (evaluate → route → escalate decide → assemble context → spawn → persist → verify).
- Prefer a template under `ai/templates/` rather than a new agent role unless needed.

### R4 — Provenance capture bridge

- Define how Cursor/Codex parents map host-exposed usage/latency into integrity provenance without invention.
- If host exposes nothing, keep `unavailable` (already correct).

### R5 — Runtime qualification harness (separate phase)

- Codex catalog + spawn + fallback.
- Cursor Task model parameter echo.
- Optional measured prompt size before/after context packing on a fixture task.
- **Do not** claim savings without measurements.

### R6 — Optional consolidation of duplicated stage constants

- Noted in Phase 7 as medium non-blocking (`phase7-qualification-report.md` L214). Defer unless drift appears.

### R7 — Avoid

- Parallelizing gated writer stages.
- Collapsing Review/Test into Implementer for “cost.”
- Inventing token/cost numbers.
- Auto-migrating Markdown tasks to JSON.
- Assuming GPT-6 IDs exist in every runtime.

---

## 12. Proposed Implementation Phases

Suggested sequencing **after** explicit approval of Phase 0. Names distinguish from historical ADK Phases 1–7.

| Phase | Goal | Primary artifacts | Exit criteria |
| --- | --- | --- | --- |
| **0** | Baseline audit (this document) | `docs/audits/efficiency-initiative/phase-0-baseline-audit.md` | Complete; no code changes |
| **1** | Adapter & parent-contract consistency | `ai/adapters/cursor.md` (+ possibly shared parent checklist); tests in `validate.mjs` if needed | Cursor/Codex agree when routing/context enabled; legacy inherit preserved |
| **2** | Opt-in consumer enablement guide + fixture profile | docs + QA fixture with full efficiency caps | Documented activation path; portability still no auto-enable |
| **3** | Context packing discipline | Parent template using `assembleContextPackage`; optional validate hooks | Fixture shows package→prompt mapping rules; no invented tokens |
| **4** | Runtime qualification | Harness + report under docs/audits | Measured model apply / fallback / provenance samples **or** explicit blocked labels |
| **5** | Observability export | Optional run-summary schema (stage, model requested/resolved, durations, usage if any, retries) | Schema + self-test; still no invented metrics |
| **6** | Policy tuning (only with data) | overrides / complexity signals / budgets | Changes backed by Phase 4–5 evidence |

**Smallest safe first implementation step after approval:** Phase 1 (adapter alignment) — documentation/contract only if Task API support is uncertain.

---

## 13. Risks and Compatibility Considerations

| Risk | Mitigation already in kit | Residual risk |
| --- | --- | --- |
| Breaking legacy installs | Opt-in capabilities; no auto-enable | Low if installer policy preserved |
| Silent model substitution | Forbidden in policy; fallbackReason required | Host may still ignore ADK and inherit |
| False claims of independent agents | Lifecycle + validate anti-patterns | Parent still might misreport |
| Dual state drift (md vs json) | Additive design; integrity hashes | Medium without orchestration+integrity |
| Over-minimizing context | Assembler preserves mandatory; BLOCKED on overflow | Parent might still truncate manually |
| Vehicle Inspection / other apps | Out of scope for this audit | Do not couple kit changes to app repos without approval |
| Dirty QA fixtures | Phase 7 noted `.qa/final-assessment/git/03-dirty` and `15-existing-dirty-task` | Pre-existing dirty markers may appear in `git status`; do not “clean” casually |

---

## 14. Open Questions and Runtime Limitations

### Open questions

1. Does the current Cursor Task tool API accept the candidate model IDs in `model-routing.json`, and does it expose resolved model identity after spawn?
2. Does Cursor expose per-subagent token usage or latency to the parent in a stable form?
3. Should `modelRoutingPolicyRef` in the registry become operative when `model-routing-v1` is enabled, or remain a pointer only?
4. What is the recommended default capability set for **new** consumer installs that want efficiency without Codex?
5. Is a dedicated `orchestrator` custom agent desirable, or should the parent session remain the orchestrator?
6. For cost-aware escalation, what signal replaces missing cost telemetry (proxy: effort level, failure counts only)?

### Runtime limitations (explicit)

| Limitation | Label |
| --- | --- |
| Codex catalog, spawn-time model/effort, sandbox enforcement | **NOT VERIFIED — CODEX RUNTIME UNAVAILABLE** |
| Cursor Task spawn fidelity / permission hard-lock | Host-dependent; not proven by ADK calculators |
| Real token savings from context optimization | Not measured; fixture tokens only |
| Cross-host context API parity (Cursor vs Codex) | Documented as non-identical; unverified |
| Independent multi-agent execution | Instructional; claim only with launch+result evidence |
| Kit root profile-driven E2E on this repo | No root `ai/project/profile.json` |

---

## Appendix A — Evidence index (high-signal paths)

| Topic | Path |
| --- | --- |
| Lifecycle / modes / parallel rule | `ai/core/lifecycle.md` |
| Handoff minimum context | `ai/core/handoff-contract.md` |
| Gates | `ai/core/verification-gates.md` |
| Registry | `ai/core/agent-registry.json` |
| Orchestration calculator | `ai/lib/orchestration-engine.mjs`, `ai/core/orchestration-engine.md` |
| Model routing | `ai/lib/model-routing.mjs`, `ai/core/model-routing.json`, `ai/core/model-routing.md` |
| Escalation | `ai/lib/escalation-engine.mjs`, `ai/core/escalation-engine.md` |
| Context | `ai/lib/context-assembler.mjs`, `ai/core/context-policy.md` |
| Integrity | `ai/lib/handoff-integrity.mjs`, `ai/core/handoff-integrity.md` |
| Cursor parent | `ai/adapters/cursor.md` |
| Codex parent | `ai/adapters/codex.md` |
| Prior E2E qualification | `ai/phase7-qualification-report.md` |
| Authority map | `ai/README.md` |

## Appendix B — Audit process notes

- **Single-agent investigation** (no delegated Task subagents used for this audit).
- **Read-only:** only new file intended: this report under `docs/audits/efficiency-initiative/`.
- Did not access or modify `vehicle-inspection-frontend`.
- Did not create branches, commits, tags, or releases.
- Distinguishes facts / assumptions / recommendations throughout.

---

**Phase 0 complete. Stop here pending explicit approval before any implementation.**
