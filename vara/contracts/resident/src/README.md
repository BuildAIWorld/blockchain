# Resident service

The constructor initializes the shared [rule schedule](../../shared/rules.rs) from Spec.10 to match World. Only World collects observation evidence and samples.

Birth.Apply takes a signed (x,y) point. Census and identity views use [profile::view](profile.rs) for the same pair. The digest and authenticated placement keep the canonical key. Run `cargo test --locked --lib` in the parent directory.

Initiates scoped requests and owns commit decisions and payments. [Shared protocol](../../shared/obligation.rs) contains no global storage. The rehearsal service accepts only the fixed world, sender, recipient and generation. The journal in [decision.rs](decision.rs) retains the payer and decision through retries. [Tests](tests.rs) check both journals together and require all targets to close before a handover. [rehearsal.rs](rehearsal.rs) exports only the isolated test service. See the [program guide](../README.md) for build and test commands.

[program.rs](program.rs) assembles game services. [Birth](birth.rs) checks the [profile form](validation.rs) and stores a single decision for a pending payer. Recover accepts only the original key. [Profiles](profile.rs) keep immutable model digests and origin counts, [identity](identity.rs) scopes proofs, [census](census.rs) exposes people and offers. [Controller checks](controller.rs), [security](security.rs), [transfers](transfers.rs) and [payments](payments.rs) apply acceptance, veto and expiry to a specific ticket. Each check reads that token’s offer and deposit. Lifecycle checks operate on the program state. [Access](access.rs) restricts obligations to attested targets (`World` and `Land`). Inventory and location must be read from the asset and location programs at the same finalized block.

Birth and handover orders expose their flag as a one-byte vector in the shared Settlement.OrderTerms reply. This keeps the Settlement service header identical across Resident, Land and World.

[Birth](birth.rs) records the birth cell only after successful placement and first completion. The [shared journal](../../shared/activity_log.rs) stores the result and the optional outgoing message ID. The notification reserves 15 billion Gas. Failed enqueue does not reopen the order. ActivityLog.Count and Page expose source evidence, including successes outside registration. Only World confirms inclusion. Run `cargo test --locked --lib` in the program directory.

BirthRules returns one population counter per ordered genesis slot. World confirms a revealed coordinate and its nearest center before Resident can commit a birth. Terrain, owner and occupancy do not restrict placement.

[Access](access.rs) keeps cancellation evidence until the signed authorization deadline. Each claim or release can remove four expired entries. An early duplicate cannot shorten the original expiry.
