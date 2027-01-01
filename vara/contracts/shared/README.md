# Shared contract primitives

[Continent](continent.rs) defines the lifetime reveal cap. World records the wood and ore generated locally at each reveal. Land checks cumulative deliveries against the natural per-cell yield bounds. The coordinate domain stays independent of the cap.

The [partition code ID](partition_code.rs) binds World and Land to the same Storage, Records and Vault program. Verify the emitted Storage headers and digest with the foundation build.

[Program catalog](../README.md)

Source-level modules included by the active foundation programs via `#[path = "../../shared/<file>.rs"]`. None of these files hold global storage; each program compiles and isolates its own state.

| Module | Responsibility |
| --- | --- |
| [manifest.rs](manifest.rs) | Deterministic 11-slot address derivation (`Blake2b`), genesis `Spec` with signed center slots, survey timing and World/v6 salt, `Binding`, and `Registration` |
| [calls.rs](calls.rs) | Strict async Sails reply framing and complete SCALE decoding (`ask`) |
| [obligation.rs](obligation.rs) | Cross-program authorization ticket wire format and route validation |
| [permits.rs](permits.rs) | Scoped permit helpers shared by Resident and World protocol tests |
| [action.rs](action.rs) | One-use signed request lifecycle, `inflight` guard, and timeout `Recovery` |
| [funds.rs](funds.rs) | Per-ledger payment accounting, revenue splitting, and idempotent refunds (`Settlement`). ABI 42 returns order targets as point pairs and splits receipt references into (points, other serials). Archive bytes keep the original unsigned keys. OrderTerms ends with a byte vector containing the full purchase mask or the original single flag byte for other actions |
| [land_policy.rs](land_policy.rs) | Pure priority deadline, purchase eligibility and preparation class checks used by World and Land |
| [limits.rs](limits.rs) | Hard ceilings and validity checks for survey size, round entries, participants, purchase targets and travel steps |
| [rules.rs](rules.rs) | Append-only fee and window schedules. Settlement.RuleStatus reads active terms and the next height. RuleByVersion reads a specific version, including pending terms, or None. Windows members 1, 5 and 6 (zero-based) are registration, observation and grace. The initial values come from Spec.10. |
| [lifecycle.rs](lifecycle.rs) | Pause, drain and stop-condition checks plus proposal reuse protection. No independent succession announcement endpoint |
| [archive.rs](archive.rs) | Per-coordinator history heads, exact-key reads, rollover, admission and verified writes for World and Land |
| [store.rs](store.rs) / [log.rs](log.rs) | Paged key-indexed storage and append-only record logs |
| [partition_code.rs](partition_code.rs) / [vault.rs](vault.rs) | Pinned child Wasm, schema generation and scoped keys for the title and resident ledgers |
| [region.rs](region.rs) | Grid 2 geographic scopes, 46-byte row and history segment constants shared by World and Partition |
| [coordinates.rs](coordinates.rs) | Grid 2 maps Point (signed x,y) to a row-major CoordinateKey. Invalid axes yield the reserved maximum u64. Never persist the sentinel. Display codes stay off chain. |
| [solar.rs](solar.rs) / [field.rs](field.rs) | Orbital daylight equations and integer interpolation |
| [identity_fee.rs](identity_fee.rs) | Shared initial catalog counts and fee constants |
| [headers.rs](headers.rs) | Build-only Sails request headers and selected service type declarations for ActivityLog, WorldActivity, GeographyView, WorldAtlas, Partitions and Storage |
| [activity_log.rs](activity_log.rs) | Resident and Land success journal with pluggable row storage, original message IDs, one zero-value World notification and read-only pages of up to 32 entries |

World uses [ordered index pages](../world/src/index.rs) for Store. Land and Resident use BTreeMap. Shared lifecycle proposal IDs use the full 32 bytes as a dedicated Store key with a constant suffix. The bucket labels in vault.rs separate parcels, balances and World positions.
