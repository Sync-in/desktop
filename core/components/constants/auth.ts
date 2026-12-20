export const CLIENT_TOKEN_EXPIRED_ERROR = 'Client token is expired'

export enum SYNC_CLIENT_TYPE {
  CLI = 'sync-in-cli',
  DESKTOP = 'sync-in-desktop'
}

export const SYNC_SERVER = 'sync-in'
export const SYNC_PROTOCOL_VERSION = 2
export const SYNC_CLIENT_UPGRADE_PROTOCOL_VERSION = 3
export const SYNC_SERVER_REQUIRED_VERSION = `${SYNC_PROTOCOL_VERSION}.x`
