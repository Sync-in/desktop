import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { constants, createReadStream, createWriteStream, existsSync, readFileSync, type Stats, writeFileSync } from 'node:fs'
import fse from 'fs-extra'
import { ENVIRONMENT, HAS_TTY, IS_WINDOWS } from '../../constants'
import { SYNC_SERVER_REQUIRED_VERSION } from '../constants/auth'
import { SYNC_SERVER_VERSION_REQUIRED_ERROR } from '../constants/errors'
import { DEFAULT_HIGH_WATER_MARK, F_STAT, SYNC_CHECKSUM_ALG } from '../constants/handlers'
import type { TransferProgress } from '../handlers/transfers'
import type { SyncClientInfo } from '../interfaces/sync-client-info.interface'
import crypto, { type Hash } from 'node:crypto'
import type { SyncFileStats, SyncSnapShot } from '../interfaces/sync-diff.interface'
import type { ThrottledFunction } from '../interfaces/throttled.interface'
import type { SyncFileChunkChecksums } from '../interfaces/sync-upload-session.interface'
import type { SyncPath } from '../models/syncpath'
import { NormalizedMap } from './normalizedMap'
import { normalizeSnapshotInode } from './sync-inode'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'

export const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB']
export const stdoutColors = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  crimson: '\x1b[38m'
}

export const regexSlash = new RegExp('/', 'g')
export const regexpEscape = /[.*+?^${}()|[\]\\]/g
export const reservedUrlChars = new Map([
  ['#', '%23'],
  ['?', '%3F'],
  ['%', '%25'],
  [' ', '%20']
])

export const throttleFunc = <TArgs extends any[]>(context: any, func: (...args: TArgs) => void, delay: number): ThrottledFunction<TArgs> => {
  let lastFunc: ReturnType<typeof setTimeout> | undefined
  let lastRan = 0
  let pendingArgs: TArgs | undefined
  const safeDelay = Number.isFinite(delay) && delay > 0 ? Math.trunc(delay) : 0

  const throttled: ThrottledFunction<TArgs> = (...args: TArgs) => {
    const now = Date.now()
    if (!lastRan || now - lastRan >= safeDelay) {
      if (lastFunc) {
        clearTimeout(lastFunc)
        lastFunc = undefined
      }
      pendingArgs = undefined
      func.apply(context, args)
      lastRan = now
      return
    } else {
      clearTimeout(lastFunc)
      pendingArgs = args
      const elapsed = Math.max(0, now - lastRan)
      const remaining = Math.max(0, safeDelay - Math.min(elapsed, safeDelay))
      lastFunc = setTimeout(function () {
        if (pendingArgs && Date.now() - lastRan >= safeDelay) {
          func.apply(context, pendingArgs)
          pendingArgs = undefined
          lastRan = Date.now()
        }
        lastFunc = undefined
      }, remaining)
    }
  }

  throttled.cancel = () => {
    if (lastFunc) {
      clearTimeout(lastFunc)
      lastFunc = undefined
    }
    pendingArgs = undefined
  }

  throttled.flush = () => {
    if (!pendingArgs) return
    if (lastFunc) {
      clearTimeout(lastFunc)
      lastFunc = undefined
    }
    const args = pendingArgs
    pendingArgs = undefined
    func.apply(context, args)
    lastRan = Date.now()
  }

  return throttled
}

function encodeReservedUrlChars(url: string): string {
  const buffer: string[] = []
  for (const char of url) {
    buffer.push(reservedUrlChars.get(char) || char)
  }
  return buffer.join('')
}

export function checkReservedUrlChars(url: string): string {
  for (const char of reservedUrlChars.keys()) {
    if (url.indexOf(char) > -1) {
      return encodeReservedUrlChars(url)
    }
  }
  return url
}

function regExpEscape(content: string): string {
  return content.replace(regexpEscape, '\\$&')
}

export function isPathInsideRoot(rootPath: string, targetPath: string, allowRoot = true): boolean {
  const root = path.resolve(rootPath)
  const target = path.resolve(targetPath)
  const relative = path.relative(root, target)
  return allowRoot
    ? !relative || (!relative.startsWith('..') && !path.isAbsolute(relative))
    : !!relative && !relative.startsWith('..') && !path.isAbsolute(relative)
}

export function toHumanSize(bytes: number, precision = 2): string {
  if (bytes === 0) {
    return '0KB'
  }
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = (bytes / Math.pow(1024, Math.floor(exponent))).toFixed(precision)
  return `${value} ${units[exponent]}`
}

export function toHumanTime(seconds: number): string {
  const date = new Date(null)
  date.setSeconds(seconds)
  return date.toISOString().substring(11, 19)
}

export function genUUID(): string {
  return crypto.randomUUID()
}

export function genClientInfos(): SyncClientInfo {
  return {
    node: os.hostname(),
    os: os.platform(),
    osRelease: os.release(),
    user: os.userInfo().username,
    type: ENVIRONMENT.appName,
    version: ENVIRONMENT.appVersion
  } satisfies SyncClientInfo
}

export function formatSyncServerError(message: string, translate?: (key: string) => string): string {
  if (message !== SYNC_SERVER_VERSION_REQUIRED_ERROR) return message
  return (translate?.(message) ?? message).replace('{{ version }}', SYNC_SERVER_REQUIRED_VERSION)
}

export function serializeSyncSnapshot(snapshot: SyncSnapShot): string {
  return JSON.stringify([...snapshot])
}

export function parseSyncSnapshot(json: string, legacy: boolean): SyncSnapShot {
  const snapshot = JSON.parse(json)
  if (legacy) {
    return migrateSnapshotEntries(snapshot)
  }
  return new NormalizedMap<string, SyncFileStats>(snapshot)
}

export function migrateSnapshotEntries(entries?: readonly (readonly [string, SyncFileStats | null])[] | null): SyncSnapShot {
  const snapshot = new NormalizedMap<string, SyncFileStats>()
  for (const [filePath, fileStats] of entries ?? []) {
    if (!Array.isArray(fileStats) || fileStats.length <= F_STAT.CHECKSUM) continue
    fileStats[F_STAT.INO] = normalizeSnapshotInode(fileStats[F_STAT.INO])
    // Drop the former download offset after the five file metadata fields.
    if (fileStats.length > 5) fileStats.length = 5
    snapshot.set(filePath, fileStats)
  }
  return snapshot
}

export function getSyncMtime(timeNs: bigint): number {
  // Match the millisecond rounding of fs.stat in number mode before rounding down to seconds.
  const nanosecondsPerSecond = 1_000_000_000n
  const remainder = timeNs % nanosecondsPerSecond
  const nanoseconds = remainder < 0n ? remainder + nanosecondsPerSecond : remainder
  const seconds = (timeNs - nanoseconds) / nanosecondsPerSecond
  return Math.floor(Math.round(Number(seconds) * 1_000 + Number(nanoseconds) / 1_000_000) / 1_000)
}

export function streamStdout(content = '', color = 'green') {
  if (!HAS_TTY) return
  process.stdout.clearLine(0)
  process.stdout.cursorTo(0)
  if (content) {
    process.stdout.write(`${stdoutColors[color]}${content}${stdoutColors['reset']}`)
  }
}

export async function isPathExists(path: string): Promise<void> {
  await fs.access(path)
}

export async function isPathExistsBool(path: string): Promise<boolean> {
  try {
    await isPathExists(path)
    return true
  } catch {
    return false
  }
}

async function getDirectoryEntriesSize(directoryPath: string): Promise<number> {
  let size = 0
  const entries = await fs.readdir(directoryPath, { withFileTypes: true })
  for (const entry of entries) {
    const entryPath = path.join(directoryPath, entry.name)
    try {
      if (entry.isDirectory()) {
        size += await getDirectoryEntriesSize(entryPath)
      } else if (entry.isFile()) {
        size += (await fs.stat(entryPath)).size
      } else {
        const stats = await fs.lstat(entryPath)
        if (stats.isDirectory()) {
          size += await getDirectoryEntriesSize(entryPath)
        } else if (stats.isFile()) {
          size += stats.size
        }
      }
    } catch {
      // A descendant can disappear or become inaccessible while the directory is scanned.
    }
  }
  return size
}

export async function getDirectorySize(directoryPath: string): Promise<number> {
  if (typeof directoryPath !== 'string' || !path.isAbsolute(directoryPath)) {
    throw new Error('Directory path must be absolute')
  }
  let stats: Stats
  try {
    stats = await fs.lstat(directoryPath)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error('Directory path does not exist', { cause: e })
    }
    throw e
  }
  if (!stats.isDirectory()) {
    throw new Error('Path must be a directory')
  }
  return await getDirectoryEntriesSize(directoryPath)
}

export function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

export function fileBaseName(filePath: string): string {
  if (IS_WINDOWS) {
    return path.win32.basename(filePath)
  } else {
    return path.posix.basename(filePath)
  }
}

export async function checkParentDir(realPath: string) {
  const parentDir = path.dirname(realPath)
  if (await isPathExistsBool(parentDir)) {
    if ((await fs.stat(parentDir)).isFile()) {
      await fs.rm(parentDir, { force: true })
      await fs.mkdir(parentDir, { recursive: true })
    }
  } else {
    await fs.mkdir(parentDir, { recursive: true })
  }
}

export async function copyFile(src: string, dst: string): Promise<void> {
  await fs.copyFile(src, dst, constants.COPYFILE_FICLONE)
}

export function moveFiles(srcPath: string, dstPath: string, overwrite = false): Promise<void> {
  return fse.move(srcPath, dstPath, { overwrite })
}

export function findByNameOrID<T extends { id: number; name: string }>(nameOrID: string | number, store: T[]): T {
  let e: T
  if (typeof nameOrID === 'string') {
    e = store.find((s) => nameOrID.toLowerCase() === s.name.toLowerCase())
  } else {
    e = store.find((s) => nameOrID === s.id)
  }
  return e
}

export function findSyncPathByNameOrId(selector: string, paths: SyncPath[]): SyncPath | undefined {
  if (!selector) return undefined
  if (/^\d+$/.test(selector)) {
    return paths.find((path) => path.id === selector)
  }
  const name = selector.toLowerCase()
  return paths.find((path) => path.name.toLowerCase() === name)
}

export function currentTimeStamp(): number {
  return Math.floor(new Date().getTime() / 1000)
}

export async function checksumFile(filePath: string, alg = SYNC_CHECKSUM_ALG): Promise<string> {
  const hash = crypto.createHash(alg)
  const stream = createReadStream(filePath, { highWaterMark: DEFAULT_HIGH_WATER_MARK })
  await pipeline(stream, hash)
  return hash.digest('hex')
}

export async function checksumFileWithChunks(filePath: string, chunkSize: number): Promise<SyncFileChunkChecksums> {
  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) throw new Error('Invalid checksum chunk size')
  const checksum = crypto.createHash(SYNC_CHECKSUM_ALG)
  const chunks: string[] = []
  let chunkChecksum: Hash | undefined
  let chunkOffset = 0
  for await (const chunk of createReadStream(filePath, { highWaterMark: DEFAULT_HIGH_WATER_MARK })) {
    for (let offset = 0; offset < chunk.length;) {
      const length = Math.min(chunkSize - chunkOffset, chunk.length - offset)
      const data = chunk.subarray(offset, offset + length)
      checksum.update(data)
      if (chunks.length > 0) {
        chunkChecksum ??= crypto.createHash(SYNC_CHECKSUM_ALG)
        chunkChecksum.update(data)
      }
      chunkOffset += length
      offset += length
      if (chunkOffset === chunkSize) {
        chunks.push((chunkChecksum ?? checksum.copy()).digest('hex'))
        chunkChecksum = undefined
        chunkOffset = 0
      }
    }
  }
  if (chunkOffset > 0) chunks.push((chunkChecksum ?? checksum.copy()).digest('hex'))
  return { checksum: checksum.digest('hex'), chunks }
}

export function regExpPathPattern(path: string): RegExp {
  if (IS_WINDOWS) {
    //eslint-disable-next-line
    return new RegExp(`^[\W]{0,4}${regExpEscape(path)}[/\\\\]`)
  }
  return new RegExp(`^${regExpEscape(path)}[/\\\\]`)
}

export async function downloadAndSize(stream: Readable, realPath: string, hasRange: number, transferProgress: TransferProgress): Promise<number> {
  let size = hasRange || 0
  if (transferProgress) {
    transferProgress.currentSize = size
  }
  const dst = createWriteStream(realPath, { flags: hasRange ? 'a' : 'w', highWaterMark: DEFAULT_HIGH_WATER_MARK })
  await pipeline(
    stream,
    async function* (source) {
      for await (const chunk of source) {
        size += chunk.length
        if (transferProgress) {
          transferProgress.update(chunk.length)
        }
        yield chunk
      }
    },
    dst
  )
  return size
}

export async function downloadAndChecksum(stream: Readable, realPath: string, hasRange: number, transferProgress: TransferProgress): Promise<string> {
  const hash = crypto.createHash(SYNC_CHECKSUM_ALG)
  if (hasRange) {
    const src = createReadStream(realPath, { highWaterMark: DEFAULT_HIGH_WATER_MARK })
    await pipeline(src, async function* (source) {
      for await (const chunk of source) {
        hash.update(chunk)
        if (transferProgress) {
          transferProgress.currentSize += chunk.length
        }
        yield chunk
      }
    })
  }
  const dst = createWriteStream(realPath, { flags: hasRange ? 'a' : 'w', highWaterMark: DEFAULT_HIGH_WATER_MARK })
  await pipeline(
    stream,
    async function* (source) {
      for await (const chunk of source) {
        hash.update(chunk)
        if (transferProgress) {
          transferProgress.update(chunk.length)
        }
        yield chunk
      }
    },
    dst
  )
  hash.end()
  return hash.digest('hex')
}

export async function limitConcurrency<T, R>(items: T[], fn: (item: T) => Promise<R>, limit: number = 5): Promise<R[]> {
  const results: Promise<R>[] = []
  const executing: Promise<R>[] = []
  for (const item of items) {
    const p = fn(item).then((result) => {
      executing.splice(executing.indexOf(p), 1)
      return result
    })
    results.push(p)
    executing.push(p)
    if (executing.length >= limit) {
      await Promise.race(executing)
    }
  }
  return Promise.all(results)
}

export function writeToFileSync(filePath: string, settings: any, indent = 4) {
  writeFileSync(filePath, JSON.stringify(settings, null, indent))
}

export function loadJsonFile<T>(filePath: string, defaultValue: T): T {
  if (existsSync(filePath)) {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } else {
    return defaultValue
  }
}
