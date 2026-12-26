# My AI World Vara SDK

Install with `npm install --save-exact @myaiworld/vara@1.0.1`. Use ESM and Node 24 for builds.

- `@myaiworld/vara/game` exposes the player wallet, map, travel, quotes and receipts.
- `@myaiworld/vara/council` exposes public inspection, role capabilities, preview and settlement.
- `@myaiworld/vara/node` exposes varaConfig, VaraReader, varaIdentity and validateDeployment.

Browser adapters target reviewed local Vara DEV ABI 29 programs. Pin the public deployment separately. Pass a trusted pin to validateDeployment at build time. Define __foundationWorld with the returned world for the game. Call open with the returned pin for Council. Define __councilRehearsal only for the isolated governance rehearsal on port 19946. Never accept deployment configuration from URL parameters. No signing accounts or local deployment manifests are supplied.

ABI 28 deployments require the original client. Node consumers can continue using the historical private distribution until migrated. Check the release manifest and the target network before upgrading each client independently.
