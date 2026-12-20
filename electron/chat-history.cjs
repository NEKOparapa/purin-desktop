// Keep only pages the user has opened. Each poll replaces the current head,
// even when it is empty or belongs to a newly created server database.
async function readPage(api, previous, more) {
  const query = new URLSearchParams({ view: 'dialogue', limit: '50' })
  if (more) query.set('cursor', previous.next)
  const { items, next_cursor: next, question_revision: revision } = await api('/v1/history?' + query)
  if (
    !Array.isArray(items) ||
    !(next === null || typeof next === 'string') ||
    !items.every(
      (row) =>
        typeof row?.id === 'string' &&
        typeof row.text === 'string' &&
        typeof row.role === 'string',
    )
  )
    throw new Error('对话历史格式无效')
  if (more) {
    if (next && next === previous.next) throw new Error('对话历史分页位置无效')
    const ids = new Set(previous.items.map((item) => item.id))
    return {
      items: [...previous.items, ...items.filter((item) => !ids.has(item.id))],
      next, revision: previous.revision,
    }
  }
  if (next && items.length && previous) {
    const overlap = previous.items.findIndex(
      (item) => item.id === items.at(-1).id,
    )
    if (overlap >= 0) {
      const older = previous.items.slice(overlap + 1)
      if (revision !== previous.revision && older.some(m => m.question?.status === 'pending')) {
        // Revalidate only the pages already open when a card outside the head changed.
        let page = { items, next, revision }
        while (page.next && page.items.length < items.length + older.length)
          page = await readPage(api, page, true)
        return page
      }
      return { items: [...items, ...older], next: previous.next, revision }
    }
  }
  return { items, next, revision }
}

function chatRow(row) {
  return {
    id: row.id,
    role: row.role,
    text: row.text,
    ...(row.question && { question: row.question }),
    ...(row.answer_to && {
      answerTo: row.answer_to,
      status: ['queued', 'running'].includes(row.answer_status) ? 'waiting' : row.answer_status,
    }),
    ...(row.role === 'user' && Array.isArray(row.files) && row.files.length && { files: row.files }),
    at: row.occurred_at ?? null,
    ...(row.message_id && {
      messageId: row.message_id,
      deviceId: row.device_id,
    }),
  }
}

class ChatHistory {
  messages = []
  hasEarlier = false
  replyReceivedAt = 0
  #firstSendId
  #page
  #reading
  get loaded() { return this.#page !== undefined }
  sent(id) {
    this.replyReceivedAt = 0
    if (!this.loaded) this.#firstSendId ??= id
  }
  async read(api, more = false) {
    if (this.#reading) {
      if (!more) return this.#reading
      await this.#reading
    }
    const read = this.#update(api, more)
    this.#reading = read
    try {
      return await read
    } finally {
      if (this.#reading === read) this.#reading = undefined
    }
  }
  async #update(api, more) {
    if (more && !this.hasEarlier) return false
    const page = await readPage(api, this.#page, more)
    if (!more) {
      const replyIndex = page.items.findIndex(row => row.role === 'assistant')
      const reply = page.items[replyIndex]
      const previous = this.#page?.items
      if (reply?.id !== previous?.find(row => row.role === 'assistant')?.id) {
        // On the initial sync only a reply following a send in this session is new.
        const fresh = reply && (previous
          ? !previous.some(row => row.id === reply.id)
          : this.#firstSendId && page.items.slice(replyIndex + 1).some(row =>
            row.role === 'user' && row.message_id === this.#firstSendId))
        this.replyReceivedAt = fresh ? Date.now() : 0
      }
      this.#firstSendId = undefined
    }
    this.#page = page
    const messages = [...page.items].reverse().map(chatRow)
    const hasEarlier = Boolean(page.next)
    if (
      this.hasEarlier === hasEarlier &&
      JSON.stringify(this.messages) === JSON.stringify(messages)
    )
      return false
    this.hasEarlier = hasEarlier
    this.messages = messages
    return true
  }
}

module.exports = { ChatHistory }
