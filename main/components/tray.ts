import path from 'node:path'
import { app, Menu, nativeImage, Tray } from 'electron'
import { i18n } from './translate'
import { CORE, coreEvents } from '../../core/components/handlers/events'
import { LOCAL_RENDERER, REMOTE_RENDERER } from '../constants/events'
import { appEvents } from './events'
import { ENVIRONMENT, IS_LINUX, IS_MACOS, IS_WINDOWS } from '../../core/constants'
import { ServersManager } from '../../core/components/handlers/servers'
import { SyncStatus } from '@sync-in-desktop/core/components/interfaces/sync-status.interface'
import { helpMenu, preferencesMenu, separatorItem, translateAppLabel } from '../constants/menus'

const enabledTrayIcon = nativeImage.createFromPath(path.join(import.meta.dirname, './assets/tray/enabled.png')).resize({ width: 22 })
const disabledTrayIcon = nativeImage.createFromPath(path.join(import.meta.dirname, './assets/tray/disabled.png')).resize({ width: 22 })
const inSyncTrayIcon = nativeImage.createFromPath(path.join(import.meta.dirname, './assets/tray/sync.png')).resize({ width: 22 })

const enabledServerIcon = nativeImage.createFromPath(path.join(import.meta.dirname, './assets/tray/states/ok.png')).resize({ width: 14 })
const failedServerIcon = nativeImage.createFromPath(path.join(import.meta.dirname, './assets/tray/states/failed.png')).resize({ width: 14 })
const warningServerIcon = nativeImage.createFromPath(path.join(import.meta.dirname, './assets/tray/states/warning.png')).resize({ width: 14 })

const enabledDockIcon = IS_MACOS ? nativeImage.createFromPath(path.join(import.meta.dirname, './assets/tray/dock/enabled.png')) : null
const disabledDockIcon = IS_MACOS ? nativeImage.createFromPath(path.join(import.meta.dirname, './assets/tray/dock/disabled.png')) : null
const inSyncDockIcon = IS_MACOS ? nativeImage.createFromPath(path.join(import.meta.dirname, './assets/tray/dock/sync.png')) : null

export class TrayManager {
  private tray: Tray
  private currentSyncs = 0
  private networkIsOnline = false

  constructor() {
    this.tray = new Tray(disabledTrayIcon)
    this.tray.setToolTip(ENVIRONMENT.appID)
    this.setSyncState(false)
    this.listeners()
  }

  private listeners() {
    if (IS_WINDOWS) {
      this.tray.on('right-click', () => this.tray.popUpContextMenu())
    }
    // Linux maps the desktop environment's single- or double-click activation to `click`.
    if (IS_WINDOWS || IS_LINUX) {
      this.tray.on('click', () => appEvents.emit(LOCAL_RENDERER.WINDOW.SHOW))
    }
    coreEvents.on(CORE.SAVE_SETTINGS, () => this.setTrayMenu())
    coreEvents.on(CORE.SYNC_STATUS, (params: SyncStatus) => this.onSyncStatus(params))
    appEvents.on(REMOTE_RENDERER.MISC.NETWORK_IS_ONLINE, (state: boolean) => this.networkState(state))
  }

  private setTrayMenu() {
    this.tray.setContextMenu(Menu.buildFromTemplate(this.buildMenu()))
    if (IS_MACOS) {
      app.dock.setMenu(Menu.buildFromTemplate(this.buildMenu().slice(0, -1)))
    }
  }

  private buildMenu(): Electron.MenuItemConstructorOptions[] {
    const mainMenu: Electron.MenuItemConstructorOptions[] = [
      {
        label: translateAppLabel('Open'),
        type: 'normal',
        click: () => appEvents.emit(LOCAL_RENDERER.WINDOW.SHOW)
      },
      {
        label: i18n.tr('Preferences'),
        submenu: preferencesMenu()
      },
      separatorItem,
      ...this.buildInfoMenu(),
      {
        label: translateAppLabel('Quit'),
        type: 'normal',
        role: 'quit'
      }
    ]
    const serversMenu: Electron.MenuItemConstructorOptions[] = this.buildServersMenu()
    if (serversMenu.length) {
      mainMenu.splice(2, 0, ...serversMenu)
    }
    return mainMenu
  }

  private buildServersMenu(): Electron.MenuItemConstructorOptions[] {
    const serversMenu = []
    serversMenu.push()
    for (const server of ServersManager.list) {
      const serverMenu = {
        label: server.name,
        icon: this.getServerIcon(server),
        submenu: [
          {
            label: `${i18n.tr('Open')}`,
            srvId: server.id,
            click: (ev: any) => this.activeServerView(ev)
          }
        ]
      }
      if (server.syncPaths.length) {
        const syncMenu: any = {
          label: `${i18n.tr('Sync')}`,
          enabled: server.available,
          submenu: [
            {
              label: i18n.tr('All'),
              enabled: server.available,
              spId: null,
              srvId: server.id,
              click: (ev: any) => this.startSync(ev)
            }
          ]
        }
        if (server.syncPaths.length > 1) {
          syncMenu.submenu.push(separatorItem)
        }
        for (const syncPath of server.syncPaths) {
          syncMenu.submenu.push({
            label: syncPath.name,
            enabled: server.available && syncPath.enabled,
            spId: [syncPath.id],
            srvId: server.id,
            click: (ev: any) => this.startSync(ev)
          })
        }
        serverMenu.submenu.push(syncMenu)
      }
      serversMenu.push(serverMenu)
    }
    if (serversMenu.length) {
      serversMenu.unshift(separatorItem)
    }
    serversMenu.push(separatorItem)
    return serversMenu
  }

  private getServerIcon(server: { available: boolean; authToken?: string; authTokenExpired: boolean }) {
    if (!server.available) {
      return failedServerIcon
    }
    if (server.authTokenExpired || !server.authToken) {
      return warningServerIcon
    }
    return enabledServerIcon
  }

  private buildInfoMenu(): Partial<Electron.MenuItemConstructorOptions>[] {
    return [helpMenu('About', true)]
  }

  private startSync(ev: { srvId: number; spId: string[] | null }) {
    coreEvents.emit(CORE.SYNC_START, { server: ev.srvId, paths: ev.spId }, false, true)
  }

  private activeServerView(ev: { srvId: number }) {
    appEvents.emit(LOCAL_RENDERER.SERVER.SET_ACTIVE, ev.srvId)
  }

  private setSyncState(state: boolean) {
    appEvents.emit(LOCAL_RENDERER.POWER.PREVENT_APP_SUSPENSION, state)
    this.tray.setImage(state ? inSyncTrayIcon : this.networkIsOnline ? enabledTrayIcon : disabledTrayIcon)
    if (IS_MACOS) {
      app.dock.setIcon(state ? inSyncDockIcon : this.networkIsOnline ? enabledDockIcon : disabledDockIcon)
    }
    this.setTrayMenu()
  }

  private onSyncStatus(sync: SyncStatus) {
    if (!sync.reportOnly) {
      if (sync.state) {
        this.currentSyncs++
      } else {
        this.currentSyncs--
      }
      this.setSyncState(!!this.currentSyncs)
    }
  }

  private networkState(state: boolean) {
    this.networkIsOnline = state
    this.setSyncState(false)
  }
}
