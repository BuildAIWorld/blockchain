# Environment service

ABI 40 sky and climate queries take signed (x,y) pairs. The second axis is the existing north/south z coordinate. Out-of-range pairs return None. Run `cargo test --locked --lib` in Environment.

Sky decodes only [Grid 2](../../shared/coordinates.rs) keys. The unsigned range ends at 2⁴⁰−1. Query with coordinates from the same verified world.

Computes the world clock, sky and weather from the activation block and physical inputs. It cannot reveal terrain, transfer assets or change offices. [World binding](../../shared/manifest.rs) authenticates activation. See the [program guide](../README.md) for verification.

[sky.rs](sky.rs) uses block time and the common solar equations. [climate.rs](climate.rs) distinguishes public regional weather from the pure ProjectCover calculation. The latter takes supplied surface data and wood counts and grants no proof of discovery. Only the SDK can combine the authorized reads at a single finalized hash for display. This program never reads a hidden geological seed.
