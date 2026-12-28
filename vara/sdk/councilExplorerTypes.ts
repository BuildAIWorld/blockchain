export type MethodKind = 'read' | 'write' | 'game' | 'callback' | 'constructor' | 'deployment'
export type ExplorerField = {
  input?: 'boolean' | 'account' | 'plots' | 'route' | 'office' | 'integer'
  optional?: boolean
  initial?: string
  maxLength?: number
  numeric?: boolean
  name: string
  type: 'u8' | 'u32' | 'i32' | 'u64' | 'u128' | 'H256' | 'Option<u32>' | 'bool' | 'offsets' | 'plots' | 'route'
}
export type ExplorerMethod = {
  id: string
  program: string
  role: number
  address: string | null
  method: string
  section: number
  kind: MethodKind
  source: string
  actions: readonly string[]
  signature: string
  fields: readonly ExplorerField[]
  output: string | null
  columns?: string
  list?: boolean
  wideAmounts?: boolean
  preferred?: boolean
  hint?: 'projection' | 'conversation'
  domain?: string
}
export type ExplorerValue = null | string | boolean | number | ExplorerValue[]
export interface Explorer {
  catalog: readonly ExplorerMethod[]
  inspect(at: string, id: string, values: Record<string, string>): Promise<ExplorerValue>
}
