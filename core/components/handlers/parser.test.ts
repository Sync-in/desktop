import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import zlib from 'node:zlib'
import { RE2JS } from 're2js'
import { describe, expect, it, vi } from 'vitest'
import { LOCAL_RENDERER } from '../../../main/constants/events'
import { SYNC_PROTOCOL_VERSION } from '../constants/auth'
import { CONFLICT_MODE, DIFF_MODE, SYNC_MODE } from '../constants/diff'
import {
  DEFAULT_FILTERS,
  INCOMPLETE_RETENTION,
  INTERNAL_TEMPORARY_DIRECTORY,
  INTERNAL_VERSIONS_DIRECTORY,
  SIDE,
  SYNC_DIFF_DONE
} from '../constants/handlers'
import type { SyncFileStats } from '../interfaces/sync-diff.interface'
import type { SyncUploadSessionRecord } from '../interfaces/sync-upload-session.interface'
import { SyncPath } from '../models/syncpath'
import { checksumFile, checksumFileWithChunks, getSyncMtime } from '../utils/functions'
import { getDownloadTmpPath, getDownloadTmpPrefix } from '../utils/download-checkpoints'
import { isUploadSessionRecord, uploadSessionMatchesFileStats } from '../utils/upload-session'
import { NormalizedMap } from '../utils/normalizedMap'
import { SYNC_MAX_PATH_FILTER_WARNINGS } from '../utils/path-filters/constants'
import * as syncInode from '../utils/sync-inode'
import { FilesParser } from './parser'

vi.mock('./loggers', () => ({
  getLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    silly: vi.fn()
  })
}))

vi.mock('../utils/functions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/functions')>()
  return {
    ...actual,
    checksumFile: vi.fn(),
    checksumFileWithChunks: vi.fn()
  }
})

const file: SyncFileStats = [false, 4, 10, '1', null]
const clientId = '00000000-0000-4000-8000-000000000001'
const syncPathId = '17'

function createParser(
  mode: SYNC_MODE,
  ignoreDelete: boolean,
  filters: string[] = [],
  post = vi.fn(),
  reportOnly = false,
  appEvents: EventEmitter | null = null,
  localPath = '/local/media',
  pathId: string | number = syncPathId
): FilesParser {
  const syncPath = new SyncPath({
    id: pathId,
    name: 'Media',
    localPath,
    remotePath: 'PERSONAL/media',
    permissions: 'add:modify:delete',
    mode,
    ignoreDelete,
    diffMode: DIFF_MODE.FAST,
    conflictMode: CONFLICT_MODE.RECENT,
    filters
  })
  const req = { server: { id: 1, name: 'server', authID: clientId, identity: () => ({ id: 1, name: 'server' }) }, http: { post } }
  return new FilesParser(syncPath, req as any, reportOnly, appEvents)
}

function firstSyncError(parser: FilesParser): unknown {
  try {
    ;(parser as any).checkOnFirstSync()
  } catch (error) {
    return error
  }
  return undefined
}

describe('FilesParser first synchronization guard', () => {
  it.each([
    { mode: SYNC_MODE.UPLOAD, populatedSide: 'remote' },
    { mode: SYNC_MODE.DOWNLOAD, populatedSide: 'local' }
  ])('keeps the destructive empty-source guard in $mode mode', ({ mode, populatedSide }) => {
    const parser = createParser(mode, false)
    parser.curSnap[populatedSide as 'local' | 'remote'] = new NormalizedMap<string, SyncFileStats>([['file.txt', file]])

    expect(firstSyncError(parser)).toEqual(expect.stringContaining('will be deleted'))
    expect(parser.wasAborted).toBe(true)
  })

  it.each([
    { mode: SYNC_MODE.UPLOAD, populatedSide: 'remote' },
    { mode: SYNC_MODE.DOWNLOAD, populatedSide: 'local' }
  ])('does not block an empty source when deletions are ignored in $mode mode', ({ mode, populatedSide }) => {
    const parser = createParser(mode, true)
    parser.curSnap[populatedSide as 'local' | 'remote'] = new NormalizedMap<string, SyncFileStats>([['file.txt', file]])

    expect(firstSyncError(parser)).toBeUndefined()
    expect(parser.wasAborted).toBe(false)
  })
})

describe('FilesParser snapshot sizes', () => {
  it('sums file sizes without counting directories', () => {
    const parser = createParser(SYNC_MODE.BOTH, false)
    parser.curSnap.local = new NormalizedMap<string, SyncFileStats>([
      ['directory', [true, 0, 10, '1', null]],
      ['directory/first.bin', [false, 4, 10, '2', null]],
      ['second.bin', [false, 8, 10, '3', null]]
    ])
    parser.curSnap.remote = new NormalizedMap<string, SyncFileStats>([['remote.bin', [false, 6, 10, '4', null]]])

    expect(parser.getSize(SIDE.LOCAL)).toBe(12)
    expect(parser.getSize(SIDE.REMOTE)).toBe(6)
  })

  it('logs the calculated local size when parsing completes', async () => {
    const parser = createParser(SYNC_MODE.BOTH, false)
    vi.spyOn(parser as any, 'getLocalFiles').mockImplementation(async function* () {
      yield ['file.bin', file]
    })

    await (parser as any).runLocal()

    expect(parser.logger.info).toHaveBeenCalledWith('Local parsing done (1 files, 4.00 B)')
  })
})

describe('FilesParser snapshot migration', () => {
  it('keeps the previous mtime rounding near a second boundary', () => {
    expect(getSyncMtime(10_999_499_999n)).toBe(10)
    expect(getSyncMtime(10_999_500_000n)).toBe(11)
  })

  it('retries the versioned snapshot when another run has just removed the legacy file', async () => {
    const parser = createParser(SYNC_MODE.BOTH, false)
    const versionedPath = (parser as any).syncPath.getSnapshotPath('l', 1)
    const legacyPath = (parser as any).syncPath.getSnapshotPath('l', 1, true)
    const content = JSON.stringify([['safe.bin', file]])
    const missingSnapshot = Object.assign(new Error('Snapshot not found'), { code: 'ENOENT' })
    const readFile = vi.spyOn(fs, 'readFile').mockRejectedValueOnce(missingSnapshot).mockRejectedValueOnce(missingSnapshot).mockResolvedValue(content)

    try {
      await expect((parser as any).readSnapshot('l', versionedPath)).resolves.toEqual({ content, legacy: false })
      expect(readFile.mock.calls).toEqual([
        [versionedPath, 'utf8'],
        [legacyPath, 'utf8'],
        [versionedPath, 'utf8']
      ])
    } finally {
      readFile.mockRestore()
    }
  })

  it('migrates legacy snapshots on sync load and leaves them on disk in report mode', async () => {
    const legacyPathId = 17
    const snapshotDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'sync-in-parser-snapshots-'))
    const getSnapshotPath = SyncPath.prototype.getSnapshotPath
    const snapshotPath = vi.spyOn(SyncPath.prototype, 'getSnapshotPath').mockImplementation(function (side, serverId, legacy) {
      return path.join(snapshotDirectory, path.basename(getSnapshotPath.call(this, side, serverId, legacy)))
    })
    const normalizeInode = vi.spyOn(syncInode, 'normalizeSnapshotInode')
    const localPath = path.join(snapshotDirectory, `l_1_${legacyPathId}.v${SYNC_PROTOCOL_VERSION}.json`)
    const remotePath = path.join(snapshotDirectory, `r_1_${legacyPathId}.v${SYNC_PROTOCOL_VERSION}.json`)
    const incompletePath = path.join(snapshotDirectory, `i_1_${legacyPathId}.v${SYNC_PROTOCOL_VERSION}.json`)
    const legacyLocalPath = path.join(snapshotDirectory, `l_1_${legacyPathId}.json`)
    const legacyRemotePath = path.join(snapshotDirectory, `r_1_${legacyPathId}.json`)
    const legacyIncompletePath = path.join(snapshotDirectory, `i_1_${legacyPathId}.json`)
    const unsafeInode = Number.MAX_SAFE_INTEGER + 1
    const localSnapshot = JSON.stringify([
      ['bad.bin', null],
      ['safe.bin', [false, 4, 10, 1, null]]
    ])
    const legacySession = {
      checksum: null,
      chunkSize: 4,
      ino: 1,
      method: 'put',
      mtime: 10,
      size: 4,
      uploadId: clientId
    }

    try {
      await Promise.all([
        fs.writeFile(legacyLocalPath, localSnapshot),
        fs.writeFile(
          legacyRemotePath,
          JSON.stringify([
            ['unknown.bin', [false, 4, 10, unsafeInode, 'checksum']],
            ['exact.bin', [false, 4, 10, Number.MAX_SAFE_INTEGER, null]]
          ])
        ),
        fs.writeFile(
          legacyIncompletePath,
          JSON.stringify({
            local: [['download.bin', [false, 4, 10, 2, null, 2]]],
            remote: [['upload.bin', [false, 4, 10, unsafeInode, null, 3]]],
            uploads: [
              ['safe.bin', legacySession],
              ['unknown.bin', { ...legacySession, ino: unsafeInode }]
            ]
          })
        )
      ])

      const report = createParser(SYNC_MODE.BOTH, false, [], vi.fn(), true)
      await (report as any).loadSnapShots()

      expect((report as any).syncPath.firstSync).toBe(false)
      expect(report.oldSnap.local.get('safe.bin')).toEqual(file)
      expect(report.getUploadSession('safe.bin')).toEqual({ ...legacySession, ino: '1' })
      expect((await fs.readdir(snapshotDirectory)).sort()).toEqual(
        [legacyIncompletePath, legacyLocalPath, legacyRemotePath].map((snapshot) => path.basename(snapshot)).sort()
      )
      await expect(fs.readFile(legacyLocalPath, 'utf8')).resolves.toBe(localSnapshot)

      const parser = createParser(SYNC_MODE.BOTH, false)
      await (parser as any).loadSnapShots()

      expect((parser as any).syncPath.firstSync).toBe(false)
      expect(parser.oldSnap.local.has('bad.bin')).toBe(false)
      expect(parser.oldSnap.local.get('safe.bin')).toEqual([false, 4, 10, '1', null])
      expect(parser.oldSnap.remote.get('unknown.bin')).toEqual([false, 4, 10, null, 'checksum'])
      expect(parser.oldSnap.remote.get('exact.bin')).toEqual([false, 4, 10, '9007199254740991', null])
      expect(parser.oldDownloadCheckpoints.get('download.bin')).toEqual([false, 4, 10, '2', null])
      expect(parser.getUploadSession('safe.bin')).toEqual({ ...legacySession, ino: '1' })
      expect(parser.getUploadSession('unknown.bin')).toEqual({ ...legacySession, ino: null })
      expect((await fs.readdir(snapshotDirectory)).sort()).toEqual(
        [incompletePath, localPath, remotePath].map((snapshot) => path.basename(snapshot)).sort()
      )
      expect(parser.logger.info).toHaveBeenCalledWith(`Migrated snapshot ${path.basename(legacyIncompletePath)} to ${path.basename(incompletePath)}`)

      expect(JSON.parse(await fs.readFile(localPath, 'utf8'))).toEqual([['safe.bin', file]])
      expect(JSON.parse(await fs.readFile(remotePath, 'utf8'))).toEqual([...parser.oldSnap.remote])
      expect(JSON.parse(await fs.readFile(incompletePath, 'utf8'))).toEqual({
        local: [['download.bin', [false, 4, 10, '2', null]]],
        uploads: [...parser.uploadSessions]
      })

      await Promise.all([
        fs.rm(localPath),
        fs.writeFile(remotePath, JSON.stringify([['exact.bin', [false, 4, 10, '9007199254740993', null]]])),
        fs.writeFile(legacyLocalPath, localSnapshot),
        fs.writeFile(legacyRemotePath, '[]'),
        fs.writeFile(legacyIncompletePath, '{}')
      ])
      normalizeInode.mockClear()
      const resumed = createParser(SYNC_MODE.BOTH, false, [], vi.fn(), false, null, snapshotDirectory, legacyPathId)
      expect((resumed as any).syncPath.id).toBe(syncPathId)
      const renameSnapshot = vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('Cannot replace local snapshot'))
      try {
        await (resumed as any).loadSnapShots()
        expect(renameSnapshot).toHaveBeenCalledWith(expect.stringMatching(/\.json\.[0-9a-f-]{36}\.tmp$/), localPath)
      } finally {
        renameSnapshot.mockRestore()
      }

      expect((resumed as any).syncPath.firstSync).toBe(false)
      expect(normalizeInode.mock.calls).toEqual([[1]])
      expect(resumed.oldSnap.local.get('safe.bin')).toEqual(file)
      expect(resumed.oldSnap.remote.get('exact.bin')).toEqual([false, 4, 10, '9007199254740993', null])
      expect(resumed.getUploadSession('safe.bin')).toEqual({ ...legacySession, ino: '1' })
      expect(resumed.logger.warn).toHaveBeenCalledWith(expect.stringContaining(`Unable to migrate snapshot ${path.basename(localPath)}`))
      await expect(fs.readFile(legacyLocalPath, 'utf8')).resolves.toBe(localSnapshot)
      await expect(fs.access(localPath)).rejects.toMatchObject({ code: 'ENOENT' })

      resumed.curSnap.local = resumed.oldSnap.local
      resumed.curSnap.remote = resumed.oldSnap.remote
      resumed.downloadCheckpoints = resumed.oldDownloadCheckpoints
      await resumed.saveSnapshots()

      expect(JSON.parse(await fs.readFile(localPath, 'utf8'))).toEqual([['safe.bin', file]])
      await expect(fs.access(legacyLocalPath)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(fs.readFile(legacyRemotePath, 'utf8')).resolves.toBe('[]')
      await expect(fs.readFile(legacyIncompletePath, 'utf8')).resolves.toBe('{}')

      await (resumed as any).syncPath.removeSnapShots(1)
      await expect(fs.readdir(snapshotDirectory)).resolves.toEqual([])
    } finally {
      normalizeInode.mockRestore()
      snapshotPath.mockRestore()
      await fs.rm(snapshotDirectory, { force: true, recursive: true })
    }
  })
})

describe('FilesParser upload checksums', () => {
  it('calculates only the global checksum for a download-only path', async () => {
    const parser = createParser(SYNC_MODE.DOWNLOAD, false)
    parser.req.server.maxUploadChunkSize = 4
    vi.mocked(checksumFile).mockResolvedValue('global-checksum')
    vi.mocked(checksumFileWithChunks).mockResolvedValue({ checksum: 'chunked-checksum', chunks: ['chunk'] })

    await expect((parser as any).getChecksumFile('file.bin', '/local/media/file.bin', 8, '1', 10)).resolves.toBe('global-checksum')

    expect(checksumFile).toHaveBeenCalledWith('/local/media/file.bin')
    expect(checksumFileWithChunks).not.toHaveBeenCalled()
  })

  it('reuses the global checksum for a file that fits in one upload chunk', async () => {
    const parser = createParser(SYNC_MODE.UPLOAD, false)
    parser.req.server.maxUploadChunkSize = 4
    vi.mocked(checksumFile).mockResolvedValue('global-checksum')

    const globalChecksum = await (parser as any).getChecksumFile('file.bin', '/local/media/file.bin', 4, '1', 10)
    const chunks = await parser.getUploadChunkChecksums('file.bin', '/local/media/file.bin', [false, 4, 10, '1', globalChecksum], 4)

    expect(chunks).toEqual(['global-checksum'])
    expect(checksumFile).toHaveBeenCalledWith('/local/media/file.bin')
    expect(checksumFileWithChunks).not.toHaveBeenCalled()
  })
})

describe('FilesParser upload session records', () => {
  const session: SyncUploadSessionRecord = {
    checksum: null,
    chunkSize: 4,
    ino: '1',
    method: 'put',
    mtime: 10,
    size: 4,
    uploadId: '00000000-0000-4000-8000-000000000001'
  }

  it('requires a persisted local inode', () => {
    expect(isUploadSessionRecord(session)).toBe(true)
    expect(isUploadSessionRecord({ ...session, ino: undefined })).toBe(false)
  })

  it('matches the inode locally but not when reconciling the published remote file', () => {
    const localStats: SyncFileStats = [false, 4, 10, '1', null]
    const replacedLocalStats: SyncFileStats = [false, 4, 10, '2', null]

    expect(uploadSessionMatchesFileStats(session, localStats, true)).toBe(true)
    expect(uploadSessionMatchesFileStats(session, replacedLocalStats, true)).toBe(false)
    expect(uploadSessionMatchesFileStats(session, replacedLocalStats)).toBe(true)
    expect(uploadSessionMatchesFileStats({ ...session, ino: null }, [false, 4, 10, null, null], true)).toBe(false)
  })

  it('removes a completed session record when the published remote inode differs', async () => {
    const parser = createParser(SYNC_MODE.BOTH, false)
    const localStats: SyncFileStats = [false, 4, 10, '1', null]
    const remoteStats: SyncFileStats = [false, 4, 10, '99', null]
    const remove = vi.fn().mockResolvedValue(undefined)
    parser.req.server.maxUploadChunkSize = 4
    ;(parser as any).req.http.delete = remove
    ;(parser as any).queueIncompleteSnapshotSave = vi.fn().mockResolvedValue(undefined)
    parser.curSnap.local.set('published.bin', localStats)
    parser.curSnap.remote.set('published.bin', remoteStats)
    parser.uploadSessions.set('published.bin', session)

    await (parser as any).reconcileUploadSessions()

    expect(parser.uploadSessions.has('published.bin')).toBe(false)
    expect(remove).toHaveBeenCalledOnce()
  })

  it('persists only eager session additions and batches completed-session removal', async () => {
    const parser = createParser(SYNC_MODE.BOTH, false)
    const save = vi.fn().mockResolvedValue(undefined)
    ;(parser as any).queueIncompleteSnapshotSave = save

    await parser.setUploadSession('small.bin', session, false)
    await parser.removeUploadSession('small.bin')
    await parser.setUploadSession('large.bin', session)

    expect(save).toHaveBeenCalledOnce()
  })
})

describe('FilesParser remote checksum cache', () => {
  it('sends only reusable checksums in the gzip payload', async () => {
    const post = vi.fn().mockResolvedValue({ data: Readable.from([SYNC_DIFF_DONE + '\n']) })
    const parser = createParser(SYNC_MODE.BOTH, false, [], post)
    Object.assign((parser as any).syncPath, { diffMode: DIFF_MODE.SECURE, firstSync: false })
    const cached: SyncFileStats = [false, 4, 10, '9007199254740993', 'checksum']
    parser.oldSnap.remote.set('cached.bin', cached)
    parser.oldSnap.remote.set('missing-inode.bin', [false, 4, 10, null, 'checksum'])
    parser.oldSnap.remote.set('missing-checksum.bin', file)
    parser.oldSnap.remote.set('empty-checksum.bin', [false, 4, 10, '2', ''])

    await (parser as any).getRemoteFiles().next()

    expect(post).toHaveBeenCalledOnce()
    expect(post).toHaveBeenCalledWith(expect.any(String), expect.any(Buffer), {
      responseType: 'stream',
      headers: { 'Content-Encoding': 'gzip', 'Content-Type': 'application/octet-stream' }
    })
    expect(JSON.parse(zlib.gunzipSync(post.mock.calls[0][1]).toString('utf8'))).toEqual({
      secureDiff: true,
      firstSync: false,
      defaultFilters: [...DEFAULT_FILTERS],
      pathFilters: null,
      snapshot: { 'cached.bin': cached }
    })
  })

  it('keeps secure diff enabled without gzip when no checksum can be reused', async () => {
    const post = vi.fn().mockResolvedValue({ data: Readable.from([SYNC_DIFF_DONE + '\n']) })
    const parser = createParser(SYNC_MODE.BOTH, false, [], post)
    Object.assign((parser as any).syncPath, { diffMode: DIFF_MODE.SECURE, firstSync: false })
    parser.oldSnap.remote.set('missing-checksum.bin', file)
    parser.oldSnap.remote.set('missing-inode.bin', [false, 4, 10, null, 'checksum'])

    await (parser as any).getRemoteFiles().next()

    expect(post).toHaveBeenCalledOnce()
    expect(post).toHaveBeenCalledWith(
      expect.any(String),
      { secureDiff: true, firstSync: false, defaultFilters: [...DEFAULT_FILTERS], pathFilters: null },
      { responseType: 'stream' }
    )
  })

  it('sends the secure diff without the cache when gzip fails', async () => {
    const post = vi.fn().mockResolvedValue({ data: Readable.from([SYNC_DIFF_DONE + '\n']) })
    const parser = createParser(SYNC_MODE.BOTH, false, ['\\.tmp$'], post)
    Object.assign((parser as any).syncPath, { diffMode: DIFF_MODE.SECURE, firstSync: false })
    parser.oldSnap.remote.set('cached.bin', [false, 4, 10, '1', 'checksum'])
    const gzip = vi.spyOn(zlib, 'gzip').mockImplementationOnce((...args) => {
      const callback = args.at(-1) as zlib.CompressCallback
      queueMicrotask(() => callback(new Error('Cannot compress snapshot'), Buffer.alloc(0)))
    })

    try {
      await (parser as any).getRemoteFiles().next()

      expect(gzip).toHaveBeenCalledOnce()
      expect(post).toHaveBeenCalledOnce()
      expect(post).toHaveBeenCalledWith(
        expect.any(String),
        { secureDiff: true, firstSync: false, defaultFilters: [...DEFAULT_FILTERS], pathFilters: '\\.tmp$' },
        { responseType: 'stream' }
      )
    } finally {
      gzip.mockRestore()
    }
  })

  it('does not request the remote diff when stopped during gzip compression', async () => {
    const post = vi.fn().mockResolvedValue({ data: Readable.from([SYNC_DIFF_DONE + '\n']) })
    const parser = createParser(SYNC_MODE.BOTH, false, [], post)
    Object.assign((parser as any).syncPath, { diffMode: DIFF_MODE.SECURE, firstSync: false })
    parser.oldSnap.remote.set('cached.bin', [false, 4, 10, '1', 'checksum'])
    const gzip = vi.spyOn(zlib, 'gzip').mockImplementationOnce((...args) => {
      const callback = args.at(-1) as zlib.CompressCallback
      queueMicrotask(() => {
        parser.stop()
        callback(null, Buffer.from('compressed snapshot'))
      })
    })

    try {
      await expect((parser as any).getRemoteFiles().next()).rejects.toBe('aborted')
      expect(gzip).toHaveBeenCalledOnce()
      expect(post).not.toHaveBeenCalled()
    } finally {
      gzip.mockRestore()
    }
  })
})

describe('FilesParser path filters', () => {
  it.each([INTERNAL_TEMPORARY_DIRECTORY, INTERNAL_VERSIONS_DIRECTORY])('reserves only the exact internal directory name %s', (name) => {
    const parser = createParser(SYNC_MODE.BOTH, false)
    const uppercaseName = name.toUpperCase()
    const userDirectoryName = `${name}-user`

    expect(DEFAULT_FILTERS.has(name)).toBe(true)
    expect((parser as any).isFiltered(SIDE.LOCAL, name, name, true)).toBe(true)
    expect((parser as any).isFiltered(SIDE.LOCAL, uppercaseName, uppercaseName, true)).toBe(true)
    expect((parser as any).isFiltered(SIDE.LOCAL, userDirectoryName, userDirectoryName, true)).toBe(false)
    expect((parser as any).isFiltered(SIDE.LOCAL, '.sync-in.document', '.sync-in.document', false)).toBe(false)
  })

  it('scans ordinary .sync-in files but not the internal temporary directory', async () => {
    const localPath = await fs.mkdtemp(path.join(os.tmpdir(), 'sync-in-parser-filter-'))
    const parser = createParser(SYNC_MODE.BOTH, false, [], vi.fn(), false, null, localPath)
    await fs.writeFile(path.join(localPath, '.sync-in.document'), 'user data')
    await fs.mkdir(path.join(localPath, INTERNAL_TEMPORARY_DIRECTORY))
    await fs.writeFile(path.join(localPath, INTERNAL_TEMPORARY_DIRECTORY, 'internal.part'), 'internal data')

    try {
      const files = []
      for await (const [filePath] of (parser as any).getLocalFiles(localPath)) files.push(filePath)

      expect(files).toEqual(['.sync-in.document'])
    } finally {
      await fs.rm(localPath, { force: true, recursive: true })
    }
  })

  it('keeps ordinary remote .sync-in files visible', async () => {
    const filePath = '.sync-in.remote.bin'
    const stats: SyncFileStats = [false, 4, 10, '9007199254740993', null]
    const post = vi.fn().mockResolvedValue({ data: Readable.from([`${JSON.stringify({ [filePath]: stats })}\n${SYNC_DIFF_DONE}\n`]) })
    const parser = createParser(SYNC_MODE.BOTH, false, [], post)
    const files = []

    for await (const entry of (parser as any).getRemoteFiles()) {
      files.push(entry)
      parser.curSnap.remote.set(entry[0], entry[1])
    }

    expect(files).toEqual([[filePath, stats]])
    expect(parser.logger.info).toHaveBeenCalledWith('Remote parsing done (1 files, 4.00 B)')
  })

  it('filters locally with RE2JS and warns about an ignored alternative', () => {
    const post = vi.fn()
    const parser = createParser(SYNC_MODE.BOTH, false, ['(?=cache)', 'documents/.+\\.pdf$'], post)

    expect((parser as any).syncPathFilters).toBeInstanceOf(RE2JS)
    expect((parser as any).isFiltered(SIDE.LOCAL, 'report.PDF', 'DOCUMENTS/report.PDF', false)).toBe(true)
    expect((parser as any).isFiltered(SIDE.LOCAL, 'report.txt', 'DOCUMENTS/report.txt', false)).toBe(false)
    expect(parser.logger.warn).toHaveBeenCalledOnce()
    expect(vi.mocked(parser.logger.warn).mock.calls[0][0]).toContain('Invalid or unsupported path filter pattern')
    expect(post).not.toHaveBeenCalled()
  })

  it.each([
    { case: 'partially supported alternatives', filters: ['(?=cache)', '\\.tmp$'], expected: '(?=cache)|\\.tmp$' },
    { case: 'no filters', filters: [], expected: null }
  ])('sends the original string source for $case', async ({ filters, expected }) => {
    const post = vi.fn().mockResolvedValue({ data: Readable.from([SYNC_DIFF_DONE + '\n']) })
    const parser = createParser(SYNC_MODE.BOTH, false, filters, post)
    const files = []

    for await (const entry of (parser as any).getRemoteFiles()) {
      files.push(entry)
    }

    expect(files).toEqual([])
    expect(post).toHaveBeenCalledOnce()
    expect(post).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ pathFilters: expected }), { responseType: 'stream' })
  })

  it('uses no matcher and notifies once when every alternative is ignored', () => {
    const appEvents = new EventEmitter()
    const notification = vi.fn()
    const post = vi.fn()
    appEvents.on(LOCAL_RENDERER.SYNC.MSG, notification)

    const parser = createParser(SYNC_MODE.BOTH, false, ['(?=cache)', '(?=documents)'], post, false, appEvents)

    expect((parser as any).syncPathFilters).toBeNull()
    expect((parser as any).isFiltered(SIDE.LOCAL, 'report.txt', 'documents/report.txt', false)).toBe(false)
    expect(parser.logger.warn).toHaveBeenCalledTimes(2)
    expect(notification).toHaveBeenCalledOnce()
    expect(notification).toHaveBeenCalledWith(
      expect.objectContaining({ serverId: 1, title: expect.stringContaining('Media'), body: expect.stringContaining('2 path filter') })
    )
    expect(post).not.toHaveBeenCalled()
  })

  it('caps rejection logs while notifying about every ignored alternative', () => {
    const appEvents = new EventEmitter()
    const notification = vi.fn()
    const count = SYNC_MAX_PATH_FILTER_WARNINGS + 2
    const source = Array(count).fill('(?=x)').join('|')
    appEvents.on(LOCAL_RENDERER.SYNC.MSG, notification)

    const parser = createParser(SYNC_MODE.BOTH, false, [source], vi.fn(), false, appEvents)

    expect(parser.logger.warn).toHaveBeenCalledTimes(SYNC_MAX_PATH_FILTER_WARNINGS + 1)
    expect(vi.mocked(parser.logger.warn).mock.calls[SYNC_MAX_PATH_FILTER_WARNINGS][0]).toContain('2 additional path filter alternatives')
    expect(notification).toHaveBeenCalledOnce()
    expect(notification).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining(`${count} path filter`) }))
  })
})

describe('FilesParser download checkpoints', () => {
  it('restores a tracked staging file without scanning the internal directory', async () => {
    const localPath = await fs.mkdtemp(path.join(os.tmpdir(), 'sync-in-parser-download-'))
    const parser = createParser(SYNC_MODE.BOTH, false, [], vi.fn(), false, null, localPath)
    const filePath = 'documents/download.bin'
    const realTmpPath = getDownloadTmpPath(localPath, clientId, syncPathId, filePath)
    parser.oldDownloadCheckpoints.set(filePath, [false, 100, 10, '1', null])
    await fs.mkdir(path.dirname(realTmpPath))
    await fs.writeFile(realTmpPath, Buffer.alloc(12))
    await fs.utimes(realTmpPath, new Date(0), new Date(0))

    try {
      await (parser as any).restoreDownloadCheckpoints()

      expect(parser.downloadCheckpoints.get(filePath)).toEqual([false, 100, 10, '1', null])
      await expect(fs.stat(realTmpPath)).resolves.toMatchObject({ size: 12 })
    } finally {
      await fs.rm(localPath, { force: true, recursive: true })
    }
  })

  it('removes an expired tracked staging file', async () => {
    const localPath = await fs.mkdtemp(path.join(os.tmpdir(), 'sync-in-parser-download-'))
    const parser = createParser(SYNC_MODE.BOTH, false, [], vi.fn(), false, null, localPath)
    const filePath = 'documents/download.bin'
    const realTmpPath = getDownloadTmpPath(localPath, clientId, syncPathId, filePath)
    parser.oldDownloadCheckpoints.set(filePath, [false, 100, 10, '1', null])
    await fs.mkdir(path.dirname(realTmpPath))
    await fs.writeFile(realTmpPath, Buffer.alloc(12))
    const temporaryStats = await fs.lstat(realTmpPath)
    const now = vi.spyOn(Date, 'now').mockReturnValue(temporaryStats.ctimeMs + (INCOMPLETE_RETENTION + 1) * 1000)

    try {
      await (parser as any).restoreDownloadCheckpoints()

      expect(parser.downloadCheckpoints.has(filePath)).toBe(false)
      await expect(fs.stat(realTmpPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      now.mockRestore()
      await fs.rm(localPath, { force: true, recursive: true })
    }
  })

  it('removes a tracked staging entry that is not a regular file', async () => {
    const localPath = await fs.mkdtemp(path.join(os.tmpdir(), 'sync-in-parser-download-'))
    const parser = createParser(SYNC_MODE.BOTH, false, [], vi.fn(), false, null, localPath)
    const filePath = 'documents/download.bin'
    const realTmpPath = getDownloadTmpPath(localPath, clientId, syncPathId, filePath)
    parser.oldDownloadCheckpoints.set(filePath, [false, 100, 10, '1', null])
    await fs.mkdir(realTmpPath, { recursive: true })

    try {
      await (parser as any).restoreDownloadCheckpoints()

      expect(parser.downloadCheckpoints.has(filePath)).toBe(false)
      await expect(fs.stat(realTmpPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await fs.rm(localPath, { force: true, recursive: true })
    }
  })

  it('cleans only expired orphan files owned by the current client and sync path', async () => {
    const localPath = await fs.mkdtemp(path.join(os.tmpdir(), 'sync-in-parser-download-'))
    const parser = createParser(SYNC_MODE.BOTH, false, [], vi.fn(), false, null, localPath)
    const temporaryDirectory = path.join(localPath, INTERNAL_TEMPORARY_DIRECTORY)
    const ownedName = `${getDownloadTmpPrefix(clientId, syncPathId)}${'a'.repeat(64)}.part`
    const invalidOwnedName = `${getDownloadTmpPrefix(clientId, syncPathId)}${'e'.repeat(64)}.part`
    const foreignNames = [
      `desktop-00000000-0000-4000-8000-000000000002-sync-path-${syncPathId}-download-${'b'.repeat(64)}.part`,
      `desktop-${clientId}-sync-path-18-download-${'c'.repeat(64)}.part`,
      `server-user-42-download-${'d'.repeat(64)}.part`,
      'unknown.part'
    ]
    await fs.mkdir(temporaryDirectory)
    await fs.mkdir(path.join(temporaryDirectory, invalidOwnedName))
    await Promise.all([ownedName, ...foreignNames].map((name) => fs.writeFile(path.join(temporaryDirectory, name), name)))
    await Promise.all([ownedName, ...foreignNames].map((name) => fs.utimes(path.join(temporaryDirectory, name), new Date(0), new Date(0))))
    const temporaryStats = await fs.lstat(path.join(temporaryDirectory, ownedName))
    const now = vi.spyOn(Date, 'now').mockReturnValue(temporaryStats.ctimeMs + (INCOMPLETE_RETENTION + 1) * 1000)

    try {
      await (parser as any).restoreDownloadCheckpoints()

      await expect(fs.readdir(temporaryDirectory).then((entries) => entries.sort())).resolves.toEqual(foreignNames.sort())
    } finally {
      now.mockRestore()
      await fs.rm(localPath, { force: true, recursive: true })
    }
  })
})
