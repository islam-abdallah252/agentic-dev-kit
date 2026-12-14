# Changelog

All notable releases of the Agentic Dev Kit (`agentic-dev-kit`) are recorded here.
The kit release version is `package.json` `version` and must match `ai/CORE_VERSION`.

## 2.1.0

### Added

- **Agent Registry & Contracts (`agent-registry-v1`)** — machine-readable role identities and workflow contracts in `ai/core/agent-registry.json`, with validation helpers. Fresh installs/updates enable this capability by default. Registry permission fields remain instructional declarations, not guarantees of runtime isolation.
- **Orchestration & Workflow Engine (`orchestration-engine-v1`)** — opt-in deterministic transition calculator (`ai/lib/orchestration-engine.mjs`). It computes permitted transitions, resume points, and rework invalidation; it does not spawn agents or execute commands.
- **Handoff & Verification Integrity (`handoff-integrity-v1`)** — opt-in artifact identity hashes, structured stage handoffs, provenance recording, context manifests, and independent final-verification helpers.
- **Model Routing & Selection (`model-routing-v1`)** — opt-in parent-controlled model and reasoning-effort policy with complexity escalation and deterministic fallback selection helpers.
- **Dynamic Escalation & Retry Control (`dynamic-escalation-v1`)** — opt-in bounded escalation, retry, rework, and blocked decision helpers that build on `model-routing-v1`.
- **Context Optimization & Token Efficiency (`context-optimization-v1`)** — opt-in stage context-package calculator (AC-ID references, preferred budgets, working summaries) that builds on `handoff-integrity-v1`.
- **Automated Qualification** — Phase 7 deterministic qualification harness and evidence (`ai/phase7-qualification-self-test.mjs`, report, and results JSON) covering architecture, install/update/capability, failure-injection, and labeled non-claims for unverified runtime behavior.
- **Documentation-first engineering checks** — discovery, update, and drift duties across lifecycle, agents, evidence, and handoff, with matching validator contracts.
- **Universal security baseline** — canonical security responsibilities, safe evidence handling, agent duties, and validator security contracts.
- **Design QA improvements** — design/reference traceability and visual evidence guidance with Design QA validator contracts.
- **Installer recovery and workflow consistency** — journal v2 with hash-verified interrupted-update recovery, clearer handoff/lifecycle/test-evidence wording, and portability regression coverage for recovery paths.
- **Packaging allowlist** — `package.json` `files` ships `ai/`, `.codex/agents/`, `AGENTS.md`, `rules/ticket-branch.md`, and `README.md`, excluding development fixtures such as `.qa`.

### Capability activation

- Fresh installs and successful updates write `workflowCapabilities: ["handoff-v1", "verification-gates-v1", "agent-registry-v1"]`.
- `orchestration-engine-v1`, `handoff-integrity-v1`, `model-routing-v1`, `dynamic-escalation-v1`, and `context-optimization-v1` are **copied but not auto-enabled**. Enable them explicitly in the project profile according to documented dependency rules.
- Capabilities are never inferred from a newer global kit, adapter, conversation, or a file that happens to exist.

### Limitations (do not over-claim)

- Codex runtime spawn, model routing, escalation, and sandbox behavior remain **NOT VERIFIED**.
- Orchestration tests are deterministic simulations of calculator decisions, not proof of independent subagent execution.
- Context token metrics in qualification fixtures are fixtures, not measured production savings.
- Host-dependent Cursor Task spawn, permission enforcement, prompt packing, and real token usage are not proven by kit self-tests.
- Possessing engine/policy files does not activate them; adapters and the parent host remain responsible for runtime execution.

## 2.0.0

### Highlights

- Handoff contract (`handoff-v1`) and verification gates (`verification-gates-v1`) for artifact-backed stage progression.
- Region-owned `AGENTS.md` customization (managed kit region + preserved project region).
- Installer ownership evidence, conflict reporting, and update/migration workflow.
- Portable validation and self-test coverage for install and policy contracts.

### Notes

- Historical release. See git tag `v2.0.0` and commit history for the full file set at that point.
