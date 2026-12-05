const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { setTimeout: delay } = require('node:timers/promises')
const { codingConnectors, runCodingTool } = require('./coding-connectors.cjs')

const call = (prompt, seconds = 5) => ({ tool: 'coding_claude', arguments: { prompt }, timeout_seconds: seconds })
const signal = new AbortController().signal

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'purin coding-'))
  const cwd = path.join(fs.realpathSync.native(dir), 'private', '任务 with spaces')
  const bin = path.join(dir, 'bin with spaces')
  fs.mkdirSync(bin)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const previous = process.env.PATH
  process.env.PATH = [bin, path.dirname(process.execPath), previous].join(path.delimiter)
  t.after(() => { process.env.PATH = previous })
  const script = `#!/usr/bin/env node
const fs = require('node:fs')
process.stdin.setEncoding('utf8')
let prompt = ''
process.stdin.on('data', chunk => { prompt += chunk })
process.stdin.on('end', () => {
  if (prompt === 'wait') {
    fs.writeFileSync('started', '')
    setInterval(() => {}, 1000)
  } else if (prompt === 'fail') {
    process.stderr.write('private tool transcript'.repeat(500) + '\\n')
    process.stderr.write('Please sign in')
    process.exitCode = 1
  } else if (prompt === 'long') {
    process.stdout.write('文'.repeat(6000))
  } else {
    process.stdout.write(JSON.stringify({ prompt, cwd: process.cwd(), args: process.argv.slice(2) }))
    process.stderr.write('internal progress')
  }
})
`
  if (process.platform === 'win32') {
    // Exercise the npm shim launch path using the same package layout on Windows.
    const pkg = path.join(bin, 'node_modules', '@anthropic-ai', 'claude-code')
    fs.mkdirSync(pkg, { recursive: true })
    fs.writeFileSync(path.join(bin, 'claude.cmd'), '@exit /b 42\r\n')
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ bin: { claude: 'cli.cjs' } }))
    fs.writeFileSync(path.join(pkg, 'cli.cjs'), script)
  } else {
    fs.writeFileSync(path.join(bin, 'claude'), script, { mode: 0o755 })
  }
  return cwd
}

test('registered assistants take only a prompt and a 1–600 second deadline', async () => {
  const rows = codingConnectors(['coding_antigravity'])
  assert.deepEqual(rows.map(row => row.id), ['coding_claude', 'coding_codex', 'coding_antigravity'])
  assert.deepEqual(rows.filter(row => row.enabled).map(row => row.id), ['coding_antigravity'])
  for (const input of [
    { ...call('x'), tool: 'constructor' }, call(' '), call('a\0b'), call('文'.repeat(2731)),
    call('x', 0), call('x', 601), call('x', 1.5), { ...call('a'), arguments: { prompt: 'a', cwd: '/' } },
  ]) {
    const result = await runCodingTool('', input, signal)
    assert.equal(result.status, 'failed')
    assert.match(result.stderr, /参数/)
  }
  const relativeDirectory = await runCodingTool('.', call('x'), signal)
  assert.match(relativeDirectory.stderr, /任务目录/)
  const disabled = await runCodingTool('', call('x', 600), AbortSignal.abort())
  assert.match(disabled.stderr, /停用/)
})

test('creates the private task directory and starts the detected CLI in it', async t => {
  const cwd = fixture(t)
  const callerDir = process.cwd()
  assert.equal(codingConnectors().find(row => row.id === 'coding_claude').available, true)
  const rejected = await runCodingTool(cwd, { ...call('x'), arguments: { prompt: 'x', workspace_id: 'stale' } }, signal)
  assert.match(rejected.stderr, /参数/)
  assert.equal(fs.existsSync(cwd), false)
  const prompt = '-p "换行"\n$(whoami) & | %PATH% ; trailing \\'
  const result = await runCodingTool(cwd, call(prompt), signal)
  assert.equal(result.status, 'succeeded', result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), { prompt, cwd, args: ['-p', '--output-format', 'text'] })
  assert.equal(process.cwd(), callerDir)
  assert.equal(fs.statSync(cwd).isDirectory(), true)
  assert.equal(fs.existsSync(path.join(cwd, '.git')), false)
  assert.equal(result.stderr, '')
  assert.equal(result.truncated, false)
  const failed = await runCodingTool(cwd, call('fail'), signal)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.exit_code, 1)
  assert.equal(failed.stderr, 'Please sign in')
  const long = await runCodingTool(cwd, call('long'), signal)
  assert.equal(long.truncated, true)
  assert.ok(Buffer.byteLength(long.stdout) <= 8192)
})

test('reports an unusable task directory without falling back to the caller directory', async t => {
  fixture(t)
  const callerDir = process.cwd()
  const result = await runCodingTool(__filename, call('x'), signal)
  assert.equal(result.status, 'failed')
  assert.match(result.stderr, /任务目录/)
  assert.equal(process.cwd(), callerDir)
})

test('disabling or timing out a running provider terminates the call', async t => {
  const cwd = fixture(t)
  const controller = new AbortController()
  const pending = runCodingTool(cwd, call('wait'), controller.signal)
  const deadline = Date.now() + 4000
  while (!fs.existsSync(path.join(cwd, 'started')) && Date.now() < deadline) await delay(20)
  controller.abort()
  const aborted = await pending
  assert.ok(fs.existsSync(path.join(cwd, 'started')))
  assert.equal(aborted.status, 'failed')
  assert.match(aborted.stderr, /停用/)
  const timedOut = await runCodingTool(cwd, call('wait', 1), signal)
  assert.equal(timedOut.status, 'timed_out')
})
