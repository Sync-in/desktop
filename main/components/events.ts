import { app, ipcMain, nativeTheme, powerMonitor, powerSaveBlocker, shell } from 'electron'
import { LOCAL_RENDERER, REMOTE_RENDERER } from '../constants/events'
import { ServersManager } from '../../core/components/handlers/servers'
import { ViewsManager } from './views'
import { Server } from '../../core/components/models/server'
import { PathsManager } from '../../core/components/handlers/paths'
import { RunManager } from '../../core/main'
import EventEmitter from 'events'
import { CORE, coreEvents } from '../../core/components/handlers/events'
import { Scheduler } from '../../core/components/handlers/scheduler'
import { SyncPath } from '../../core/components/models/syncpath'
import { TransfersLogs } from './transfers'
import { Logger } from 'winston'
import { getLogger } from '../../core/components/handlers/loggers'
import { formatSyncServerError, genClientInfos, getDirectorySize } from '../../core/components/utils/functions'
import { THEMES } from '../constants/windows'
import type { SyncClientAuth, SyncClientAuthRegistration, SyncClientRegistration } from '../../core/components/interfaces/sync-client-auth.interface'
import { SyncTransfer } from '@sync-in-desktop/core/components/interfaces/sync-transfer.interface'
import type { SyncTransferLog } from '../interfaces/sync-transfer-log.interface'
import { IpcMainEventServer, IpcMainInvokeEventServer } from '../interfaces/ipc-main-event.interface'
import { THEME } from '../constants/themes'
import { SERVER_ACTION, SERVER_SCHEDULER_STATE } from '../../core/components/constants/server'
import { PATH_ACTION } from '../constants/paths'
import { SyncStatus } from '@sync-in-desktop/core/components/interfaces/sync-status.interface'
import { appSettings } from './settings'
import { IS_MACOS } from '@sync-in-desktop/core/constants'
import type { SyncServerEvent } from '@sync-in-desktop/core/components/interfaces/server.interface'
import { LoopbackServer } from './loopback-server'
import type { OIDCCallbackParams, ServerAuthenticationCookieResponse } from '../interfaces/auth.interface'
import { CLIENT_TOKEN_EXPIRED_ERROR } from '../../core/components/constants/auth'
import { CLIENT_MISSING_ERROR } from '../../core/components/constants/requests'
import type { SyncClientAuthenticatedRegistration } from './requests'
import { MainRequestsManager } from './requests'
import { i18n } from './translate'
import { setMimeType } from './utils'

export const appEvents: any = new EventEmitter()
// hook to delete to trash bin during sync
appEvents.trashItem = shell.trashItem

export class EventsManager {
  viewsManager: ViewsManager
  runManager: RunManager
  scheduler: Scheduler
  logger: Logger
  appPreventSuspension = null
  private networkOnline = true

  constructor(viewsManager: ViewsManager) {
    this.viewsManager = viewsManager
    this.runManager = new RunManager(appEvents)
    this.scheduler = new Scheduler(appEvents)
    this.logger = getLogger('Events')
    this.initIPC()
  }

  async checkNativeTheme() {
    await this.switchTheme(nativeTheme.shouldUseDarkColors ? THEME.DARK : THEME.LIGHT)
  }

  private initIPC() {
    powerMonitor.on('suspend', () => this.managePowerSuspension(true))
    powerMonitor.on('resume', () => this.managePowerSuspension(false))
    nativeTheme.on('updated', async () => this.checkNativeTheme())
    // CORE EVENTS
    coreEvents.on(CORE.SYNC_STATUS, (params: SyncStatus) => this.viewsManager.sendToWebRenderer(params.serverId, CORE.SYNC_STATUS, params))
    // APP EVENTS
    appEvents.on(REMOTE_RENDERER.SYNC.REPORT_TRANSFER, (tr: SyncTransfer) =>
      this.viewsManager.sendToWebRenderer(tr.serverId, REMOTE_RENDERER.SYNC.REPORT_TRANSFER, setMimeType(tr))
    )
    appEvents.on(REMOTE_RENDERER.SYNC.TASKS_COUNT, (params) =>
      this.viewsManager.sendToWebRenderer(params.serverId, REMOTE_RENDERER.SYNC.TASKS_COUNT, params)
    )
    appEvents.on(LOCAL_RENDERER.SERVER.SET_ACTIVE, (id: number) => this.serverOnActiveView(id, true))
    appEvents.on(REMOTE_RENDERER.SYNC.TRANSFER, (tr: SyncTransfer | null) =>
      this.viewsManager.sendToWrapperRenderer(REMOTE_RENDERER.SYNC.TRANSFER, tr)
    )
    appEvents.on(LOCAL_RENDERER.WINDOW.ZOOM.IN, () => this.windowZoomIn())
    appEvents.on(LOCAL_RENDERER.WINDOW.ZOOM.OUT, () => this.windowZoomOut())
    appEvents.on(LOCAL_RENDERER.WINDOW.ZOOM.RESET, () => this.windowZoomReset())
    appEvents.on(LOCAL_RENDERER.UPDATE.DOWNLOADED, (msg: string) => this.viewsManager.sendToWrapperRenderer(LOCAL_RENDERER.UPDATE.DOWNLOADED, msg))
    appEvents.on(LOCAL_RENDERER.POWER.PREVENT_APP_SUSPENSION, (state: boolean) => this.manageAppPreventSuspension(state))
    appEvents.on(LOCAL_RENDERER.SETTINGS.HIDE_DOCK_ICON, () => this.hideDockIcon())
    appEvents.on(LOCAL_RENDERER.SETTINGS.LAUNCH_AT_STARTUP, () => this.launchAtStartup())
    appEvents.on(LOCAL_RENDERER.SETTINGS.START_HIDDEN, () => this.startHidden())
    // LOCAL RENDERER
    ipcMain.handle(LOCAL_RENDERER.SERVER.RETRY, (_ev, id: number) => this.viewsManager.retryView(id))
    ipcMain.on(LOCAL_RENDERER.SERVER.RELOAD, (_ev, id: number) => this.serverReload(id))
    ipcMain.handle(LOCAL_RENDERER.SERVER.ACTION, (_ev, action: SERVER_ACTION, server: Server): Promise<SyncServerEvent> =>
      this.serverOnAction(action, server)
    )
    ipcMain.on(LOCAL_RENDERER.SERVER.SET_ACTIVE, (_ev, id: number) => this.serverOnActiveView(id))
    ipcMain.on(LOCAL_RENDERER.SERVER.LIST, () => this.viewsManager.sendServersUpdate())
    // REMOTE RENDERER
    ipcMain.handle(
      REMOTE_RENDERER.SERVER.REGISTRATION,
      (
        ev: IpcMainInvokeEventServer,
        auth?: {
          login: string
          password: string
          code?: string
        },
        externalAuth?: SyncClientAuthRegistration
      ): Promise<SyncServerEvent> => this.serverRegistration(ev, auth, externalAuth)
    )
    ipcMain.handle(REMOTE_RENDERER.SERVER.AUTHENTICATION, (ev: IpcMainInvokeEventServer) => this.serverAuthentication(ev))
    ipcMain.handle(REMOTE_RENDERER.SERVER.AUTHENTICATION_COOKIE, (ev: IpcMainInvokeEventServer) => this.serverAuthenticationCookie(ev))
    ipcMain.handle(REMOTE_RENDERER.SERVER.REGISTRATION_AUTH, (ev: IpcMainInvokeEventServer) => this.serverAuthenticatedRegistration(ev))
    ipcMain.on(REMOTE_RENDERER.SERVER.AUTHENTICATION_FAILED, (ev: IpcMainEventServer) => this.serverAuthFailed(ev))
    ipcMain.on(REMOTE_RENDERER.SERVER.AUTHENTICATION_TOKEN_UPDATE, (ev: IpcMainEventServer, token: string) => this.serverAuthTokenUpdate(ev, token))
    ipcMain.on(REMOTE_RENDERER.SERVER.AUTHENTICATION_TOKEN_EXPIRED, (ev: IpcMainEventServer) => this.serverAuthTokenExpired(ev))
    ipcMain.on(REMOTE_RENDERER.SERVER.SET_ACTIVE_AND_SHOW, (ev: IpcMainEventServer) => {
      const server = this.viewsManager.getServerFromVerifiedSender(ev, { throwOnError: false })
      if (!server) return
      this.serverOnActiveView(server.id, true)
    })
    ipcMain.handle(REMOTE_RENDERER.SYNC.PATH_OPERATION, async (ev: IpcMainInvokeEventServer, action: PATH_ACTION, params) =>
      this.syncPathAction(ev, action, params)
    )
    ipcMain.on(REMOTE_RENDERER.MISC.NETWORK_IS_ONLINE, async (_ev, state: boolean) => await this.networkIsOnline(state))
    ipcMain.on(REMOTE_RENDERER.MISC.SWITCH_THEME, async (_ev, theme: string) => await this.switchTheme(theme))
    ipcMain.on(
      REMOTE_RENDERER.SYNC.SCHEDULER_STATE,
      (ev: IpcMainEventServer, action: string, state: SERVER_SCHEDULER_STATE = SERVER_SCHEDULER_STATE.SEQ) =>
        this.syncSchedulerOnAction(ev, action, state)
    )
    ipcMain.handle(REMOTE_RENDERER.SYNC.ERRORS, (ev: IpcMainInvokeEventServer) => this.listSyncsWithErrors(ev))
    ipcMain.handle(
      REMOTE_RENDERER.SYNC.TRANSFER_LOGS,
      async (ev: IpcMainInvokeEventServer, action: string, syncPathId: string | null, query: string) =>
        this.onSyncTransferLogs(ev, action, syncPathId, query)
    )
    ipcMain.handle(REMOTE_RENDERER.OIDC.START_LOOPBACK, async (ev: IpcMainInvokeEventServer): Promise<{ redirectPort: number }> => {
      const server = this.viewsManager.getServerFromVerifiedSender(ev)
      const loopbackServer = LoopbackServer.getOrCreateLoopbackSession(server.id)
      return await loopbackServer.start()
    })
    ipcMain.handle(REMOTE_RENDERER.OIDC.WAIT_CALLBACK, async (ev: IpcMainInvokeEventServer): Promise<OIDCCallbackParams> => {
      const server = this.viewsManager.getServerFromVerifiedSender(ev)
      const loopbackServer = LoopbackServer.sessions.get(server.id)
      if (!loopbackServer) throw new Error('Unknown session')
      return await loopbackServer.waitForCallback()
    })
  }

  private async networkIsOnline(state: boolean) {
    const reconnected = state && !this.networkOnline
    this.networkOnline = state
    if (reconnected) {
      for (const server of ServersManager.list) {
        if (!server.available) await this.viewsManager.retryView(server.id)
      }
    }
    if (state !== this.networkOnline) return
    appEvents.emit(REMOTE_RENDERER.MISC.NETWORK_IS_ONLINE, state)
    await this.checkNativeTheme()
  }

  private async switchTheme(theme: string) {
    this.viewsManager.mainWindow.setBackgroundColor(THEMES[theme])
    this.viewsManager.sendToWrapperRenderer(REMOTE_RENDERER.MISC.SWITCH_THEME, theme)
    for (const serverId of ServersManager.list.map((s: Server) => s.id)) {
      this.viewsManager.sendToWebRenderer(serverId, REMOTE_RENDERER.MISC.SWITCH_THEME, theme)
    }
  }

  private serverAuthentication(ev: IpcMainInvokeEventServer): SyncClientAuth {
    // Transition only: legacy frontends still need the raw desktop credential.
    // Todo: remove this method when all frontends are updated to use the new auth flow
    const server = this.viewsManager.getServerFromVerifiedSender(ev)
    return { clientId: server.authID, token: server.authToken, tokenHasExpired: server.authTokenExpired, info: genClientInfos() }
  }

  private async serverAuthenticationCookie(ev: IpcMainInvokeEventServer): Promise<ServerAuthenticationCookieResponse> {
    const server = this.viewsManager.getServerFromVerifiedSender(ev)
    try {
      // New auth flow: the main process sends the stored client credential to the server
      // and returns only the resulting session payload to the renderer.
      return await new MainRequestsManager(server).authenticateWithCookie()
    } catch (e) {
      const message = this.errorMessage(e)
      if (message === CLIENT_TOKEN_EXPIRED_ERROR) {
        this.markServerAuthTokenExpired(server)
        this.logger.debug(`${this.serverAuthenticationCookie.name} - ${message}`)
        return { error: message }
      }
      if (message === CLIENT_MISSING_ERROR) {
        this.logger.debug(`${this.serverAuthenticationCookie.name} - ${message}`)
        return { error: message }
      }
      this.markServerAuthFailed(server)
      throw e
    }
  }

  private async serverAuthenticatedRegistration(ev: IpcMainInvokeEventServer): Promise<SyncClientAuthenticatedRegistration> {
    const server = this.viewsManager.getServerFromVerifiedSender(ev)
    // Used after an OIDC/browser login: the main process completes /register/auth
    // The renderer only receives the non-sensitive client id.
    const registration = await new MainRequestsManager(server).registerWithAuthenticatedSession()
    this.viewsManager.sendServersUpdate()
    return registration
  }

  private serverAuthTokenUpdate(ev: IpcMainEventServer, token: string) {
    const server = this.viewsManager.getServerFromVerifiedSender(ev, { throwOnError: false })
    if (!server) return
    server.authToken = token
    server.authTokenExpired = false
    this.logger.info(`Client token was renewed for server *${server.name}* (${server.id})`)
    this.saveAndSendServersUpdate()
  }

  private serverAuthTokenExpired(ev: IpcMainEventServer) {
    const server = this.viewsManager.getServerFromVerifiedSender(ev, { throwOnError: false })
    if (!server) return
    this.markServerAuthTokenExpired(server)
  }

  private markServerAuthTokenExpired(server: Server) {
    // Keep the server visible but force a registration/renewal path on the next auth attempt.
    const stateChanged = !server.available || !server.authTokenExpired
    server.available = true
    server.authTokenExpired = true
    if (stateChanged) {
      coreEvents.emit(CORE.SAVE_SETTINGS)
    }
    this.viewsManager.sendServersUpdate()
  }

  private serverAuthFailed(ev: IpcMainEventServer) {
    const server = this.viewsManager.getServerFromVerifiedSender(ev, { throwOnError: false })
    if (!server) return
    this.markServerAuthFailed(server)
  }

  private markServerAuthFailed(server: Server) {
    // Non-recoverable auth errors make the server unavailable and return focus to the wrapper UI.
    const stateChanged = server.available
    server.available = false
    if (stateChanged) {
      coreEvents.emit(CORE.SAVE_SETTINGS)
    }
    this.viewsManager.switchViewFocus(true)
    this.viewsManager.sendServersUpdate()
  }

  private serverReload(id: number) {
    this.viewsManager.reloadView(id, true)
  }

  private saveAndSendServersUpdate() {
    coreEvents.emit(CORE.SAVE_SETTINGS)
    this.viewsManager.sendServersUpdate()
  }

  private async serverRegistration(
    ev: IpcMainInvokeEventServer,
    auth?: SyncClientRegistration,
    externalAuth?: SyncClientAuthRegistration
  ): Promise<SyncServerEvent> {
    const server = this.viewsManager.getServerFromVerifiedSender(ev)
    // If `auth` is provided, the client handles the registration.
    // If `externalAuth` is provided, the registration has already been completed on the server, and the client must be updated accordingly.
    try {
      if (auth) {
        this.logger.debug(`${this.serverRegistration.name} - auth received`)
        const manager = new ServersManager(server, false)
        await manager.register(auth.login, auth.password, auth.code)
      } else if (externalAuth) {
        this.logger.debug(`${this.serverRegistration.name} - external auth received`)
        server.authID = externalAuth.clientId
        server.authToken = externalAuth.clientToken
        server.authTokenExpired = false
      }
      this.saveAndSendServersUpdate()
      return { ok: true }
    } catch (e) {
      return { ok: false, msg: this.errorMessage(e) }
    }
  }

  private async serverOnAction(action: SERVER_ACTION, server: Server): Promise<SyncServerEvent> {
    switch (action) {
      case SERVER_ACTION.ADD:
        server = new Server(server)
        try {
          const manager = new ServersManager(server, false)
          const [ok, msg] = await manager.add(null)
          if (!ok) {
            return { ok: false, msg: formatSyncServerError(msg, (key) => i18n.tr(key)) }
          }
          const webView = await this.viewsManager.createWebView(server, true)
          // fix for windows & linux, webview is not painting if view is not resized
          webView.webContents.once('did-finish-load', () => this.viewsManager.resizeViews())
          coreEvents.emit(CORE.SAVE_SETTINGS)
          return { ok: true }
        } catch (e) {
          return { ok: false, msg: this.errorMessage(e) }
        }
      case SERVER_ACTION.EDIT:
        try {
          const s = ServersManager.find(server.id)
          const certificateValidationChanged = s.allowInvalidCertificate !== (server.allowInvalidCertificate === true)
          ServersManager.checkUpdatedProperties(server, s)
          if (certificateValidationChanged) {
            await this.viewsManager.configureServerCertificateVerification(s)
            if (s.connectionError) {
              this.viewsManager.retryView(s.id).catch(console.error)
            } else {
              this.viewsManager.reloadView(s.id, true)
            }
          }
          this.saveAndSendServersUpdate()
          return { ok: true }
        } catch (e) {
          return { ok: false, msg: this.errorMessage(e) }
        }
      case SERVER_ACTION.REMOVE:
        try {
          const status: SyncServerEvent = await ServersManager.unregister(server)
          if (!status.ok) {
            return status
          }
          await this.viewsManager.destroyView(server)
          if (this.viewsManager.currentServer.id === server.id) {
            const firstLoadedServer = ServersManager.list.find((srv) => srv.id !== 0 && srv.available)
            if (firstLoadedServer) {
              this.serverOnActiveView(firstLoadedServer.id)
            } else if (ServersManager.list.length) {
              this.serverOnActiveView(ServersManager.list[0].id)
            } else {
              this.viewsManager.currentServer = new Server({ name: 'No server configured', url: null, available: true })
              this.viewsManager.currentView = this.viewsManager.wrapperView
            }
          }
          this.viewsManager.sendServersUpdate()
          return { ok: true }
        } catch (e) {
          return { ok: false, msg: this.errorMessage(e) }
        }
      default:
        return { ok: false, msg: 'Unknown server action' }
    }
  }

  private errorMessage(e: unknown): string {
    return e instanceof Error ? e.message : String(e)
  }

  private serverOnActiveView(id: number, show = false) {
    const server = ServersManager.find(id)
    const webView = this.viewsManager.allViews[id]
    this.viewsManager.enableView(server, webView, !server.available, show)
  }

  private async syncPathAction(ev: IpcMainInvokeEventServer, action: PATH_ACTION, params: any) {
    const server = this.viewsManager.getServerFromVerifiedSender(ev)
    if (action === PATH_ACTION.LIST) {
      return server.syncPaths
    }
    if (action === PATH_ACTION.SIZE) {
      return await getDirectorySize(params)
    }
    if (action === PATH_ACTION.SYNC) {
      if (params.state) {
        coreEvents.emit(CORE.SYNC_START, { server: server.id, paths: params.paths }, params.reportOnly, params.async)
      } else {
        coreEvents.emit(CORE.SYNC_STOP, { server: server.id, paths: params.paths }, params.reportOnly)
      }
      return
    }
    const manager = new PathsManager(server.id)
    if (action === PATH_ACTION.ADD) {
      try {
        return await manager.add(params)
      } catch (e) {
        return e
      }
    } else if (action === PATH_ACTION.FLUSH) {
      return await manager.flush(params)
    } else if (action === PATH_ACTION.SET) {
      return await manager.set(params)
    } else if (action === PATH_ACTION.REMOVE) {
      return await manager.remove(params)
    }
  }

  private async syncSchedulerOnAction(ev: IpcMainEventServer, action: string, state: SERVER_SCHEDULER_STATE = SERVER_SCHEDULER_STATE.SEQ) {
    const server = this.viewsManager.getServerFromVerifiedSender(ev, { throwOnError: false })
    if (!server) return
    if (action === 'update') {
      const reloadConf = [state, server.syncScheduler].indexOf(SERVER_SCHEDULER_STATE.DISABLED) > -1
      server.syncScheduler = state
      coreEvents.emit(CORE.SAVE_SETTINGS, reloadConf)
    }
    this.viewsManager.sendToWebRenderer(server.id, REMOTE_RENDERER.SYNC.SCHEDULER_STATE, server.syncScheduler)
  }

  private listSyncsWithErrors(ev: IpcMainInvokeEventServer): SyncStatus[] {
    return this.viewsManager
      .getServerFromVerifiedSender(ev)
      .syncPaths.filter((s: SyncPath) => s.lastErrors.length || s.mainError)
      .map((s: SyncPath) => ({ syncPathId: s.id, lastErrors: s.lastErrors, mainError: s.mainError }))
  }

  private async onSyncTransferLogs(
    ev: IpcMainInvokeEventServer,
    action: string,
    syncPathId: string | null,
    query: string
  ): Promise<SyncTransferLog[] | void> {
    const server = this.viewsManager.getServerFromVerifiedSender(ev)
    const transfersLogs = new TransfersLogs(server, syncPathId, query)
    if (action === 'get') {
      return await transfersLogs.get()
    } else if (action === 'delete') {
      return await transfersLogs.delete()
    }
  }

  private manageAppPreventSuspension(state: boolean) {
    if (state !== !!this.appPreventSuspension) {
      if (state) {
        // the returned id can have the value 0. To avoid problem with previous check, add + 1
        this.appPreventSuspension = powerSaveBlocker.start('prevent-app-suspension') + 1
      } else {
        powerSaveBlocker.stop(this.appPreventSuspension - 1)
        this.appPreventSuspension = null
      }
    }
  }

  private managePowerSuspension(state: boolean) {
    if (state) {
      this.logger.info('power is off')
      for (const server of ServersManager.list) {
        coreEvents.emit(CORE.SYNC_STOP, { server: server.id, paths: [] }, false)
      }
    } else {
      this.logger.info('power is on')
    }
    appEvents.emit(LOCAL_RENDERER.POWER.SUSPENSION_EVENT, state)
  }

  private windowZoomIn() {
    if (!this.viewsManager.currentView) return
    const zFactor = this.viewsManager.currentView.webContents.getZoomFactor()
    this.viewsManager.currentView.webContents.setZoomFactor(zFactor + 0.1)
  }

  private windowZoomOut() {
    if (!this.viewsManager.currentView) return
    const zFactor = this.viewsManager.currentView.webContents.getZoomFactor()
    this.viewsManager.currentView.webContents.setZoomFactor(zFactor - 0.1)
  }

  private windowZoomReset() {
    if (!this.viewsManager.currentView) return
    this.viewsManager.currentView.webContents.setZoomFactor(1)
  }

  private hideDockIcon() {
    if (!IS_MACOS) return
    appSettings.configuration.hideDockIcon = !appSettings.configuration.hideDockIcon
    appSettings.writeSettings()
    if (appSettings.configuration.hideDockIcon) {
      app.dock.hide()
    } else {
      app.dock.show().catch(console.error)
    }
  }

  private launchAtStartup() {
    appSettings.configuration.launchAtStartup = !appSettings.configuration.launchAtStartup
    appSettings.writeSettings()
    app.setLoginItemSettings({ openAtLogin: appSettings.configuration.launchAtStartup })
  }

  private startHidden() {
    appSettings.configuration.startHidden = !appSettings.configuration.startHidden
    appSettings.writeSettings()
  }
}
