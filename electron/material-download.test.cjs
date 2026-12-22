const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { DesktopAgent } = require('./agent.cjs')
const { saveMaterial } = require('./material-download.cjs')
const { attachMaterial } = require('../src/lib/chat-media.ts')

const data = Buffer.from('0123456789')
const file = {
  id: 'b'.repeat(32), name:'片段.mp4', size: data.length,
  sha256: createHash('sha256').update(data).digest('hex'),
}

function response(offset, payload = data.subarray(offset)) {
  return new Response(payload,{status:offset ? 206 : 200,headers:{
    'Content-Length': String(payload.length),
    'Content-Range': 'bytes ' + offset + '-9/10',
    'X-Content-SHA256': file.sha256,
  }})
}

test('download pauses without overwriting a destination, resumes by range, verifies before save', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'purin-resume-'))
  const target = path.join(dir,file.name)
  await fs.writeFile(target,'before')
  t.after(async () => {
    await fs.unlink(target)
    await fs.rmdir(dir)
  })
  const stop = new AbortController()
  const signal = new AbortController().signal
  await assert.rejects(saveMaterial(file,target,async () => {
    const body = new ReadableStream({
      start(c) { c.enqueue(data.subarray(0,4)); c.enqueue(data.subarray(4)); c.close() },
    })
    return new Response(body,{headers:{'Content-Length':'10','x-content-sha256':file.sha256}})
  },n => { if(n===4) stop.abort() },stop.signal))
  assert.equal(await fs.readFile(target,'utf8'),'before')
  let first
  await saveMaterial(file,target,async start => { first=start; return response(start) },()=>{},signal)
  assert.equal(first,4)
  assert.deepEqual(await fs.readFile(target),data)
  await assert.rejects(saveMaterial(file,target,async () => response(0,Buffer.alloc(10)),()=>{},signal))
  assert.deepEqual(await fs.readFile(target),data)
  assert.deepEqual(await fs.readdir(dir),[file.name])
})

test('chat passes a versioned material reference without uploading video data', async t => {
  const agent = Object.create(DesktopAgent.prototype)
  agent.profile = {url:'https://unit.test',deviceId:'pc',token:'token',revision:2,controller:new AbortController()}
  const [item] = attachMaterial([], {id:'mat_1',name:'demo.md',content:'demo',version:5,count:2})
  assert.deepEqual(item.material.source,{id:'mat_1',version:5,count:2})
  t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.equal(new URL(url).pathname,'/v1/for-you/materials/mat_1/chat-file')
    assert.deepEqual(JSON.parse(options.body),{version:5})
    return Response.json({id:'doc_'+'1'.repeat(64),name:'demo.md'})
  })
  const result=await agent.forYou({connectionRevision:2,action:'chat-file',...item.material.source})
  assert.equal(result.name,'demo.md')
  await assert.rejects(agent.materialDownload({id:'mat_1',revision:1,file,action:'start'}))
  await assert.rejects(agent.materialDownload({id:'mat_1',revision:2,file:{...file,id:'../'},action:'start'}))
})
