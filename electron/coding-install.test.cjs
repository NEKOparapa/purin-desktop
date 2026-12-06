const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { installCodingCli } = require('./coding-install.cjs')

test('installers fetch the official platform script, verify the visible CLI and clean up', async () => {
  const urls = {
    coding_claude: 'https://downloads.claude.ai/claude-code-releases/bootstrap',
    coding_codex: 'https://releases.openai.com/codex/install',
    coding_antigravity: 'https://antigravity.google/cli/install',
  }
  for (const [id, base] of Object.entries(urls)) {
    for (const platform of ['win32', 'darwin']) {
      const windows = platform === 'win32'
      const target = path.join(os.tmpdir(), 'bin', 'sample')
      const script = windows ? 'exit 0' : '#!/bin/bash\nexit 0'
      let installed = false, versionChecked = false, tempScript
      await installCodingCli(id, {
        platform, nativePath: () => target,
        resolveLaunch: () => installed ? { file: target, prefix: [] } : null,
        fetch: async (url, options) => {
          assert.equal(url, base + (windows ? '.ps1' : '.sh'))
          assert.equal(options.redirect, 'error')
          assert.equal(options.credentials, 'omit')
          return new Response(script)
        },
        run: async (file, args, { env, cwd }) => {
          if (installed) {
            assert.equal(file, target)
            assert.deepEqual(args, ['--version'])
            versionChecked = true
            return 'assistant 1.2.3'
          }
          tempScript = args.at(-1)
          assert.equal(path.dirname(tempScript), cwd)
          assert.equal(await fs.readFile(tempScript, 'utf8'), script)
          if (windows) assert.match(file, /powershell\.exe$/)
          else assert.equal(file, id === 'coding_codex' ? '/bin/sh' : '/bin/bash')
          if (id === 'coding_codex') assert.equal(env.CODEX_NON_INTERACTIVE, '1')
          installed = true
        },
      })
      assert.equal(versionChecked, true)
      await assert.rejects(fs.access(tempScript), { code: 'ENOENT' })
    }
  }
})

test('installed Antigravity uses its update subcommand and checks the result', async () => {
  const called = []
  const file = path.join(os.tmpdir(), 'custom-agy')
  await installCodingCli('coding_antigravity', {
    platform: 'darwin', nativePath: () => '/some/other/path/agy',
    resolveLaunch: () => ({ file, prefix: [] }),
    fetch: () => assert.fail('no bootstrap necessary'),
    run: async (command, args) => {
      assert.equal(command, file)
      called.push(args)
      return '1.2.1'
    },
  })
  assert.deepEqual(called, [['update'], ['--version']])
})

test('rejects untrusted redirects, HTML in place of a script, and stale PATH entries', async () => {
  const id = 'coding_codex'
  const options = {
    platform: 'win32', nativePath: () => '/new/codex', resolveLaunch: () => ({ file: '/old/codex', prefix: [] }),
    run: () => assert.fail('unexpected execution'),
  }
  await assert.rejects(installCodingCli('__proto__', options), /无效/)
  let count = 0
  await assert.rejects(installCodingCli(id, { ...options, fetch: async () => {
    count++
    return Response.redirect('https://example.com/install.ps1')
  } }), /302/)
  assert.equal(count, 1)
  await assert.rejects(installCodingCli(id, { ...options, fetch: async () => new Response('<!doctype html>') }), /有效脚本/)
  await assert.rejects(installCodingCli(id, { ...options, fetch: async () => new Response('exit 0'), run: async () => {} }), /未检测/)
})

test('duplicate requests share one failure and the next attempt can retry', async () => {
  let count = 0
  const options = {
    platform: 'darwin', nativePath: () => '/new/claude', resolveLaunch: () => null,
    fetch: async () => { count++; return new Response(null, { status: 503 }) },
  }
  const first = installCodingCli('coding_claude', options)
  assert.equal(first, installCodingCli('coding_claude', options))
  await assert.rejects(first, /503/)
  await assert.rejects(installCodingCli('coding_claude', options), /503/)
  assert.equal(count, 2)
})

test('executes the downloaded file from an isolated working directory with the system interpreter', async () => {
  const windows = process.platform === 'win32'
  const script = windows
    ? 'if ((Get-Location).Path -ne $PSScriptRoot) { exit 2 }'
    : '#!/bin/sh\ntest "$(pwd -P)" = "$(cd "$(dirname "$0")" && pwd -P)"'
  await installCodingCli('coding_claude', {
    platform: windows ? 'win32' : 'darwin', nativePath: () => process.execPath,
    resolveLaunch: () => ({ file: process.execPath, prefix: [] }), fetch: async () => new Response(script),
  })
})

