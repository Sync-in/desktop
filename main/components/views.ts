import { partitionFor, RENDERER_FILE, TAB_BAR_HEIGHT, viewProps, WRAPPER_VIEW_OFFSET_HEIGHT } from '../constants/windows'
import {
  BrowserWindow,
  dialog,
  Event,
  ipcMain,
  IpcMainEvent,
  Menu,
  screen,
  session,
  WebContentsView,
  WebContentsWillNavigateEventParams,
  WebContentsWillRedirectEventParams
} from 'electron'
import { LOCAL_RENDERER, REMOTE_RENDERER } from '../constants/events'
import { ServersManager } from '../../core/components/handlers/servers'
import { Server } from '../../core/components/models/server'
import { CORE, coreEvents } from '../../core/components/handlers/events'
import { formatSyncServerError } from '../../core/components/utils/functions'
import { appEvents } from './events'
import { AppWebContentsView } from '../interfaces/app-web-contents-view'
import { IpcMainEventServer, IpcMainInvokeEventServer, VerifiedSenderOptions } from '../interfaces/ipc-main-event.interface'
import { isUrlWithinServerScope, openExternal, showItemInFolder } from './utils'
import { i18n } from './translate'

export class ViewsManager {
  mainWindow: BrowserWindow
  wrapperView: WebContentsView
  currentView: AppWebContentsView
  currentServer: Server = new Server({ name: 'No server configured', url: null, available: true })
  viewOptions: { extraHeaders: 'pragma: no-cache\n' }
  allViews: Record<string | number, AppWebContentsView> = {}
  showAtStartup = false
  isModalOpen = false
  private isBooting = true
  private readonly pendingBootServers = new Set<number>()
  private readonly compatibleViews = new WeakSet<AppWebContentsView>()
  private readonly pendingViewLoads = new WeakMap<AppWebContentsView, Promise<boolean>>()

  constructor(mainWindow: BrowserWindow, showAtStartup: boolean) {
    this.showAtStartup = showAtStartup
    this.mainWindow = mainWindow
    this.initIPC()
    this.initWrapperView()
    this.initWebViews().catch(console.error)
  }

  resizeViews() {
    const content = this.mainWindow.getContentBounds()
    const display = screen.getDisplayMatching(this.mainWindow.getBounds())
    const scale = display?.scaleFactor || 1
    const width = Math.floor(content.width * scale) / scale
    const height = Math.floor(content.height * scale) / scale
    this.wrapperView.setBounds({ x: 0, y: 0, width, height })
    const top = TAB_BAR_HEIGHT
    const innerH = Math.max(0, height - WRAPPER_VIEW_OFFSET_HEIGHT)

    for (const webView of Object.values(this.allViews)) {
      webView.setBounds({ x: 0, y: top, width, height: innerH })
    }
  }

  sendToWrapperRenderer(channel: string, ...args: any[]) {
    this.wrapperView.webContents.send(channel, ...args)
  }

  sendToWebRenderer(id: number, channel: string, ...args: any[]) {
    const webView = this.allViews[id]
    if (webView) {
      webView.webContents.send(channel, ...args)
    } else {
      console.error(`unable to find webView with id: ${id}`)
    }
  }

  getServerFromVerifiedSender(ev: IpcMainEventServer | IpcMainInvokeEventServer): Server
  getServerFromVerifiedSender(ev: IpcMainEventServer | IpcMainInvokeEventServer, options: { throwOnError: false }): Server | null
  getServerFromVerifiedSender(ev: IpcMainEventServer | IpcMainInvokeEventServer, options: VerifiedSenderOptions = {}): Server | null {
    const throwOnError = options.throwOnError !== false
    const serverId = ev.sender.serverId
    const webView = this.allViews[serverId]
    // serverId is app metadata; also match Electron's WebContents id to authenticate the sender.
    if (!webView || webView.webContents.id !== ev.sender.id) {
      if (throwOnError) {
        throw new Error('Unauthorized server WebContents')
      }
      return null
    }
    try {
      return ServersManager.find(serverId)
    } catch (e) {
      if (throwOnError) {
        throw e
      }
      return null
    }
  }

  async createWebView(server: Server, protocolVerified = false): Promise<AppWebContentsView> {
    await this.configureServerCertificateVerification(server)
    if (this.mainWindow.isDestroyed() || !ServersManager.list.includes(server)) {
      throw new Error('Server view is no longer available')
    }
    const webView = new WebContentsView(viewProps(server.id)) as AppWebContentsView
    webView.webContents.serverName = server.name
    webView.webContents.serverId = server.id
    webView.webContents.on('will-navigate', (ev: Event<WebContentsWillNavigateEventParams>) => {
      if (!this.isUrlWithinServerScope(ev.url, server)) {
        ev.preventDefault()
        openExternal(ev.url).catch(console.error)
      }
    })
    webView.webContents.setWindowOpenHandler(({ url }) => {
      if (!this.isUrlWithinServerScope(url, server)) {
        openExternal(url).catch(console.error)
      }
      return { action: 'deny' }
    })
    webView.webContents.on('will-redirect', (ev: Event<WebContentsWillRedirectEventParams>) => {
      // OIDC can redirect to an external identity provider before returning to the server.
      // Keep server-scoped redirects in the view and open external redirects outside the app.
      if (!this.isUrlWithinServerScope(ev.url, server)) {
        ev.preventDefault()
        openExternal(ev.url).catch(console.error)
      }
    })
    this.allViews[server.id] = webView
    this.mainWindow.contentView.addChildView(webView)
    this.addLoadURLListener(webView, server)
    this.loadServerView(server, webView, protocolVerified)
      .then((loaded) => {
        if (loaded && this.hasServerView(server, webView)) webView.webContents.setZoomFactor(1)
      })
      .catch(console.error)
    return webView
  }

  async retryView(serverId: number): Promise<boolean> {
    const server = ServersManager.list.find((entry) => entry.id === serverId)
    const webView = this.allViews[serverId]
    if (!server || !webView || !this.hasServerView(server, webView)) return false
    return this.loadServerView(server, webView)
  }

  private loadServerView(server: Server, webView: AppWebContentsView, protocolVerified = false): Promise<boolean> {
    const pending = this.pendingViewLoads.get(webView)
    if (pending) return pending
    const load = this.loadAfterHandshake(server, webView, protocolVerified).finally(() => this.pendingViewLoads.delete(webView))
    this.pendingViewLoads.set(webView, load)
    return load
  }

  private async loadAfterHandshake(server: Server, webView: AppWebContentsView, protocolVerified: boolean): Promise<boolean> {
    const [compatible, error] = protocolVerified ? ([true, undefined] as const) : await ServersManager.handshake(server)
    if (!this.hasServerView(server, webView)) return false
    if (!compatible) {
      this.compatibleViews.delete(webView)
      this.checkView(
        server,
        webView,
        false,
        formatSyncServerError(error, (key) => i18n.tr(key))
      )
      const currentUrl = webView.webContents.getURL()
      if (currentUrl && currentUrl !== 'about:blank') await webView.webContents.loadURL('about:blank').catch(console.error)
      return false
    }
    this.compatibleViews.add(webView)
    try {
      await webView.webContents.loadURL(server.url, this.viewOptions)
      return this.hasServerView(server, webView) && server.available
    } catch (error) {
      this.checkView(server, webView, false)
      console.error(error)
      return false
    }
  }

  private hasServerView(server: Server, webView: AppWebContentsView): boolean {
    // Loading events can arrive after the server or its view has been removed.
    return (
      !this.mainWindow.isDestroyed() &&
      !webView.webContents.isDestroyed() &&
      this.allViews[server.id] === webView &&
      ServersManager.list.includes(server)
    )
  }

  private checkView(server: Server, webView: AppWebContentsView, success: boolean, connectionError?: string) {
    if (!this.hasServerView(server, webView)) return
    const availabilityChanged = server.available !== success
    const errorChanged = server.connectionError !== connectionError
    server.available = success
    server.connectionError = connectionError
    if (this.isBooting) {
      this.pendingBootServers.delete(server.id)
      this.finishBoot(server)
    } else if (availabilityChanged || errorChanged) {
      if ((availabilityChanged && !connectionError) || this.currentView === webView) {
        this.enableView(server, webView, !success)
      } else {
        this.sendServersUpdate()
      }
      if (availabilityChanged) coreEvents.emit(CORE.SAVE_SETTINGS, true)
    }
  }

  enableView(server: Server, webView: AppWebContentsView, toTopView = false, show = false) {
    if (!webView || webView.webContents.isDestroyed() || this.mainWindow.isDestroyed()) return
    this.currentView = webView
    this.currentServer = server
    this.switchViewFocus(toTopView)
    if (show) {
      // first show called when the app starts
      this.mainWindow.show()
    }
    this.resizeViews()
    this.sendServersUpdate()
  }

  switchViewFocus(toTopView: boolean) {
    if (this.mainWindow.isDestroyed()) return
    // Keep the wrapper visible while a modal is open or the active server is unavailable.
    if (!toTopView && (this.isModalOpen || !this.currentServer.available)) return

    const view = toTopView || !this.currentView || this.currentView.webContents.isDestroyed() ? this.wrapperView : this.currentView
    if (view.webContents.isDestroyed()) return
    this.mainWindow.contentView.addChildView(view)
    view.webContents.focus()
  }

  reloadView(serverId?: number, clear = false) {
    const view = serverId ? this.allViews[serverId] : this.currentView
    if (!this.canNavigate(view)) return
    if (clear) {
      view.webContents.session
        .clearCache()
        .then(() => {
          if (this.canNavigate(view)) view.webContents.reloadIgnoringCache()
        })
        .catch(console.error)
    } else {
      view.webContents.reload()
    }
  }

  async configureServerCertificateVerification(server: Server): Promise<void> {
    const serverSession = session.fromPartition(partitionFor(server.id))
    if (!server.allowInvalidCertificate) {
      // Restore Electron's default certificate validation for this server session.
      serverSession.setCertificateVerifyProc(null)
    } else {
      const expectedHost = new URL(server.url).hostname.toLowerCase()
      serverSession.setCertificateVerifyProc((request, callback) => {
        // Keep normal validation for valid certificates and only bypass failures for this server's host.
        if (request.verificationResult === 'OK' || request.hostname.toLowerCase() === expectedHost) {
          callback(0)
        } else {
          // Reject invalid certificates for every other host (-2).
          callback(-2)
        }
      })
    }
    // Certificate verification results can be cached by Electron's network service.
    await serverSession.closeAllConnections()
  }

  async destroyView(server: Server) {
    const view = this.allViews[server.id]
    if (this.pendingBootServers.delete(server.id)) this.finishBoot()
    if (!view) return
    if (this.currentView === view) {
      this.currentView = this.wrapperView
      this.switchViewFocus(true)
    }
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.contentView.removeChildView(view)
    }
    if (!view.webContents.isDestroyed()) {
      view.webContents.close()
      // Force destruction to ensure all connections are closed
      ;(view.webContents as any).destroy?.()
    }
    delete this.allViews[server.id]
    const s = session.fromPartition(partitionFor(server.id))
    await s.clearStorageData({ storages: ['cookies', 'localstorage', 'cachestorage', 'filesystem'] })
    await s.clearCache()
  }

  sendServersUpdate() {
    this.sendToWrapperRenderer(LOCAL_RENDERER.SERVER.LIST, ServersManager.list)
    this.sendToWrapperRenderer(LOCAL_RENDERER.SERVER.SET_ACTIVE, this.currentServer)
  }

  private initIPC() {
    ipcMain.on(LOCAL_RENDERER.UI.MODAL_TOGGLE, (_ev: IpcMainEvent, topToView: boolean) => this.onModalToggle(topToView))
    ipcMain.on(LOCAL_RENDERER.UI.TOP_VIEW_FOCUS, (_ev: IpcMainEvent, topToView: boolean) => this.switchViewFocus(topToView))
    ipcMain.handle(REMOTE_RENDERER.MISC.DIALOG_OPEN, async (ev: IpcMainInvokeEventServer, properties) => {
      this.getServerFromVerifiedSender(ev)
      return await dialog.showOpenDialog(this.mainWindow, properties)
    })
    ipcMain.on(REMOTE_RENDERER.MISC.FILE_OPEN, async (ev: IpcMainEventServer, fullPath: string) => {
      const server = this.getServerFromVerifiedSender(ev, { throwOnError: false })
      if (!server) return
      showItemInFolder(fullPath, server)
    })
    ipcMain.on(REMOTE_RENDERER.MISC.URL_OPEN, async (ev: IpcMainEventServer, url: string) => {
      const server = this.getServerFromVerifiedSender(ev, { throwOnError: false })
      if (!server) return
      openExternal(url).catch(console.error)
    })
    ipcMain.on(LOCAL_RENDERER.UI.APP_MENU_OPEN, () => this.openAppMenu())
    appEvents.on(LOCAL_RENDERER.SERVER.RELOAD, (clear: boolean) => this.reloadView(null, clear))
    appEvents.on(LOCAL_RENDERER.UI.MODAL_TOGGLE, () => this.openModalToggle())
    appEvents.on(LOCAL_RENDERER.DEVTOOLS.SHOW_WRAPPER, () => this.openDevToolsWrapper())
    appEvents.on(LOCAL_RENDERER.DEVTOOLS.SHOW_SERVER, () => this.openDevToolsServer())
    appEvents.on(LOCAL_RENDERER.UI.NAV_FORWARD, () => this.navigationForward())
    appEvents.on(LOCAL_RENDERER.UI.NAV_BACK, () => this.navigationBack())
  }

  private initWrapperView() {
    this.mainWindow.on('resize', () => {
      if (this.mainWindow) {
        this.resizeViews()
      }
    })
    this.wrapperView = new WebContentsView(viewProps('wrapper'))
    this.mainWindow.contentView.addChildView(this.wrapperView)
    this.wrapperView.webContents.loadFile(RENDERER_FILE, { query: { locale: i18n.language } }).then(() => {
      this.wrapperView.webContents.setZoomFactor(1)
      this.wrapperView.webContents.setVisualZoomLevelLimits(1, 1).catch(console.error)
      this.resizeViews()
    })
  }

  private async initWebViews(): Promise<void> {
    for (const server of ServersManager.list) this.pendingBootServers.add(server.id)
    if (this.pendingBootServers.size) {
      for (const server of ServersManager.list) {
        this.createWebView(server).catch((error: unknown) => {
          console.error(error)
          this.pendingBootServers.delete(server.id)
          this.finishBoot()
        })
      }
    } else {
      this.isBooting = false
      // hook to avoid errors with ipc renderer events
      this.currentView = this.wrapperView
      // start wizard to log in
      this.mainWindow.once('ready-to-show', () => this.sendToWrapperRenderer(LOCAL_RENDERER.UI.MODAL_TOGGLE))
      this.mainWindow.show()
      this.resizeViews()
    }
  }

  private finishBoot(lastServer?: Server) {
    if (!this.isBooting || this.pendingBootServers.size || this.mainWindow.isDestroyed()) return
    this.isBooting = false
    const serversWithViews = ServersManager.list.filter((server) => this.allViews[server.id])
    const server = lastServer?.available ? lastServer : (serversWithViews.find((entry) => entry.available) ?? lastServer ?? serversWithViews[0])
    if (server) {
      this.enableView(server, this.allViews[server.id], !server.available, this.showAtStartup)
    } else {
      this.currentView = this.wrapperView
      this.sendServersUpdate()
      if (this.showAtStartup) this.mainWindow.show()
    }
    coreEvents.emit(CORE.SAVE_SETTINGS, true)
  }

  private onModalToggle(toTopView: boolean) {
    this.isModalOpen = toTopView
    this.switchViewFocus(toTopView)
  }

  private openModalToggle() {
    this.mainWindow.show()
    this.onModalToggle(true)
    this.sendToWrapperRenderer(LOCAL_RENDERER.UI.MODAL_TOGGLE)
  }

  private openAppMenu() {
    const windowMenu = Menu.getApplicationMenu()
    if (windowMenu) {
      windowMenu.popup({ window: this.mainWindow, x: 18, y: 18 })
    } else {
      console.error('No application menu found')
    }
  }

  private openDevToolsWrapper() {
    this.wrapperView.webContents.openDevTools({ mode: 'detach' })
  }

  private openDevToolsServer() {
    this.currentView.webContents.openDevTools({ mode: 'detach' })
  }

  private navigationBack() {
    if (this.canNavigate(this.currentView)) this.currentView.webContents.navigationHistory.goBack()
  }

  private navigationForward() {
    if (this.canNavigate(this.currentView)) this.currentView.webContents.navigationHistory.goForward()
  }

  private canNavigate(view: AppWebContentsView): boolean {
    if (!view || view.webContents.isDestroyed()) return false
    return view === this.wrapperView || (this.compatibleViews.has(view) && !this.pendingViewLoads.has(view))
  }

  private isUrlWithinServerScope(url: string, server: Server): boolean {
    return isUrlWithinServerScope(url, server.url)
  }

  private addLoadURLListener(webView: AppWebContentsView, server: Server) {
    // catch HTTP error code (no error is thrown during loadURL
    if (!webView.webContents.listeners('did-navigate').length) {
      webView.webContents.on('did-navigate', (_e: Event, url, httpCode) => {
        if (!this.compatibleViews.has(webView)) return
        if (httpCode == 200) {
          this.checkView(server, webView, true)
        } else {
          console.warn(`${server.name} (${url}) returns HTTP code ${httpCode}`)
          this.checkView(server, webView, false)
        }
      })
      if (!webView.webContents.listeners('did-fail-load').length) {
        webView.webContents.on('did-fail-load', () => {
          if (this.compatibleViews.has(webView)) this.checkView(server, webView, false)
        })
      }
    }
  }
}
