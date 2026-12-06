const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const { mkdtemp, readFile, rmdir, stat } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const yaml = require('js-yaml')
const { version } = require('../package.json')

async function verifyWindows(output) {
  const load = async file => yaml.load(await readFile(path.join(output, file), 'utf8'))
  const manifest = await load('latest.yml')
  assert.equal(manifest.version, version, 'latest.yml version')
  assert.equal(manifest.path, 'Purin-windows.exe', 'latest.yml path')
  assert.deepEqual(manifest.files.map(file => file.url), ['Purin-windows.exe'], 'latest.yml files')
  const [file] = manifest.files
  const target = path.join(output, file.url)
  const installer = await stat(target)
  assert.ok(installer.isFile() && installer.size > 0, file.url)
  assert.equal(installer.size, file.size, file.url)
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(target)) hash.update(chunk)
  assert.equal(hash.digest('base64'), file.sha512, file.url)
  assert.equal(manifest.sha512, file.sha512, 'latest.yml sha512')
  const blockmap = await stat(target + '.blockmap')
  assert.ok(blockmap.isFile() && blockmap.size > 0, file.url + '.blockmap')
  for (const directory of ['win-unpacked/resources', 'win-arm64-unpacked/resources']) {
    const feed = await load(directory + '/app-update.yml')
    assert.equal(feed.provider, 'github')
    assert.equal(feed.owner, 'NEKOparapa')
    assert.equal(feed.repo, 'purin-desktop')
  }
  console.log('Verified latest.yml, Purin-windows.exe and both Windows update feeds')
}

async function verifyMac(platform, output) {
  assert.equal(process.platform, 'darwin', 'Run the DMG verification on macOS')
  const arch = platform === 'mac-x64' ? 'x86_64' : 'arm64'
  const image = path.resolve(output, 'Purin-macOS-' + arch + '.dmg')
  const mount = await mkdtemp(path.join(os.tmpdir(), 'purin-release-'))
  let attached = false
  try {
    execFileSync('/usr/bin/hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, image])
    attached = true
    const contents = path.join(mount, 'Purin.app', 'Contents')
    const binary = path.join(contents, 'MacOS', 'Purin')
    const plist = path.join(contents, 'Info.plist')
    const actualArch = execFileSync('/usr/bin/lipo', ['-archs', binary], { encoding: 'utf8' }).trim()
    assert.equal(actualArch, arch, path.basename(image) + ' executable architecture')
    const bundleVersion = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim()
    assert.equal(bundleVersion, version, path.basename(image) + ' app version')
  } finally {
    if (attached) execFileSync('/usr/bin/hdiutil', ['detach', mount])
    // hdiutil can remove its mountpoint on detach.
    await rmdir(mount).catch(error => { if (error.code !== 'ENOENT') throw error })
  }
  console.log('Verified ' + path.basename(image) + ' (' + arch + ', ' + version + ')')
}

async function verify(platform, output) {
  if (platform === 'win') return verifyWindows(output)
  if (platform === 'mac-x64' || platform === 'mac-arm64') return verifyMac(platform, output)
  throw new Error('Expected win, mac-x64 or mac-arm64')
}

verify(process.argv[2], process.argv[3] || 'release').catch(error => {
  console.error(error)
  process.exitCode = 1
})
