// Overridden only in an isolated build alongside the generated deployment module.
export const gameEndpoint: {
  environment: 'dev' | 'test'
  rpc: string
  social: boolean
  message?: string
} = {
  environment: 'dev',
  rpc: 'ws://127.0.0.1:9944',
  social: false,
}
