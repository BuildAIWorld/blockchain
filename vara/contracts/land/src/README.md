# Land services

ABI 40 uses signed (x,y) pairs for Estate, Delivery.Receipt and Operations. PurchaseResult carries no arrival coordinate on refusal. Buy validates origin and targets before authorization. Peer-only Visit and Accept use the canonical key. Run `cargo test --locked --lib` from Land.

[Delivery](map.rs) preserves the original priority deadline and checks both shared pools. [Operations](operations.rs) passes the post-authorization block height to [harvesting](resources.rs). Unsold stock opens at that height if priority has expired. A sale bumps the revision, invalidating outstanding public requests. Run `cargo test --locked --lib` from Land.

[Delivery](map.rs) stores the immutable tuple and computes the original digest for receipts, crediting a cell only once. Reads of unchanged stock reconstruct the default parcel without allocating rights. A conflicting digest freezes its use. [Estate](estate.rs) reads titles, inventories and supply. Subtract the World unallocated pool from the undelivered total on the same final block to measure resources still in flight.

[Operations](operations.rs) rechecks rules, quoted stock, version and deadline after Resident authorization. [Title](title.rs), [harvesting](resources.rs) and [preparation](development.rs) each update one ledger. [Rights](assets.rs) gate transfers and [inventory](inventory.rs) keeps aggregate counters in sync. [Trade](trade.rs) verifies a Catalog publication and a Registry grant. An open order blocks control transfer until either settlement or release. Only the committed Workshop may confirm the primary receipt. [Tests](tests.rs) cover duplicate and conflicting deliveries, priority, conservation and stale requests.

[Parent guide](../README.md)

[Purchase](purchase.rs) holds one advance while World validates the signed journey. Settle each target against the current sale terms. Keep the fare for a valid trip even if every target has sold. A lost reply leaves a pending receipt. ResumePurchase reuses the order without a second payment. Only an unresolved authorization can use the pre-visit expiry path. Run the parent library tests for partial awards, expired quotes and duplicate completion.

ABI 31 encodes priority as a byte vector in both Operations.Buy and Settlement.OrderTerms. Target index i uses bit i % 8 of byte floor(i / 8). The length must be ceil(count / 8), at most 128 bytes. Unused high bits must be zero. Land supplies the original request height to World on every visit and retry. The separate four-cell limit for harvesting and preparation is unchanged.

[Purchases](purchase.rs) sort successful IDs before encoding. [Operations](operations.rs) encode the harvested cell, resource and quantity or the cleared cell only after the state change succeeds. The [shared journal](../../shared/activity_log.rs) stores the result and the optional outgoing message ID. The notification reserves 15 billion Gas. Failed enqueue does not reopen the order. ActivityLog.Count and Page expose source evidence, including successes outside registration. Only World confirms inclusion. Run `cargo test --locked --lib` in the program directory.

Run `cargo test --release --locked --lib regional_ledger_load -- --ignored --nocapture` in the program root. The workload inserts one million distinct synthetic parcels, purchases and harvests every tenth one, retries delivery and measures the immutable SCALE rows. These native ledger measurements exclude chain messages and allocator overhead.
