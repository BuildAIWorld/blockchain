# Message storage and service

[lib.rs](lib.rs) implements the [Message program](../README.md). The service takes a serial, controller epoch, plot, position revision, previous accepted sequence, exclusive expiry and UTF-8 text. A record stores sequence, plot, serial, epoch, revision, proof block, timestamp in milliseconds and text. The world ID is common to the entire program. The cooldown is five blocks per serial. Input is limited to 180 bytes and 120 blocks of validity. Tests cover reply decoding, concurrency, expiry, history eviction and filtering.

Registration verifies the immutable commitment. Only the configured World can answer the Presence call on route 7. The signer cannot provide the proof as input.
