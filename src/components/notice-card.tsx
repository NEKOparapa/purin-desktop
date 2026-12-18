import { useState } from 'react'
import { BellRing, Check, CheckCheck, Clock3, Download, X } from 'lucide-react'
import type { DeviceNotice, NoticeAction } from '@/lib/desktop'
import { dateFormatter, t } from '@/lib/i18n'
import './notice-card.css'

const time = dateFormatter({
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function NoticeCard({
  item,
  revision,
  update,
}: {
  item: DeviceNotice
  revision?: number
  update: (item: DeviceNotice) => void
}) {
  const [delay, setDelay] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  async function act(action: NoticeAction) {
    if (busy || !window.purin) return
    setBusy(true)
    setError(false)
    try {
      update(
        await window.purin.notificationAction({
          id: item.id,
          connectionRevision: revision,
          action,
        }),
      )
      setDelay(false)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const until = item.snoozed_until
  return (
    <article className="notice-card" id={'card-' + item.id} tabIndex={-1}>
      <header>
        <BellRing />
        {t('日程提醒')}
        <time>{time().format(Date.parse(item.created_at!))}</time>
      </header>
      <h3>{item.title}</h3>
      {item.body && <p>{item.body}</p>}
      {item.attachments.map((file) => (
        <button
          key={file.id}
          onClick={() => {
            setError(false)
            void window.purin
              ?.downloadNotificationFile({ notificationId: item.id, file })
              .catch(() => setError(true))
          }}
        >
          <Download />
          {file.name}
        </button>
      ))}
      <footer aria-live="polite">
        {item.expired ? (
          t('已过期')
        ) : item.reminded ? (
          t('已再次提醒')
        ) : until || item.confirmed ? (
          <>
            <CheckCheck />
            {until
              ? t('已改到 {0} 提醒', time().format(Date.parse(until)))
              : t('已确认')}
            <button disabled={busy} onClick={() => act('undo')}>
              {t('撤销')}
            </button>
          </>
        ) : delay ? (
          <>
            <button disabled={busy} onClick={() => act('snooze10')}>
              {t('10 分钟后')}
            </button>
            <button disabled={busy} onClick={() => act('snooze30')}>
              {t('半小时后')}
            </button>
            <button
              disabled={busy}
              aria-label={t('取消改期')}
              onClick={() => setDelay(false)}
            >
              <X />
            </button>
          </>
        ) : (
          <>
            <button
              disabled={busy}
              className="notice-confirm"
              onClick={() => act('confirm')}
            >
              <Check />
              {t('知道了')}
            </button>
            <button disabled={busy} onClick={() => setDelay(true)}>
              <Clock3 />
              {t('稍后提醒')}
            </button>
          </>
        )}
      </footer>
      {error && <small role="alert">{t('操作失败，请重试。')}</small>}
    </article>
  )
}
