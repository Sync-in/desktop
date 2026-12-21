import { RequestsManager } from './handlers/requests'
import { SyncPath } from './models/syncpath'
import { Server } from './models/server'
import { FilesParser } from './handlers/parser'
import { DiffParser } from './handlers/diff'
import { Sync } from './handlers/sync'
import { Report } from './handlers/report'
import { EventEmitter } from 'events'
import { CORE, coreEvents } from './handlers/events'
import { getLogger } from './handlers/loggers'
import { SyncInstance } from './models/sync'
import { SyncStatus } from './interfaces/sync-status.interface'
import type { SyncStopFilter } from './interfaces/sync-filter.interface'
import { SIDE } from './constants/handlers'

export class SyncManager {
  private readonly server: Server
  private readonly appEvents: EventEmitter
  private syncs: SyncInstance[] = []
  private mustExit = false

  constructor(server: Server, appEvents: EventEmitter = null) {
    this.server = server
    this.appEvents = appEvents
  }

  async run(syncPaths: SyncPath[], reportOnly = false, async = false) {
    if (async) {
      await Promise.all(syncPaths.map((syncPath: SyncPath) => this.runSync(syncPath, reportOnly)))
    } else {
      for (const syncPath of syncPaths) {
        if (this.mustExit) {
          break
        }
        await this.runSync(syncPath, reportOnly)
      }
    }
  }

  async runSync(syncPath: SyncPath, reportOnly = false) {
    const logger = getLogger(reportOnly ? 'Report' : 'Sync', { server: this.server.identity(), path: syncPath.identity() })
    logger.info(`${syncPath.localPath} ${syncPath.symbol} ${syncPath.remotePath}`)
    logger.info(
      `{FirstSync: ${syncPath.firstSync}, DiffMode: ${syncPath.diffMode}, ConflictMode: ${syncPath.conflictMode}, ReportOnly: ${reportOnly}}`
    )
    const req = new RequestsManager(this.server)
    const syncInstance = new SyncInstance(syncPath.id, req, reportOnly)
    this.syncs.push(syncInstance)
    this.sendSyncEvent({ serverId: this.server.id, syncPathId: syncPath.id, state: true, reportOnly: reportOnly })
    try {
      await syncPath.checks()
      await req.ensureAccessToken()
      const parser = new FilesParser(syncPath, req, reportOnly, this.appEvents)
      syncInstance.instance = parser
      await parser.run()
      const diffParser = new DiffParser(syncPath, parser)
      if (reportOnly) {
        const localSize = parser.getSize(SIDE.LOCAL)
        const remoteSize = parser.getSize(SIDE.REMOTE)
        const report = new Report(diffParser, logger, this.appEvents)
        syncInstance.instance = report
        await report.run()
        if (!report.wasAborted) {
          this.updateSizes(syncPath, localSize, remoteSize)
        }
      } else {
        const sync = new Sync(req, diffParser, logger, this.appEvents)
        syncInstance.instance = sync
        await sync.run()
        await parser.saveSnapshots(sync.wasAborted)
        if (!sync.wasAborted && !syncPath.lastErrors.length) {
          this.updateSizes(syncPath, parser.getSize(SIDE.LOCAL), parser.getSize(SIDE.REMOTE))
        }
      }
    } catch (e) {
      logger.error(e)
      syncPath.mainError = `${e}`
      if (typeof e !== 'string') {
        logger.error(e.stack)
      }
    } finally {
      req.cleanOnExit()
      this.syncs.splice(this.syncs.indexOf(syncInstance), 1)
      this.sendSyncEvent({
        serverId: this.server.id,
        syncPathId: syncPath.id,
        state: false,
        reportOnly: reportOnly,
        mainError: syncPath.mainError,
        localSize: syncPath.localSize,
        remoteSize: syncPath.remoteSize,
        lastErrors: syncPath.lastErrors
      })
    }
  }

  checkBeforeStop(sync: SyncStopFilter = null, reportOnly?: boolean) {
    if (sync && sync.server !== this.server.id) {
      return
    }
    if (sync) {
      // stop sync for specific server/path (or all paths)
      this.mustExit = !sync.paths.length
      for (const s of sync.paths.length
        ? this.syncs.filter((s: SyncInstance) => sync.paths.indexOf(s.syncPathId) > -1 && s.reportOnly === reportOnly)
        : this.syncs) {
        s.instance?.logger.warn('Stop sync requested : %O', sync)
        s.instance?.stop()
        s.req.cleanOnExit(true)
      }
    } else {
      // stop all syncs
      this.mustExit = true
      for (const s of this.syncs) {
        s.instance?.logger.warn('Stop sync requested : %O', sync)
        s.instance?.stop()
        s.req.cleanOnExit(true)
      }
    }
  }

  private sendSyncEvent(params: SyncStatus) {
    coreEvents.emit(CORE.SYNC_STATUS, params)
  }

  private updateSizes(syncPath: SyncPath, localSize: number, remoteSize: number) {
    if (syncPath.updateSizes(localSize, remoteSize)) {
      coreEvents.emit(CORE.SAVE_SETTINGS)
    }
  }
}
