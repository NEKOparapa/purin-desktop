const test = require('node:test')
const assert = require('node:assert/strict')
const { codingProviderInvocation, lastJsonLineBuffer, readResponse } = require('./coding-providers.cjs')

test('all three CLIs receive the complete prompt as data on stdin', () => {
  const prompt = '--help\n检查 "目录" & echo %PATH% | $example'
  assert.deepEqual(codingProviderInvocation('claude', prompt), {
    command: 'claude', args: ['-p', '--output-format', 'text'], stdin: prompt,
  })
  assert.deepEqual(codingProviderInvocation('codex', prompt), {
    command: 'codex', args: ['exec', '--skip-git-repo-check', '--color', 'never', '-'], stdin: prompt,
  })
  const agy = codingProviderInvocation('antigravity', prompt)
  assert.equal(agy.command, 'agy')
  assert.deepEqual(agy.args, ['--input-format', 'stream-json', '--output-format', 'stream-json'])
  const lines = agy.stdin.split('\n')
  assert.equal(lines.length, 2)
  assert.equal(lines[1], '')
  assert.deepEqual(JSON.parse(lines[0]), { event: 'user', message: { content: prompt } })
  assert.throws(() => codingProviderInvocation('toString', prompt), /未知/)
})

test('only the final Antigravity response reaches the caller', () => {
  const stream = [
    { event: 'init', init: { cwd: '/project' } },
    { event: 'step_update', step_update: { tool_info: { output: 'intermediate tool output' } } },
    { event: 'result', result: { status: 'SUCCESS', response: '  答案\n第二行\n' } },
  ].map(event => JSON.stringify(event)).join('\r\n')
  assert.equal(readResponse('antigravity', stream + '\r\n'), '  答案\n第二行')
  for (const provider of ['codex', 'claude']) {
    assert.equal(readResponse(provider, '  答案\r\n'), '  答案')
    assert.throws(() => readResponse(provider, '\n'), /未返回回复/)
  }
})

test('incomplete, canceled and unsuccessful turns cannot become successful answers', () => {
  for (const stream of ['incomplete wire data', '{"event":"step_update"}', 'null']) {
    assert.throws(() => readResponse('antigravity', stream), /未返回完整的结果/)
  }
  for (const status of ['ERROR', 'CANCELED', 'WAITING']) {
    const event = { event: 'result', result: { status, error: 'tool unavailable', response: 'partial' } }
    assert.throws(() => readResponse('antigravity', JSON.stringify(event)), /tool unavailable/)
  }
})

test('large Antigravity progress records yield to the final bounded NDJSON record', () => {
  const limit = 4 * 1024 * 1024
  const buffer = lastJsonLineBuffer(limit)
  const progress = Buffer.from(JSON.stringify({ event: 'step_update', output: 'x'.repeat(65536) }) + '\n')
  for (let i = 0; i < 100; i++) buffer.write(progress)
  assert.equal(buffer.truncated, false)
  buffer.write(Buffer.from('{"event":"step_update","output":"'))
  for (let i = 0; i < 65; i++) buffer.write(Buffer.alloc(65536, 'x'))
  buffer.write(Buffer.from('"}\n'))
  assert.equal(buffer.truncated, true)
  const result = Buffer.from(JSON.stringify({ event: 'result', result: { status: 'SUCCESS', response: '答复' } }))
  // CLI writes can split JSON delimiters or multibyte characters across chunks.
  for (let i = 0; i < result.length; i++) buffer.write(result.subarray(i, i + 1))
  buffer.write(Buffer.from('\r\n  \n\t\r\n'))
  assert.equal(buffer.truncated, false)
  assert.equal(readResponse('antigravity', buffer.text()), '答复')
})
