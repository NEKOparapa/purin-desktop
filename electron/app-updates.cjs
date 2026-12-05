const fs = require('node:fs')
const path = require('node:path')

function canUpdate(app, platform, resourcesPath) {
  if (!app.isPackaged || !['win32', 'darwin'].includes(platform) || !resourcesPath ||
      !fs.existsSync(path.join(resourcesPath, 'app-update.yml'))) return false
  const exe = app.getPath('exe')
  if (platform === 'win32') {
    // Our NSIS installer puts the uninstaller alongside Purin; unpacked previews omit it.
    const uninstall = 'Uninstall ' + path.basename(exe, '.exe') + '.exe'
    return fs.existsSync(path.join(path.dirname(exe), uninstall))
  }
  if (exe.includes('/AppTranslocation/')) return false
  if (exe.startsWith('/Volumes/')) {
    try {
      fs.accessSync(path.resolve(path.dirname(exe), '../..'), fs.constants.W_OK)
    } catch (error) {
      if (error.code === 'EROFS') return false
    }
  }
  return true
}

function createAppUpdates({
  app, onChange = () => {}, updater, platform = process.platform,
  resourcesPath = process.resourcesPath, enabled = canUpdate(app, platform, resourcesPath),
}) {
  let state = {
    status: enabled ? 'idle' : 'disabled', currentVersion: app.getVersion(),
    latestVersion: null, progress: null, error: null,
  }
  let client, pending, downloadedVersion, installRequested = false

  const getState = () => ({ ...state })
  function set(status, { latestVersion = state.latestVersion, progress = null, error = null } = {}) {
    state = { ...state, status, latestVersion, progress, error }
    onChange(getState())
  }
  function fail(cause) {
    installRequested = false
    const error = String(cause?.message || cause || '更新失败').split(/[\r\n]/, 1)[0].slice(0, 400)
    set('error', { error })
  }
  function getClient() {
    if (client) return client
    client = updater || require('electron-updater').autoUpdater
    client.autoDownload = false
    client.autoInstallOnAppQuit = false
    client.on('download-progress', ({ percent }) => {
      if (state.status !== 'downloading' || !Number.isFinite(percent)) return
      const progress = Math.max(0, Math.min(100, Math.round(percent)))
      if (progress !== state.progress) set('downloading', { progress })
    })
    client.on('error', error => {
      // Check and download errors also reject their promises. Install errors can
      // arrive after quitAndInstall() returns, while the application is still open.
      if (installRequested) fail(error)
    })
    return client
  }

  // Set the in-flight promise before broadcasting state. Startup and renderer
  // calls share it, including a renderer refresh while a download is underway.
  function run(status, details, task) {
    pending = Promise.resolve().then(task).catch(fail).finally(() => { pending = null }).then(getState)
    set(status, details)
    return pending
  }
  function check() {
    if (pending) return pending
    if (state.status === 'disabled' || installRequested) return Promise.resolve(getState())
    return run('checking', { latestVersion: null }, async () => {
      let result
      try {
        result = await getClient().checkForUpdates()
      } catch (error) {
        if (error?.code !== 'ERR_XML_MISSED_ELEMENT' || error.message !== 'No published versions on GitHub') throw error
        result = { isUpdateAvailable: false }
      }
      if (!result?.isUpdateAvailable) {
        downloadedVersion = null
        set(result ? 'current' : 'disabled')
        return
      }
      const latestVersion = result.updateInfo?.version
      if (!latestVersion) throw new Error('更新信息缺少版本号')
      if (downloadedVersion !== latestVersion) downloadedVersion = null
      set('available', { latestVersion })
    })
  }
  function downloadAndInstall() {
    if (pending) return pending
    const { latestVersion } = state
    if (!latestVersion || installRequested) return Promise.resolve(getState())
    const ready = downloadedVersion === latestVersion
    return run(ready ? 'downloaded' : 'downloading', { progress: ready ? 100 : 0 }, async () => {
      const activeClient = getClient()
      if (!ready) {
        await activeClient.downloadUpdate()
        downloadedVersion = latestVersion
        set('downloaded', { progress: 100 })
      }
      installRequested = true
      activeClient.quitAndInstall(true, true)
    })
  }
  return { getState, check, downloadAndInstall }
}

module.exports = { createAppUpdates }
