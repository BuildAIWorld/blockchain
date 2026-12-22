# Resident service

Initiates scoped requests and owns commit decisions and payments. [Shared protocol](../../obligation.rs) contains no global storage. The rehearsal service accepts only the fixed world, sender, recipient and generation. The journal in [decision.rs](decision.rs) retains the payer and decision through retries. [Tests](tests.rs) check both journals together and require all targets to close before a handover. [rehearsal.rs](rehearsal.rs) exports only the isolated test service. See the [program guide](../README.md) for build and test commands.
