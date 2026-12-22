# World service

Reserves a subject and applies only authenticated decisions from the designated issuer. [Shared protocol](../../obligation.rs) contains no global storage. The rehearsal service accepts only the fixed world, sender, recipient and generation. The journal in [delivery.rs](delivery.rs) keeps cancelled keys and dispatches each committed effect once. [rehearsal.rs](rehearsal.rs) exports only the isolated test service. See the [program guide](../README.md) for build and test commands.
