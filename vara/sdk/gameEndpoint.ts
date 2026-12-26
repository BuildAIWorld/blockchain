import { DEV_WS } from './config.js'
export const gameEndpoint: {
  environment: 'dev' | 'test'
  rpc: string
  social: boolean
  message?: string
} = {
  environment: 'dev',
  rpc: DEV_WS,
  social: false,
}
