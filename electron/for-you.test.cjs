const assert = require('node:assert/strict')
const test = require('node:test')
const { DesktopAgent } = require('./agent.cjs')
const { deliverPending } = require('./notifications.cjs')

const notice = {
  id: 'ntf_1', title: 'Reminder', body: 'Read',
  created_at: '2026-12-17T09:00:00Z', attachments: [],
}

function device() {
  const agent = Object.create(DesktopAgent.prototype)
  agent.profile = {
    url: 'https://desktop.unit.test', deviceId: 'desk', token: 'test',
    revision: 4, controller: new AbortController(),
  }
  return agent
}

test('support and reminder actions use the bound device, version and allowed routes', async t => {
  const agent = device()
  const paths = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers['X-Device-ID'], 'desk')
    assert.equal(options.headers.Authorization, 'Bearer test')
    const path = new URL(url).pathname
    paths.push(options.method + ' ' + path)
    if (path === '/v1/for-you') return Response.json({ materials: [], focuses: [], enabled: true })
    if (path.endsWith('/read')) return Response.json({ content: 'Quiz' })
    return Response.json(path.endsWith('/snooze10') ? notice : {})
  })
  const connectionRevision = 4
  const material = { connectionRevision, id: 'art_1' }
  assert.equal((await agent.forYou({ connectionRevision })).enabled, true)
  assert.equal((await agent.forYou({ ...material, action: 'read' })).content, 'Quiz')
  await agent.forYou({ ...material, action: 'archive' })
  await agent.forYou({ ...material, action: 'restore' })
  await agent.forYou({ connectionRevision, id: 'f', action: 'pause', version: 3 })
  await agent.notificationAction({ connectionRevision, id: notice.id, action: 'snooze10' })
  await assert.rejects(agent.forYou({ ...material, action: 'read', id: '../x' }))
  await assert.rejects(agent.forYou({ ...material, action: 'pause' }))
  await assert.rejects(agent.forYou({ ...material, action: 'archive', connectionRevision: 3 }))
  await assert.rejects(agent.notificationAction({ connectionRevision, id: notice.id, action: 'other' }))
  assert.deepEqual(paths, [
    'GET /v1/for-you', 'POST /v1/for-you/materials/art_1/read',
    'POST /v1/for-you/materials/art_1/archive', 'POST /v1/for-you/materials/art_1/restore',
    'POST /v1/for-you/focuses/f/3/pause', 'POST /v1/notifications/ntf_1/snooze10',
  ])
})

test('material annotations use the active connection and reject malformed responses', async t => {
  const agent = device()
  const query = { id: 'mat_1', connectionRevision: 4, action: 'annotations' }
  const change = { action: 'add', text: '补光', quote: '镜头', version: 1 }
  const note = {
    id: 'a'.repeat(32), text: change.text, quote: change.quote, version: 1,
    material_version: 1, updated_at: '2026-01-01T08:00:00Z',
  }
  const methods = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, '/v1/for-you/materials/mat_1/annotations')
    assert.equal(options.headers['X-Device-ID'], 'desk')
    methods.push(options.method)
    if (methods.length === 3) return Response.json({ annotations: [{}] })
    if (options.method === 'GET') return Response.json({ annotations: [] })
    assert.deepEqual(JSON.parse(options.body), { change })
    return Response.json({ annotations: [note] })
  })
  assert.deepEqual(await agent.forYou(query), { annotations: [] })
  assert.deepEqual(await agent.forYou({ ...query, change }), { annotations: [note] })
  await assert.rejects(agent.forYou(query), /批注格式无效/)
  await assert.rejects(agent.forYou({ ...query, id: '../bad' }))
  await assert.rejects(agent.forYou({ ...query, change, connectionRevision: 3 }))
  assert.deepEqual(methods, ['GET', 'POST', 'GET'])
})

test('a response from the previous connection cannot enter the new conversation', async t => {
  const agent = device()
  t.mock.method(globalThis, 'fetch', async () => {
    agent.profile = { ...agent.profile, revision: 5 }
    return Response.json({ content: 'Old' })
  })
  await assert.rejects(agent.forYou({ connectionRevision: 4, id: 'a', action: 'read' }), /连接已更改/)
})

test('a card already confirmed on another device never displays a banner', async () => {
  await deliverPending({
    inFlight: [], save() {}, active: () => true,
    present: () => assert.fail('confirmed card must stay silent'),
    request: async path => {
      if (path.includes('?')) return { items: [{ ...notice, confirmed: true }], next_cursor: null }
      assert.equal(path, '/v1/notifications/ntf_1/received')
    },
  })
})

test('retrying a receipt after a disconnect does not repeat a system notification', async () => {
  const inFlight = []
  let fail = true
  const presented = []
  const options = {
    inFlight, save() {}, active: () => true,
    present: items => presented.push(...items.map(item => item.id)),
    request: async path => {
      if (path.includes('?')) return { items: [notice], next_cursor: null }
      assert.equal(path, '/v1/notifications/ntf_1/received')
      if (fail) throw new Error('offline')
    },
  }
  await assert.rejects(deliverPending(options))
  fail = false
  await deliverPending(options)
  assert.deepEqual(presented, ['ntf_1'])
  assert.deepEqual(inFlight, [])
})
