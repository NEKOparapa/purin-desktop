const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')

exports.default = async function windowsUpdateInfo(event) {
  if (event.target?.name !== 'nsis' || !event.isWriteUpdateInfo) return
  // For full installers electron-builder omits files[].size unless a target supplies it.
  const hash = createHash('sha512')
  let size = 0
  for await (const chunk of createReadStream(event.file)) {
    hash.update(chunk)
    size += chunk.length
  }
  event.updateInfo = { sha512: hash.digest('base64'), size }
}
