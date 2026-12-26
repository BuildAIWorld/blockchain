# My AI World Vara SDK

Use Node 24 and ESM. Install with `npm install --save-exact @myaiworld/vara@2.0.0`.

- `@myaiworld/vara/networks` exposes frozen network metadata and the build condition. It performs no RPC requests.
- `@myaiworld/vara/game` exposes the player client, wallet, quotes and receipts.
- `@myaiworld/vara/council` exposes inspection, capabilities and verified diagnostics. The current world is read-only for governance.
- `@myaiworld/vara/node` retains varaConfig, VaraReader and varaIdentity. validateDeployment checks evidence structure only. Do not use its result to select a world.

## Build a local direct client

Only a dedicated local direct build should add `directCondition(environment)` from `/networks` to its bundler's default client conditions. Use `dev` for the current world. In Node use `node --conditions=myaiworld-vara-dev` for read-only game preflight. Ordinary web builds and public previews must omit the condition. The package binds both direct entries to the same reviewed ABI 29 deployment on the loopback DEV node. Browser origins are restricted to HTTP on 127.0.0.1, ports 4177 or 5173 for the game, 4178 or 5178 for Council. Test and main have network metadata only.

```ts
import { createGameClient } from '@myaiworld/vara/game'
const client = await createGameClient({ environment: 'dev' })
try {
  const frame = await client.snapshot()
  console.log(client.target.world, frame.at)
} finally {
  client.close()
}
```

## Upgrade from 1.x

Remove application deployment files, digest checks, global injections and rehearsal profiles. Replace openWilderness with createGameClient(selection, optionalPlayer). Replace open(pin) with createCouncilClient(selection). councilTarget(selection) reports the expected target for link checks only. Use the connected client's target, deployment and snapshot for diagnostics and permissions. Do not accept addresses, RPC overrides or profiles from a link. Close clients and discard pending previews when the account or session changes. Do not resubmit unknown transactions automatically.

The package manifest records the contract release, revision and input hashes. Verify the npm integrity and lock an exact version before rebuilding. ABI 28 and older worlds require their corresponding original clients.
