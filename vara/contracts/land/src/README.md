# Land services

[Delivery](map.rs) records the original digest, crediting a cell only once. A conflicting digest freezes its use. [Estate](estate.rs) reads titles, inventories and supply. Subtract the World unallocated pool from the undelivered total on the same final block to measure resources still in flight.

[Operations](operations.rs) rechecks rules, quoted stock, version and deadline after Resident authorization. [Title](title.rs), [harvesting](resources.rs) and [preparation](development.rs) each update one ledger. [Rights](assets.rs) gate transfers and [inventory](inventory.rs) keeps aggregate counters in sync. [Trade](trade.rs) verifies a Catalog publication and a Registry grant. An open order blocks control transfer until either settlement or release. Only the committed Workshop may confirm the primary receipt. [Tests](tests.rs) cover duplicate and conflicting deliveries, priority, conservation and stale requests.

[Parent guide](../README.md)
