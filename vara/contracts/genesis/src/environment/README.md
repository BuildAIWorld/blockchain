# Environment

Atmosphere and visible surface cover. WorldSky and climate use the same [solar clock](../../../solar.rs). Weather uses public inputs. Local cover requires a visible plot and never writes terrain or reserves.

[field.rs](field.rs) supplies integer interpolation to both terrain and weather. Each caller supplies its own seed.

[climate.rs](climate.rs) · [mod.rs](mod.rs)

Run `cargo test --locked` from the [program root](../../README.md). See the [source guide](../README.md) for adjacent responsibilities.
