# Vara adapter tests

Check version compatibility, queries, transactions, and receipts. Protocol owns route byte vectors. Game Core tests path optimality.

With the pinned Protocol distribution, TypeScript, and tsx installed, run these commands from `vara/`.

```sh
npm run build
node --import tsx --test test/*.test.ts test/*.test.mjs
```

- Catalog and identity tests read v13 and v15 vectors from [abi.lock](../scripts/abi.lock). [ABI tests](abi.test.mjs) cover the digest, routes, five program manifests, incorrect lengths, same-length byte changes, and office headers.
- [Treasury tests](project-control.test.mjs) check the creating signer, address, block, and extrinsic index against fixed DEV events. Rotation cases include incoming groups with announcements, incomplete multisigs, empty histories, and query failures. See [isolated native checks](../scripts/README.md#native-authorization-tests).
- [Registry tests](world-registry.test.ts) cover empty committees and address collisions.

Run `npm run check:docs` separately. [Build verification](../README.md#build-and-interface-checks) checks the actual Wasm artifacts.

[Vara](../README.md) · [Contributor instructions](../../AGENTS.md)
