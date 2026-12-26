// Gear 2.2.1 --dev and the public Vara networks have separate trust anchors.
export const VARA_LOCAL = '0x93fc79b37efe4477a92c1c1fb03b58026921fc0221bc0a7331e0f88bcaea84ea'
export const VARA_TESTNET = '0x525639f713f397dcf839bd022cd821f367ebcf179de7b9253531f8adbe5436d6'
export const VARA_MAINNET = '0xfe1b4c55fd4d668101126434206571a7838a8b6b93a6d1b95d607e78e6c53763'

const DEV_HOST = '127.0.0.1:9944'
export const DEV_WS = 'ws://' + DEV_HOST

export function varaConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.VARA_RPC_URL || env.VARA_GENESIS_HASH)
    throw Error('Replace VARA_RPC_URL and VARA_GENESIS_HASH with VARA_NETWORK (dev, test or main)')
  const environment = env.VARA_NETWORK ?? 'dev'
  if (environment === 'dev')
    return {
      environment,
      endpoint: 'http://' + DEV_HOST,
      genesis: VARA_LOCAL,
      symbol: 'TVARA',
    } as const
  if (environment !== 'test' && environment !== 'main')
    throw Error('VARA_NETWORK must be dev, test or main')
  const test = environment === 'test'
  const endpoint = test
    ? (env.VARA_TEST_RPC_URL ?? 'https://testnet.vara.network')
    : (env.VARA_MAIN_RPC_URL ?? 'https://rpc.vara.network')
  if (!URL.canParse(endpoint) || new URL(endpoint).protocol !== 'https:')
    throw Error('Public Vara RPC must use HTTPS')
  return {
    environment,
    endpoint,
    genesis: test ? VARA_TESTNET : VARA_MAINNET,
    symbol: test ? 'TVARA' : 'VARA',
  } as const
}
