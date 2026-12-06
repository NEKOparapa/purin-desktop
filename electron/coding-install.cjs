const { spawn } = require('node:child_process')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { stripVTControlCharacters } = require('node:util')
const { nativeCodingPath, resolveCodingLaunch } = require('./coding-connectors.cjs')
const { killTree } = require('./terminal-tools.cjs')

// These are the release-host targets of the vendors' documented installation
// links. Electron net.fetch rejects manual redirects at the marketing domains.
// The bootstraps select the native architecture and verify the release artifacts.
const installers = {
  coding_claude: { base: 'https://downloads.claude.ai/claude-code-releases/bootstrap', shell: '/bin/bash' },
  coding_codex: { base: 'https://releases.openai.com/codex/install', shell: '/bin/sh' },
  coding_antigravity: { base: 'https://antigravity.google/cli/install', shell: '/bin/bash' },
}
const pending = new Map()
let queue = Promise.resolve()

async function downloadScript(url, fetch, signal) {
  const response = await fetch(url, { redirect: 'error', signal, credentials: 'omit' })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(`下载安装程序失败（HTTP ${response.status}）`)
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > 1024 * 1024) throw new Error('官方安装脚本超过大小限制')
    chunks.push(chunk)
  }
  const script = Buffer.concat(chunks)
  if (!script.length || script.includes(0) || /^\s*</u.test(script.toString('utf8', 0, 1024)))
    throw new Error('官方安装地址未返回有效脚本')
  return script
}

function runProcess(file, args, { cwd, env, signal }) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd, env, shell: false, windowsHide: true, detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = '', stderr = ''
    // Keep the last diagnostic line even when the installer logs a long download.
    child.stdout.on('data', data => { stdout = (stdout + data.toString()).slice(-2048) })
    child.stderr.on('data', data => { stderr = (stderr + data.toString()).slice(-2048) })
    const stop = () => killTree(child)
    signal.addEventListener('abort', stop, { once: true })
    child.once('error', reject)
    child.once('close', code => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return reject(signal.reason)
      if (code === 0) return resolve(stdout.trim())
      const lastLine = stripVTControlCharacters(stderr.trim() || stdout.trim()).split(/[\r\n]+/).pop()?.slice(0, 400)
      reject(new Error(`安装命令失败（${code ?? '中断'}）${lastLine ? ' ' + lastLine : ''}`))
    })
  })
}

async function install(id, {
  platform = process.platform, tempDir = os.tmpdir(), fetch = (...args) => require('electron').net.fetch(...args),
  resolveLaunch = resolveCodingLaunch, nativePath = nativeCodingPath, run = runProcess, signal: callerSignal,
} = {}) {
  if (!['darwin', 'win32'].includes(platform)) throw new Error('当前系统不支持自动安装 AI 助手')
  const timeout = AbortSignal.timeout(10 * 60 * 1000)
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout
  signal.throwIfAborted()
  const expected = nativePath(id)
  if (!expected) throw new Error('无法确定 AI 助手的安装目录')
  const previous = resolveLaunch(id)
  const updateAgy = previous && id === 'coding_antigravity'
  const work = await fs.mkdtemp(path.join(tempDir, 'purin-ai-install-'))
  const env = { ...process.env }
  const config = { cwd: work, env, signal }
  try {
    if (updateAgy) {
      // Google's bootstrap intentionally exits early if agy already exists.
      await run(previous.file, [...previous.prefix, 'update'], config)
    } else {
      const installer = installers[id]
      const windows = platform === 'win32'
      const extension = windows ? 'ps1' : 'sh'
      const script = path.join(work, 'install.' + extension)
      const bytes = await downloadScript(installer.base + '.' + extension, fetch, signal)
      await fs.writeFile(script, bytes, { mode: 0o600, flag: 'wx' })
      if (id === 'coding_codex') {
        // Avoid launching Codex, uninstalling another package manager's copy,
        // or inheriting internal app-server update modes from a parent shell.
        for (const key of Object.keys(env)) {
          if (/^CODEX_(INSTALL_(DAEMON_ONLY|DEFER_SELECTION|IF_CURRENT|IF_LATEST)|UPDATE_FROM_RELEASE)$/i.test(key)) delete env[key]
        }
        env.CODEX_NON_INTERACTIVE = '1'
        env.CODEX_RELEASE = 'latest'
        env.CODEX_INSTALL_DIR = path.dirname(expected)
      }
      if (windows) {
        const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        await run(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', script], config)
      } else {
        await run(installer.shell, [script], config)
      }
    }
    const launch = resolveLaunch(id)
    if (!launch || (!updateAgy && launch.file !== expected))
      throw new Error('安装后未检测到官方命令行工具')
    const version = await run(launch.file, [...launch.prefix, '--version'], config)
    if (!/\b\d+\.\d+(?:\.\d+)?\b/.test(version)) throw new Error('安装后无法确认命令行工具版本')
  } finally {
    await fs.rm(work, { recursive: true, force: true })
  }
}

function installCodingCli(id, options) {
  if (typeof id !== 'string' || !Object.hasOwn(installers, id)) return Promise.reject(new Error('无效的AI助手'))
  if (pending.has(id)) return pending.get(id)
  // Vendor installers can both write the same user PATH or shell profile.
  const job = queue.then(() => install(id, options)).finally(() => pending.delete(id))
  pending.set(id, job)
  queue = job.catch(() => {})
  return job
}

module.exports = { installCodingCli }

