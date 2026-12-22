# World Message

[Program catalog](../README.md) · [Location authority](../world/README.md) · [Build](../../scripts/README.md#foundation-checks)

This independent program binds to the same registry as World and Resident. Say reads the signer from Gear, accepts no value, and requests presence from World. The position revision must match before and after checking Resident control. The returned chain height and timestamp identify when the speaker was present. Message rechecks expiry, cursor and cooldown after resuming.

Rate returns the latest sequence and proof height per resident. Messages returns up to eight plot records before an exclusive cursor, newest first. Zero starts at the latest record. The worldwide window holds 256 records. Public transaction data can outlive this window.

Run `cargo test --locked --lib` and `cargo run --locked --example headers`. See [storage](src/README.md) and [interfaces](examples/README.md).
