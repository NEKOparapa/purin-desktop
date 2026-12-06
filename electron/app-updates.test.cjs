const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { createAppUpdates } = require('./app-updates.cjs')

const app = { getVersion: () => '0.0.1' }
const available = { isUpdateAvailable: true, updateInfo: { version: '1.2.0' } }

function fixture(methods = {}) {
  const updater = Object.assign(new EventEmitter(), {
    checkForUpdates: async () => available,
    downloadUpdate: async () => {},
    quitAndInstall() {},
  }, methods)
  const changes = []
  const controller = createAppUpdates({
    app, updater, platform: 'win32', enabled: true, onChange: state => changes.push(state),
  })
  return { updater, changes, ...controller }
}

test('development, unsupported platforms and unpacked Windows previews cannot update', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'purin-update-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const exe = path.join(dir, 'Purin.exe')
  const options = { app: { ...app, isPackaged: true, getPath: () => exe }, resourcesPath: dir, platform: 'win32' }
  const create = overrides => createAppUpdates({ ...options, ...overrides })
  fs.writeFileSync(path.join(dir, 'app-update.yml'), '')
  for (const controller of [
    create(), create({ app: { ...app, isPackaged: false } }), create({ platform: 'linux' }),
  ]) {
    assert.equal((await controller.check()).status, 'disabled')
    assert.equal((await controller.downloadAndInstall()).status, 'disabled')
  }
  fs.writeFileSync(path.join(dir, 'Uninstall Purin.exe'), '')
  assert.equal(create().getState().status, 'idle')
  fs.unlinkSync(path.join(dir, 'app-update.yml'))
  assert.equal(create().getState().status, 'disabled')
})

test('installed Macs check stable releases and open the matching DMG only when requested', async () => {
  const repo = 'NEKOparapa/purin-desktop'
  const base = `https://github.com/${repo}/releases/download/v0.0.10/`
  const names = ['Purin-macOS-x86_64.dmg', 'Purin-macOS-arm64.dmg']
  const release = {
    tag_name: 'v0.0.10', draft: false, prerelease: false,
    assets: names.map(name => ({ name, state: 'uploaded', browser_download_url: base + name })),
  }
  for (const [arch, translated, name] of [
    ['x64', false, names[0]], ['x64', true, names[1]], ['arm64', false, names[1]],
  ]) {
    let opened
    const updates = createAppUpdates({
      platform: 'darwin', arch,
      app: {
        isPackaged: true, getPath: () => '/Applications/Purin.app/Contents/MacOS/Purin',
        getVersion: () => '0.0.9', runningUnderARM64Translation: translated,
      },
      fetchRelease: async url => {
        assert.equal(url, `https://api.github.com/repos/${repo}/releases/latest`)
        return Response.json(release)
      },
      openExternal: async url => { opened = url },
    })
    assert.equal((await updates.check()).latestVersion, '0.0.10')
    assert.equal(opened, undefined)
    assert.equal((await updates.downloadAndInstall()).status, 'available')
    assert.equal(opened, base + name)
  }
})

test('Mac checks handle older releases and reject mismatched assets without opening a URL', async () => {
  let release = { tag_name: 'v0.0.1', draft: false, prerelease: false, assets: [] }
  const updates = createAppUpdates({
    app, platform: 'darwin', arch: 'arm64', enabled: true,
    fetchRelease: async () => Response.json(release),
    openExternal: async () => assert.fail('no valid update was found'),
  })
  assert.equal((await updates.check()).status, 'current')
  release = { ...release, tag_name: 'v1.0.0', assets: [
    { name: 'Purin-macOS-arm64.dmg', state: 'uploaded', browser_download_url: 'https://example.com/other.dmg' },
  ] }
  for (const tag_name of ['v1.0.0', 'v2.0.0-beta.1']) {
    release.tag_name = tag_name
    const state = await updates.check()
    assert.equal(state.status, 'error')
    assert.equal(state.latestVersion, null)
    assert.equal((await updates.downloadAndInstall()).status, 'error')
  }
})

test('concurrent checks share one request and never download a discovered update automatically', async () => {
  const gate = Promise.withResolvers()
  let checks = 0
  const updates = fixture({
    checkForUpdates() { checks++; return gate.promise },
    downloadUpdate() { assert.fail('checking must not download') },
  })
  const first = updates.check()
  assert.equal(updates.getState().status, 'checking')
  assert.equal(updates.check(), first)
  assert.equal(updates.downloadAndInstall(), first)
  gate.resolve(available)
  assert.deepEqual(await first, {
    status: 'available', currentVersion: '0.0.1', latestVersion: '1.2.0', progress: null, error: null,
  })
  assert.equal(checks, 1)
  assert.equal(updates.updater.autoDownload, false)
  assert.equal(updates.updater.autoInstallOnAppQuit, false)
  assert.equal(updates.updater.disableDifferentialDownload, true)
  const snapshot = updates.getState()
  snapshot.currentVersion = 'changed'
  assert.equal(updates.getState().currentVersion, '0.0.1')
})

test('only a confirmed empty release feed is current, with genuine failures still retryable', async () => {
  const updates = fixture()
  updates.updater.checkForUpdates = async () => {
    throw Object.assign(new Error('No published versions on GitHub'), { code: 'ERR_XML_MISSED_ELEMENT' })
  }
  assert.equal((await updates.check()).status, 'current')
  for (const [code, message] of [
    ['ERR_XML_MISSED_ELEMENT', 'Missing channel'], ['ERR_UPDATER_NO_PUBLISHED_VERSIONS', 'GitHub returned 403'],
    ['ETIMEDOUT', 'Request timed out'],
  ]) {
    updates.updater.checkForUpdates = async () => { throw Object.assign(new Error(message), { code }) }
    const state = await updates.check()
    assert.equal(state.status, 'error')
    assert.equal(state.error, message)
    assert.equal(state.latestVersion, null)
  }
  updates.updater.checkForUpdates = async () => available
  assert.equal((await updates.check()).status, 'available')
  updates.updater.checkForUpdates = async () => ({ isUpdateAvailable: false, updateInfo: { version: app.getVersion() } })
  assert.equal((await updates.check()).latestVersion, null)
  assert.equal((await updates.downloadAndInstall()).status, 'current')
})

test('explicit install reports progress, deduplicates calls and retries the correct stage', async () => {
  const gate = Promise.withResolvers()
  let downloads = 0, installs = 0
  const updates = fixture({
    downloadUpdate() {
      downloads++
      if (downloads === 1) throw new Error('Download interrupted')
      return gate.promise
    },
    quitAndInstall(silent, restart) {
      assert.ok(silent && restart)
      installs++
    },
  })
  await updates.check()
  let state = await updates.downloadAndInstall()
  assert.equal(state.status, 'error')
  assert.equal(state.error, 'Download interrupted')
  assert.equal(state.latestVersion, '1.2.0')
  const retry = updates.downloadAndInstall()
  assert.equal(updates.downloadAndInstall(), retry)
  assert.equal(updates.check(), retry)
  assert.equal(updates.getState().progress, 0)
  updates.updater.emit('download-progress', { percent: 28.9 })
  assert.equal(updates.getState().progress, 29)
  assert.equal(installs, 0)
  gate.resolve([])
  assert.equal((await retry).status, 'downloaded')
  assert.equal((await updates.downloadAndInstall()).progress, 100)
  assert.equal(installs, 1)
  updates.updater.emit('error', new Error('Installer did not start'))
  state = updates.getState()
  assert.equal(state.status, 'error')
  assert.equal(state.latestVersion, '1.2.0')
  assert.equal((await updates.check()).status, 'available')
  await updates.downloadAndInstall()
  assert.equal(installs, 2)
  assert.equal(downloads, 2)
  assert.ok(updates.changes.some(s => s.progress === 29))
})
