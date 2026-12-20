// Keep the renderer in Purin and open only ordinary web links in the browser.
function handleWebLinks(contents, open = url => require('electron').shell.openExternal(url)) {
  contents.on('will-navigate', event => event.preventDefault())
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && URL.canParse(url)) {
      const link = new URL(url)
      if (!link.username && !link.password)
        void open(link.href).catch(() => {})
    }
    return { action: 'deny' }
  })
}

module.exports = { handleWebLinks }
