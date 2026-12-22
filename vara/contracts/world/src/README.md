# World service

Reserves a subject and applies only authenticated decisions from the designated issuer. [Shared protocol](../../obligation.rs) contains no global storage. The rehearsal service accepts only the fixed world, sender, recipient and generation. The journal in [delivery.rs](delivery.rs) keeps cancelled keys and dispatches each committed effect once. [rehearsal.rs](rehearsal.rs) exports only the isolated test service. See the [program guide](../README.md) for build and test commands.

[program.rs](program.rs) assembles the geography services. [grid.rs](grid.rs) and [spatial.rs](spatial.rs) determine expansion, stable cells and logical partitions. [terrain.rs](terrain.rs) applies the original sampler and exposes only revealed surfaces. [geography.rs](geography.rs) holds original stocks and the unallocated pools. [atlas.rs](atlas.rs) indexes revealed cells. Neither wallet control nor changing owner balances are written to the terrain projection.

[Placement](placement.rs) stages an immutable birthplace and blocks late commits after cancellation. [Mobility](mobility.rs) validates packed directions, [frontier](frontier.rs) applies arrival and registration without an intervening call, and [social](social.rs) keeps regional indexes and verifies presence. [Rounds](rounds.rs) records the native draw or timeout. [Exploration](exploration.rs) issues stocks in sorted cell order, settles each original payer and closes the resident obligation. [Travel tests](travel_tests.rs) include last-cell competition, routing, expiry and refunds.

[Stock delivery](delivery_stock.rs) forwards up to 32 revealed cells to Land. Anyone can replay immutable rows. A successful send is not a delivery receipt. Check the destination digest and aggregate balances.

[Program composition](program.rs) selects the Sails services before interface generation. In the isolated [combined profile](colocated.rs), revealing a parcel initializes its only stock locally. The ordinary profile delivers that stock to Land. Measurement uses at most 32 further actions on the same unexpired wallet, resident, epoch and rules, with a single outstanding anchor per target.
