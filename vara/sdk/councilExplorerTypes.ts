export type MethodKind = 'read' | 'write' | 'game' | 'callback' | 'constructor' | 'deployment'
export type ExplorerField = {
  name: string
  type: 'u8' | 'u32' | 'i32' | 'u64' | 'u128' | 'H256' | 'Option<u32>' | 'bool' | 'plots' | 'route'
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
}
export type ExplorerValue = null | string | boolean | number | ExplorerValue[]
export interface Explorer {
  catalog: readonly ExplorerMethod[]
  inspect(at: string, id: string, values: Record<string, string>): Promise<ExplorerValue>
}
