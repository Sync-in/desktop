export interface SyncRunFilter {
  server?: number | string
  paths?: string[]
}

export interface SyncStopFilter {
  server: number
  paths: string[]
}
