// Values supplied by the caller after displaying amounts, revisions and deadlines.
type Controlled = { token: number; epoch: bigint }
type Expiring = { nonce: bigint; until: number }
type ResidentAction = Expiring &
  (
    | {
        kind: 'birth'
        tile: number
        name: string
        model: number
        gender: number
        edition?: [number, string]
      }
    | (Controlled & {
        kind: 'handover'
        action: 7 | 8 | 9 | 10
        target: string
        ticket: bigint
        escrow?: bigint
        offerVersion?: number
      })
  )
type PlotAction = Expiring &
  Controlled &
  (
    | {
        kind: 'buy'
        ids: number[]
        priority: number[]
        path: number[]
        revision: bigint
        fare: bigint
      }
    | {
        kind: 'harvest'
        id: number
        revision: bigint
        resource: 0 | 1
        remaining: number
        count: number
      }
    | { kind: 'prepare'; id: number; revision: bigint }
    | { kind: 'reserve'; last: bigint }
  )
type Travel = Expiring &
  Controlled & {
    kind: 'travel'
    path: number[]
    revision: bigint
    targets: number[]
    round: number
    fare: bigint
  }
type Speech = Controlled & {
  kind: 'say'
  id: number
  revision: bigint
  previous: bigint
  text: string
  until: number
}
type Protect = Controlled & {
  kind: 'protect'
  nonce: bigint
  action: 11 | 12 | 13 | 14 | 15
  revision: bigint
  target: string
  delay: number
  ticket: bigint
}
export type GameAction =
  | ResidentAction
  | PlotAction
  | Travel
  | Speech
  | Protect
  | { kind: 'expire'; nonce: bigint; round: number }
