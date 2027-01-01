# Regional storage

Independent Sails program. Run `cargo test --locked --lib` and `cargo run --locked --example headers` here.

With `WORLD_REGION_ROWS` set to the [World test export](../world/src/README.md), run `cargo test --release --locked --lib verify_dense_terrain -- --ignored --nocapture`. This fills the origin region from the raw rows, retries each write, rejects a conflicting last row and compares the complete store readback with the input digest.

- `src/` holds the regional store, append-only history and unit tests. Only the creating program may write. No wallet calls or financial authority.
- `examples/` exports Sails headers for the build lock. No runtime state.

World pins the Wasm digest and creates each child with the world salt and [scope](../shared/region.rs). Check Storage.Descriptor for the creator, salt, scope, cell and record counts and last digest. Storage.Put accepts up to 64 immutable rows sorted by canonical key from the authenticated World. Each 1024 × 1024 region uses 64-bit membership and rank per occupied chunk row. Storage.Cells accepts 1–512 signed (x,y) pairs, skips hidden cells and rejects foreign scopes. Storage.Chunk takes signed chunk coordinates and returns 64 masks. Read pending rows from World at the same block.

Storage.TileAt resolves a zero-based regional offset in coordinate order using eight-row band counts and existing bitmaps. Offsets apply only to the selected snapshot. Repeated deliveries do not affect counts.

Each 46-byte row uses the fixed-width SCALE [World layout](../world/src/partitions.rs). The two arrays of 23 bytes serialize contiguously. History scopes set the high bit and contain 128 rounds each. Storage.Archive links each raw record (up to 262144 bytes) with BLAKE2s-256 of the SCALE tuple (previous digest, u32 round, byte vector). Storage.Record returns the digest and bytes. The first segment starts with zero. Retry identical bytes to recover a missing reply.

The same binary provides a separate Vault service on scope 16777216. The constructor context is the [versioned bucket label](../shared/vault.rs). [Ledger storage](src/ledger.rs) accepts creator-only Vault.Apply batches of at most 64 strictly increasing keys and up to 96 bytes per Land value or 384 bytes per World position. Position scope 3 covers 524,288 tokens. Run full_position_load with the same release flags for two complete writes and readbacks. Vault.Read accepts up to 512 keys. Both require the original salt and label. Equal versions must have identical bytes. Older versions and foreign keys reject the entire batch. The other Storage methods cannot write vault data. Run `cargo test --release --locked --lib full_vault_load -- --ignored --nocapture` to write, retry, read and update every slot in a land vault and a resident inventory vault.

[History](src/history.rs) uses scope 2²⁵ plus a BLAKE2s routing byte. Records.Commit checks creator and origin, keeps the entire key and rejects conflicting bytes. A physical program stores at most 16 sequential segments of 4096 entries or 8 MiB each. When the next row would exceed the last segment it seals and signals rollover. The constructor context is the preceding actor ID or zero. Records.Find returns the value and predecessor. Records.Segment and Entry support reconstruction from the chained digest inputs. Run `cargo test --locked --lib reconstruction_rejects_corruption` to verify the ordered rows, origin, predecessor and index. The same check runs during verify_closed_history with the [Land export](../land/src/README.md).

The full_vault_load backpack payload includes stock and latest trade serial. For closed World orders and journeys run verify_closed_history with WORLD_HISTORY_ROWS from [World](../world/src/README.md), or LAND_HISTORY_ROWS alone for Land. Run full_history_rollover in release mode with --ignored to fill 16 segments in the same hash bucket and check successor handling.
