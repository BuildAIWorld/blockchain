# World service

Reserves a subject and applies only authenticated decisions from the designated issuer. [Shared protocol](../../obligation.rs) contains no global storage. The rehearsal service accepts only the fixed world, sender, recipient and generation. The journal in [delivery.rs](delivery.rs) keeps cancelled keys and dispatches each committed effect once. [rehearsal.rs](rehearsal.rs) exports only the isolated test service. See the [program guide](../README.md) for build and test commands.

[program.rs](program.rs) assembles the geography services. [grid.rs](grid.rs) and [spatial.rs](spatial.rs) determine expansion, stable cells and logical partitions. [terrain.rs](terrain.rs) applies the original sampler and exposes only revealed surfaces. [geography.rs](geography.rs) holds original stocks and the unallocated pools. [atlas.rs](atlas.rs) indexes revealed cells. Neither wallet control nor changing owner balances are written to the terrain projection.
