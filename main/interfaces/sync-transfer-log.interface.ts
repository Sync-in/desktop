import type { SyncTransfer } from '@sync-in-desktop/core/components/interfaces/sync-transfer.interface'

export interface SyncTransferLog extends SyncTransfer {
  id: string
  syncPathName: string
  timestamp: string
}

export interface SyncTransferLogFile {
  id: string
  name: string
  log: string
}
