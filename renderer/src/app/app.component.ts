import { Component, effect, inject, type OnInit, signal } from '@angular/core'
import { AppService } from './app.service'
import { LOCAL_RENDERER } from '../../../main/constants/events'
import { L10nTranslateDirective } from 'angular-l10n'
import { LucideDynamicIcon, LucideRefreshCw } from '@lucide/angular'
import { TopBarComponent } from './components/top-bar.component'
import { BottomBarComponent } from './components/bottom-bar-component'
import { THEME } from '../../../main/constants/themes'

@Component({
  selector: 'app-root',
  imports: [TopBarComponent, BottomBarComponent, L10nTranslateDirective, LucideDynamicIcon],
  templateUrl: './app.component.html',
  standalone: true
})
export class AppComponent implements OnInit {
  public readonly isRetrying = signal(false)
  protected readonly appService = inject(AppService)
  protected readonly icons = { LucideRefreshCw }

  constructor() {
    effect(() => this.setBodyThemeClass(this.appService.themeMode()))
  }

  ngOnInit() {
    this.appService.updateServers()
  }

  async retryLoad(): Promise<void> {
    if (this.isRetrying()) {
      return
    }
    this.isRetrying.set(true)
    try {
      await this.appService.ipcRenderer.invoke(LOCAL_RENDERER.SERVER.RETRY, this.appService.activeServer().id)
    } finally {
      this.isRetrying.set(false)
    }
  }

  private setBodyThemeClass(theme: THEME) {
    document.body.classList.remove(THEME.DARK, THEME.LIGHT)
    document.body.classList.add(theme)
  }
}
