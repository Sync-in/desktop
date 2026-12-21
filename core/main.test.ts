import axios from 'axios'
import { describe, expect, it, vi } from 'vitest'
import { SYNC_MODE } from './components/constants/diff'
import { F_ACTION, SIDE } from './components/constants/handlers'
import { API } from './components/constants/requests'
import { CORE, coreEvents } from './components/handlers/events'
import { FilesParser } from './components/handlers/parser'
import { Report } from './components/handlers/report'
import { RequestsManager } from './components/handlers/requests'
import { Sync } from './components/handlers/sync'
import { TransfersManager } from './components/handlers/transfers'
import { SyncManager } from './components/main'
import { Server } from './components/models/server'
import { SyncPath } from './components/models/syncpath'
import { RunManager } from './main'

vi.mock('./components/handlers/loggers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./components/handlers/loggers')>()
  return {
    ...actual,
    getLogger: () => ({
      debug: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      report: vi.fn(),
      silly: vi.fn(),
      sync: vi.fn(),
      warn: vi.fn()
    })
  }
})

function listenerSnapshot() {
  return {
    exit: coreEvents.listeners(CORE.EXIT),
    sigint: process.listeners('SIGINT'),
    sigterm: process.listeners('SIGTERM'),
    syncStop: coreEvents.listeners(CORE.SYNC_STOP)
  }
}

function coreListenerCount() {
  return coreEvents.eventNames().reduce((count, eventName) => count + coreEvents.listenerCount(eventName), 0)
}

function restoreListeners(snapshot: ReturnType<typeof listenerSnapshot>) {
  for (const listener of coreEvents.listeners(CORE.EXIT).filter((listener) => !snapshot.exit.includes(listener))) {
    coreEvents.removeListener(CORE.EXIT, listener as () => void)
  }
  for (const listener of coreEvents.listeners(CORE.SYNC_STOP).filter((listener) => !snapshot.syncStop.includes(listener))) {
    coreEvents.removeListener(CORE.SYNC_STOP, listener as () => void)
  }
  for (const listener of process.listeners('SIGINT').filter((listener) => !snapshot.sigint.includes(listener))) {
    process.removeListener('SIGINT', listener as () => void)
  }
  for (const listener of process.listeners('SIGTERM').filter((listener) => !snapshot.sigterm.includes(listener))) {
    process.removeListener('SIGTERM', listener as () => void)
  }
}

function activeSyncManager(serverId: number, syncPathId: string) {
  const stop = vi.fn()
  const cleanOnExit = vi.fn()
  const manager = new SyncManager(new Server({ id: serverId, name: `server-${serverId}` }))
  Object.assign(manager, {
    syncs: [
      {
        instance: { logger: { warn: vi.fn() }, stop },
        reportOnly: false,
        req: { cleanOnExit },
        syncPathId
      }
    ]
  })
  return { cleanOnExit, manager, stop }
}

function sizeSyncManager() {
  const syncPath = new SyncPath({
    id: '10',
    name: 'path',
    localPath: '/tmp/path',
    remotePath: 'personal/path',
    permissions: 'add:modify:delete',
    mode: SYNC_MODE.UPLOAD,
    localSize: 1,
    remoteSize: 2
  })
  const server = new Server({ id: 1, name: 'server', url: 'https://server.test', authToken: 'token', syncPaths: [syncPath] })
  return { manager: new SyncManager(server), syncPath }
}

function mockParsedSizes(localSize = 12, remoteSize = 8) {
  vi.spyOn(SyncPath.prototype, 'checks').mockResolvedValue(undefined)
  vi.spyOn(RequestsManager.prototype, 'ensureAccessToken').mockResolvedValue(undefined)
  vi.spyOn(RequestsManager.prototype, 'cleanOnExit').mockImplementation(() => undefined)
  vi.spyOn(FilesParser.prototype, 'run').mockImplementation(async function () {
    this.curSnap.local.set('local.bin', [false, localSize, 10, '1', null])
    this.curSnap.remote.set('remote.bin', [false, remoteSize, 10, '2', null])
  })
}

describe('RunManager lifecycle events', () => {
  it('keeps global listener counts constant with more than ten active synchronizations', () => {
    const snapshot = listenerSnapshot()
    const transfers: TransfersManager[] = []
    try {
      const runManager = new RunManager()
      const listenerCount = coreListenerCount()
      const syncManagers = (runManager as any).syncManagers as Set<SyncManager>

      for (let index = 0; index < 12; index++) {
        syncManagers.add(new SyncManager(new Server({ id: index + 1, name: `server-${index + 1}` })))
        transfers.push(
          new TransfersManager({
            server: { id: index + 1, name: `server-${index + 1}` },
            path: { id: String(index + 1), name: `path-${index + 1}` }
          })
        )
      }

      expect(coreListenerCount()).toBe(listenerCount)
    } finally {
      for (const transfer of transfers) {
        transfer.stop()
      }
      restoreListeners(snapshot)
    }
  })

  it('routes SYNC_STOP to the matching manager and EXIT to every active manager', () => {
    const snapshot = listenerSnapshot()
    try {
      const runManager = new RunManager()
      const first = activeSyncManager(1, '9007199254740993')
      const second = activeSyncManager(2, '20')
      const syncManagers = (runManager as any).syncManagers as Set<SyncManager>
      syncManagers.add(first.manager)
      syncManagers.add(second.manager)

      coreEvents.emit(CORE.SYNC_STOP, { server: 1, paths: ['9007199254740993'] }, false)

      expect(first.stop).toHaveBeenCalledOnce()
      expect(first.cleanOnExit).toHaveBeenCalledOnce()
      expect(second.stop).not.toHaveBeenCalled()
      expect(second.cleanOnExit).not.toHaveBeenCalled()

      coreEvents.emit(CORE.EXIT)

      expect(first.stop).toHaveBeenCalledTimes(2)
      expect(second.stop).toHaveBeenCalledOnce()
      expect(second.cleanOnExit).toHaveBeenCalledOnce()
    } finally {
      restoreListeners(snapshot)
    }
  })

  it.each([
    { failure: null, label: 'success', storedPathId: 42, selector: '42' },
    { failure: new Error('sync failed'), label: 'error', storedPathId: '9007199254740993', selector: '9007199254740993' }
  ])('removes completed managers from the active registry after $label', async ({ failure, storedPathId, selector }) => {
    const snapshot = listenerSnapshot()
    try {
      const server = new Server({
        id: 1,
        name: 'server',
        url: 'https://server.test',
        syncPaths: [{ id: storedPathId, name: 'path', localPath: '/tmp/path', remotePath: 'remote', mode: SYNC_MODE.UPLOAD }]
      })
      const runManager = new RunManager()
      Object.assign(runManager, {
        getServers: () => [server],
        updatePaths: vi.fn().mockResolvedValue(undefined)
      })
      const handshake = vi.spyOn(axios, 'get').mockResolvedValue({ status: 200, data: { server: 'sync-in', syncProtocol: 3 } })
      vi.spyOn(SyncManager.prototype, 'run').mockImplementation(async function (syncPaths) {
        expect(syncPaths.map((path) => path.id)).toEqual([selector])
        expect((runManager as any).syncManagers.has(this)).toBe(true)
        expect((runManager as any).currentSyncs).toHaveLength(1)
        if (failure) {
          throw failure
        }
      })

      if (failure) {
        await expect(runManager.run({ server: 1, paths: [selector] }, true)).rejects.toBe(failure)
      } else {
        await expect(runManager.run({ server: 1, paths: [selector] }, true)).resolves.toBeUndefined()
      }

      expect(handshake).toHaveBeenCalledExactlyOnceWith(API.HANDSHAKE, expect.objectContaining({ baseURL: server.url, timeout: 3000 }))
      expect((runManager as any).syncManagers.size).toBe(0)
      expect((runManager as any).currentSyncs).toEqual([])
    } finally {
      vi.restoreAllMocks()
      restoreListeners(snapshot)
    }
  })

  it.each(['9007199254740993', '18446744073709551616', '0042'])('treats the digits-only selector %s as an exact ID', async (selector) => {
    const snapshot = listenerSnapshot()
    try {
      const server = new Server({ id: 1, name: 'server', url: 'https://server.test', syncPaths: [{ id: '42', name: selector }] })
      const runManager = new RunManager()
      Object.assign(runManager, { getServers: () => [server], updatePaths: vi.fn().mockResolvedValue(undefined) })
      const handshake = vi.spyOn(axios, 'get').mockResolvedValue({ status: 200, data: { server: 'sync-in', syncProtocol: 3 } })
      const run = vi.spyOn(SyncManager.prototype, 'run').mockResolvedValue(undefined)

      await runManager.run({ server: 1, paths: [selector] }, true)

      expect(handshake).not.toHaveBeenCalled()
      expect(run).not.toHaveBeenCalled()
    } finally {
      vi.restoreAllMocks()
      restoreListeners(snapshot)
    }
  })

  it.each([
    { label: 'missing', data: { server: 'sync-in' } },
    { label: 'v2', data: { server: 'sync-in', syncProtocol: 2 } },
    { label: 'null', data: { server: 'sync-in', syncProtocol: null } },
    { label: 'unsupported', data: { server: 'sync-in', syncProtocol: 4 } }
  ])('skips path reconciliation when the Sync protocol is $label', async ({ data }) => {
    const snapshot = listenerSnapshot()
    try {
      const server = new Server({ id: 1, name: 'server', url: 'https://server.test', syncPaths: [{ id: '10', name: 'path' }] })
      const runManager = new RunManager()
      const updatePaths = vi.fn()
      const onIncompatibleProtocol = vi.fn()
      Object.assign(runManager, { getServers: () => [server], updatePaths })
      vi.spyOn(axios, 'get').mockResolvedValue({ status: 200, data })

      await runManager.run({ server: 1, paths: ['10'] }, true, true, onIncompatibleProtocol)

      expect(updatePaths).not.toHaveBeenCalled()
      expect(onIncompatibleProtocol).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(server.url))
    } finally {
      vi.restoreAllMocks()
      restoreListeners(snapshot)
    }
  })
})

describe('SyncManager path sizes', () => {
  it('commits parsed sizes after a complete simulation', async () => {
    const { manager, syncPath } = sizeSyncManager()
    const emit = vi.spyOn(coreEvents, 'emit').mockReturnValue(true)
    mockParsedSizes()
    vi.spyOn(Report.prototype, 'run').mockImplementation(async function () {
      const parser = Reflect.get(this, 'diff').fParser as FilesParser
      parser.curSnap.local.set('report-local-alias.bin', [false, 100, 10, '3', null])
      parser.curSnap.remote.set('report-remote-alias.bin', [false, 200, 10, '4', null])
    })

    try {
      await manager.runSync(syncPath, true)

      expect(syncPath).toMatchObject({ localSize: 12, remoteSize: 8 })
      expect(emit).toHaveBeenCalledWith(CORE.SAVE_SETTINGS)
      expect(emit).toHaveBeenCalledWith(CORE.SYNC_STATUS, expect.objectContaining({ state: false, localSize: 12, remoteSize: 8 }))
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('keeps the previous sizes when a simulation is interrupted', async () => {
    const { manager, syncPath } = sizeSyncManager()
    const emit = vi.spyOn(coreEvents, 'emit').mockReturnValue(true)
    mockParsedSizes()
    vi.spyOn(Report.prototype, 'run').mockImplementation(async function () {
      this.wasAborted = true
    })

    try {
      await manager.runSync(syncPath, true)

      expect(syncPath).toMatchObject({ localSize: 1, remoteSize: 2 })
      expect(emit).not.toHaveBeenCalledWith(CORE.SAVE_SETTINGS)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('commits synchronized sizes only after snapshots are saved', async () => {
    const { manager, syncPath } = sizeSyncManager()
    const emit = vi.spyOn(coreEvents, 'emit').mockReturnValue(true)
    mockParsedSizes()
    vi.spyOn(Sync.prototype, 'run').mockResolvedValue(undefined)
    vi.spyOn(FilesParser.prototype, 'saveSnapshots').mockImplementation(async () => {
      expect(syncPath).toMatchObject({ localSize: 1, remoteSize: 2 })
    })

    try {
      await manager.runSync(syncPath)

      expect(syncPath).toMatchObject({ localSize: 12, remoteSize: 8 })
      expect(emit).toHaveBeenCalledWith(CORE.SAVE_SETTINGS)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('keeps the previous sizes when snapshot persistence fails', async () => {
    const { manager, syncPath } = sizeSyncManager()
    const emit = vi.spyOn(coreEvents, 'emit').mockReturnValue(true)
    mockParsedSizes()
    vi.spyOn(Sync.prototype, 'run').mockResolvedValue(undefined)
    vi.spyOn(FilesParser.prototype, 'saveSnapshots').mockRejectedValue(new Error('snapshot failed'))

    try {
      await manager.runSync(syncPath)

      expect(syncPath).toMatchObject({ localSize: 1, remoteSize: 2 })
      expect(emit).not.toHaveBeenCalledWith(CORE.SAVE_SETTINGS)
      expect(syncPath.mainError).toContain('snapshot failed')
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('keeps the previous sizes when synchronization completes with transfer errors', async () => {
    const { manager, syncPath } = sizeSyncManager()
    const emit = vi.spyOn(coreEvents, 'emit').mockReturnValue(true)
    mockParsedSizes()
    vi.spyOn(Sync.prototype, 'run').mockImplementation(async function () {
      this.diff.fParser.curSnap.local.delete('local.bin')
      this.diff.syncPath.lastErrors.push({
        side: SIDE.REMOTE,
        action: F_ACTION.NEW,
        file: 'local.bin',
        isDir: false,
        error: 'upload failed'
      })
    })
    const saveSnapshots = vi.spyOn(FilesParser.prototype, 'saveSnapshots').mockResolvedValue(undefined)

    try {
      await manager.runSync(syncPath)

      expect(saveSnapshots).toHaveBeenCalledWith(false)
      expect(syncPath).toMatchObject({ localSize: 1, remoteSize: 2 })
      expect(emit).not.toHaveBeenCalledWith(CORE.SAVE_SETTINGS)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('keeps the previous sizes when synchronization is interrupted', async () => {
    const { manager, syncPath } = sizeSyncManager()
    const emit = vi.spyOn(coreEvents, 'emit').mockReturnValue(true)
    mockParsedSizes()
    vi.spyOn(Sync.prototype, 'run').mockImplementation(async function () {
      this.wasAborted = true
    })
    const saveSnapshots = vi.spyOn(FilesParser.prototype, 'saveSnapshots').mockResolvedValue(undefined)

    try {
      await manager.runSync(syncPath)

      expect(saveSnapshots).toHaveBeenCalledWith(true)
      expect(syncPath).toMatchObject({ localSize: 1, remoteSize: 2 })
      expect(emit).not.toHaveBeenCalledWith(CORE.SAVE_SETTINGS)
    } finally {
      vi.restoreAllMocks()
    }
  })
})
