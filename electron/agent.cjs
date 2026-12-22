const fs = require('node:fs')
const { read, save } = require('./json-file.cjs')
const path = require('node:path')
const os = require('node:os')
const { randomBytes, randomUUID, createHash } = require('node:crypto')
const {
  submitMaterial,
  framePath,
  removeMaterialFiles,
  desktopWindowRoute,
} = require('./materials.cjs')
const { advanceWindowSpan, appendInputSegments } = require('./window-spans.cjs')
const { TextInputTracker } = require('./text-input-tracker.cjs')
const { sampleWindowsFocusedInput, closeInputProbe } = require('./text-input-probe.cjs')
const { screenshotDwellMs, saveVisitScreenshot } = require('./visit-screenshot.cjs')
const { saveHistoryFile, readHistoryImage } = require('./history.cjs')
const { ChatHistory } = require('./chat-history.cjs')
const { availableTools, secureTransport, TerminalToolClient } = require('./terminal-tools.cjs')
const { detectObsidianVaults, inspectVault, runObsidianTool } = require('./obsidian-connector.cjs')
const { macConnectors, runMacTool } = require('./mac-connectors.cjs')
const { codingConnectors, runCodingTool } = require('./coding-connectors.cjs')
const codingInstaller = require('./coding-install.cjs')
const { notificationPath, pageRoute, validatePage, validCalendarNotice, deliverPending } = require('./notifications.cjs')
const devicePlatforms = { win32: 'windows', darwin: 'macos' }
const { transfer, validFile } = require('./material-download.cjs')

function connectorHandlers(p) {
  const handlers = Object.fromEntries(
    macConnectors(p.macConnectorIds).filter(row => row.enabled).map(({ id }) => [id, runMacTool]),
  )
  if (p.obsidianEnabled) handlers.obsidian = call => runObsidianTool(p.obsidianVaultPath, call.arguments)
  for (const row of p.codingConnectors) {
    if (row.enabled && row.available)
      handlers[row.id] = (call, signal) => runCodingTool(p.codingTaskDir, call, signal)
  }
  return handlers
}

function matchChatOutbox(p) {
  const matches = new Map()
  if (!p.history.outbox.length) return matches
  const byMessage = new Map(p.history.outbox.map(row => [row.id, row]))
  const byEvent = new Map(p.history.outbox.filter(row => row.eventId).map(row => [row.eventId, row]))
  for (const row of p.chat.messages) {
    if (row.role !== 'user') continue
    const local = byEvent.get(row.id) ?? (row.deviceId === p.deviceId ? byMessage.get(row.messageId) : undefined)
    if (local) matches.set(row.id, local)
  }
  return matches
}

function recordWindow(profile, sample, at, target, inputTracker) {
  const history = profile.history
  const previous = history.windowSpan
  const { active, finished } = advanceWindowSpan(previous, sample, at, {
    onBeforeFinish(span, finishEnd) {
      if (!inputTracker) return
      const flushed = inputTracker.flush(span.id, new Date(finishEnd))
      if (flushed && profile.textInputEnabled) {
        appendInputSegments(span, [flushed], finishEnd)
      }
    },
  })
  if (finished) {
    const platform = devicePlatforms[process.platform]
    if (platform) finished.value.device_platform = platform
    finished.value.device_name = profile.deviceName
    const frames = previous.frames ?? []
    history.materials.push({
      id: finished.event_id,
      kind: 'perception',
      body: finished,
      source: 'window',
      label: '前台停留',
      ...(frames.length && { frames }),
    })
  }
  history.windowSpan = active
  if (active) {
    if (profile.screenshotsEnabled && target && target.pid !== process.pid && !active.screenshotAttempted)
      active.screenshotDueAt ??= at.getTime() + screenshotDwellMs
    else delete active.screenshotDueAt
  } else {
    inputTracker?.reset()
  }
  return finished
}

function serviceOrigin(url) {
  const service = new URL(url)
  if (
    !['http:', 'https:'].includes(service.protocol) ||
    service.username ||
    service.password ||
    service.search ||
    service.hash ||
    service.pathname !== '/'
  )
    throw new Error('请输入服务根地址')
  return service.origin
}

function connection(url, deviceId) {
  if (
    typeof deviceId !== 'string' ||
    !deviceId.trim() ||
    /[\r\n]/.test(deviceId)
  )
    throw new Error('设备 ID 无效')
  return { url: serviceOrigin(url), deviceId: deviceId.trim() }
}

function pairingAddress(value) {
  try {
    const link = new URL(value.trim())
    const match = /^#purin-pair=([0-9]{5}-?[0-9]{5})$/.exec(link.hash)
    if (link.protocol === 'https:' && match) {
      link.hash = ''
      return { url: serviceOrigin(link.href), code: match[1].replace('-', '') }
    }
  } catch {
    // Invalid URLs and non-root service addresses use the same input error.
  }
  throw new Error('请粘贴管理页生成的完整配对链接')
}

async function fetchResponse(profile, route, options) {
  const devicePlatform = devicePlatforms[process.platform]
  const response = await fetch(profile.url + route, {
    ...options,
    redirect: 'error',
    headers: {
      Authorization: 'Bearer ' + profile.token,
      'X-Device-ID': profile.deviceId,
      ...(profile.installation && {
        'X-Device-Instance': profile.installation,
        'X-Device-Name': Buffer.from(profile.deviceName, 'utf8').toString('base64'),
        ...(devicePlatform && { 'X-Device-Platform': devicePlatform }),
      }),
      ...options.headers,
    },
  })
  if (!response.ok) {
    const info = await response.json().catch(() => ({}))
    const code =
      typeof info.error === 'string' && /^[a-z_]{1,64}$/.test(info.error)
        ? ' · ' + info.error
        : ''
    const error = new Error('HTTP ' + response.status + code)
    error.status = response.status
    error.code = info.error
    throw error
  }
  return response
}

async function request(profile, route, body, signal) {
  const ms = route.startsWith(desktopWindowRoute) ? 600000 : route === '/v1/messages/images' ? 60000 : 8000
  const timeout = AbortSignal.timeout(ms)
  const response = await fetchResponse(profile, route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  })
  return response.json()
}

class DesktopAgent {
  constructor(
    dir,
    secure,
    sample,
    notify,
    screenshot,
    presentNotifications,
    sampleInput = sampleWindowsFocusedInput,
  ) {
    this.dir = dir
    this.secure = secure
    this.sample = sample
    this.sampleInput = sampleInput
    this.inputTracker = new TextInputTracker()
    this.presentNotifications = presentNotifications
    this.screenshot = screenshot
    this.notify = notify
    this.codingInstalls = new Map()
    this.codingInstallController = new AbortController()
    fs.mkdirSync(dir, { recursive: true })
    this.configFile = path.join(dir, 'agent-settings.json')
    const settings = read(this.configFile, { url: 'http://127.0.0.1:8080' })
    if (Object.hasOwn(settings, 'codingWorkspace')) {
      delete settings.codingWorkspace
      save(this.configFile, settings)
    }
    if (!settings.installation) {
      settings.installation = randomUUID()
      settings.deviceId ||= 'desktop-' + settings.installation
      settings.deviceName ||= os.hostname().slice(0, 80) || '桌面端'
      save(this.configFile, settings)
    }
    this.language = settings.language === 'en' ? 'en' : 'zh-CN'
    this.appearance = settings.appearance === 'dark' ? 'dark' : 'light'
    this.closeAction = settings.closeAction === 'quit' ? 'quit' : 'tray'
    let token = ''
    try {
      if (settings.secret)
        token = secure.decryptString(Buffer.from(settings.secret, 'base64'))
    } catch {
      /* The system keyring may have changed. Ask for the token again. */
    }
    this.open(settings, token)
    this.remoteTimer = setInterval(() => this.profile.remote?.poll(), 2000)
    this.pollTimer = setInterval(() => this.sync(), 2200)
    if (presentNotifications) this.notificationTimer = setInterval(() => this.pollNotifications(), 5000)
    this.captureTimer = setInterval(() => this.capture(), 1000)
    this.inputTimer = setInterval(() => this.captureInputTick(), 400)
    this.sync()
    this.capture()
  }

  open(settings, token) {
    this.finishWindow()
    this.inputTracker?.reset()
    this.profile?.remote?.close()
    this.profile?.controller.abort()
    this.profile?.captureController.abort()
    const key = createHash('sha256')
      .update(settings.url + '\n' + settings.deviceId)
      .digest('hex')
    const file = path.join(this.dir, 'terminal-' + key + '.json')
    this.profile = {
      ...settings,
      revision: (this.profile?.revision ?? 0) + 1,
      token,
      file,
      mediaDirectory: path.join(this.dir, 'media-' + key),
      controller: new AbortController(),
      captureController: new AbortController(),
      issue: '',
      sampleIssue: '',
      history: read(file, {}),
      chat: new ChatHistory(),
      questions: [],
      questionsDigest: '[]',
      answers: new Map(),
    }
    const p = this.profile
    const obsidianInfo = inspectVault(p.obsidianVaultPath || '')
    p.obsidianVaultPath = obsidianInfo.valid ? obsidianInfo.path : (p.obsidianVaultPath || '')
    p.obsidianEnabled = !!(p.obsidianEnabled && obsidianInfo.valid)
    const macApps = macConnectors(p.macConnectorIds)
    p.macConnectorIds = macApps.filter(app => app.enabled).map(app => app.id)
    p.codingConnectors = codingConnectors(token && secureTransport(p.url) ? p.codingConnectorIds : [])
    p.codingConnectorIds = p.codingConnectors.filter(row => row.enabled).map(row => row.id)
    p.connectorSyncPending = new Set([...macApps, ...p.codingConnectors].map(row => row.id))
    if (token && secureTransport(p.url)) {
      const scope = createHash('sha256').update(JSON.stringify([p.url, p.deviceId, token])).digest('hex')
      p.codingTaskDir = path.join(this.dir, 'coding-tasks', scope)
      const handlers = connectorHandlers(p)
      p.remote = new TerminalToolClient({
        file: path.join(this.dir, 'remote-tools-' + scope + '.json'),
        enabled: p.remoteCommandsEnabled === true,
        tools: availableTools(),
        extraTools: Object.keys(handlers), handlers,
        post: (route, body) => request(p, route, body, p.controller.signal),
        read, save, onIssue: () => this.publish(),
      })
      void p.remote.poll()
      void this.syncObsidianConnector(p)
      void this.syncTerminalConnector(p)
      void this.syncDeviceConnectors(p)
    }
    p.history.outbox ??= []
    p.history.materials ??= []
    p.screenshotsEnabled = !!(p.collecting && p.screenshotsEnabled)
    p.screenshotEpoch = 0
    p.textInputEnabled = !!(p.collecting && p.textInputEnabled)
    p.textInputIssue = ''
    p.activeForegroundPid = 0
    if (!p.screenshotsEnabled && (p.history.windowSpan?.frames?.length ||
        p.history.materials.some(item => item.frames?.length))) {
      this.dropAutomatic(p, 'screenshot')
      save(p.file, p.history)
    }
    if (!p.textInputEnabled && (p.history.windowSpan?.inputSegments?.length ||
        p.history.materials.some(item => item.body?.value?.input_segments?.length))) {
      this.dropAutomatic(p, 'textInput')
      save(p.file, p.history)
    }
    // A crash between saving the JPEG and committing its queue entry can leave an orphan.
    const directory = path.join(p.mediaDirectory, 'periodic')
    if (fs.existsSync(directory)) {
      const queued = new Set((p.history.windowSpan?.frames || []).map(frame => frame.id))
      for (const item of p.history.materials) {
        for (const frame of item.frames || []) queued.add(frame.id)
      }
      for (const id of fs.readdirSync(directory))
        if (/^[0-9a-f-]{36}$/.test(id) && !queued.has(id))
          fs.rmSync(path.join(directory, id), { force: true })
    }
    if (
      !p.collecting &&
      (p.history.windowSpan ||
        p.history.materials.some((item) => item.source === 'window'))
    ) {
      this.clearActivity(p)
      save(p.file, p.history)
    } else if (p.history.windowSpan) {
      // After an unclean exit we only know the window up to its last sample.
      const end =
        p.history.windowSpan.lastSeen
      recordWindow(p, null, new Date(end))
      save(p.file, p.history)
    }
  }

  state() {
    const p = this.profile
    const messages = this.chatMessages(p)
    const last = messages.at(-1)
    const inline = new Set(messages.filter(m => m.question).map(m => m.question.id))
    return {
      url: p.url,
      deviceId: p.deviceId,
      deviceName: p.deviceName,
      devicePlatform: devicePlatforms[process.platform] ?? null,
      connectionRevision: p.revision,
      appearance: this.appearance,
      language: this.language,
      closeAction: this.closeAction,
      configured: !!p.token,
      remoteCommandsEnabled: !!p.remote?.enabled,
      remoteTools: p.remote?.tools || [],
      remoteIssue: p.remote?.issue || '',
      macConnectors: macConnectors(p.macConnectorIds, { includeUnsupported: true }),
      codingConnectors: this.codingInstalls?.size ? p.codingConnectors.map(row => {
        const operation = this.codingInstalls.get(row.id)
        return operation ? { ...row, installStatus: operation.status, installError: operation.error } : row
      }) : p.codingConnectors,
      obsidianEnabled: !!p.obsidianEnabled,
      obsidianVaultPath: p.obsidianVaultPath || '',
      collecting: !!p.collecting,
      screenshotsEnabled: !!p.screenshotsEnabled,
      screenshotIssue: p.screenshotIssue || '',
      textInputEnabled: !!p.textInputEnabled,
      textInputIssue: p.textInputIssue || '',
      pendingMaterials: p.history.materials.length,
      materialIssue: p.materialIssue || '',
      lastMaterial: p.history.lastMaterial || null,
      failedMaterial:
        p.history.materials.find((item) => item.error)?.id || null,
      issue: p.issue,
      sampleIssue: p.sampleIssue,
      lastSpan: p.history.lastSpan ?? null,
      messages,
      awaitingReply: last?.role === 'user' && ['queued', 'waiting'].includes(last.status),
      replyReceivedAt: p.chat.replyReceivedAt,
      hasEarlier: p.chat.hasEarlier,
      questions: (p.questions || []).filter(q => !inline.has(q.id)),
    }
  }

  chatMessages(p) {
    const matches = matchChatOutbox(p)
    const merged = new Set(matches.values())
    const messages = p.chat.messages.map(row => {
      if (row.role !== 'user') return row
      const local = matches.get(row.id)
      if (local) return { ...row, id: local.id, status: local.status, error: local.error }
      // Keep the same UI key after the matched outbox entry is removed.
      return row.deviceId === p.deviceId && row.messageId ? { ...row, id: row.messageId } : row
    })
    const localOnly = p.history.outbox.filter(m => !merged.has(m) && (
      ['queued', 'unsent'].includes(m.status) ||
      (m.awaitingHistory ?? ['waiting', 'completed'].includes(m.status))
    ))
    return messages.concat(localOnly, p.answers ? [...p.answers.values()] : [])
  }

  async readChat(p, api, more = false) {
    const changed = await p.chat.read(api, more)
    if (p !== this.profile || p.controller.signal.aborted) return
    for (const row of p.chat.messages)
      if (row.answerTo) p.answers.delete(row.answerTo)
    let outboxChanged = false
    const merged = new Set(matchChatOutbox(p).values())
    if (merged.size) {
      p.history.outbox = p.history.outbox.filter(m => {
        if (!merged.has(m)) return true
        // A history row can confirm a send even if its POST receipt was lost.
        if (m.status === 'completed' || m.status === 'unsent') {
          outboxChanged = true
          return false
        }
        if (m.awaitingHistory !== false) {
          m.awaitingHistory = false
          outboxChanged = true
        }
        return true
      })
    }
    if (outboxChanged) this.persist(p)
    else if (changed || more) this.publish()
  }

  async loadEarlier() {
    const p = this.profile
    if (!p.token) return
    const get = route => request(p, route, undefined, p.controller.signal)
    await this.readChat(p, get, true)
  }

  publish() {
    this.notify(this.state())
  }
  persist(p) {
    if (p !== this.profile || p.controller.signal.aborted)
      throw new Error('连接已更改')
    save(p.file, p.history)
    this.publish()
  }

  async pair({ value }) {
    const { url, code } = pairingAddress(value)
    const profile = this.profile
    const previous = this.pairAttempt
    const attempt = previous?.url === url && previous.code === code
      ? previous : { url, code, token: randomBytes(32).toString('base64url'),
        id: 'desktop-' + randomBytes(12).toString('hex') }
    this.pairAttempt = attempt
    const { token } = attempt
    const platform = devicePlatforms[process.platform]
    const response = await fetch(url + '/v1/devices/pair', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(9000),
      headers: {
        'Content-Type': 'application/json',
        'X-Device-ID': attempt.id,
        ...(platform && { 'X-Device-Platform': platform }),
      },
      body: JSON.stringify({
        code, token, installation: profile.installation,
        device_type: 'desktop', device_name: profile.deviceName,
      }),
    })
    if (!response.ok) {
      if (response.status === 409) {
        if (this.pairAttempt === attempt) this.pairAttempt = undefined
        throw new Error('设备 ID 冲突，请重新配对')
      }
      if (response.status === 403) throw new Error('配对链接无效、已过期或已使用')
      if (response.status === 429) throw new Error('尝试次数过多，请稍后再试')
      if (response.status === 404) throw new Error('后端尚未启用设备配对')
      throw new Error('配对失败，请检查服务地址后重试')
    }
    const { device_id: deviceId } = await response.json()
    if (typeof deviceId !== 'string' || !/^desktop-[a-f0-9]{24}$/.test(deviceId))
      throw new Error('后端返回的设备信息无效')
    if (this.profile !== profile) throw new Error('连接已更改，请重试')
    await this.configure({ url, deviceId, token })
    this.pairAttempt = undefined
  }

  async configure({ url, deviceId, token, deviceName }) {
    const dest = connection(url, deviceId)
    const old = this.profile
    const name = (deviceName ?? old.deviceName).trim()
    if (!name || [...name].length > 80 || /\p{Cc}/u.test(name))
      throw new Error('请输入 1 至 80 个字符的设备名')
    const identity = { installation: old.installation, deviceName: name }
    const same = old.url === dest.url && old.deviceId === dest.deviceId
    const credential = token?.trim() || (same && old.token)
    if (!credential) throw new Error('请输入设备令牌')
    try {
      await request({ ...dest, ...identity, token: credential }, '/v1/devices/self', {})
    } catch (error) {
      if (error.code === 'device_id_in_use') throw new Error('此设备 ID 已绑定其他设备，请为本机登记独立的设备 ID')
      throw error
    }
    if (this.profile !== old) throw new Error('连接已更改，请重试')
    const secret = this.secure.encryptString(credential).toString('base64')
    const settings = {
      ...(same ? this.settings(old) : {}),
      ...dest,
      ...identity,
      secret,
      remoteCommandsEnabled: same && old.token === credential && !!old.remote?.enabled,
      macConnectorIds: same && old.token === credential ? old.macConnectorIds : [],
      codingConnectorIds: same && old.token === credential ? old.codingConnectorIds : [],
      collecting: same && !!old.collecting,
      appearance: this.appearance,
      language: this.language,
      closeAction: this.closeAction,
    }
    save(this.configFile, settings)
    if (same && old.token === credential) Object.assign(old, settings)
    else {
      if (same && old.token) {
        old.history.outbox = []
        save(old.file, old.history)
      }
      this.open(settings, credential)
    }
    this.publish()
    this.sync()
    this.capture()
  }

  async forYou({ connectionRevision, id, action, version, change }) {
    const p = this.profile
    if (!p.token || connectionRevision !== p.revision) throw new Error('连接已更改')
    let path = '/v1/for-you'
    if (action) {
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id))
        throw new Error('无效的支援编号')
      if (action === 'chat-file' && Number.isSafeInteger(version) && version >= 1)
        path += '/materials/' + id + '/chat-file'
      else if (action === 'annotations')
        path += '/materials/' + id + '/annotations'
      else if (['read', 'archive', 'restore'].includes(action))
        path += '/materials/' + id + '/' + action
      else if (['pause', 'resume'].includes(action) && Number.isSafeInteger(version) && version >= 0)
        path += '/focuses/' + id + '/' + version + '/' + action
      else throw new Error('无效的支援操作')
    }
    const body = action === 'chat-file' ? { version } : action === 'annotations'
      ? (change === undefined ? undefined : { change })
      : action ? {} : undefined
    const result = await request(p, path, body, p.controller.signal)
    if (p !== this.profile) throw new Error('连接已更改')
    if (!action && (!Array.isArray(result?.materials) || !Array.isArray(result?.focuses)
      || !result.materials.every(m => typeof m?.id === 'string' && typeof m.name === 'string'
        && typeof m.summary === 'string' && Number.isFinite(Date.parse(m.created_at)))
      || !result.focuses.every(f => typeof f?.id === 'string' && typeof f.goal === 'string'
        && typeof f.next_step === 'string' && Number.isSafeInteger(f.version))))
      throw new Error('支援内容格式无效')
    if (action === 'read' && typeof result?.content !== 'string') throw new Error('资料格式无效')
    if (action === 'read' && result.attachments !== undefined &&
        (!Array.isArray(result.attachments) || !result.attachments.every(validFile)))
      throw new Error('附件格式无效')
    if (action === 'chat-file' && (!/^doc_[a-f0-9]{64}$/.test(result?.id) ||
        typeof result?.name !== 'string')) throw new Error('文件回执无效')
    if (action === 'annotations' && (!Array.isArray(result?.annotations) ||
      !result.annotations.every(note => typeof note?.id === 'string' &&
        typeof note.text === 'string' && typeof note.quote === 'string' &&
        Number.isSafeInteger(note.version) && Number.isSafeInteger(note.material_version) &&
        Number.isFinite(Date.parse(note.updated_at)))))
      throw new Error('批注格式无效')
    return result
  }

  async notificationAction({ connectionRevision, id, action }) {
    const p = this.profile
    if (!p.token || connectionRevision !== p.revision) throw new Error('连接已更改')
    if (!['confirm', 'snooze10', 'snooze30', 'undo'].includes(action))
      throw new Error('无效的通知操作')
    const item = await request(p, notificationPath(id) + '/' + action, {}, p.controller.signal)
    if (p !== this.profile) throw new Error('连接已更改')
    return validatePage({ items: [item], next_cursor: null }).items[0]
  }

  async notificationPage(cursor) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    const page = await request(p, pageRoute(cursor), undefined, p.controller.signal)
    if (p !== this.profile) throw new Error('连接已更改')
    return validatePage(page)
  }

  async readNotification(id) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    const result = await request(p, notificationPath(id) + '/read', {}, p.controller.signal)
    if (p !== this.profile) throw new Error('连接已更改')
    return validatePage({ items: [result], next_cursor: null }).items[0]
  }

  materialDownload(input, choosePath) {
    const p = this.profile
    return transfer(p, input, choosePath, (start, signal) => fetchResponse(
      p, '/v1/for-you/materials/' + input.id + '/files/' + input.file.id,
      { method: 'GET', signal, headers: start ? { Range: 'bytes=' + start + '-' } : {} },
    ))
  }

  downloadNotificationFile({notificationId, file}, choosePath) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    const route = notificationPath(notificationId) + '/files/'
    return saveHistoryFile(file, choosePath, id => {
      if (p !== this.profile || p.controller.signal.aborted) throw new Error('连接已更改')
      return fetchResponse(p, route + encodeURIComponent(id), {
        signal: AbortSignal.any([p.controller.signal, AbortSignal.timeout(300000)]),
      })
    })
  }

  async pollNotifications() {
    const p = this.profile
    if (!p.token || !this.presentNotifications || p.pollingNotifications ||
        Date.now() < (p.nextNotificationsPoll ?? 0) || p.controller.signal.aborted) return
    p.pollingNotifications = true
    try {
      await deliverPending({
        request: (route, body) => request(p, route, body, p.controller.signal),
        inFlight: p.history.notificationReceipts ??= [],
        save: () => this.persist(p),
        present: items => this.presentNotifications(items, p),
        active: () => p === this.profile && !p.controller.signal.aborted,
      })
    } catch {
      p.nextNotificationsPoll = Date.now() + 10000
    } finally {
      p.pollingNotifications = false
    }
  }

  async schedule({ start, end, cursor }) {
    const profile = this.profile
    if (!profile.token) throw new Error('请先连接设备')
    const isInstant = (value) =>
      typeof value === 'string' &&
      /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) &&
      Number.isFinite(Date.parse(value))
    if (
      !isInstant(start) ||
      !isInstant(end) ||
      Date.parse(start) >= Date.parse(end)
    )
      throw new Error('无效的日历时间范围')
    const query = new URLSearchParams({ start, end, limit: '100', include_notifications: '1' })
    if (cursor !== undefined) {
      if (typeof cursor !== 'string' || !cursor || cursor.length > 2048)
        throw new Error('无效的日历分页位置')
      query.set('cursor', cursor)
    }
    const page = await request(
      profile,
      '/v1/schedule?' + query,
      undefined,
      profile.controller.signal,
    )
    if (profile !== this.profile) throw new Error('连接已更改')
    if (
      !Array.isArray(page?.items) ||
      !(page.next_cursor === null || typeof page.next_cursor === 'string') ||
      !page.items.every(
        (item) =>
          typeof item?.id === 'string' &&
          typeof item.title === 'string' &&
          typeof item.action === 'string' &&
          (item.action !== 'notify_device' || validCalendarNotice(item.notification)) &&
          (item.content == null || typeof item.content === 'string') &&
          isInstant(item.trigger_at) &&
          ['scheduled', 'triggered'].includes(item.status),
      )
    )
      throw new Error('日历数据格式有误，请检查后端版本。')
    return page
  }

  downloadHistoryFile(file, choosePath) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    const token = p.token
    return saveHistoryFile(file, choosePath, (id) => {
      if (p !== this.profile || p.token !== token)
        throw new Error('连接已更改，请重新打开对话')
      return fetchResponse(p, '/v1/history/files/' + encodeURIComponent(id), {
        signal: AbortSignal.any([
          p.controller.signal,
          AbortSignal.timeout(300000),
        ]),
      })
    })
  }

  async previewHistoryImage({ id, connectionRevision }) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    if (connectionRevision !== p.revision) throw new Error('连接已更改，请重新打开对话')
    if (typeof id !== 'string' || !/^[\w:-]{1,256}$/.test(id))
      throw new Error('无效的截图编号')
    try {
      const response = await fetchResponse(p, '/v1/history/files/' + encodeURIComponent(id), {
        signal: AbortSignal.any([p.controller.signal, AbortSignal.timeout(30000)]),
      })
      const bytes = await readHistoryImage(response)
      if (p !== this.profile) throw new Error('连接已更改，请重新打开对话')
      return bytes
    } catch (error) {
      if (p !== this.profile || p.controller.signal.aborted)
        throw new Error('连接已更改，请重新打开对话')
      if (error.status === 404) throw new Error('后端找不到这张截图')
      throw error
    }
  }

  settings(p = this.profile) {
    return {
      remoteCommandsEnabled: !!p.remote?.enabled,
      macConnectorIds: p.macConnectorIds,
      codingConnectorIds: p.codingConnectorIds,
      obsidianEnabled: !!p.obsidianEnabled,
      obsidianVaultPath: p.obsidianVaultPath || '',
      url: p.url,
      deviceId: p.deviceId,
      deviceName: p.deviceName,
      installation: p.installation,
      secret: p.secret,
      collecting: !!p.collecting,
      screenshotsEnabled: !!p.screenshotsEnabled,
      textInputEnabled: !!p.textInputEnabled,
      appearance: this.appearance,
      language: this.language,
      closeAction: this.closeAction,
    }
  }

  savePreferences(changes) {
    save(this.configFile, { ...this.settings(), ...changes })
  }

  setLanguage(language) {
    if (language !== 'zh-CN' && language !== 'en')
      throw new RangeError('Unsupported language')
    this.savePreferences({ language })
    this.language = language
    this.publish()
  }

  setAppearance(appearance) {
    if (!['light', 'dark'].includes(appearance))
      throw new Error('无效的外观选项')
    this.savePreferences({ appearance })
    this.appearance = appearance
    this.publish()
  }

  setCloseAction(closeAction) {
    if (!['tray', 'quit'].includes(closeAction))
      throw new Error('无效的关闭按钮选项')
    this.savePreferences({ closeAction })
    this.closeAction = closeAction
    this.publish()
  }

  setRemoteCommands({ enabled, connectionRevision }) {
    const p = this.profile
    if (!p.token || p.revision !== connectionRevision || typeof enabled !== 'boolean')
      throw new Error('连接已更改，请重新打开设备设置')
    if (!p.remote) throw new Error('远程命令需要 HTTPS 或本机连接')
    if (enabled && !p.remote.tools.length) throw new Error('本机没有可用的命令行工具')
    this.savePreferences({ remoteCommandsEnabled: enabled })
    p.remote.setEnabled(enabled)
    void this.syncTerminalConnector(p)
    this.publish()
  }

  async syncTerminalConnector(p = this.profile) {
    if (!p.token || !secureTransport(p.url) || p.controller.signal.aborted) return
    const enabled = !!p.remote?.enabled
    try {
      await request(
        p,
        '/v1/connectors/device-sync',
        {
          id: 'terminal',
          name: '本机命令行',
          enabled,
          config: enabled ? { tools: p.remote?.tools || [] } : {},
        },
        p.controller.signal,
      )
    } catch {
      /* Backend may be offline. */
    }
  }

  obsidianState(p = this.profile) {
    const info = inspectVault(p.obsidianVaultPath || '')
    return {
      enabled: !!(p.obsidianEnabled && info.valid),
      vaultPath: p.obsidianVaultPath || '',
      vaultName: info.name || '',
      noteCount: info.noteCount || 0,
      hasObsidianDir: info.hasObsidianDir || false,
      valid: info.valid,
      detectedVaults: detectObsidianVaults(),
    }
  }

  async syncObsidianConnector(p = this.profile) {
    if (!p.token || !secureTransport(p.url) || p.controller.signal.aborted) return
    const info = inspectVault(p.obsidianVaultPath || '')
    const enabled = !!(p.obsidianEnabled && info.valid)
    try {
      await request(
        p,
        '/v1/connectors/device-sync',
        {
          id: 'obsidian',
          name: 'Obsidian',
          enabled,
          config: enabled
            ? { vaultName: info.name, noteCount: info.noteCount }
            : {},
        },
        p.controller.signal,
      )
    } catch {
      /* Backend may be offline; will sync on next open or toggle. */
    }
  }

  refreshCodingConnectors() {
    const p = this.profile
    const detected = codingConnectors(p.codingConnectorIds)
    const changed = detected.filter(row =>
      p.codingConnectors.find(previous => previous.id === row.id)?.available !== row.available)
    if (changed.length) {
      for (const { id } of changed) {
        if (!this.codingInstalls.get(id)?.pending) this.codingInstalls.delete(id)
      }
      p.codingConnectors = detected
      this.updateDeviceConnectors(p, changed.map(row => row.id))
    }
  }

  async connectors() {
    const p = this.profile
    this.refreshCodingConnectors()
    const obsidian = this.obsidianState(p)
    if (!p.token) return { items: [], obsidian }
    const data = await request(p, '/v1/connectors', undefined, p.controller.signal)
    if (p !== this.profile || p.controller.signal.aborted) throw new Error('连接已更改')
    return { items: Array.isArray(data.items) ? data.items : [], obsidian }
  }

  async onlineDevices() {
    const p = this.profile
    if (!p.token) return { items: [] }
    const data = await request(p, '/v1/devices/online', undefined, p.controller.signal)
    if (p !== this.profile || p.controller.signal.aborted) throw new Error('连接已更改')
    return { items: Array.isArray(data.items) ? data.items : [] }
  }

  setMacConnector({ id, enabled, connectionRevision } = {}) {
    const p = this.profile
    if (!macConnectors().some(app => app.id === id)) throw new Error('本机没有此 Mac 连接器')
    if (p.revision !== connectionRevision || typeof enabled !== 'boolean') throw new Error('连接已更改，请重新打开连接器设置')
    if (!p.remote) throw new Error('Mac 连接器需要通过 HTTPS 或本机地址连接设备')
    const ids = p.macConnectorIds.filter(value => value !== id)
    if (enabled) ids.push(id)
    this.savePreferences({ macConnectorIds: ids })
    p.macConnectorIds = ids
    this.updateDeviceConnectors(p, [id])
  }

  installCodingConnector({ id } = {}) {
    const tool = this.profile.codingConnectors.find(row => row.id === id)
    if (!tool) throw new Error('无效的AI助手')
    const pending = this.codingInstalls.get(id)?.pending
    if (pending) return pending

    const operation = { status: tool.available ? 'updating' : 'installing' }
    operation.pending = Promise.resolve().then(async () => {
      try {
        await codingInstaller.installCodingCli(id, { signal: this.codingInstallController.signal })
        this.refreshCodingConnectors()
        if (!this.profile.codingConnectors.find(row => row.id === id)?.available)
          throw new Error('安装完成后仍未检测到 CLI，请重试。')
        operation.status = tool.available ? 'updated' : 'installed'
      } catch (error) {
        operation.status = 'error'
        operation.error = error.message || '安装失败，请重试。'
        this.refreshCodingConnectors()
        throw error
      } finally {
        delete operation.pending
        this.publish()
      }
    })
    this.codingInstalls.set(id, operation)
    this.publish()
    return operation.pending
  }

  setCodingConnector({ id, enabled, connectionRevision } = {}) {
    const p = this.profile
    if (p.revision !== connectionRevision || typeof enabled !== 'boolean')
      throw new Error('连接已更改，请重新打开连接器设置')
    if (!p.remote) throw new Error('AI助手需要通过 HTTPS 或本机地址连接设备')
    const rows = codingConnectors(p.codingConnectorIds)
    const tool = rows.find(row => row.id === id)
    if (!tool) throw new Error('无效的AI助手')
    if (enabled && !tool.available) throw new Error('请先安装此助手的命令行工具')
    tool.enabled = enabled
    const ids = rows.filter(row => row.enabled).map(row => row.id)
    this.savePreferences({ codingConnectorIds: ids })
    p.codingConnectorIds = ids
    const changedIds = rows.filter(row =>
      row.id === id || p.codingConnectors.find(old => old.id === row.id)?.available !== row.available)
    p.codingConnectors = rows
    this.updateDeviceConnectors(p, changedIds.map(row => row.id))
  }

  updateDeviceConnectors(p, ids) {
    const handlers = connectorHandlers(p)
    p.remote?.setExtraTools(Object.keys(handlers), handlers)
    for (const id of ids) p.connectorSyncPending.add(id)
    p.connectorSyncRetryAt = 0
    void this.syncDeviceConnectors(p)
    this.publish()
  }

  async syncDeviceConnectors(p) {
    if (!p.remote || !p.connectorSyncPending.size || p.connectorSyncing || Date.now() < (p.connectorSyncRetryAt || 0)) return
    p.connectorSyncing = true
    try {
      // Serialize updates so an older enable cannot arrive after a newer disable.
      while (p.connectorSyncPending.size && !p.controller.signal.aborted) {
        const id = p.connectorSyncPending.values().next().value
        const coding = p.codingConnectors.find(row => row.id === id)
        const app = coding || macConnectors(p.macConnectorIds).find(row => row.id === id)
        p.connectorSyncPending.delete(id)
        if (!app) continue
        const enabled = app.enabled && (!coding || coding.available)
        const config = enabled ? { tools: [id] } : {}
        try {
          await request(p, '/v1/connectors/device-sync', {
            id, name: app.name, enabled, config,
          }, p.controller.signal)
        } catch {
          p.connectorSyncPending.add(id)
          p.connectorSyncRetryAt = Date.now() + 15000
          return
        }
      }
    } finally {
      p.connectorSyncing = false
    }
  }

  async setObsidianConnector({ enabled, vaultPath, connectionRevision }) {
    const p = this.profile
    if (typeof enabled !== 'boolean') throw new Error('Obsidian 连接设置无效')
    if (connectionRevision !== undefined && p.revision !== connectionRevision)
      throw new Error('连接已更改，请重新打开连接器设置')
    const targetPath = typeof vaultPath === 'string' ? vaultPath.trim() : (p.obsidianVaultPath || '')
    if (enabled) {
      const info = inspectVault(targetPath)
      if (!info.valid) throw new Error('请选择有效的 Obsidian Vault 目录')
      p.obsidianVaultPath = info.path
      p.obsidianEnabled = true
    } else {
      if (typeof vaultPath === 'string') p.obsidianVaultPath = targetPath
      p.obsidianEnabled = false
    }
    this.savePreferences({
      obsidianEnabled: p.obsidianEnabled,
      obsidianVaultPath: p.obsidianVaultPath,
    })
    if (p.remote) {
      const handlers = connectorHandlers(p)
      p.remote.setExtraTools(Object.keys(handlers), handlers)
    }
    await this.syncObsidianConnector(p)
    this.publish()
    return this.obsidianState(p)
  }

  async addMcpConnector(payload) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    if (payload?.credentials && !secureTransport(p.url))
      throw new Error('保存连接器凭据需要 HTTPS 或本机连接')
    const data = await request(p, '/v1/connectors/mcp', payload, p.controller.signal)
    if (p !== this.profile || p.controller.signal.aborted) throw new Error('连接已更改')
    return data
  }

  async saveConnectorCredentials({ id, values, connectionId, connectionLabel }) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    if (!secureTransport(p.url)) throw new Error('保存连接器凭据需要 HTTPS 或本机连接')
    const body = {
      values,
      ...(connectionId ? { connection_id: connectionId } : {}),
      ...(connectionLabel ? { connection_label: connectionLabel } : {}),
    }
    const data = await request(
      p,
      '/v1/connectors/' + encodeURIComponent(id) + '/credentials',
      body,
      p.controller.signal,
    )
    if (p !== this.profile || p.controller.signal.aborted) throw new Error('连接已更改')
    return data
  }

  async testConnector(id) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    const data = await request(
      p,
      '/v1/connectors/' + encodeURIComponent(id) + '/test',
      {},
      p.controller.signal,
    )
    if (p !== this.profile || p.controller.signal.aborted) throw new Error('连接已更改')
    return data
  }

  async deleteConnector(id) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    const timeout = AbortSignal.timeout(8000)
    const response = await fetchResponse(
      p,
      '/v1/connectors/' + encodeURIComponent(id),
      {
        method: 'DELETE',
        headers: {},
        signal: AbortSignal.any([timeout, p.controller.signal]),
      },
    )
    if (p !== this.profile || p.controller.signal.aborted) throw new Error('连接已更改')
    return response.json()
  }

  setCollection(enabled) {
    const p = this.profile
    if (!p.token || typeof enabled !== 'boolean')
      throw new Error('请先连接设备')
    this.savePreferences({
      collecting: enabled,
      screenshotsEnabled: enabled && !!p.screenshotsEnabled,
      textInputEnabled: enabled && !!p.textInputEnabled,
    })
    p.collecting = enabled
    p.captureController.abort()
    p.captureController = new AbortController()
    p.sampleIssue = ''
    if (!enabled) {
      p.screenshotsEnabled = false
      p.screenshotEpoch++
      p.screenshotIssue = ''
      p.textInputEnabled = false
      p.textInputIssue = ''
      p.activeForegroundPid = 0
      this.inputTracker?.reset()
      this.dropAutomatic(p, 'screenshot')
      this.dropAutomatic(p, 'textInput')
      closeInputProbe()
      this.clearActivity(p)
    }
    this.persist(p)
    if (enabled) this.capture()
  }

  setScreenshots({ enabled }) {
    const p = this.profile
    if (
      !p.token ||
      typeof enabled !== 'boolean'
    )
      throw new Error('截图设置无效')
    if (enabled && (!p.collecting || !this.screenshot))
      throw new Error('请先开启桌面活动采集')
    this.savePreferences({
      screenshotsEnabled: enabled,
    })
    p.screenshotsEnabled = enabled
    p.screenshotEpoch++
    p.screenshotIssue = ''
    if (!enabled) this.dropAutomatic(p, 'screenshot')
    this.persist(p)
  }

  setTextInput({ enabled }) {
    const p = this.profile
    if (!p.token || typeof enabled !== 'boolean')
      throw new Error('文本输入采集设置无效')
    if (enabled && !p.collecting)
      throw new Error('请先开启桌面活动采集')
    this.savePreferences({
      textInputEnabled: enabled,
    })
    p.textInputEnabled = enabled
    p.textInputIssue = ''
    this.inputTracker?.reset()
    if (!enabled) {
      p.activeForegroundPid = 0
      this.dropAutomatic(p, 'textInput')
      closeInputProbe()
    }
    this.persist(p)
  }

  finishWindow() {
    const p = this.profile
    if (!p?.history.windowSpan || p.controller.signal.aborted) return
    recordWindow(p, null, new Date(), undefined, this.inputTracker)
    this.persist(p)
  }

  clearActivity(p) {
    this.dropAutomatic(p, 'window')
    p.history.windowSpan = null
    p.activeForegroundPid = 0
    this.inputTracker?.reset()
  }

  // Remove queued observations when their source is disconnected.
  dropAutomatic(p, source) {
    if (p.uploading?.source === source) p.uploadController?.abort()
    const removed = []
    if (source === 'screenshot') {
      if (p.history.windowSpan) delete p.history.windowSpan.screenshotDueAt
      if (p.history.windowSpan?.frames) {
        removed.push(...p.history.windowSpan.frames)
        delete p.history.windowSpan.frames
      }
    }
    if (source === 'textInput') {
      if (p.history.windowSpan) {
        delete p.history.windowSpan.inputSegments
        delete p.history.windowSpan.omittedInputSegments
      }
    }
    for (const item of p.history.materials) {
      if (item.frames && (source === 'screenshot' || item.source === source)) {
        if (p.uploading === item) p.uploadController?.abort()
        removed.push(...item.frames)
        delete item.frames
        // A revoked attachment or old endpoint error must not block the dwell.
        item.attempts = 0
        item.rejected = false
        item.retryAt = 0
        item.error = ''
      }
      if (
        source === 'textInput' &&
        item.body?.value &&
        (item.body.value.input_segments || item.body.value.input_segments_omitted)
      ) {
        if (p.uploading === item) p.uploadController?.abort()
        delete item.body.value.input_segments
        delete item.body.value.input_segments_omitted
        item.attempts = 0
        item.rejected = false
        item.retryAt = 0
        item.error = ''
      }
    }
    p.history.materials = p.history.materials.filter(
      (item) => item.source !== source,
    )
    p.materialIssue =
      p.history.materials.find((item) => item.error)?.error || ''
    if (removed.length) {
      save(p.file, p.history)
      for (const frame of removed) fs.rmSync(framePath(p, frame.id), { force: true })
    }
  }

  async flushMaterials(p = this.profile) {
    if (p.flushing || !p.token || p.controller.signal.aborted) return
    p.flushing = true
    try {
      // Deliver completed visits in capture order.
      for (const item of [...p.history.materials]) {
        if (p.controller.signal.aborted) return
        if (!p.history.materials.includes(item)) continue
        if (item.retryAt > Date.now() || item.rejected) break
        p.uploading = item
        p.uploadController = new AbortController()
        try {
          await submitMaterial(
            p,
            item,
            request,
            p.uploadController.signal,
          )
          if (!p.history.materials.includes(item)) continue
        } catch (error) {
          if (p.controller.signal.aborted) return
          if (p.uploadController.signal.aborted || !p.history.materials.includes(item)) continue
          item.error = error.message
          item.rejected =
            [400, 409, 413, 415, 422].includes(error.status) ||
            error.code === 'ENOENT'
          item.attempts = (item.attempts || 0) + 1
          item.retryAt =
            Date.now() +
            Math.min(300000, 2000 * 2 ** Math.min(item.attempts, 8))
          p.materialIssue = item.label + ' · ' + item.error
          this.persist(p)
          break
        }
        if (p.controller.signal.aborted) return
        p.history.materials = p.history.materials.filter(
          (entry) => entry !== item,
        )
        p.history.lastMaterial = {
          label: item.label,
          at: new Date().toISOString(),
        }
        if (
          item.source === 'window' &&
          item.body?.state_key === 'desktop.window_span'
        ) {
          p.history.lastSpan = item.body.value
        }
        p.materialIssue =
          p.history.materials.find((entry) => entry.error)?.error || ''
        this.persist(p)
        removeMaterialFiles(p, item)
      }
    } catch (error) {
      if (!p.controller.signal.aborted) {
        p.materialIssue = error.message
        this.publish()
      }
    } finally {
      p.flushing = false
      p.uploading = null
    }
  }

  manageFailed({ id, retry }) {
    const p = this.profile
    const item = p.history.materials.find(
      (entry) => entry.id === id && entry.error,
    )
    if (!item || p.uploading === item) return
    if (retry === true) {
      delete item.error
      delete item.rejected
      item.retryAt = 0
    } else if (retry === false) {
      p.history.materials = p.history.materials.filter(
        (entry) => entry !== item,
      )
    } else throw new Error('操作无效')
    p.materialIssue =
      p.history.materials.find((entry) => entry.error)?.error || ''
    this.persist(p)
    if (retry === false) removeMaterialFiles(p, item)
    void this.flushMaterials(p)
  }

  async transcribe({ audio, connectionRevision }) {
    const p = this.profile
    if (!p.token || p.revision !== connectionRevision) throw new Error('设备连接已更改')
    if (!(audio instanceof ArrayBuffer) || !audio.byteLength || audio.byteLength > 3840044)
      throw new Error('录音无效或超过两分钟')
    const response = await fetchResponse(p, '/v1/transcriptions', {
      method: 'POST', body: Buffer.from(audio), headers: { 'Content-Type': 'audio/wav' },
      signal: AbortSignal.any([p.controller.signal, AbortSignal.timeout(200000)]),
    }).catch(error => {
      if (error.code === 'asr_key_missing') throw new Error('请先在后端配置语音转录密钥')
      throw error
    })
    const { text } = await response.json()
    if (this.profile !== p || typeof text !== 'string') throw new Error('转写结果无效')
    return text
  }

  async uploadChatFile({ name, data, revision }) {
    const p = this.profile
    if (!p.token || p.revision !== revision) throw new Error('设备连接已更改')
    if (typeof name !== 'string' || !name.trim() || !(data instanceof ArrayBuffer) || data.byteLength > 32 * 1024 * 1024)
      throw new Error('文件无效或超过 32 MiB')
    try {
      const response = await fetchResponse(p, '/v1/chat/files?' + new URLSearchParams({ name }), {
        method: 'POST', body: Buffer.from(data), headers: { 'Content-Type': 'application/octet-stream' },
        signal: AbortSignal.any([p.controller.signal, AbortSignal.timeout(330000)]),
      })
      const file = await response.json()
      if (p !== this.profile || !/^doc_[a-f0-9]{64}$/.test(file.id) || file.name !== name)
        throw new Error('文件回执无效')
      return { id: file.id, name }
    } catch (error) {
      const reasons = { unsupported_file: 'MarkItDown 无法识别此格式', file_conversion_failed: '文件无法解析，请检查文件是否损坏或加密',
        asr_key_missing: '后端缺少音频转写密钥',
        audio_conversion_failed: '音频转写失败', file_conversion_timeout: '解析超时', chat_media_busy: '后端正忙，请重试' }
      throw new Error(name + '：' + (reasons[error.code] || error.message))
    }
  }

  send(message) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    const { text, images = [], documents = [], imageNames = [], revision } = typeof message === 'string' ? { text: message } : message
    if (revision !== undefined && revision !== p.revision) throw new Error('设备连接已更改')
    if (!Array.isArray(images) || images.length > 4 || images.some(image =>
      typeof image !== 'string' || !image.startsWith('data:image/jpeg;base64,') || image.length > 699075))
      throw new Error('聊天图片无效')
    if (!Array.isArray(documents) || documents.length + images.length > 4 ||
      documents.some(doc => !/^doc_[a-f0-9]{64}$/.test(doc?.id) || typeof doc.name !== 'string') ||
      !Array.isArray(imageNames) || (imageNames.length && imageNames.length !== images.length))
      throw new Error('聊天附件无效')
    if (typeof text !== 'string' || (!text.trim() && !images.length && !documents.length))
      throw new Error('消息不能为空')
    const entry = {
      id: randomUUID(),
      role: 'user',
      text: text.trim() || (documents.length ? '请阅读附件。' : '请描述图片内容。'),
      ...(images.length && { images }),
      ...(imageNames.length && { imageNames }),
      ...(documents.length && { documents }),
      at: new Date().toISOString(),
      status: 'queued',
    }
    p.history.outbox.push(entry)
    try {
      save(p.file, p.history)
    } catch (error) {
      p.history.outbox.pop()
      throw error
    }
    p.chat.sent(entry.id)
    this.publish()
    this.sync()
    return entry.id
  }

  retry(id) {
    const p = this.profile
    const m = p.history.outbox.find(
      (row) => row.id === id && row.role === 'user',
    )
    if (!m || !p.token) return
    if (['failed', 'interrupted', 'missing'].includes(m.status))
      return this.send({ text: m.text, images: m.images, documents: m.documents, imageNames: m.imageNames })
    if (m.status !== 'unsent') return
    m.status = 'queued'
    delete m.error
    this.persist(p)
    this.sync()
  }

  async sync() {
    const p = this.profile
    if (!p.token || p.syncing || p.controller.signal.aborted) return
    void this.syncDeviceConnectors(p)
    void this.flushMaterials(p)
    p.syncing = true
    const api = (route, body) => request(p, route, body, p.controller.signal)
    try {
      for (const m of p.history.outbox.filter(
        (row) => row.status === 'queued',
      )) {
        try {
          const receipt = await api(m.images?.length ? '/v1/messages/images' : '/v1/messages', {
            message_id: m.id,
            text: m.text,
            ...(m.images?.length && { images: m.images }),
            ...(m.imageNames?.length && { image_names: m.imageNames }),
            ...(m.documents?.length && { documents: m.documents }),
          })
          if (typeof receipt.job_id !== 'string')
            throw new Error('服务端返回的任务 ID 无效')
          m.eventId = receipt.event_id
          m.job = receipt.job_id
          m.status = 'waiting'
          m.awaitingHistory ??= true
        } catch (error) {
          if (p.controller.signal.aborted) return
          m.status = 'unsent'
          m.error = error.message
        }
        this.persist(p)
      }

      // Inbox acknowledgements and job tracking must not prevent an independent
      // notification reply or a server reset from becoming visible in chat.
      const results = await Promise.allSettled([
        this.syncDelivery(p, api),
        this.syncQuestions(p, api),
        this.readChat(p, api),
      ])
      for (const result of results)
        if (result.status === 'rejected') throw result.reason
      if (p.issue) {
        p.issue = ''
        this.publish()
      }
    } catch (error) {
      if (!p.controller.signal.aborted && p.issue !== error.message) {
        p.issue = error.message
        this.publish()
      }
    } finally {
      p.syncing = false
    }
  }

  async syncQuestions(p, api) {
    const page = await api('/v1/questions?status=pending&limit=20')
    if (p !== this.profile || p.controller.signal.aborted) return
    const items = Array.isArray(page?.items) ? page.items : []
    const digest = JSON.stringify(items)
    if (digest !== p.questionsDigest) {
      p.questions = items
      p.questionsDigest = digest
      this.publish()
    }
  }

  // Poll just the dialogue while an answer is being processed. Never submit an
  // optimistic answer through the regular message outbox as well.
  async followAnswer(p, id) {
    const api = route => request(p, route, undefined, p.controller.signal)
    const start = Date.now()
    while (p === this.profile && !p.controller.signal.aborted && Date.now() - start < 30000) {
      try {
        await this.readChat(p, api)
        const row = p.chat.messages.find(m => m.answerTo === id)
        if (row && row.status !== 'waiting') return
      } catch {
        // Normal sync will also reconcile a temporarily unavailable server.
      }
      await new Promise(resolve => setTimeout(resolve, Date.now() - start < 8000 ? 450 : 1100))
    }
    if (p === this.profile && !p.controller.signal.aborted && p.answers.delete(id)) this.publish()
  }

  async answerQuestion({ id, selectedOptions = [], answerText = '' } = {}) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    if (typeof id !== 'string' || !id) throw new Error('无效的提问编号')
    if (p.answers.has(id)) throw new Error('正在提交回答')
    const text = [selectedOptions.join('、'), answerText.trim()].filter(Boolean).join('\n')
    if (!text) throw new Error('请至少选择一个选项或填写回答内容')
    const messageId = id + ':answered'
    p.chat.sent(messageId)
    p.answers.set(id, {
      id: messageId, role: 'user', text, answerTo: id, at: new Date().toISOString(), status: 'waiting',
    })
    this.publish()
    try {
      const item = await request(
        p, '/v1/questions/' + encodeURIComponent(id) + '/answer',
        { selected_options: selectedOptions, answer_text: answerText.trim() }, p.controller.signal,
      )
      if (p === this.profile && !p.controller.signal.aborted) {
        this.resolveCard(p, item)
        void this.followAnswer(p, id)
      }
      return item
    } catch (error) {
      if (p === this.profile && !p.controller.signal.aborted) {
        p.answers.delete(id)
        this.publish()
        void this.sync()
      }
      if (error.status === 409) throw new Error('该提问已在其他设备处理')
      if (error.status === 400) throw new Error('请至少选择一个选项或填写回答内容')
      throw error
    }
  }

  resolveCard(p, item) {
    p.questions = p.questions.filter(q => q.id !== item.id)
    p.questionsDigest = JSON.stringify(p.questions)
    const row = p.chat.messages.find(m => m.question?.id === item.id)
    if (row) row.question = item
    this.publish()
  }

  async dismissQuestion(id) {
    const p = this.profile
    if (!p.token) throw new Error('请先连接设备')
    if (typeof id !== 'string' || !id) throw new Error('无效的提问编号')
    try {
      const item = await request(
        p,
        '/v1/questions/' + encodeURIComponent(id) + '/dismiss',
        {},
        p.controller.signal,
      )
      if (p === this.profile && !p.controller.signal.aborted) {
        this.resolveCard(p, item)
        void this.sync()
      }
      return item
    } catch (error) {
      if (error.status === 409 && p === this.profile && !p.controller.signal.aborted) {
        p.questions = (p.questions || []).filter(q => q.id !== id)
        p.questionsDigest = JSON.stringify(p.questions)
        this.publish()
        void this.sync()
        throw new Error('该提问已在其他设备处理')
      }
      throw error
    }
  }

  async syncDelivery(p, api) {
    const inbox = await api('/v1/outputs?limit=100')
    for (const output of inbox.outputs)
      if (output.status !== 'delivered')
        await api('/v1/outputs/' + encodeURIComponent(output.output_id) + '/ack', {})
    for (const m of p.history.outbox.filter(row => ['waiting', 'completed'].includes(row.status))) {
      let job
      try {
        job = await api('/v1/jobs/' + encodeURIComponent(m.job))
      } catch (error) {
        if (error.status !== 404) throw error
      }
      if (p.controller.signal.aborted) return
      if (!p.history.outbox.includes(m)) continue
      if (!job || (job.status === 'completed' && m.awaitingHistory === false)) {
        p.history.outbox = p.history.outbox.filter(row => row !== m)
        this.persist(p)
      } else if (m.status !== job.status && ['completed', 'failed', 'interrupted'].includes(job.status)) {
        m.status = job.status
        m.eventId ||= job.event_id
        m.awaitingHistory ??= true
        this.persist(p)
      }
    }
  }

  async captureScreenshot(p, target, value, signal) {
    const span = p.history.windowSpan
    if (
      !p.screenshotsEnabled ||
      !target ||
      target.pid === process.pid ||
      !span ||
      value.activity !== 'active' ||
      span.screenshotAttempted ||
      span.screenshotDueAt == null ||
      Date.parse(span.lastSeen) < span.screenshotDueAt
    )
      return
    span.screenshotAttempted = true
    delete span.screenshotDueAt
    const epoch = p.screenshotEpoch
    const valid = () =>
      !signal.aborted && p === this.profile && epoch === p.screenshotEpoch &&
      p.history.windowSpan?.id === span.id
    try {
      const occurredAt = span.lastSeen
      const { jpegBase64 } = await this.screenshot(target)
      if (!valid()) return
      const after = await this.sample(true)
      if (!valid()) return
      if (
        after.activity !== 'active' ||
        after.target?.id !== target.id ||
        after.target?.pid !== target.pid ||
        after.foreground_app !== value.foreground_app
      ) {
        const { target: nextTarget, ...nextValue } = after
        const finished = recordWindow(p, nextValue, new Date(), nextTarget, this.inputTracker)
        if (finished) this.persist(p)
        else save(p.file, p.history)
        return
      }
      const title = after.window_title === value.window_title ? value.window_title : undefined
      if (after.window_title !== value.window_title) {
        recordWindow(p, after, new Date(), after.target, this.inputTracker)
      }
      span.frames = [saveVisitScreenshot(p, jpegBase64, occurredAt, title)]
      save(p.file, p.history)
      if (p.screenshotIssue) {
        p.screenshotIssue = ''
        this.publish()
      }
    } catch (error) {
      if (valid() && p.screenshotIssue !== error.message) {
        p.screenshotIssue = error.message
        this.publish()
      }
    }
  }

  async captureInputTick() {
    const p = this.profile
    if (
      process.platform !== 'win32' ||
      !p.token ||
      !p.collecting ||
      !p.textInputEnabled ||
      p.capturing ||
      p.samplingInput ||
      p.captureController.signal.aborted
    )
      return
    const span = p.history.windowSpan
    const pid = p.activeForegroundPid
    if (!span || !pid || pid === process.pid) return
    p.samplingInput = true
    const spanId = span.id
    const title = span.title || ''
    const signal = p.captureController.signal
    try {
      const input = await this.sampleInput(pid, span.app)
      if (
        signal.aborted ||
        p !== this.profile ||
        !p.textInputEnabled ||
        p.history.windowSpan?.id !== spanId
      )
        return
      const now = new Date()
      const segments = this.inputTracker.observe(
        spanId,
        p.history.windowSpan.title || title,
        input,
        now,
      )
      if (segments.length) {
        p.history.windowSpan.lastSeen = now.toISOString()
        appendInputSegments(p.history.windowSpan, segments, p.history.windowSpan.lastSeen)
        save(p.file, p.history)
      }
    } catch {
      /* Fast input poll failure must not disturb window tracking. */
    } finally {
      p.samplingInput = false
    }
  }

  async capture() {
    const p = this.profile
    const signal = p.captureController.signal
    if (!p.token || !p.collecting || p.capturing || signal.aborted) return
    p.capturing = true
    try {
      const observedSample =
        p.screenshotsEnabled || p.textInputEnabled
          ? await this.sample({
              withTarget: !!p.screenshotsEnabled,
              withTextInput: !!p.textInputEnabled,
            })
          : await this.sample()
      const { target, input, input_issue: inputIssue, pid, ...value } = observedSample || {}
      if (signal.aborted) return
      const now = new Date()
      const previous = p.history.windowSpan
      const finished = recordWindow(p, value, now, target, this.inputTracker)
      const active = p.history.windowSpan
      p.activeForegroundPid = active && Number.isInteger(pid) && pid > 0 ? pid : 0
      let inputAdded = false
      if (p.textInputEnabled) {
        if (active && (!pid || pid !== process.pid)) {
          const segments = this.inputTracker.observe(
            active.id,
            active.title || '',
            input || null,
            now,
          )
          if (segments.length) {
            inputAdded = appendInputSegments(active, segments, active.lastSeen)
          }
        } else {
          this.inputTracker.reset()
        }
        const nextIssue = typeof inputIssue === 'string' ? inputIssue : ''
        if (p.textInputIssue !== nextIssue) {
          p.textInputIssue = nextIssue
          this.publish()
        }
      }
      if (finished) this.persist(p)
      else if (
        inputAdded ||
        ((previous || active) &&
          (previous?.id !== active?.id || now >= (p.nextCheckpoint || 0)))
      ) {
        save(p.file, p.history)
        p.nextCheckpoint = now.getTime() + 15_000
      }
      if (p.screenshotsEnabled) await this.captureScreenshot(p, target, value, signal)
      if (p.sampleIssue) {
        p.sampleIssue = ''
        this.publish()
      }
    } catch (error) {
      if (!signal.aborted && p.sampleIssue !== error.message) {
        p.sampleIssue = error.message
        this.publish()
      }
    } finally {
      p.capturing = false
      if (
        signal.aborted &&
        p === this.profile &&
        p.collecting &&
        !p.controller.signal.aborted
      )
        void this.capture()
    }
  }

  close() {
    this.codingInstallController?.abort()
    this.finishWindow()
    this.inputTracker?.reset()
    closeInputProbe()
    clearInterval(this.remoteTimer)
    this.profile.remote?.close()
    clearInterval(this.pollTimer)
    clearInterval(this.captureTimer)
    clearInterval(this.inputTimer)
    clearInterval(this.notificationTimer)
    this.profile.controller.abort()
    this.profile.captureController.abort()
  }
}

module.exports = { DesktopAgent }
