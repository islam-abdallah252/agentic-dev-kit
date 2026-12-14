# Handoff integrity

Applies only when `ai/project/profile.json` enables `handoff-integrity-v1`.

## Purpose

Strengthen evidence integrity without replacing existing contracts:

- `handoff-v1` Markdown reports and task state remain readable and authoritative for human review.
- `agent-registry-v1` remains the role-identity foundation.
- `orchestration-engine-v1` remains the transition calculator when enabled.

`ai/lib/handoff-integrity.mjs` adds artifact identity hashing, structured stage handoffs, runtime provenance recording, context manifests, and independent final verification.

## Capability activation

`handoff-integrity-v1` is opt-in. Merely possessing these files does not activate it. It requires `handoff-v1`, `verification-gates-v1`, and `agent-registry-v1`. Profiles without the capability keep existing behavior. Installation and update remain transactional; the capability is not auto-enabled.

Do not silently migrate Markdown-only task state into structured handoff JSON.

## Artifact identity

Every integrity-tracked artifact records:

- relative path
- artifact type
- revision
- SHA-256 of the actual artifact bytes
- required or optional classification
- producing stage
- task identity

Hashes are calculated from real bytes. Missing, corrupted, mismatched, or stale **required** artifacts are rejected. Optional artifacts may be absent without failing integrity.

A matching hash proves byte identity only. It does **not** prove semantic correctness or that an agent executed.

## Structured stage handoff

Template: `ai/templates/stage-handoff.json`.

A versioned handoff between stages includes task id, stage id, agent id, stage result, input and output artifact references with hashes and revisions, acceptance-criteria references, findings, unresolved issues, blocked reasons, verification evidence, and runtime provenance fields when available.

Keep Markdown reports. The JSON handoff references them by path and must not duplicate large report bodies.

## Provenance

Record requested model, resolved model, requested reasoning effort, resolved reasoning effort, runtime/session/thread id, start/end timestamps, and usage metrics **only when the runtime exposes them**. Unavailable values must be explicit (`unavailable` or `unknown`).

Never infer model identity from TOML declarations or parent configuration. Never invent token usage. When `model-routing-v1` is enabled, record fallback and escalation reasons from the routing decision; otherwise leave those fields explicitly unavailable. When `dynamic-escalation-v1` is also enabled, attach an additive `escalationAudit` record that distinguishes fallback, escalation, retry, rework, and blocked events, including budget before/after and attempt references when known. Unavailable runtime metadata remains explicit.

## Context manifest

Template: `ai/templates/context-manifest.json`.

For every stage, describe required and optional input artifacts, relevant acceptance criteria, required instructions, context exclusions, and expected output artifacts.

A manifest does not guarantee the runtime sends only those files unless the parent integration enforces it. It does not select models or pack context automatically.

## Final verification

When enabled, final verification independently recomputes:

- required stage completion
- conditional applicability
- valid predecessor results
- current artifact hashes and revisions
- stale evidence
- missing reports
- unresolved blockers
- rework invalidation
- final task eligibility

An agent `PASS` is never sufficient by itself. When completion is blocked, the verifier returns a precise reason.

## Parent integration

See `ai/adapters/codex.md`. The parent remains responsible for spawning agents, persisting Markdown and JSON artifacts, and supplying runtime provenance only when the host exposes it.
