function codingProviderInvocation(provider, prompt) {
  switch (provider) {
    case 'claude':
      return { command: 'claude', args: ['-p', '--output-format', 'text'], stdin: prompt }
    case 'codex':
      return { command: 'codex', args: ['exec', '--skip-git-repo-check', '--color', 'never', '-'], stdin: prompt }
    case 'antigravity':
      return {
        command: 'agy',
        args: ['--input-format', 'stream-json', '--output-format', 'stream-json'],
        stdin: JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n',
      }
    default:
      throw new Error('未知的AI助手')
  }
}

// agy emits NDJSON. Only the last nonblank record can be the final result.
function lastJsonLineBuffer(limit) {
  const buffer = Buffer.allocUnsafe(limit)
  let used = 0, clipped = false, atLineStart = true
  return {
    write(chunk) {
      let offset = 0
      while (offset < chunk.length) {
        const newline = chunk.indexOf(10, offset)
        const end = newline === -1 ? chunk.length : newline
        if (atLineStart) {
          while (offset < end && [9, 13, 32].includes(chunk[offset])) offset++
          if (offset < end) {
            used = 0
            clipped = false
            atLineStart = false
          }
        }
        const n = Math.min(end - offset, limit - used)
        if (n) chunk.copy(buffer, used, offset, offset + n)
        used += n
        if (n < end - offset) clipped = true
        if (newline !== -1) atLineStart = true
        offset = end + 1
      }
    },
    get truncated() { return clipped },
    text() { return buffer.toString('utf8', 0, used) },
  }
}

function readResponse(provider, stdout) {
  let response = stdout
  if (provider === 'antigravity') {
    // After stdin closes, agy ends this single turn with a result record.
    // Progress records can include file contents and command output.
    const stream = stdout.trimEnd()
    let event
    try {
      event = JSON.parse(stream.slice(stream.lastIndexOf('\n') + 1))
    } catch {
      throw new Error('Antigravity 未返回完整的结果')
    }
    if (event?.event !== 'result' || !event.result) throw new Error('Antigravity 未返回完整的结果')
    if (event.result.status !== 'SUCCESS') {
      throw new Error(typeof event.result.error === 'string' && event.result.error
        ? event.result.error : 'Antigravity 任务未完成')
    }
    response = event.result.response
  }
  if (typeof response !== 'string' || !response.trim()) throw new Error('AI助手未返回回复')
  return response.replace(/\r?\n$/, '')
}

module.exports = { codingProviderInvocation, lastJsonLineBuffer, readResponse }
