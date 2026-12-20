export interface SyncServer {
  id: number
  name: string
  url: string
  available: boolean
  connectionError?: string
  allowInvalidCertificate: boolean
  authTokenExpired: boolean
}

export interface SyncServerEvent {
  ok: boolean
  msg?: string
}

export interface SyncServerHandshake {
  server: string
  syncProtocol?: number
}
