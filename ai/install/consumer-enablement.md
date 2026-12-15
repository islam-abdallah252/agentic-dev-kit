# Consumer enablement guide

How a consumer project enables ADK workflow capabilities correctly.

This guide documents **profile configuration and policy availability**. It does **not** prove live Cursor Task or Codex spawn, model application, prompt packing, token savings, cost savings, or latency improvements. Installation alone does **not** activate optional efficiency engines.

Canonical schema: `ai/project/SCHEMA.md`. Installer defaults: `ai/install/README.md`. Lifecycle modes: `ai/core/lifecycle.md`.

## Capability identifiers (exact)

Use only these strings in `ai/project/profile.json` → `workflowCapabilities`:

| ID | Role |
| --- | --- |
| `handoff-v1` | Artifact-backed handoffs |
| `verification-gates-v1` | Complete gated verification (requires `handoff-v1`) |
| `agent-registry-v1` | Declarative role contracts (no sequence change by itself) |
| `orchestration-engine-v1` | Opt-in transition / resume / rework calculator |
| `handoff-integrity-v1` | Opt-in hashes, structured handoffs, independent final verification |
| `model-routing-v1` | Opt-in model / effort selection policy |
| `dynamic-escalation-v1` | Opt-in escalation / retry / rework / block budgets |
| `context-optimization-v1` | Opt-in stage context package calculator |

Do not invent capability IDs. `node ai/validate.mjs` rejects unknown values and incomplete dependency sets.

## Recommended capability levels

### A. Basic Workflow (legacy)

**Intent:** Minimal configuration. Preserve legacy behavior.

**Configuration:** omit `workflowCapabilities`, or set `"workflowCapabilities": []`.

**Sequence:** Implementer → Code Reviewer → Test Engineer → delivery (see **Legacy installation sequence** in `ai/core/lifecycle.md`).

**Optional efficiency engines:** not required and not active.

**Architecture note:** There is no dedicated “basic” capability ID. Basic mode is the absence of declared capabilities. That is intentional and supported.

### B. Complete Verification

**Intent:** Full Investigator → Implementer → Reviewer → Test Engineer → conditional UI Reviewer → Final Verification path with quality gates.

**Configuration (matches fresh-install defaults):**

```json
"workflowCapabilities": [
  "handoff-v1",
  "verification-gates-v1",
  "agent-registry-v1"
]
```

**Required for the gated sequence:** `handoff-v1` and `verification-gates-v1`.  
**Included by installer default:** `agent-registry-v1` (declarative; does not change role order).

**Optional efficiency engines:** still off.

### C. Efficiency-Enabled Workflow

**Intent:** Complete Verification plus the existing orchestration, integrity, model-routing, dynamic-escalation, and context-optimization calculators.

**Configuration:**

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

Array order does not change validation. Co-presence of required dependencies does. Recommended human activation order:

1. Base: `handoff-v1` → `verification-gates-v1` → `agent-registry-v1`
2. Calculators that need the base three: `orchestration-engine-v1`, `handoff-integrity-v1`, `model-routing-v1`
3. Dependent opt-ins: `dynamic-escalation-v1` (needs `model-routing-v1`), `context-optimization-v1` (needs `handoff-integrity-v1`)

## Capability dependencies

| Capability | Requires |
| --- | --- |
| `verification-gates-v1` | `handoff-v1` |
| `orchestration-engine-v1` | `handoff-v1`, `verification-gates-v1`, `agent-registry-v1` |
| `handoff-integrity-v1` | `handoff-v1`, `verification-gates-v1`, `agent-registry-v1` |
| `model-routing-v1` | `handoff-v1`, `verification-gates-v1`, `agent-registry-v1` |
| `dynamic-escalation-v1` | base three + `model-routing-v1` |
| `context-optimization-v1` | base three + `handoff-integrity-v1` |

Missing a required dependency → `node ai/validate.mjs` fails. Unknown capability IDs → validation fails.

## Where configuration belongs

| Concern | Location | Owner |
| --- | --- | --- |
| Capability activation | `ai/project/profile.json` → `workflowCapabilities` | Consumer |
| Human explanation of the same profile | `ai/project/profile.md` | Consumer (keep in sync) |
| Model routing project overrides | `ai/project/model-routing.overrides.json` (optional) | Consumer; only when `model-routing-v1` is enabled |
| Escalation project overrides | `ai/project/escalation.overrides.json` (optional) | Consumer; only when `dynamic-escalation-v1` is enabled |
| Kit defaults / policies | `ai/core/*.json`, `ai/lib/*.mjs` | Kit (do not fork casually) |
| Override templates | `ai/templates/model-routing.overrides.json`, `ai/templates/escalation.overrides.json` | Kit templates to copy |

The installer does **not** copy the kit’s `ai/project/profile.json`. Consumer profiles are created or left in place by install/update rules in `ai/install/README.md`.

## Copy-ready profile examples

Values other than `workflowCapabilities` must still satisfy `ai/project/SCHEMA.md`. Examples below use verified placeholder facts suitable for a non-product QA consumer.

### Basic (legacy — omit capabilities)

```json
{
  "coreVersion": "2.1.1",
  "project": {
    "name": "example-consumer",
    "type": "library"
  },
  "packageManager": "npm",
  "tickets": {
    "provider": "none",
    "required": false
  },
  "commits": {
    "convention": "unknown",
    "ticketRequired": "unknown",
    "headerPattern": ""
  },
  "branch": {
    "base": "unknown"
  },
  "activeProfiles": []
}
```

### Complete Verification (installer default capability set)

```json
{
  "coreVersion": "2.1.1",
  "workflowCapabilities": [
    "handoff-v1",
    "verification-gates-v1",
    "agent-registry-v1"
  ],
  "project": {
    "name": "example-consumer",
    "type": "library"
  },
  "packageManager": "npm",
  "tickets": {
    "provider": "none",
    "required": false
  },
  "commits": {
    "convention": "unknown",
    "ticketRequired": "unknown",
    "headerPattern": ""
  },
  "branch": {
    "base": "unknown"
  },
  "activeProfiles": []
}
```

### Efficiency-Enabled

```json
{
  "coreVersion": "2.1.1",
  "workflowCapabilities": [
    "handoff-v1",
    "verification-gates-v1",
    "agent-registry-v1",
    "orchestration-engine-v1",
    "handoff-integrity-v1",
    "model-routing-v1",
    "dynamic-escalation-v1",
    "context-optimization-v1"
  ],
  "project": {
    "name": "example-consumer",
    "type": "library"
  },
  "packageManager": "npm",
  "tickets": {
    "provider": "none",
    "required": false
  },
  "commits": {
    "convention": "unknown",
    "ticketRequired": "unknown",
    "headerPattern": ""
  },
  "branch": {
    "base": "unknown"
  },
  "activeProfiles": []
}
```

Keep `coreVersion` equal to the installed `ai/CORE_VERSION`.

## Model-routing overrides

1. Enable `model-routing-v1` (with its dependencies) in `workflowCapabilities`.
2. Copy `ai/templates/model-routing.overrides.json` to `ai/project/model-routing.overrides.json` only when project defaults must differ from `ai/core/model-routing.json`.
3. Override known agent ids only (`task-investigator`, `implementer`, `code-reviewer`, `test-engineer`, `ui-reviewer`, `parent-final-verification`). Unknown agent ids are rejected.
4. Agent override entries replace the matching default entry entirely; supply a complete agent routing object when overriding an agent.
5. Parent adapters instruct calling `selectModelAndEffort` when the capability is enabled. Host spawn still must accept the selected model id. Candidate model ids are **not** runtime availability proof.

Minimal valid overrides file (no agent changes):

```json
{
  "schemaVersion": "1.0.0",
  "description": "Optional project-specific model-routing overrides.",
  "agents": {},
  "complexityCriteria": []
}
```

## Policy-only vs host-dependent

| Capability | Policy / calculator | Host-dependent runtime |
| --- | --- | --- |
| `handoff-v1` / `verification-gates-v1` | Contracts + gates docs | Parent must follow lifecycle |
| `agent-registry-v1` | Declarative contracts | Permission enforcement is instructional / host-dependent |
| `orchestration-engine-v1` | Transition calculator | Does not spawn agents |
| `handoff-integrity-v1` | Hash / handoff / final-verification helpers | Parent must persist and verify artifacts |
| `model-routing-v1` | Selection / fallback policy | Cursor/Codex must apply selected model; **runtime not qualified here** |
| `dynamic-escalation-v1` | Escalation decision policy | New invocations are parent-controlled; runtime not qualified |
| `context-optimization-v1` | Context package calculator | Does not pack the host prompt unless the parent does |

## What installation does and does not do

Fresh install / successful update writes:

```json
["handoff-v1", "verification-gates-v1", "agent-registry-v1"]
```

Engine **files** are copied. These capabilities are **not** auto-enabled:

- `orchestration-engine-v1`
- `handoff-integrity-v1`
- `model-routing-v1`
- `dynamic-escalation-v1`
- `context-optimization-v1`

Existing consumer `ai/project/profile.json` / `profile.md` remain consumer-owned. Re-install without `--update` leaves an existing profile in place (except the documented `branch.base: "unknown"` refresh rule). Updates preserve consumer customizations under the ownership rules in `ai/install/README.md`. Missing optional override files do not break legacy or Complete Verification consumers.

## How to verify intended capabilities are active

1. Open `ai/project/profile.json` and confirm the expected `workflowCapabilities` list.
2. Confirm `coreVersion` matches `ai/CORE_VERSION`.
3. Run `node ai/validate.mjs` (or `node ai/validate.mjs --root /path/to/consumer`).
4. Confirm optional override files exist only when you intentionally created them.
5. Confirm engine files exist under `ai/lib/` and `ai/core/` after install (presence ≠ enabled).
6. For Efficiency-Enabled parents: follow `ai/adapters/cursor.md` or `ai/adapters/codex.md` parent sequence when those capabilities are listed.

Validation success means **schema + dependency closure + policy files**. It does **not** mean Cursor/Codex executed the calculators or applied models.

## Missing or unsupported capability behavior

| Situation | Result |
| --- | --- |
| Unknown capability id | `validate.mjs` fails |
| Opt-in enabled without dependencies | `validate.mjs` fails |
| Opt-in omitted | Engines stay inactive (`DISABLED` / `INHERIT` / legacy path); consumer remains valid |
| Model unavailable in a provided catalog | Routing policy returns `BLOCKED` (not execution `FAIL`) when the parent calls the calculator |
| Host cannot apply selected model | Parent must not claim successful routing; record evidence or block per adapter contract |

## Isolated QA fixture

Kit-source fixture (not a product consumer): `.qa/efficiency-enablement/`.

It represents Efficiency-Enabled profile configuration for schema/dependency/portability checks. It is **not** proof of live Cursor or Codex runtime execution.

Focused tests: `node ai/efficiency-enablement-self-test.mjs`.

## Related documents

- `ai/project/SCHEMA.md` — profile field definitions
- `ai/install/README.md` — installer ownership and defaults
- `ai/install/QUICKSTART.md` — install commands
- `ai/core/lifecycle.md` — sequences and parent execution order
- `ai/adapters/cursor.md` / `ai/adapters/codex.md` — host parent contracts
- `docs/audits/efficiency-initiative/` — initiative phase reports
