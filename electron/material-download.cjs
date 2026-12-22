const { open, lstat, rename, rm } = require('node:fs/promises')
const { createHash } = require('node:crypto')
const { join, dirname } = require('node:path')
const { suggestedName } = require('./history.cjs')

function validFile(file) {
  return typeof file?.name === 'string' && file.name.length > 0 &&
    typeof file.id === 'string' && /^[a-f0-9]{32}$/.test(file.id) &&
    Number.isSafeInteger(file.size) && file.size >= 0 &&
    typeof file.sha256 === 'string' && /^[a-f0-9]{64}$/.test(file.sha256)
}

async function saveMaterial(file, destination, fetchPart, progress, signal) {
  const path = join(dirname(destination), '.purin-' + file.id + '.part')
  if (destination === path) throw new Error('请更换保存路径')
  const existing = await lstat(path).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing && (!existing.isFile() || existing.nlink !== 1)) throw new Error('无效的临时文件')
  const handle = await open(path, existing ? 'r+' : 'wx+', 0o600)
  let invalid = false
  try {
    const stat = await handle.stat()
    if (existing && (stat.ino !== existing.ino || stat.dev !== existing.dev || stat.nlink !== 1))
      throw new Error('临时文件已变化')
    const offset = stat.size > file.size ? 0 : stat.size
    // Recheck authorization even if a full partial file survived an interruption.
    const start = offset === file.size && offset ? offset - 1 : offset
    const response = await fetchPart(start, signal)
    let received = response.status === 200 ? 0 : start
    const total = response.headers.get('content-length')
    if (!response.body || response.headers.get('x-content-sha256') !== file.sha256 ||
        total === null || Number(total) !== file.size - received ||
        (response.status !== 200 && (response.status !== 206 ||
        response.headers.get('content-range') !== 'bytes ' + start + '-' + (file.size - 1) + '/' + file.size))) {
      await response.body?.cancel()
      throw new Error('附件响应无效')
    }
    await handle.truncate(received)
    progress(received)
    for await (const bytes of response.body) {
      signal.throwIfAborted()
      if (received + bytes.length > file.size) throw new Error('附件大小异常')
      let cursor = 0
      while (cursor < bytes.length) {
        const { bytesWritten } = await handle.write(bytes, cursor, bytes.length - cursor, received)
        if (!bytesWritten) throw new Error('写入失败')
        cursor += bytesWritten
        received += bytesWritten
      }
      progress(received)
    }
    if (received !== file.size) throw new Error('附件下载不完整')
    const hash = createHash('sha256')
    const buffer = Buffer.alloc(1024 * 1024)
    for (let pos = 0; pos < received;) {
      signal.throwIfAborted()
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, pos)
      if (!bytesRead) throw new Error('附件校验失败')
      hash.update(buffer.subarray(0, bytesRead))
      pos += bytesRead
    }
    invalid = hash.digest('hex') !== file.sha256
    if (invalid) throw new Error('附件校验失败')
  } finally {
    await handle.close()
    if (invalid) await rm(path, { force: true })
  }
  signal.throwIfAborted()
  await rename(path, destination)
}

const transfers = new WeakMap()

async function transfer(profile, { id, file, action, revision }, choose, fetchPart) {
  if (!profile.token || revision !== profile.revision || !validFile(file) ||
      typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))
    throw new Error('附件或连接无效')
  if (!transfers.has(profile)) transfers.set(profile, new Map())
  const all = transfers.get(profile)
  const previous = all.get(file.id)
  const status = () => {
    const info = all.get(file.id)
    return { state: info?.state ?? 'idle', received: info?.received ?? 0 }
  }
  if (action === 'pause') {
    previous?.controller?.abort()
    return status()
  }
  if (action === 'status' || previous?.controller) return status()
  if (action !== 'start') throw new Error('无效的下载操作')
  const controller = new AbortController()
  const signal = AbortSignal.any([profile.controller.signal, controller.signal])
  const entry = { controller, state: 'running', received: 0 }
  all.set(file.id, entry)
  try {
    const dest = await choose(suggestedName(file.name))
    if (dest) {
      signal.throwIfAborted()
      await saveMaterial(file, dest, fetchPart, n => { entry.received = n }, signal)
      entry.state = 'saved'
    } else entry.state = previous?.state ?? 'idle'
  } catch {
    entry.state = signal.aborted ? 'paused' : 'failed'
  } finally {
    entry.controller = null
  }
  return status()
}

module.exports = { transfer, validFile, saveMaterial }
