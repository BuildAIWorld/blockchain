# Legacy Vara land program

> Local country-map regressions only. The current game uses the [Genesis ledger](../genesis/README.md).

[Registration](src/lib.rs) · [Map and title](src/map.rs) · [Tests](src/tests.rs) · [Local guide](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara.md)

Deployment binds the passport program. Identical Wasm and bindings reuse an instance. New bytecode yields a separate address with no automatic migration, map reset, or resource refill.

## DEV parameters

| Setting | Value per country |
| --- | --- |
| Identity | Separate accounts for Aurora and Solara. Key by country and local coordinates. |
| Area | 21 × 17 cells, x from −10 to 10 and z from −8 to 8. Initially 109 public and 248 unrevealed. |
| Reserves | 2,400 timber and 1,800 ore. Decorative center objects are excluded. |
| Round | One entry per address, up to 4 cells and 8 addresses. Close 12 blocks (about 36 seconds) after the first valid entry. |
| Exploration | Prepay 10 TVARA per cell. Charge 10 for private land or 2 for public land. Refund invalid and unsuccessful entries. Wallets pay network fees separately. |
| Revenue | 80% of collected value to the national treasury and 20% to operations. |

## Registration and settlement

1. `Config` returns passport, bounds, fees, window, batch cap, and genesis cells. `Snapshot` returns revealed plots, unallocated quotas, round, closing height, the address's valid registration, and recent settlement. Row-major ID is `(z + 8) × 21 + x + 10`.
2. The browser quotes at a finalized block. Signatures bind program, country, round, indices, and amount. Program version fixes pricing and terrain. The UI includes a 48 billion gas reserve and estimated transaction fee. Chain records determine actual cost.
3. `Register` checks the sender's country passport asynchronously, then rechecks the round and cutoff. Targets must share an edge with revealed domestic land. Deduplicate, refund invalid entries, and reveal nothing until settlement. Key each request by country, address, and round.
4. The first valid entry schedules a self-only `Settle`. Sort coordinates and candidate public keys. Select one explorer per cell using separate digests for winner and terrain. Sea is public. Land may be public or private. Only a private discovery grants title.
5. Heights reflect confirmed adjacent cells and the northern ridge. Seas produce no timber. Highlands favor ore. Deduct quotas in fixed cell order without regenerating revealed cells. [Gathering](../gather/src/lib.rs) owns remaining quantities and inventory. Trading is disabled.
6. Refund differences by account before distributing revenue. `Evidence` returns randomness and source height by round. If delayed settlement fails for another 12 blocks (about 36 seconds), `Expire` refunds all prepayments and closes the round without a redraw.

## Limits

Local single-node Gear randomness provides no assurance against validator prediction or influence. Public use would require post-close randomness, recovery, maximum gas, and multi-wallet review. The discrete elevation model lacks cross-country seams, hidden seed commitments, full rivers, and ore veins. Titles have no transfer, gift, or third-party NFT listing support.
