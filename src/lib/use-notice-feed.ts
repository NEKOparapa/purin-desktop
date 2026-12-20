import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatMessage, DeviceNotice, NoticeAlert } from './desktop'

// Keep the server's order for messages (including unsent drafts without a timestamp).
export function conversationRows(
  messages: ChatMessage[],
  notices: DeviceNotice[],
) {
  const rows: (
    | { message: ChatMessage; at: string | null }
    | { notice: DeviceNotice; at: string | null }
  )[] = []
  const cards = notices
    .filter((n) => n.created_at && n.in_inbox !== false)
    .sort((a, b) => Date.parse(a.created_at!) - Date.parse(b.created_at!))
  let index = 0
  for (const message of messages) {
    while (
      index < cards.length &&
      (!message.at ||
        Date.parse(cards[index].created_at!) < Date.parse(message.at))
    ) {
      const notice = cards[index++]
      rows.push({ notice, at: notice.created_at })
    }
    rows.push({ message, at: message.at })
  }
  for (const notice of cards.slice(index))
    rows.push({ notice, at: notice.created_at })
  return rows
}

export function useNoticeFeed(connected: boolean, alert: NoticeAlert | null) {
  const [feed, setFeed] = useState<{
    items: DeviceNotice[]
    cursor?: string | null
  }>({ items: [] })
  const [target, setTarget] = useState<DeviceNotice>()
  const generation = useRef(0)
  const update = useCallback((item: DeviceNotice) => {
    generation.current++
    setFeed((old) => ({
      ...old,
      items: [item, ...old.items.filter((n) => n.id !== item.id)],
    }))
  }, [])
  const load = useCallback(
    async (before?: string) => {
      if (!connected || !window.purin) return
      const ticket = ++generation.current
      const page = await window.purin.notificationPage(before)
      if (ticket !== generation.current) return
      setFeed((old) => {
        const byId = new Map(old.items.map((n) => [n.id, n]))
        // If we came back to more than a full page of new cards, traverse
        // the gap from the fresh cursor instead of skipping that history.
        const overlaps = page.items.some((n) => byId.has(n.id))
        for (const n of page.items) byId.set(n.id, n)
        const cursor =
          before || !overlaps || old.cursor === undefined
            ? page.next_cursor
            : old.cursor
        return { items: [...byId.values()], cursor }
      })
    },
    [connected],
  )
  useEffect(() => {
    let current = true
    async function refresh() {
      if (!connected || !window.purin) return
      if (alert?.open) {
        const item = await window.purin.readNotification(alert.id)
        if (!current) return
        update(item)
        setTarget(item)
      }
      await load()
    }
    let refreshing = false
    const refreshLatest = () => {
      if (refreshing) return
      refreshing = true
      void load().catch(() => {}).finally(() => { refreshing = false })
    }
    void refresh().catch(refreshLatest)
    // The other device may have confirmed or undone a card without a new alert.
    const retry = window.setInterval(() => {
      if (!document.hidden) refreshLatest()
    }, 4000)
    window.addEventListener('focus', refreshLatest)
    return () => {
      current = false
      clearInterval(retry)
      window.removeEventListener('focus', refreshLatest)
    }
  }, [connected, load, alert, update])
  return { ...feed, update, target, load }
}
