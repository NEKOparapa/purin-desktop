import { postcardImage } from '@/lib/postcard'
import { useMemo, useCallback, useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  ChevronLeft,
  MessageCircle,
  Search,
  X,
} from 'lucide-react'
import type { ForYouData, Material, MaterialFile } from '@/lib/desktop'
import { MaterialDownloads } from './material-downloads'
import type { MaterialDraft } from '@/lib/chat-media'
import { AnnotationButton } from './material-annotations'
import { dateFormatter, t } from '@/lib/i18n'
import type { Page } from './desktop-layout'
import { MarkdownBody } from './markdown-body'
import './for-you.css'

const stamp = dateFormatter({
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const title = (item: Material) =>
  item.name.replace(/\.(md|txt|csv|json)$/i, '') || item.name

function Reader({
  item,
  revision,
  markRead,
  bring,
  archive,
  busy,
}: {
  item: Material
  revision?: number
  markRead: (id: string) => void
  bring: (entry: MaterialDraft) => void
  archive: () => void
  busy: boolean
}) {
  const [content, setContent] = useState<string>()
  const [files, setFiles] = useState<MaterialFile[]>([])
  const body = useRef<HTMLDivElement>(null)
  const markdown = /\.(md|markdown)$/i.test(item.name)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let current = true
    window.purin
      ?.forYou({ connectionRevision: revision, id: item.id, action: 'read' })
      .then((result) => {
        if (!current) return
        if (result.version && result.version !== item.version)
          throw new Error('material changed')
        setFiles(result.attachments ?? [])
        setContent(result.content)
        markRead(item.id)
      })
      .catch(() => {
        if (current) setFailed(true)
      })
    return () => {
      current = false
    }
  }, [item.id, item.version, revision, markRead, retry])
  return (
    <>
      <article>
        <small>
          {item.name} · {stamp().format(Date.parse(item.created_at))}
        </small>
        {(!markdown || !/^\s*#\s+\S/.test(content ?? '')) && (
          <h2>{title(item)}</h2>
        )}
        {failed ? (
          <button
            onClick={() => {
              setFailed(false)
              setRetry((n) => n + 1)
            }}
          >
            {t('读取失败，点击重试')}
          </button>
        ) : (
          <div ref={body}>
            {markdown && content !== undefined ? (
              <MarkdownBody text={content} />
            ) : (
              <div className="support-body">{content ?? t('正在读取…')}</div>
            )}
          </div>
        )}
        <MaterialDownloads id={item.id} revision={revision} files={files} />
      </article>
      <footer>
        <button
          className="support-primary"
          disabled={content === undefined || busy}
          onClick={() =>
            content !== undefined &&
            bring({
              id: item.id,
              name: item.name,
              title: title(item),
              summary: item.summary,
              content,
              version: item.version,
              count: files.length,
            })
          }
        >
          <MessageCircle />
          {t('带到对话')}
        </button>
        <AnnotationButton
          item={item}
          revision={revision}
          body={body}
          disabled={content === undefined || busy}
        />
        <button disabled={busy} onClick={archive}>
          {item.archived ? <ArchiveRestore /> : <Archive />}
          {item.archived ? t('移回已备好') : t('归档')}
        </button>
      </footer>
    </>
  )
}

function MaterialCard({ item, open }: { item: Material; open: () => void }) {
  const heading = title(item)
  const image = useMemo(
    () => postcardImage(item.id, heading, item.summary),
    [item.id, heading, item.summary],
  )
  return (
    <button className="material-card" onClick={open}>
      <img className="postcard" loading="lazy" src={image} alt="" />
      {!item.read && <span className="paper-unread">{t('未读')}</span>}
      <span className="paper-copy">
        <strong>{heading}</strong>
        <span className="paper-summary">{item.summary}</span>
        <span className="paper-meta">
          <time dateTime={item.created_at}>
            {stamp().format(Date.parse(item.created_at))}
          </time>
          <ArrowRight aria-hidden="true" />
        </span>
      </span>
    </button>
  )
}

export function ForYou({
  page,
  onNavigate,
  connected,
  revision,
  onUnread,
  bring,
  settings,
}: {
  page: Page
  onNavigate: (page: Page) => void
  connected: boolean
  revision?: number
  onUnread: (unread: boolean) => void
  bring: (entry: MaterialDraft) => void
  settings: () => void
}) {
  const visible = page !== 'chat'
  const archived = page === 'archive'
  const [data, setData] = useState<ForYouData>()
  const [selected, setSelected] = useState<string>()
  const [search, setSearch] = useState('')
  const backButton = useRef<HTMLButtonElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const openedFrom = useRef<HTMLElement | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const ticket = ++generation.current
    if (!connected || !window.purin) return
    try {
      const result = await window.purin.forYou({ connectionRevision: revision })
      if (ticket === generation.current) {
        setData(result)
        setError(false)
      }
    } catch {
      if (ticket === generation.current) setError(true)
    }
  }, [connected, revision])
  useEffect(() => {
    const first = window.setTimeout(refresh, 0)
    const interval = setInterval(refresh, visible ? 15000 : 60000)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(first)
      clearInterval(interval)
      window.removeEventListener('focus', refresh)
    }
  }, [visible, refresh])
  useEffect(() => {
    onUnread(!!data?.materials.some((item) => !item.read && !item.archived))
  }, [data, onUnread])
  const markRead = useCallback((id: string) => {
    generation.current++
    setData(
      (old) =>
        old && {
          ...old,
          materials: old.materials.map((m) =>
            m.id === id ? { ...m, read: true } : m,
          ),
        },
    )
  }, [])
  if (!visible) return null

  const materials = data?.materials ?? []
  const current = materials.find(
    (item) => item.archived === archived && item.id === selected,
  )
  const query = search.trim().toLowerCase()
  const papers = materials.filter(
    (item) =>
      item.archived === archived &&
      (item.name.toLowerCase().includes(query) ||
        item.summary.toLowerCase().includes(query)),
  )
  const prompt = archived ? t('搜索归档资料') : t('搜索资料')
  const backLabel = current
    ? t('返回列表')
    : archived
      ? t('返回为你')
      : t('返回对话')
  const blank = query
    ? t('没有匹配的内容')
    : archived
      ? t('还没有归档的资料。')
      : t('准备好的资料会出现在这里。')

  function open(id: string) {
    openedFrom.current = document.activeElement as HTMLElement | null
    setSelected(id)
    requestAnimationFrame(() =>
      backButton.current?.focus({ preventScroll: true }),
    )
  }

  function back() {
    if (current) {
      setSelected(undefined)
      requestAnimationFrame(() => {
        const target = openedFrom.current?.isConnected
          ? openedFrom.current
          : searchInput.current
        target?.focus({ preventScroll: true })
      })
    } else {
      setSearch('')
      onNavigate(archived ? 'for-you' : 'chat')
    }
  }

  async function toggleArchive() {
    if (!current || busy || !window.purin) return
    setBusy(true)
    try {
      await window.purin.forYou({
        connectionRevision: revision,
        action: archived ? 'restore' : 'archive',
        id: current.id,
      })
      setSelected(undefined)
      await refresh()
    } catch {
      await refresh()
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="for-you" aria-label={t('为你')} data-detail={!!current}>
      <nav className="support-bar" aria-label={t('页面导航')}>
        <button
          ref={backButton}
          type="button"
          aria-label={backLabel}
          title={backLabel}
          onClick={back}
        >
          <ChevronLeft aria-hidden="true" />
          {current && backLabel}
        </button>
        {!current && (
          <>
            <h1>{archived ? t('已归档') : t('为你')}</h1>
            {connected && data && (
              <div className="support-search">
                <Search aria-hidden="true" />
                <input
                  ref={searchInput}
                  aria-label={prompt}
                  placeholder={prompt}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return
                    if (event.key === 'Escape') setSearch('')
                    if (event.key === 'Enter' && papers.length)
                      open(papers[0].id)
                  }}
                />
                {search && (
                  <button
                    aria-label={t('清除搜索')}
                    onClick={() => {
                      setSearch('')
                      searchInput.current?.focus()
                    }}
                  >
                    <X />
                  </button>
                )}
              </div>
            )}
            {!archived && (
              <button
                className="open-archive"
                aria-label={t('归档')}
                title={t('归档')}
                onClick={() => {
                  setSearch('')
                  onNavigate('archive')
                }}
              >
                <Archive aria-hidden="true" />
                <span>{t('归档')}</span>
              </button>
            )}
          </>
        )}
      </nav>
      {error && data && (
        <button onClick={refresh}>{t('操作失败，点击刷新')}</button>
      )}
      <div className="support-results" key={page} hidden={!!current}>
        {!connected ? (
          <button onClick={settings}>{t('请先连接设备')}</button>
        ) : !data ? (
          error ? (
            <button onClick={refresh}>{t('读取失败，点击重试')}</button>
          ) : (
            <p>{t('正在读取…')}</p>
          )
        ) : !papers.length ? (
          <p role="status">{blank}</p>
        ) : (
          <div className="paper-grid">
            {papers.map((item) => (
              <MaterialCard
                key={item.id}
                item={item}
                open={() => open(item.id)}
              />
            ))}
          </div>
        )}
      </div>
      {current && (
        <div className="support-reader" key={current.id}>
          <Reader
            key={current.version}
            item={current}
            revision={revision}
            markRead={markRead}
            bring={(entry) => {
              setSelected(undefined)
              bring(entry)
            }}
            busy={busy}
            archive={toggleArchive}
          />
        </div>
      )}
    </section>
  )
}
