# Trusted runner verifier

`verifyRunner(manifestJson, currentAttempt, observations)` evaluates a single attempt and returns the existing qualification preflight result. Supply the manifest as JSON text. The other two inputs must be inert data authenticated by the supervisor and kept outside probe and manifest control. This module checks consistency and eligibility. The future integration must establish provenance before invoking it. No adapter or execution entry point is included.

| Input | Required evidence |
| --- | --- |
| Current attempt | Schema version, runner identity and runtime, independently pinned A and B root, volume, filesystem, mount and resource IDs, expected probe and teardown authority IDs, and supervisor freshness window `notBeforeMs` through `nowMs`. |
| Snapshot | Schema version and `capturedAtMs`, runner identity and dedicated fresh guest classification, both allocation, mount and root records, effective probe permissions, and supervisor teardown binding. |
| Manifest | The A2.1.4.1 schema. Its provider, runner class, attempt, revision, runtime, fixture IDs and filesystem, ownership and permission declarations must agree with the verifier's contract observation. |

The supervisor must set the freshness cutoff at or after the current attempt's start and choose a window appropriate to its evidence lifetime. The snapshot timestamp must cover the whole observation. If metadata comes from separate sources, the adapter must establish that it represents the same current attempt and environment. Supply boundary counts only from complete observations of each expected root and its path boundaries. Effective probe access must account for inherited access and indirect control. Missing or uncertain observations must be omitted or marked unknown so the verifier will block.

The verifier checks supported provider and runner class, attempt and instance identity, revision and runtime, distinct private guest-local allocations, direct mount identity, and root correspondence. It requires zero developer-path matches, links, reparse points, and unexpected crossings. It also requires that the restricted probe can reach the expected fixture roots and has no runner control, volume management, developer-path, or unrelated-resource access. Teardown evidence must bind the supervisor and provider VM disposal to the attempt, instance, owner and both resources, including on interruption.

APFS, ext4, XFS and NTFS are exercised with synthetic metadata using the contract's platform mappings. Platform-specific collection, authentication and teardown behavior require live evidence in a later phase. A preflight `PASS` establishes that the supplied evidence satisfied these checks. Live qualification remains blocked.
