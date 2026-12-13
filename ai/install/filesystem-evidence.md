# Filesystem evidence capture

Run the capture explicitly. It prints a JSON report to standard output.

```bash
node ai/install/filesystem-evidence.mjs --target /path/to/repository
node ai/install/filesystem-evidence.test.mjs
```

Production capture reads metadata only. It performs no filesystem mutation and runs no active probes. Ordinary installation and validation do not invoke capture. The validator's self-test runs the focused read-only evidence tests.

## Evidence fields

| Field | Source and scope |
| --- | --- |
| Runtime platform, architecture, and Node.js version | Current Node.js process |
| Working directory and target | Opaque labels for the process working directory and the selected target |
| `filesystem.type` | Linux `statfsSync` kernel filesystem type code for `<target-root>`, when available. The report does not guess a filesystem name from the code or the OS. |
| `filesystem.deviceId` | Directory metadata for `<target-root>` |
| `filesystem.transactionStorageDeviceId` | Directory metadata for the actual existing `<target-root>/.adk-transactions` |
| `filesystem.destinationParents` | The existing parent `<target-root>/ai/install` of the managed receipt. `bootstrap.mjs` includes the receipt in every install or update plan that reaches transaction application. The report identifies this single covered destination and marks the inventory incomplete. |
| `filesystem.sameDeviceTransactionStorageAndTargetParent` | Aggregate device qualification. A stable mismatch for the inspected destination is `FAILED`. A matching subset or missing observation leaves the aggregate `UNAVAILABLE`. |
| `filesystem.hardLinksSupported` and `filesystem.exclusiveNoClobber` | `NOT_APPLICABLE` to production capture. Use the separate disposable-environment qualification suite when available. |

`VERIFIED` identifies an observation supported by the stated source within the stated scope at capture time. `FAILED` identifies an observed device mismatch. `UNAVAILABLE` covers missing, inaccessible, ambiguous, changed, or incomplete observations. Diagnostics use operation names and normalized categories. Paths in the report use fixed labels and relative installer paths.

## Qualification limits

The installer builds the exact destination plan under its lock, after recovery. Production capture compares repeated metadata reads and rejects changes it detects. These reads are point-in-time samples and cannot establish an atomic snapshot. A1 still checks the actual destination parents at execution time.

Active qualification requires a separately authorized suite running against disposable targets. It must exercise hard-link publication, occupied-path rejection, and any platform-specific transaction behavior in that environment. Filesystem type and device IDs alone do not establish local hard-link behavior, multi-host locking, or power-loss durability.
