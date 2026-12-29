# Message storage and service

Conversation.Say and Messages use signed (x,y) pairs. The authenticated Presence check and history filter use the equivalent canonical key. Run `cargo test --locked --lib` in Message.

[lib.rs](lib.rs) implements the [Message program](../README.md). The service takes a serial, controller epoch, plot, position revision, previous accepted sequence, exclusive expiry and UTF-8 text. A record stores sequence, plot, serial, epoch, revision, proof block, timestamp in milliseconds and text. The world ID is common to the entire program. Input is limited to 180 bytes. Conversation.Windows returns the current per-serial cooldown and proof lifetime in blocks (initially 5 and 120). Tests cover reply decoding, concurrency, expiry, history eviction and filtering.

Registration verifies the immutable commitment. Only the configured World can answer the Presence call on route 7. The signer cannot provide the proof as input.

The global history test fills the 256 slots across plots and accepts a 257th line. It checks eviction, reverse pagination, the previous sequence and the five-block cooldown across plot, position and controller changes. Run `cargo test --locked --lib` in the program root.
