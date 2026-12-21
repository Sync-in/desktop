import { RequestsManager } from '../handlers/requests'
import { Sync } from '../handlers/sync'
import { FilesParser } from '../handlers/parser'
import { Report } from '../handlers/report'

export class SyncInstance {
  syncPathId: string
  req: RequestsManager
  instance: Sync | FilesParser | Report
  reportOnly = false

  constructor(syncPathId: string, req: RequestsManager, reportOnly = false) {
    this.syncPathId = syncPathId
    this.req = req
    this.reportOnly = reportOnly
  }
}
