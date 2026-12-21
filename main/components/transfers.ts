import type { Server } from '../../core/components/models/server'
import fs from 'node:fs/promises'
import readline from 'node:readline'
import { setMimeType, sortObjsByDate } from './utils'
import { createReadStream, existsSync } from 'node:fs'
import { DEFAULT_HIGH_WATER_MARK } from '@sync-in-desktop/core/components/constants/handlers'
import type { SyncTransferLog, SyncTransferLogFile } from '../interfaces/sync-transfer-log.interface'

export class TransfersLogs {
  private readonly maxLines = 1000
  private readonly searchTerms: string[]
  private readonly syncPaths: SyncTransferLogFile[]

  constructor(server: Server, syncPathId: string | null, query: string) {
    this.searchTerms = query ? [...new Set(query.toLowerCase().trim().split(/\s+/).filter(Boolean))] : []
    if (syncPathId) {
      const syncPath = server.syncPaths.find((s) => s.id === syncPathId)
      this.syncPaths = [{ id: syncPath.id, name: syncPath.name, log: syncPath.getLogsPath(server.id) }]
    } else {
      this.syncPaths = server.syncPaths.map((s) => ({ id: s.id, name: s.name, log: s.getLogsPath(server.id) }))
    }
  }

  async get(): Promise<SyncTransferLog[]> {
    const existingLogs = this.syncPaths.filter((syncPath) => existsSync(syncPath.log))
    const logs = (await Promise.all(existingLogs.map((syncPath) => this.readLogs(syncPath)))).flat()
    sortObjsByDate(logs, 'timestamp')
    const latestLogs = logs.slice(0, this.maxLines)
    latestLogs.forEach(setMimeType)
    return latestLogs
  }

  async delete() {
    for (const syncPath of this.syncPaths) {
      await fs.truncate(syncPath.log, 0)
    }
  }

  private async readLogs(syncPath: SyncTransferLogFile): Promise<SyncTransferLog[]> {
    let nbLines = 0
    const lines: [lineNumber: number, line: string][] = []
    const rl = readline.createInterface({
      input: createReadStream(syncPath.log, { encoding: 'utf-8', highWaterMark: DEFAULT_HIGH_WATER_MARK }),
      terminal: false,
      crlfDelay: Infinity
    })
    for await (const line of rl) {
      nbLines++
      if (line.includes('file') && this.matchesSearch(line)) {
        lines.push([nbLines, line])
        if (lines.length > this.maxLines * 2) {
          lines.splice(0, lines.length - this.maxLines)
        }
      }
    }
    return lines
      .slice(-this.maxLines)
      .reverse()
      .map(([lineNumber, line]) => ({ syncPathName: syncPath.name, ...JSON.parse(line), id: `${syncPath.id}:${lineNumber}` }))
  }

  private matchesSearch(line: string): boolean {
    if (!this.searchTerms.length) {
      return true
    }
    const normalizedLine = line.toLowerCase()
    return this.searchTerms.every((term) => normalizedLine.includes(term))
  }
}
