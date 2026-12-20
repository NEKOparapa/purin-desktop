const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createElement } = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { handleWebLinks } = require('./web-links.cjs')

test('chat and material Markdown renders GFM without loading HTML or images', async t => {
  const { createServer } = await import('vite')
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { MarkdownBody } = await vite.ssrLoadModule('/src/components/markdown-body.tsx')
  const render = text => renderToStaticMarkup(createElement(MarkdownBody, { text }))
  const html = render([
    '# 小结', '', '**先检查**', '', '- 换线', '- 重试', '',
    '| A | B |', '| --- | --- |', '| 1 | 2 |', '',
    '```js', 'const x = 1', '```', '', '[来源](https://example.org/doc)',
  ].join('\n'))
  for (const tag of ['h1', 'strong', 'li', 'table', 'pre', 'code', 'a'])
    assert.match(html, new RegExp('<' + tag + '[ >]'))
  assert.match(html, /target="_blank"/)
  assert.match(html, /href="https:\/\/example.org\/doc"/)
  const other = render([
    '<script>alert("x")</script>', '', '![插图](https://example.org/pic.png)',
    '[执行](javascript:alert) [本机](file:///local) [相对](//example.org)',
  ].join('\n'))
  assert.doesNotMatch(other, /<script|<img|<iframe|href="(?:javascript:|file:|\/)/)
  assert.match(other, /插图/)
  assert.match(render('保留\n换行'), /保留\n换行/)
})

test('only normal web links open externally, never in the Purin window', () => {
  const opened = []
  let request, navigate
  handleWebLinks(
    { on: (_, cb) => { navigate = cb }, setWindowOpenHandler: cb => { request = cb } },
    async url => { opened.push(url) },
  )
  let prevented = false
  navigate({ preventDefault: () => { prevented = true } })
  assert.equal(prevented, true)
  for (const url of ['file:///local', 'javascript:alert(1)', 'https://a@b', 'data:,x', 'https://example.org/']) {
    assert.equal(request({ url }).action, 'deny')
  }
  assert.deepEqual(opened, ['https://example.org/'])
})
