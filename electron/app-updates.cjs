const fs = require('node:fs')
const path = require('node:path')

const githubRepo = 'NEKOparapa/purin-desktop'

function canUpdate(app, platform, resourcesPath) {
  if (!app.isPackaged || !['win32', 'darwin'].includes(platform)) return false
  const exe = app.getPath('exe')
  if (platform === 'win32') {
    // Our NSIS installer puts the uninstaller alongside Purin; unpacked previews omit it.
    const uninstall = 'Uninstall ' + path.basename(exe, '.exe') + '.exe'
    return Boolean(resourcesPath && fs.existsSync(path.join(resourcesPath, 'app-update.yml')) &&
      fs.existsSync(path.join(path.dirname(exe), uninstall)))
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

function macDownloadUrl(version, assetName) {
  return `https://github.com/${githubRepo}/releases/download/v${version}/${assetName}`
}

async function latestMacVersion(currentVersion, assetName, fetchRelease) {
  const response = await fetchRelease(`https://api.github.com/repos/${githubRepo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`)
  const release = await response.json()
  const stableTag = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/
  const latest = stableTag.exec(release?.tag_name)?.[1]
  if (!latest || release.draft !== false || release.prerelease !== false)
    throw new Error('无法读取正式版信息。')
  if (latest.localeCompare(currentVersion, 'en', { numeric: true }) <= 0) return null
  const url = macDownloadUrl(latest, assetName)
  if (!release.assets?.some(asset =>
    asset.name === assetName && asset.state === 'uploaded' && asset.browser_download_url === url,
  )) throw new Error('此版本缺少适用于这台 Mac 的安装包。')
  return latest
}

function createAppUpdates({
  app, onChange = () => {}, updater, platform = process.platform,
  resourcesPath = process.resourcesPath, enabled = canUpdate(app, platform, resourcesPath),
  arch = process.arch, fetchRelease = (...args) => require('electron').net.fetch(...args),
  openExternal = url => require('electron').shell.openExternal(url),
}) {
  const manual = platform === 'darwin'
  const macAssetName = manual && (arch === 'arm64' || app.runningUnderARM64Translation)
    ? 'Purin-macOS-arm64.dmg' : 'Purin-macOS-x86_64.dmg'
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
    client.disableDifferentialDownload = true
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
      if (manual) {
        const latestVersion = await latestMacVersion(state.currentVersion, macAssetName, fetchRelease)
        set(latestVersion ? 'available' : 'current', { latestVersion })
        return
      }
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
    if (manual) {
      return run('available', {}, () => openExternal(macDownloadUrl(latestVersion, macAssetName)))
    }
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
