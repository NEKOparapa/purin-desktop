const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { stripVTControlCharacters } = require('node:util')
const { codingProviderInvocation, lastJsonLineBuffer, readResponse } = require('./coding-providers.cjs')
const { killTree, outputBuffer } = require('./terminal-tools.cjs')

const catalog = [
  { id: 'coding_claude', provider: 'claude', name: 'Claude Code', description: '使用本机 Claude Code 处理任务。' },
  { id: 'coding_codex', provider: 'codex', name: 'ChatGPT (Codex)', description: '使用本机 Codex CLI 处理任务。' },
  { id: 'coding_antigravity', provider: 'antigravity', name: 'Google Antigravity', description: '使用本机 Antigravity CLI 处理任务。' },
]
const MAX_PROVIDER_OUTPUT = 4 * 1024 * 1024

function searchDirs() {
  const dirs = (process.env.PATH || '').split(path.delimiter).map(dir => dir.replace(/^"(.*)"$/, '$1'))
  dirs.push(path.join(os.homedir(), '.local', 'bin'))
  if (process.platform === 'win32') {
    if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'npm'))
    if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'agy', 'bin'))
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin')
  }
  // Relative PATH entries would let files in the working directory supply the executable.
  return [...new Set(dirs.filter(dir => path.isAbsolute(dir)))]
}

function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK)
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

// npm's Windows command shims need cmd.exe. Launch the installed package's
// native or Node entry directly so paths and arguments never enter a shell.
function npmLaunch(dir, command, dirs) {
  const packageName = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex' }[command]
  if (!packageName || !fs.existsSync(path.join(dir, command + '.cmd'))) return null
  const modules = path.basename(dir) === '.bin' ? path.dirname(dir) : path.join(dir, 'node_modules')
  const root = path.join(modules, packageName)
  try {
    const { bin } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    const entry = path.resolve(root, typeof bin === 'string' ? bin : bin[command])
    const rel = path.relative(root, entry)
    if (path.isAbsolute(rel) || rel.split(path.sep)[0] === '..' || !fs.statSync(entry).isFile()) return null
    if (path.extname(entry).toLowerCase() === '.exe') return { file: entry, prefix: [] }
    if (/\.[cm]?js$/i.test(entry)) {
      const node = dirs.map(candidate => path.join(candidate, 'node.exe')).find(executable)
      if (node) return { file: node, prefix: [entry] }
    }
  } catch {
    // A partial npm installation can coexist with a working native installation.
  }
  return null
}

function commandFor(id) {
  const agent = catalog.find(row => row.id === id)
  return agent ? codingProviderInvocation(agent.provider, '').command : null
}

// These are the launcher locations written by each vendor's standalone installer.
// Desktop apps may be running with the PATH they inherited before the install.
function nativeCodingPath(id) {
  const command = commandFor(id)
  if (!command) return null
  const windows = process.platform === 'win32'
  let dir = path.join(os.homedir(), '.local', 'bin')
  if (command === 'codex' && process.env.CODEX_INSTALL_DIR?.trim()) {
    dir = process.env.CODEX_INSTALL_DIR
  } else if (windows && (command === 'codex' || command === 'agy')) {
    if (!process.env.LOCALAPPDATA) return null
    dir = command === 'codex'
      ? path.join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin')
      : path.join(process.env.LOCALAPPDATA, 'agy', 'bin')
  }
  if (!path.isAbsolute(dir) || (windows && path.parse(dir).root.length < 3)) return null
  return path.join(dir, windows ? command + '.exe' : command)
}

function resolveCodingLaunch(id, dirs = searchDirs()) {
  const command = commandFor(id)
  if (!command) return null
  const native = nativeCodingPath(id)
  if (native && executable(native)) return { file: native, prefix: [] }
  for (const dir of dirs) {
    const file = path.join(dir, process.platform === 'win32' ? command + '.exe' : command)
    if (executable(file)) return { file, prefix: [] }
    if (process.platform === 'win32') {
      const launch = npmLaunch(dir, command, dirs)
      if (launch) return launch
    }
  }
  return null
}

function codingConnectors(enabledIds = []) {
  const dirs = searchDirs()
  return catalog.map(({ id, name, description }) => ({
    id, name, description, enabled: Array.isArray(enabledIds) && enabledIds.includes(id),
    available: !!resolveCodingLaunch(id, dirs),
  }))
}

function bounded(text) {
  const output = outputBuffer()
  output.write(Buffer.from(text))
  const value = output.text()
  return { value, truncated: output.truncated }
}

function failure(message, status = 'failed', code = null, truncated = false) {
  const error = bounded(message)
  return { status, stdout: '', stderr: error.value, exit_code: code, truncated: truncated || error.truncated }
}

async function runCodingTool(defaultTaskDir, call, signal) {
  const agent = catalog.find(({ id }) => id === call?.tool)
  const args = call?.arguments
  if (!agent || !args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== 1 ||
      typeof args.prompt !== 'string' || !args.prompt.trim() || args.prompt.includes('\0') ||
      Buffer.byteLength(args.prompt) > 8192 || !Number.isInteger(call.timeout_seconds) ||
      call.timeout_seconds < 1 || call.timeout_seconds > 600) return failure('无效的AI助手参数')
  if (signal.aborted) return failure('AI助手已停用')
  if (typeof defaultTaskDir !== 'string' || !path.isAbsolute(defaultTaskDir) || defaultTaskDir.includes('\0') ||
      (process.platform === 'win32' && path.parse(defaultTaskDir).root.length < 3)) return failure('AI助手任务目录无效')

  try {
    const invocation = codingProviderInvocation(agent.provider, args.prompt)
    const dirs = searchDirs()
    const launch = resolveCodingLaunch(agent.id, dirs)
    if (!launch) return failure(`未找到 ${agent.name}，请在本机安装 ${invocation.command} 并完成登录`)
    try {
      fs.mkdirSync(defaultTaskDir, { recursive: true, mode: 0o700 })
    } catch {
      return failure('无法创建或访问AI助手任务目录')
    }
    const env = { ...process.env }
    const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH') || 'PATH'
    env[pathKey] = [...new Set([...dirs, path.dirname(launch.file)])].join(path.delimiter)
    return await new Promise(resolve => {
      const child = spawn(launch.file, [...launch.prefix, ...invocation.args], {
        cwd: defaultTaskDir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
      })
      const lastRecord = agent.provider === 'antigravity' ? lastJsonLineBuffer(MAX_PROVIDER_OUTPUT) : null
      const chunks = []
      let length = 0, stopped, fallback, finished = false
      let stderrTail = Buffer.alloc(0), stderrTruncated = false
      const abort = () => stop(failure('AI助手已停用'))
      const timer = setTimeout(() => stop(failure('AI助手执行超时', 'timed_out')), call.timeout_seconds * 1000)
      function stop(result) {
        if (finished || stopped) return
        stopped = result
        killTree(child)
        fallback = setTimeout(() => finish(null), 3500)
      }
      function finish(code, spawnError) {
        if (finished) return
        finished = true
        clearTimeout(timer)
        clearTimeout(fallback)
        signal.removeEventListener('abort', abort)
        child.stdin.destroy()
        child.stdout.destroy()
        child.stderr.destroy()
        if (stopped) return resolve(stopped)
        if (spawnError) return resolve(failure(spawnError.message))
        try {
          if (code !== 0) {
            const diagnostics = stripVTControlCharacters(stderrTail.toString('utf8')).trim()
            const lastLine = diagnostics.split(/[\r\n]+/).at(-1)
            if (lastLine) return resolve(failure(lastLine, 'failed', code, stderrTruncated))
          }
          if (lastRecord?.truncated) return resolve(failure('AI助手输出超出限制', 'failed', code, true))
          const raw = lastRecord ? lastRecord.text() : Buffer.concat(chunks, length).toString('utf8')
          const reply = readResponse(agent.provider, raw)
          if (code !== 0) return resolve(failure(reply, 'failed', code))
          const { value, truncated } = bounded(reply)
          resolve({ status: 'succeeded', stdout: value, stderr: '', exit_code: code, truncated })
        } catch (error) {
          resolve(failure(error.message, 'failed', code))
        }
      }
      signal.addEventListener('abort', abort, { once: true })
      child.stdout.on('data', chunk => {
        if (stopped) return
        if (lastRecord) return lastRecord.write(chunk)
        if (length + chunk.length > MAX_PROVIDER_OUTPUT) return stop(failure('AI助手输出超出限制', 'failed', null, true))
        chunks.push(chunk)
        length += chunk.length
      })
      // Some CLIs print prompt echoes and tool traces first and the actual error last.
      child.stderr.on('data', chunk => {
        if (stderrTail.length + chunk.length > 8192) stderrTruncated = true
        stderrTail = Buffer.concat([stderrTail, chunk]).subarray(-8192)
      })
      child.once('error', error => finish(null, error))
      child.once('close', code => finish(code))
      // A CLI can reject its login or flags and exit before reading the prompt.
      child.stdin.on('error', () => {})
      child.stdin.end(invocation.stdin)
    })
  } catch (error) {
    return failure(error.message)
  }
}

module.exports = { codingConnectors, nativeCodingPath, resolveCodingLaunch, runCodingTool }
