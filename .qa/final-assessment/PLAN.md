# Phase A initial QA plan

Request source: attached Complete End-to-End QA, Cross-Platform Compatibility & Git Workflow Verification task, 2026-12-08.

1. Preserve existing kit changes and prior `.qa` artifacts. Write new QA evidence only under `.qa/final-assessment/`.
2. Review canonical Core, roles, adapters, branch helpers/guard, installer, validator and previous evidence. Record inconsistencies against the latest request.
3. Rerun existing validator/selftests and isolated semantic task-state probes. Reuse prior actual runtime evidence explicitly; do not relabel it as a new run.
4. Execute branch naming and safety probes in disposable repositories only. No commits, pushes, deletion/renaming of existing branches, or primary checkout switches. Use pre-existing historical Git objects to seed fixtures where necessary.
5. Inspect actual agent registration/runtime metadata and attempt supported discovery, distinguishing fallback, parent invocation and automatic successor invocation. Check Cursor availability independently.
6. Assess installer/historical compatibility using retained regression coverage; test missing project documentation where feasible.
7. Produce overall, runtime, Git, platform, backward compatibility, regression and readiness reports with exact commands/results and a prioritized remediation proposal.
8. Stop before Phase B: kit modifications require approval of the concrete remediation scope. No fixes during Phase A.

Known environment: kit source intentionally has no consumer project profile. Existing QA fixture profile is available for reproducible runtime tests. User prohibits all Git delivery operations.
