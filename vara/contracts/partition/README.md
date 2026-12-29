# Regional storage

Independent Sails program. Run `cargo test --locked --lib` and `cargo run --locked --example headers` here.

- `src/` holds the regional store, append-only history and unit tests. Only the creating program may write. No wallet calls or financial authority.
- `examples/` exports Sails headers for the build lock. No runtime state.

World pins the Wasm digest and creates each child with the world salt and [scope](../shared/region.rs). Check Storage.Descriptor for the creator, salt, scope, cell and record counts and last digest. Storage.Put accepts up to 64 immutable rows sorted by canonical key from the authenticated World. Each 1024 × 1024 region uses 64-bit membership and rank per occupied chunk row. Storage.Cells accepts 1–512 signed (x,y) pairs, skips hidden cells and rejects foreign scopes. Storage.Chunk takes signed chunk coordinates and returns 64 masks. Read pending rows from World at the same block.

Each 46-byte row uses the fixed-width SCALE [World layout](../world/src/partitions.rs). The two arrays of 23 bytes serialize contiguously. History scopes set the high bit and contain 128 rounds each. Storage.Archive links each raw record (up to 262144 bytes) with BLAKE2s-256 of the SCALE tuple (previous digest, u32 round, byte vector). Storage.Record returns the digest and bytes. The first segment starts with zero. Retry identical bytes to recover a missing reply.
