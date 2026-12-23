# Contract interface export

[headers.rs](headers.rs) exports SDK call headers from the [parent program](../README.md). Regenerate them with the build script and verify encoding after interface changes. Keep business logic out of examples.

With the social feature enabled, pass `--social` to export only the separate Neighborhood route. The default output is still checked against genesisHeaders.ts.
