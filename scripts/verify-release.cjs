const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const { readFile, stat } = require('node:fs/promises')
const path = require('node:path')
const yaml = require('js-yaml')
const { version } = require('../package.json')

async function verify(platform, output) {
  assert.ok(['win', 'mac'].includes(platform), 'Expected win or mac')
  const mac = platform === 'mac'
  const manifestName = mac ? 'latest-mac.yml' : 'latest.yml'
  const load = async file => yaml.load(await readFile(path.join(output, file), 'utf8'))
  const manifest = await load(manifestName)
  assert.equal(manifest.version, version, manifestName)
  const prefix = 'Purin-' + version + (mac ? '-mac-universal' : '-windows')
  const names = (mac ? ['zip', 'dmg'] : ['exe']).map(ext => prefix + '.' + ext)
  assert.deepEqual(manifest.files.map(file => file.url).sort(), [...names].sort(), manifestName)
  for (const file of manifest.files) {
    const target = path.join(output, file.url)
    assert.equal((await stat(target)).size, file.size, file.url)
    const hash = createHash('sha512')
    for await (const chunk of createReadStream(target)) hash.update(chunk)
    assert.equal(hash.digest('base64'), file.sha512, file.url)
    assert.ok((await stat(target + '.blockmap')).size > 0, file.url + '.blockmap')
  }
  const resources = mac
    ? ['mac-universal/Purin.app/Contents/Resources']
    : ['win-unpacked/resources', 'win-arm64-unpacked/resources']
  for (const directory of resources) {
    const feed = await load(directory + '/app-update.yml')
    assert.equal(feed.provider, 'github')
    assert.equal(feed.owner, 'NEKOparapa')
    assert.equal(feed.repo, 'purin-desktop')
  }
  console.log('Verified ' + [manifestName, ...names].join(', '))
}

verify(process.argv[2], process.argv[3] || 'release').catch(error => {
  console.error(error)
  process.exitCode = 1
})
