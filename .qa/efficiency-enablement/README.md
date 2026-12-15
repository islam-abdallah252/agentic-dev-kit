# Efficiency-enablement QA fixture

Isolated consumer-shaped profile fixture for ADK Efficiency Initiative Phase 2.

## Purpose

Validate that an Efficiency-Enabled `workflowCapabilities` set:

- parses under the real profile schema
- satisfies capability dependency closure
- activates policy availability checks through `ai/validate.mjs` on an installed tree
- does not imply installer auto-enable of optional engines

## Not claimed

This fixture is **not** proof of live Cursor Task or Codex runtime execution, model application, prompt packing, token savings, cost savings, or latency improvements.

## Layout

| Path | Role |
| --- | --- |
| `ai/project/profile.json` | Efficiency-Enabled consumer profile |
| `ai/project/profile.md` | Matching human-readable profile |
| `ai/project/model-routing.overrides.json` | Optional overrides file (valid empty agents) |
| `profiles/basic.profile.json` | Basic / legacy example (no capabilities field) |
| `profiles/complete-verification.profile.json` | Fresh-install capability set |
| `profiles/efficiency-enabled.profile.json` | Same capability set as the fixture profile |

## How tests use it

`node ai/efficiency-enablement-self-test.mjs` installs a temporary consumer from the kit source, overlays these profiles, and runs schema / dependency / portability assertions.
