# Catalog service

Maintains append-only type editions and the identities of authorized publishers. Issuing an item and owning it belong to the asset ledger. [World binding](../../shared/manifest.rs) authenticates activation. See the [program guide](../README.md) for verification.

[editions.rs](editions.rs) preserves original model hashes, dense revision histories and independent bootstrap slots. Publication checks the publisher and active grant. Only a message from the committed registry can fill a reserved workshop slot. Birth records remain outside this program.
