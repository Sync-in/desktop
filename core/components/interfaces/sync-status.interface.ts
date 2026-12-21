import type { SyncTransfer } from './sync-transfer.interface'

export interface SyncStatus {
  serverId?: number
  syncPathId: string
  state?: boolean
  reportOnly?: boolean
  mainError?: string
  localSize?: number | null
  remoteSize?: number | null
  lastErrors?: SyncTransfer[]
}
