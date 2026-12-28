# World

ABI 38 removes the sale flag from stored plots, both map queries and the delivery to Land. All 108 origins start with a zero priority deadline. Every successful discovery receives the priority window locked by its round. Capacity is 400,000,000 revealed cells.

World uses a [stateless verifier](../beacon/README.md) for the final survey input. Surface 6 extends shared vertices and records water levels. The settlement window requires a live relay.

[Geography and terrain](src/README.md) maintain the coordinate domain, immutable original stocks and discovery index. First grant comes from the committed registry. The rehearsal profile (`--features rehearsal`) exports only an isolated delivery fixture and is mutually exclusive with the game build.

Run `cargo test --locked --lib` and `cargo run --locked --example map` here. [Sails headers](examples/README.md) · [Program catalog](../README.md).

The game build includes placement, signed routes, district activity, exploration rounds, and stock delivery to Land. It checks one-time authority with Resident before local mutation. Delay, finalization and recovery use the original order key. The shared payment service never credits a new controller for an earlier wallet's refund.

World records survey inputs and closed rounds for replay. Its ABI 31 `WorldMobility.Visit` service uses the Land order opening height to enforce both purchase count and step limits, commits a journey once and returns the arrival decision to Land. The [service guide](src/README.md) distinguishes ordinary travel, survey registration and purchases.

World accepts bound activity notifications while registration is open. Only the terrain draw includes these new inputs. The explorer and capacity draws keep their sealed seed. See the [service guide](src/README.md) and [type export](examples/README.md).

WorldTiles.Cells reads 1–64 revealed cells from a single 64 × 64 chunk. Use WorldAtlas.Chunk to select offsets. The canonical coordinate is the only plot key. See [generation and tile reads](src/README.md) and [offline replay](../../scripts/README.md#coordinate-queries-and-stdiff).

ABI 37 uses Grid 2. GeographyView.Territory returns side, capacity, revealed, habitable and centers. WorldAtlas.Origin returns surface version 6, sampling version 4, creation height, full seed and source height. Read draw evidence from WorldAtlas.ClosedRound and terrain evidence from WorldActivity.Summary and Entries.
