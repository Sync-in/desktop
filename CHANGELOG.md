
## [2.4.1](https://github.com/Sync-in/desktop/compare/v2.4.0...v2.4.1) (2026-12-20)

### Bug Fixes

* **cli:** exit nonzero on Sync protocol mismatch ([16b186a](https://github.com/Sync-in/desktop/commit/16b186acaa9c7bff1089d2e35182486b078f5276))
* **core:** create settings directories before loading settings ([a75c166](https://github.com/Sync-in/desktop/commit/a75c166d81ee79501aa50abb80fc0170adcb4250))
* **core:** reserve internal versions directory ([2f5f194](https://github.com/Sync-in/desktop/commit/2f5f1943ea348e5c5a6efe352f8d8217ddcc4ac2))
* **renderer:** align workspace imports with TypeScript 6 ([1f304f9](https://github.com/Sync-in/desktop/commit/1f304f90eb9714104a2e5a71be52ee4e40a9d64d))
* **sync:** preserve protocol v2 compatibility ([778a20e](https://github.com/Sync-in/desktop/commit/778a20e06944037c3ac98fb5f4ad793fbbe62e4a))

## [2.4.0](https://github.com/Sync-in/desktop/compare/v2.3.2...v2.4.0) (2026-11-30)

### Features

* **core:** add resilient resumable transfers with chunk-level recovery ([#64](https://github.com/Sync-in/desktop/issues/64)) ([5a1306b](https://github.com/Sync-in/desktop/commit/5a1306b9bf9d26447819e8f440b40f27e05192d0))
* **sync:** track and expose synchronized folder sizes ([ccbb903](https://github.com/Sync-in/desktop/commit/ccbb903e1da392a8cd0a73e4232a509d05bd5973))

### Bug Fixes

* **i18n:** correct app menu labels across locales ([#66](https://github.com/Sync-in/desktop/issues/66)) ([4cef25d](https://github.com/Sync-in/desktop/commit/4cef25d96c4cb6b339e5667cc7e5f7c5118beabd))

## [2.3.2](https://github.com/Sync-in/desktop/compare/v2.3.1...v2.3.2) (2026-11-09)

### Features

* **i18n:** expand multilingual support with 40 new locales ([#62](https://github.com/Sync-in/desktop/issues/62)) ([967b97f](https://github.com/Sync-in/desktop/commit/967b97fe5eda3bdc0f4a5668fcc2f341b2e6b2b5))

### Bug Fixes

* **build:** update js-yaml ESM import for release manifest ([3d9db9d](https://github.com/Sync-in/desktop/commit/3d9db9d131a34b32077994a23e17d2c4b8f47df4))
* **i18n:** unify locale detection and preserve --lang priority ([128b7c5](https://github.com/Sync-in/desktop/commit/128b7c558ba3ad2bb72d476b448f32188798349b))

## [2.3.1](https://github.com/Sync-in/desktop/compare/v2.3.0...v2.3.1) (2026-10-25)

### Bug Fixes

* **main:** reactivate existing window on second instance ([#59](https://github.com/Sync-in/desktop/issues/59)) ([bcab644](https://github.com/Sync-in/desktop/commit/bcab6445e1f5fadc839a93e122ea22115fa7e6c2))

## [2.3.0](https://github.com/Sync-in/desktop/compare/v2.2.1...v2.3.0) (2026-10-25)

### Features

* **cli:** add self-update command ([5983466](https://github.com/Sync-in/desktop/commit/598346662621660f4ee9a79475b33abed95dc094))
* **core:** support ignored source deletions ([#49](https://github.com/Sync-in/desktop/issues/49)) ([5837797](https://github.com/Sync-in/desktop/commit/5837797d472e47116060c7ab707b50ad6fa954a2))
* **notifications:** respect per-server system notification preferences ([ddd3039](https://github.com/Sync-in/desktop/commit/ddd3039c1a91ea648dbfa87d5473f0644564e59b))
* **renderer:** improve bottom bar download manager ([16b535b](https://github.com/Sync-in/desktop/commit/16b535bc10e7f039a2cfc8b04bcbb5059a55aecf))

### Bug Fixes

* **core:** ignore empty path filters during sync ([bee3c0f](https://github.com/Sync-in/desktop/commit/bee3c0f4ed7422595df3a7e88715909145eed0dc))
* **core:** preserve file mtime on download and defer properties until transfers complete ([#53](https://github.com/Sync-in/desktop/issues/53)) ([0a13142](https://github.com/Sync-in/desktop/commit/0a131429f1dd0f71e6bb5e2a5644b6011f3df98e))
* **core:** prevent path filter ReDoS ([66478d8](https://github.com/Sync-in/desktop/commit/66478d861329c779f19ea60426998bbbec7f1e20))
* **logging:** disable console transports during app shutdown ([d90352f](https://github.com/Sync-in/desktop/commit/d90352fc88ffc837c81d03eadd61d488d4b4bbc6))
* **main:** prevent focus changes on destroyed views ([407de85](https://github.com/Sync-in/desktop/commit/407de85e7a1cc7642500423cfc4a23fc30a1f1b5))
* **main:** support double-click tray activation on Linux ([#56](https://github.com/Sync-in/desktop/issues/56)) ([a455c10](https://github.com/Sync-in/desktop/commit/a455c10f40a59dd88bfdcb074478fc696afa08a2))
* **main:** support multi-term transfer log searches ([9c1b3df](https://github.com/Sync-in/desktop/commit/9c1b3dfe084a23d02ea9890b8d5aa310e315030e))
* **renderer:** adjust dimensions and colors for dark theme consistency ([48b01b3](https://github.com/Sync-in/desktop/commit/48b01b3dcdcbb2cc82d843617648c8e82f537ea4))
* **renderer:** improve bottom bar transfer feedback ([b838126](https://github.com/Sync-in/desktop/commit/b838126c86d90bc8c4d9e43062ded5649280feb9))
* **renderer:** preserve focus when switching between dropdowns ([381b9a3](https://github.com/Sync-in/desktop/commit/381b9a30ca6129b94363846ff41b57cbd3c458dc))
* **sync:** make diff planning safer and index checksum copies ([35ff721](https://github.com/Sync-in/desktop/commit/35ff72196b9ca8218bcc0fce425af7c5da3b4eb3))

## [2.2.1](https://github.com/Sync-in/desktop/compare/v2.2.0...v2.2.1) (2026-07-31)


### Bug Fixes

* **build:** treat webpack warnings as errors ([82ee23f](https://github.com/Sync-in/desktop/commit/82ee23f4ee62802948c83f5c9ac3a67f6ea62ac2))
* **cli:** downgrade yargs to fix broken production bundle ([18d9792](https://github.com/Sync-in/desktop/commit/18d9792a3e488bd013ebbcbfbf721baa662123d3))

## [2.2.0](https://github.com/Sync-in/desktop/compare/v2.1.1...v2.2.0) (2026-07-16)


### Features

* **auth:** show server warning status for expired or missing tokens ([1bdba9f](https://github.com/Sync-in/desktop/commit/1bdba9f9671ce5114586500beaec04e28cc43f97))
* **core:** improve unicode path matching in NormalizedMap ([dc6a162](https://github.com/Sync-in/desktop/commit/dc6a1620f00cd518a820e0fed97f18f920e251ad))


### Bug Fixes

* **build:** upgrade electron-builder for ARM64 NSIS installer ([a6599b0](https://github.com/Sync-in/desktop/commit/a6599b04a98b61c99d8bcdaea5d9848ac36d2dfc))
* **ci:** use current app-builder blockmap API ([9411344](https://github.com/Sync-in/desktop/commit/94113443dbf89e4e98a676551ab0dea1c0509021))
* **core:** prevent local path traversal from remote file paths ([9c2f6a8](https://github.com/Sync-in/desktop/commit/9c2f6a8a7e5597705e544c049afb5b98f50f0f03))
* **main:** add preload scripts for wrapper and webview with scoped IPC channels ([7ce2311](https://github.com/Sync-in/desktop/commit/7ce2311064c5e2f86eae76c0a0a285ab45f92f2f))
* **main:** block renderer-created windows in server view ([d195049](https://github.com/Sync-in/desktop/commit/d195049547f9f2f284c75bbf080084d57285ac47))
* **main:** move server auth to desktop request manager ([874f141](https://github.com/Sync-in/desktop/commit/874f141efb1751587fcdb4fe8991307130e8c82f))
* **main:** restrict external URL and file opening ([8d68b15](https://github.com/Sync-in/desktop/commit/8d68b1560d36a1a7616c97ac7c6158152fc71d9c))
* **main:** scope server navigation by origin and path ([b3893fd](https://github.com/Sync-in/desktop/commit/b3893fd0d0c3e245a4862e04c2135e63007e96da))
* **renderer:** adjust min-zwidth of top bar ([4dc7eb7](https://github.com/Sync-in/desktop/commit/4dc7eb764fbb95d75747801f74fe1f1941aaf987))
* **security:** restore TLS validation and add per-server opt-in ([db16d07](https://github.com/Sync-in/desktop/commit/db16d0769b5ceee0501b82581480cff5a2d91a3b))
* **security:** verify server WebContents on remote IPC ([02e489a](https://github.com/Sync-in/desktop/commit/02e489a38049f28c8188af54e461cae04dd917e2))

## [2.1.1](https://github.com/Sync-in/desktop/compare/v2.1.0...v2.1.1) (2026-05-22)


### Bug Fixes

* **core:** close remote diff stream on early exit ([03eaceb](https://github.com/Sync-in/desktop/commit/03eaceb5e9a5ec86d16c584f64c796a69176349d))

## [2.1.0](https://github.com/Sync-in/desktop/compare/v2.0.0...v2.1.0) (2026-03-13)


### Features

* **i18n:** add nl ([47ceffd](https://github.com/Sync-in/desktop/commit/47ceffd3b0685c20cd324e5b1ca28bed20bf3bb8))
* **renderer:** allow closing the server dialog via the cancel button ([dc49fce](https://github.com/Sync-in/desktop/commit/dc49fcec3a3da292ec10befa65717f3e92641c75))


### Bug Fixes

* **core:** login screen not showing after unauthorized desktop-app signup attempt ([d9b0ebc](https://github.com/Sync-in/desktop/commit/d9b0ebc944e214fc6bdf46af99ee439946b70199))
* **main:** ensure AppImage startup compatibility on Ubuntu 23.10+ (and similar restricted-sandbox distros) by enforcing --no-sandbox + --disable-setuid-sandbox ([c770b5c](https://github.com/Sync-in/desktop/commit/c770b5c7391144a710d6d7cba854da1096e2a8a3))
* **main:** fix DownloadManager regression after session partitioning by binding will-download on all sessions ([3e3a25a](https://github.com/Sync-in/desktop/commit/3e3a25a87ef3fc4be94236a03beac165cb35681a))
* **main:** guard DownloadManager progress updates when window/webContents are destroyed ([6cdc929](https://github.com/Sync-in/desktop/commit/6cdc92907c6e1f9f00c4adc7c7e50ffdf17bb731))
* **main:** harden throttleFunc timer scheduling to prevent invalid timeout warnings ([c21b0c4](https://github.com/Sync-in/desktop/commit/c21b0c4b2e3588db62a145999370b5793c2117f1))

## [2.0.0](https://github.com/Sync-in/desktop/compare/v1.6.2...v2.0.0) (2026-02-09)


### Features

* **auth:** refactor authentication services and delegate desktop client registration to server ([9c64f08](https://github.com/Sync-in/desktop/commit/9c64f086c146b7618dc0fa3bfab96b03747e7210))
* **auth:** refactor server actions to streamline client registration and enhance type safety ([40de54b](https://github.com/Sync-in/desktop/commit/40de54b59eb5bd4aae032633357a23dbe79a87e7))
* **main:** implement loopback callback server for desktop OIDC flow ([d13d0e1](https://github.com/Sync-in/desktop/commit/d13d0e1734081c2cc47e81b22d8799ccb1ac8878))


### Bug Fixes

* **main:views:** refactor view destruction to ensure cleanup of views, sessions, and cookies ([48028b3](https://github.com/Sync-in/desktop/commit/48028b3562d6bd2cfc02c33dbae3083208bdd2ec))
* **main:** force view destruction to ensure all connections are closed ([a039f76](https://github.com/Sync-in/desktop/commit/a039f76fa57b6356a09dcae98c1345e212b4e8de))
* **main:** refactor view creation and destruction to ensure session partitioning and cleanup ([ac4c8f0](https://github.com/Sync-in/desktop/commit/ac4c8f05e324f2006d08f24f19581d6cc1233d17))

## [1.6.2](https://github.com/Sync-in/desktop/compare/v1.6.1...v1.6.2) (2026-01-19)


### Bug Fixes

* **core** enforce valid repository subdirectories and path normalization ([f6f17df](https://github.com/Sync-in/desktop/commit/f6f17df504188c5d207bf48f7b5d3713f81c6799))

### Chore

* **deps**: upgrade Electron to v40 and Node.js to v24 ([e7a21b5](https://github.com/Sync-in/desktop/commit/e7a21b5f92d8e89f4b9d58a311f761fef2820c69))
* **main:menu**: reordering menus ([0f622ee](https://github.com/Sync-in/desktop/commit/0f622eeb102c6e74abba15701715706ab58cdc33))

## [1.6.1](https://github.com/Sync-in/desktop/compare/v1.6.0...v1.6.1) (2026-01-07)


### Bug Fixes

* **main:** streamline error handling with `console.error` in webView methods ([6d6951c](https://github.com/Sync-in/desktop/commit/6d6951cac97ba8214f36765e6efa899d55b05b30))

## [1.6.0](https://github.com/Sync-in/desktop/compare/v1.5.1...v1.6.0) (2025-12-07)


### Features

* **settings:** add "Hide Dock Icon" option on macOS and improve tray accessibility ([59261c5](https://github.com/Sync-in/desktop/commit/59261c5e17ae4af1c258789eb82f7f65ece99178))

## [1.5.1](https://github.com/Sync-in/desktop/compare/v1.5.0...v1.5.1) (2025-11-25)


* **assets:** update app and tray icons, favicon, and related assets ([b302757](https://github.com/Sync-in/desktop/commit/b3027574c5aba3ee93819a6f84214331f80ef09e))
* **deps:** update dependencies in package-lock.json ([ed28649](https://github.com/Sync-in/desktop/commit/ed286497eadfde4df978c7a5287d893d789e93d8))
* **manifest:** add server release manifest generation ([1128087](https://github.com/Sync-in/desktop/commit/112808723d7afda9068f21348a2990b0c4d853f4))
* **updater:** extend user-agent header support and adjust update check interval to 8 hours ([a173c77](https://github.com/Sync-in/desktop/commit/a173c77bfd0e4f6718cc39585797197bb3283e9d))

## [1.5.0](https://github.com/Sync-in/desktop/compare/v1.4.0...v1.5.0) (2025-10-26)

### Highlights

* 🌍 **14 languages supported** — added 12 new ones: 🇩🇪 🇪🇸 🇵🇹 🇧🇷 🇮🇹 🇨🇳 🇮🇳 🇹🇷 🇯🇵 🇰🇷 🇵🇱 🇷🇺

### Features

* **i18n:** add Japanese, Brazilian Portuguese, Polish, Korean, and Turkish translations ([443b898](https://github.com/Sync-in/desktop/commit/443b898515bd8d255fd7edc0379c8f7155242ffb))
* **i18n:** add Russian translations ([82b941d](https://github.com/Sync-in/desktop/commit/82b941d4ba0bfff5c7fabdee4575d7d627f5a250))
* **i18n:** add support for multiple languages and optimize unused translation keys detection ([85e527c](https://github.com/Sync-in/desktop/commit/85e527cdf2371d90a88527676981130ecbe72a73))
* **i18n:** enhance i18n setup with dynamic translation loading and locale resolution ([a07d8c6](https://github.com/Sync-in/desktop/commit/a07d8c6c68c74c5adfbd7dd2fda9b1321563f032))
* **i18n:** modularize localization setup and extend language support ([8d5eac6](https://github.com/Sync-in/desktop/commit/8d5eac64f8c30c56e83490e3eb64d53829b84e56))
* **i18n:** refactor i18n manager and add language normalization logic ([04fb872](https://github.com/Sync-in/desktop/commit/04fb872037da70a0a9eeafc71d0a0fcf6b24ae84))

## [1.4.0](https://github.com/Sync-in/desktop/compare/v1.3.0...v1.4.0) (2025-09-26)


### Features

* **auth:** add support for MFA authentication ([544ec08](https://github.com/Sync-in/desktop/commit/544ec08fc77a4577f81f9a49d2beed853d034a09))
* **main:** open external URLs in the user's browser instead of inside the app ([f3dda3d](https://github.com/Sync-in/desktop/commit/f3dda3db5e32fcd198208a12aa4454577b0e55ea))

## [1.3.0](https://github.com/Sync-in/desktop/compare/v1.2.9...v1.3.0) (2025-09-06)


### Features

* **main:** add options to launch app at login and to start hidden ([286a4e1](https://github.com/Sync-in/desktop/commit/286a4e1cf6ccbe32dfc0703a2925fbeca9aaa993))


### Bug Fixes

* **core:** prevent infinite loop when adding unreachable server ([baeca22](https://github.com/Sync-in/desktop/commit/baeca22ceeec42c6f09d5562e47e7b8189988443))
* **main:** apply zoomFactor to active BrowserView only ([228adb7](https://github.com/Sync-in/desktop/commit/228adb75ff92db6800ad8fa4333ca721d96d498c))
* **main:** avoid wrong notification on canceled downloads ([38df616](https://github.com/Sync-in/desktop/commit/38df6168bdf62eebd4b4bbe883254b81783b7825))
* **main:** correct webview overflow by snapping bounds to display scale ([7eac291](https://github.com/Sync-in/desktop/commit/7eac2914846db25684bd5e1aca9e467a4f3433fc))
* **main:** force webView.webContents.setZoomFactor(1) ([4db872d](https://github.com/Sync-in/desktop/commit/4db872d5f6090d9bf926e85f21f4606f33cb2f39))
* **main:** stop intercepting system Ctrl/Cmd+arrow keys globally ([7e01470](https://github.com/Sync-in/desktop/commit/7e01470baf5f4541c7c6b5506d5cccdfe64912e5))
* **main:** webView.webContents.setZoomFactor(1) only works after loading content ([4ae21ba](https://github.com/Sync-in/desktop/commit/4ae21ba8d36a2c595a04b5bee220e2fecbe76c0d))
* **renderer:** correct server dropdown position ([4aa1f82](https://github.com/Sync-in/desktop/commit/4aa1f821b9b09b84c295d579a0a119a0a30c632d))
