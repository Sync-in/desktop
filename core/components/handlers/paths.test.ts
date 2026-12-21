import { expect, it, vi } from 'vitest'
import { API } from '../constants/requests'
import { Server } from '../models/server'
import { cleanupDownloadTmpFiles } from '../utils/download-checkpoints'
import { CORE, coreEvents } from './events'
import { PathsManager } from './paths'
import { ServersManager } from './servers'

vi.mock('./servers', () => ({ ServersManager: { find: vi.fn() } }))

vi.mock('./loggers', () => ({ getLogger: () => ({ debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }) }))

vi.mock('../utils/download-checkpoints', () => ({ cleanupDownloadTmpFiles: vi.fn().mockResolvedValue(undefined) }))

it('saves once after applying server updates and removals by exact path ID', async () => {
  const removedId = '9007199254740992'
  const updatedId = '9007199254740993'
  const server = new Server({
    id: 1,
    name: 'server',
    url: 'https://server.test',
    authID: '00000000-0000-4000-8000-000000000001',
    authToken: 'token',
    syncPaths: [
      { id: removedId, name: 'removed', localPath: '/local/removed', remotePath: 'personal/removed' },
      { id: updatedId, name: 'updated', localPath: '/local/updated', remotePath: 'personal/updated' }
    ]
  })
  vi.mocked(ServersManager.find).mockReturnValue(server)
  const manager = new PathsManager(server.id)
  const put = vi.spyOn(manager.req.http, 'put').mockResolvedValue({
    data: { add: [], update: [{ id: updatedId, enabled: false }], delete: [removedId] }
  })
  const deletePath = vi.spyOn(manager.req.http, 'delete').mockResolvedValue(undefined)
  const removedPath = server.syncPaths[0]
  const removeSnapshots = vi.spyOn(removedPath, 'removeSnapShots').mockResolvedValue(undefined)
  const removeLogs = vi.spyOn(removedPath, 'removeLogs').mockResolvedValue(undefined)
  const savedPaths: { id: string; enabled: boolean }[][] = []
  const emit = vi.spyOn(coreEvents, 'emit').mockImplementation(() => {
    savedPaths.push(server.syncPaths.map((path) => ({ id: path.id, enabled: path.enabled })))
    return true
  })

  try {
    await expect(manager.update()).resolves.toBe(true)

    expect(put).toHaveBeenCalledExactlyOnceWith(API.PATHS, [expect.objectContaining({ id: removedId }), expect.objectContaining({ id: updatedId })])
    expect(deletePath).not.toHaveBeenCalled()
    expect(cleanupDownloadTmpFiles).toHaveBeenCalledExactlyOnceWith(removedPath.localPath, server.authID, removedId)
    expect(removeSnapshots).toHaveBeenCalledExactlyOnceWith(server.id)
    expect(removeLogs).toHaveBeenCalledExactlyOnceWith(server.id)
    expect(emit).toHaveBeenCalledExactlyOnceWith(CORE.SAVE_SETTINGS, true)
    expect(savedPaths).toEqual([[{ id: updatedId, enabled: false }]])
  } finally {
    manager.req.cleanOnExit()
    vi.restoreAllMocks()
  }
})
