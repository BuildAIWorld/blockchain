# Quicknet verifier

The ABI 41 callback uses the Rounds service header from the [local build](../../scripts/foundation-contracts-v41.json). The offline build checks the Wasm code ID and derived address against the World sender check. The callback and verifier code match ABI 40. Round zero uses the same verifier as player surveys.

Stateless auxiliary program outside the eleven-role [manifest](../README.md).
Anyone can deliver a public quicknet signature. The only outgoing message is
the fixed World Rounds.Submit callback. The verifier accepts no attached
value. Its 88-byte request contains a 32-byte destination, little-endian
u32 survey and beacon rounds and a 48-byte compressed signature. The
quicknet signing message uses the SHA-256 digest of the big-endian u64
beacon round. The pinned public key, subgroup checks and standard BLS
pairing check are in [lib.rs](lib.rs). World checks the sender, pulse,
timing and unused round. A successful verification alone grants no award.

Run `cargo test --locked --lib` here and `npm run check:foundations` in
blockchain. See the [DEV relay](../../scripts/README.md#quicknet) for
installation, clock assumptions and delivery. Changing the callback header
requires rebuilding this program before pinning its address in World.
