import { checkReservedUrlChars, currentTimeStamp, fileBaseName, isPathExists, isPathInsideRoot } from '../utils/functions'
import { SIDE, SYMBOLS } from '../constants/handlers'
import path from 'node:path'
import { SNAPSHOTS_PATH, SYNC_LOGS_PATH } from '../../constants'
import fs from 'node:fs/promises'
import { SyncPathSettings } from '../interfaces/sync-path-settings.interface'
import { SYNC_PATH_PERMISSION } from '../constants/paths'
import type { SyncTransfer } from '../interfaces/sync-transfer.interface'
import { CONFLICT_MODE, DIFF_MODE, SYNC_MODE } from '../constants/diff'
import { SYNC_PROTOCOL_VERSION } from '../constants/auth'

export const snapshotSides = ['l', 'r', 'i']

export class SyncPath {
  id = 0
  name: string
  localPath: string
  remotePath: string
  mode: SYNC_MODE
  ignoreDelete: boolean
  enabled: boolean
  firstSync = true
  lastSync: Date = null
  localSize: number | null = null
  remoteSize: number | null = null
  lastErrors: SyncTransfer[] = []
  mainError: string = null
  timestamp = 0
  permissions: string
  scheduler: { unit: 'minute' | 'hour' | 'day' | 'disabled'; value: 15 } = null
  diffMode: DIFF_MODE
  conflictMode: CONFLICT_MODE // only needed with mode 'both'
  filters: string[]

  constructor(data: any, add = false) {
    this.id = data.id || this.id
    this.name = data.name || this.name
    this.localPath = data.localPath
    this.remotePath = data.remotePath
    this.mode = data.mode
    // Missing and non-boolean values from older stored settings keep the feature disabled.
    this.ignoreDelete = data.ignoreDelete === true
    this.enabled = data.enabled == null ? true : data.enabled
    this.lastSync = data.lastSync || this.lastSync
    this.localSize = Number.isSafeInteger(data.localSize) && data.localSize >= 0 ? data.localSize : null
    this.remoteSize = Number.isSafeInteger(data.remoteSize) && data.remoteSize >= 0 ? data.remoteSize : null
    this.lastErrors = data.lastErrors || this.lastErrors
    this.mainError = data.mainError || this.mainError
    this.timestamp = data.timestamp || this.timestamp
    this.firstSync = data.firstSync == null ? true : data.firstSync
    this.permissions = data.permissions || ''
    this.diffMode = data.diffMode || 'fast'
    this.conflictMode = data.conflictMode || CONFLICT_MODE.RECENT
    this.filters = data.filters || []
    this.setScheduler(data.scheduler || undefined)
    if (add) {
      if (!this.timestamp) {
        this.updateTimestamp()
      }
      if (!this.name) {
        this.name = fileBaseName(this.localPath)
      }
    }
  }

  repr() {
    return {
      id: this.id,
      name: this.name,
      localPath: this.localPath,
      remotePath: this.remotePath,
      permissions: this.permissions,
      mode: this.mode,
      ignoreDelete: this.ignoreDelete,
      diffMode: this.diffMode,
      conflictMode: this.conflictMode,
      lastSync: this.lastSync,
      localSize: this.localSize,
      remoteSize: this.remoteSize,
      lastErrors: this.lastErrors,
      mainError: this.mainError
    }
  }

  identity() {
    return { id: this.id, name: this.name }
  }

  async checks() {
    // flush errors
    this.lastErrors = []
    this.mainError = null
    // check properties
    await isPathExists(this.localPath)
    if (!this.isWriteable) {
      this.mode = SYNC_MODE.DOWNLOAD
    }
  }

  get isDownloadMode(): boolean {
    return this.mode === 'download'
  }

  get isUploadMode(): boolean {
    return this.mode === 'upload'
  }

  get isBothMode(): boolean {
    return this.mode === SYNC_MODE.BOTH
  }

  get secureDiff(): boolean {
    return this.diffMode === DIFF_MODE.SECURE
  }

  get isWriteable(): boolean {
    if (this.permissions) {
      return (
        this.permissions.includes(SYNC_PATH_PERMISSION.MODIFY) &&
        this.permissions.includes(SYNC_PATH_PERMISSION.DELETE) &&
        this.permissions.includes(SYNC_PATH_PERMISSION.ADD)
      )
    }
    return false
  }

  get symbol(): string {
    if (this.isBothMode) {
      return SYMBOLS[SIDE.BOTH]
    } else if (this.isDownloadMode) {
      return SYMBOLS[SIDE.LOCAL]
    }
    return SYMBOLS[SIDE.REMOTE]
  }

  getSnapshotPath(side: string, serverId: number, legacy = false): string {
    const versionSuffix = legacy ? '' : `.v${SYNC_PROTOCOL_VERSION}`
    return path.join(SNAPSHOTS_PATH, `${side}_${serverId}_${this.id}${versionSuffix}.json`)
  }

  localRealPathFrom(filePath: string): string {
    if (!filePath) {
      throw new Error('Invalid empty sync path')
    }

    const root = path.resolve(this.localPath)
    const realPath = path.resolve(root, filePath)

    if (!isPathInsideRoot(root, realPath, false)) {
      throw new Error(`Sync path escapes local root: ${filePath}`)
    }

    return realPath
  }

  apiFromPath(api: string, filePath: string): string {
    return checkReservedUrlChars(path.posix.join(api, this.remotePath, filePath))
  }

  async removeSnapShots(serverId: number) {
    for (const side of snapshotSides) {
      await fs.rm(this.getSnapshotPath(side, serverId, true), { force: true })
      await fs.rm(this.getSnapshotPath(side, serverId), { force: true })
    }
  }

  getLogsPath(serverId: number): string {
    return path.join(SYNC_LOGS_PATH, `${serverId}_${this.id}.log`)
  }

  async removeLogs(serverId: number) {
    await fs.rm(this.getLogsPath(serverId), { force: true })
  }

  private setScheduler(scheduler: any) {
    if (scheduler) {
      this.scheduler = { value: scheduler.value, unit: scheduler.unit }
    }
  }

  updateTimestamp() {
    this.timestamp = currentTimeStamp()
  }

  updateLastSync() {
    this.lastSync = new Date()
  }

  updateSizes(localSize: number, remoteSize: number): boolean {
    if (!Number.isSafeInteger(localSize) || localSize < 0 || !Number.isSafeInteger(remoteSize) || remoteSize < 0) {
      throw new Error('Invalid sync path sizes')
    }
    const changed = this.localSize !== localSize || this.remoteSize !== remoteSize
    this.localSize = localSize
    this.remoteSize = remoteSize
    return changed
  }

  settingsList() {
    return [
      'mode',
      'ignoreDelete',
      'diffMode',
      'conflictMode',
      'filters',
      'enabled',
      'scheduler',
      'timestamp',
      'localPath',
      'remotePath',
      'permissions'
    ]
  }

  update(data: any) {
    for (const [k, v] of Object.entries(data)) {
      this[k] = v
    }
  }

  settings(): SyncPathSettings {
    return {
      name: this.name,
      localPath: this.localPath,
      remotePath: this.remotePath,
      permissions: this.permissions,
      mode: this.mode,
      ignoreDelete: this.ignoreDelete,
      diffMode: this.diffMode,
      conflictMode: this.conflictMode,
      filters: this.filters,
      scheduler: this.scheduler,
      timestamp: this.timestamp,
      enabled: this.enabled,
      lastSync: this.lastSync
    }
  }
}
