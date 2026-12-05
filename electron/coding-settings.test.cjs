const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { DesktopAgent } = require('./agent.cjs')

const id = 'coding_claude'
const connection = { url: 'https://desktop.unit.test', deviceId: 'desk', token: 'test-token' }
const settle = () => new Promise(resolve => setImmediate(resolve))

test('coding assistants run immediately after enablement and grants belong to one connection', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'purin-coding-settings-'))
  const bin = path.join(root, 'bin')
  fs.mkdirSync(bin)
  const echo = "process.stdout.write(JSON.stringify([process.cwd(), require('node:fs').readFileSync(0, 'utf8')]))"
  if (process.platform === 'win32') {
    const pkg = path.join(bin, 'node_modules', '@anthropic-ai', 'claude-code')
    fs.mkdirSync(pkg, { recursive: true })
    fs.writeFileSync(path.join(bin, 'claude.cmd'), '@exit /b 1')
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ bin: { claude: 'cli.cjs' } }))
    fs.writeFileSync(path.join(pkg, 'cli.cjs'), echo)
  } else {
    fs.writeFileSync(path.join(bin, 'claude'), '#!/usr/bin/env node\n' + echo, { mode: 0o755 })
  }
  const originalPath = process.env.PATH
  process.env.PATH = [bin, path.dirname(process.execPath), originalPath].filter(Boolean).join(path.delimiter)
  const requests = []
  let queued = null
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const route = new URL(url).pathname
    const body = JSON.parse(options.body || '{}')
    requests.push({ path: route, body })
    if (queued && route.endsWith('/claim') && body.tools.includes(id)) {
      const call = queued
      queued = null
      return Response.json({ call })
    }
    return Response.json({ call: null })
  })
  // Suppress unrelated chat and activity polling during this settings test.
  t.mock.method(DesktopAgent.prototype, 'sync', () => {})
  t.mock.method(DesktopAgent.prototype, 'capture', () => {})
  const secure = { encryptString: value => Buffer.from(value), decryptString: bytes => bytes.toString() }
  let agent, latest
  const open = () => new DesktopAgent(root, secure, () => {}, state => { latest = state })
  t.after(() => {
    agent?.close()
    if (originalPath === undefined) delete process.env.PATH
    else process.env.PATH = originalPath
    fs.rmSync(root, { recursive: true, force: true })
  })
  const saved = () => JSON.parse(fs.readFileSync(agent.configFile, 'utf8'))
  const toggle = (enabled, connectionRevision = agent.state().connectionRevision) =>
    agent.setCodingConnector({ id, enabled, connectionRevision })
  const advertised = () => agent.profile.remote.activeTools()
  const catalog = () => requests.findLast(row => row.path.endsWith('/device-sync') && row.body.id === id)?.body

  agent = open()
  assert.ok(agent.state().codingConnectors.every(row => !row.enabled))
  assert.ok(agent.state().codingConnectors.find(row => row.id === id).available)
  await agent.configure(connection)
  toggle(true)
  await settle()
  assert.ok(latest.codingConnectors.find(row => row.id === id).enabled)
  assert.deepEqual(saved().codingConnectorIds, [id])
  assert.deepEqual(advertised(), [id])
  assert.deepEqual(catalog().config, { tools: [id] })
  assert.ok(catalog().enabled)
  assert.deepEqual(requests.findLast(row => row.path.endsWith('/claim')).body.tools, [id])
  const taskDir = agent.profile.codingTaskDir
  assert.equal(path.dirname(taskDir), path.join(root, 'coding-tasks'))
  assert.equal(fs.existsSync(taskDir), false)
  queued = { tool: id, id: 'task', claim_token: 'claim', arguments: { prompt: '解释入口' }, timeout_seconds: 15 }
  await agent.profile.remote.poll()
  const result = requests.find(row => row.path.endsWith('/task/result')).body
  assert.equal(result.status, 'succeeded', result.stderr)
  const [childDir, prompt] = JSON.parse(result.stdout)
  // Windows children may report the 8.3 spelling of the runner's temp directory.
  assert.equal(fs.realpathSync.native(childDir), fs.realpathSync.native(taskDir))
  assert.equal(prompt, '解释入口')

  agent.close()
  const previous = saved()
  previous.codingWorkspace = path.join(root, 'old-project')
  fs.writeFileSync(agent.configFile, JSON.stringify(previous))
  agent = open()
  assert.equal(Object.hasOwn(saved(), 'codingWorkspace'), false)
  assert.equal(Object.hasOwn(agent.state(), 'codingWorkspace'), false)
  assert.equal(agent.profile.codingTaskDir, taskDir)
  assert.deepEqual(advertised(), [id])
  toggle(false)
  await settle()
  assert.deepEqual(saved().codingConnectorIds, [])
  assert.equal(catalog().enabled, false)

  for (const identity of [
    { ...connection, token: 'rotated-token' },
    { ...connection, deviceId: 'other-desk', token: 'rotated-token' },
  ]) {
    toggle(true)
    const priorRevision = agent.state().connectionRevision
    const priorDir = agent.profile.codingTaskDir
    await agent.configure(identity)
    assert.notEqual(agent.profile.codingTaskDir, priorDir)
    assert.deepEqual(advertised(), [])
    assert.deepEqual(saved().codingConnectorIds, [])
    assert.throws(() => toggle(true, priorRevision), /连接已更改/)
  }

  // Upgrade a connected profile written before coding settings existed.
  const legacy = saved()
  delete legacy.codingConnectorIds
  agent.close()
  fs.writeFileSync(agent.configFile, JSON.stringify(legacy))
  agent = open()
  assert.ok(agent.state().codingConnectors.every(row => !row.enabled))
  assert.deepEqual(advertised(), [])
  await settle()
  assert.equal(catalog().enabled, false)
})
