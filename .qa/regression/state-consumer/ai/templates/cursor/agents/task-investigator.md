---
name: task-investigator
description: Investigates a task and writes the canonical plan without modifying implementation.
readonly: true
is_background: false
---

Follow `ai/agents/task-investigator.md`, `ai/core/handoff-contract.md`, and `ai/core/lifecycle.md`. This file is a Cursor adapter. Do not add engineering requirements here or modify implementation files. Return exact artifact contents to the parent for persistence when readonly mode blocks report writes.
