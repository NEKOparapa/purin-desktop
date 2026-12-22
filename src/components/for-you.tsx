import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileText,
  MessageCircle,
  Pause,
  Play,
  Search,
  Target,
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
        if (result.version && result.version !== item.version) throw new Error('material changed')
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
        {(!markdown || !/^\s*#\s+\S/.test(content ?? '')) && <h2>{title(item)}</h2>}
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
          onClick={() => content !== undefined && bring({
            id: item.id, name: item.name, title: title(item), summary: item.summary, content,
            version: item.version, count: files.length,
          })}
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

type View = 'all' | 'materials' | 'focuses'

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
  bring: (entry: string | MaterialDraft) => void
  settings: () => void
}) {
  const visible = page !== 'chat'
  const archived = page === 'archive'
  const [data, setData] = useState<ForYouData>()
  const [selected, setSelected] = useState<string>()
  const [view, setView] = useState<View>('all')
  const [search, setSearch] = useState<{ archived: boolean; text: string }>()
  const searchInput = useRef<HTMLInputElement>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const searching = search?.archived === archived
  useEffect(() => {
    if (visible && searching) searchInput.current?.focus()
  }, [visible, searching])
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [narrow, setNarrow] = useState(
    () => matchMedia('(max-width: 694px)').matches,
  )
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
    const media = matchMedia('(max-width: 694px)')
    const changed = () => setNarrow(media.matches)
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
  }, [])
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

  const materials =
    data?.materials.filter((item) => item.archived === archived) ?? []
  const work = archived ? [] : (data?.focuses ?? [])
  const query = searching ? search.text.trim().toLowerCase() : ''
  const matches = (...fields: string[]) =>
    !query || fields.some((text) => text.toLowerCase().includes(query))
  const allPapers = !archived && view === 'focuses' ? [] : materials
  const allFocuses = view === 'materials' ? [] : work
  const papers = [...allPapers.entries()].filter(([, item]) =>
    matches(item.name, item.summary),
  )
  const focuses = [...allFocuses.entries()].filter(([, item]) =>
    matches(item.goal, item.next_step),
  )
  const firstMatch = papers[0]?.[1] ?? focuses[0]?.[1]
  // Filter the list independently so typing doesn't interrupt reading or mark matches read.
  const current =
    allPapers.find((item) => item.id === selected) ??
    allFocuses.find((item) => item.id === selected) ??
    (narrow ? undefined : (allPapers[0] ?? allFocuses[0]))
  const tabs = [
    ['all', t('为你'), 0],
    ['materials', t('资料'), materials.length],
    ['focuses', t('跟进'), work.length],
  ] as const
  const prompt = archived
    ? t('搜索归档资料')
    : view === 'materials'
      ? t('搜索资料')
      : view === 'focuses'
        ? t('搜索跟进事项')
        : t('搜索资料和跟进事项')
  function endSearch() {
    setSearch(undefined)
    requestAnimationFrame(() => searchButton.current?.focus())
  }
  async function change(action: 'archive' | 'restore' | 'pause' | 'resume') {
    if (!current || busy || !window.purin) return
    setBusy(true)
    try {
      await window.purin.forYou({
        connectionRevision: revision,
        action,
        id: current.id,
        version: 'name' in current ? undefined : current.version,
      })
      if ('name' in current) setSelected(undefined)
      await refresh()
    } catch {
      await refresh()
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  const blank = query
    ? t('没有匹配的内容')
    : archived
      ? t('还没有归档的资料。')
      : view === 'focuses'
        ? t('暂时没有跟进中的事项。')
        : view === 'all'
          ? t('资料和跟进事项会出现在这里。')
          : t('准备好的资料会出现在这里。')
  const detail = narrow && !!current
  const backLabel = detail ? t('返回列表') : archived ? t('返回为你') : t('返回对话')
  function back() {
    if (detail) setSelected(undefined)
    else onNavigate(archived ? 'for-you' : 'chat')
  }
  const content = (
    <section className="for-you" aria-label={t('为你')} data-detail={detail}>
      <div className="support-list">
        <header className="support-bar">
          {searching ? (
            <>
              <div className="support-search">
                <Search aria-hidden="true" />
                <input
                  ref={searchInput}
                  aria-label={prompt}
                  placeholder={prompt}
                  value={search.text}
                  onChange={(event) =>
                    setSearch({ archived, text: event.target.value })
                  }
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return
                    if (event.key === 'Escape') endSearch()
                    if (event.key === 'Enter' && firstMatch)
                      setSelected(firstMatch.id)
                  }}
                />
                {search.text && (
                  <button
                    aria-label={t('清除搜索')}
                    onClick={() => {
                      setSearch({ archived, text: '' })
                      searchInput.current?.focus()
                    }}
                  >
                    <X />
                  </button>
                )}
              </div>
              <button className="cancel-search" onClick={endSearch}>
                {t('取消')}
              </button>
            </>
          ) : (
            <>
              {archived || !data || !connected ? (
                <h1>{archived ? t('已归档') : t('为你')}</h1>
              ) : (
                <div
                  className="support-tabs"
                  role="group"
                  aria-label={t('筛选内容')}
                >
                  {tabs.map(([id, label, count]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={view === id}
                      onClick={() => {
                        setView(id)
                        setSelected(undefined)
                      }}
                    >
                      {label}
                      {count > 0 && <span>{count}</span>}
                    </button>
                  ))}
                </div>
              )}
              {connected && data && (
                <button
                  ref={searchButton}
                  className="open-search"
                  title={prompt}
                  aria-label={prompt}
                  onClick={() => setSearch({ archived, text: '' })}
                >
                  <Search />
                </button>
              )}
            </>
          )}
        </header>
        <div className="support-results" key={archived ? 'archive' : view}>
          {!connected ? (
            <button onClick={settings}>{t('请先连接设备')}</button>
          ) : !data ? (
            error ? (
              <button onClick={refresh}>{t('读取失败，点击重试')}</button>
            ) : (
              <p>{t('正在读取…')}</p>
            )
          ) : (
            <>
              {error && (
                <button onClick={refresh}>{t('操作失败，点击刷新')}</button>
              )}
              {!firstMatch && <p role="status">{blank}</p>}
              {papers.map(([i, item]) => (
                <button
                  key={item.id}
                  className="support-row paper"
                  data-alternate={i % 2 === 1}
                  aria-pressed={current?.id === item.id}
                  onClick={() => setSelected(item.id)}
                >
                  <span className="cover">
                    {i % 2 ? <BookOpen /> : <FileText />}
                  </span>
                  <span className="support-copy">
                    <b>{title(item)}</b>
                    <span>{item.summary}</span>
                    <small>
                      {stamp().format(Date.parse(item.created_at))}
                      {!item.read && <i aria-label={t('未查看')} />}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
              {focuses.length > 0 && (
                <>
                  {view === 'all' && <h3>{t('正在跟进')}</h3>}
                  {focuses.map(([i, item]) => (
                    <button
                      key={item.id}
                      className="support-row focus-row"
                      data-alternate={i % 2 === 1}
                      aria-pressed={current?.id === item.id}
                      onClick={() => setSelected(item.id)}
                    >
                      <span className="cover">
                        <Target />
                      </span>
                      <span className="support-copy">
                        <b>{item.goal}</b>
                        <span>
                          {item.status === 'paused' ||
                          (!item.standalone && !data.enabled)
                            ? t('已暂停')
                            : item.next_step}
                        </span>
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
                </>
              )}
            </>
          )}
        </div>
      </div>
      {current && (
        <div className="support-reader" key={current.id}>
          {error && (
            <button onClick={refresh}>{t('操作失败，点击刷新')}</button>
          )}
          {'name' in current ? (
            <Reader
              key={current.version}
              item={current}
              revision={revision}
              markRead={markRead}
              bring={bring}
              busy={busy}
              archive={() => change(archived ? 'restore' : 'archive')}
            />
          ) : (
            <>
              <article>
                <small>
                  {current.status === 'paused' ||
                  (!current.standalone && !data?.enabled)
                    ? t('已暂停')
                    : t('正在跟进')}
                </small>
                <h2>{current.goal}</h2>
                <h3>{t('下一步')}</h3>
                <MarkdownBody text={current.next_step} />
              </article>
              <footer>
                <button
                  className="support-primary"
                  onClick={() => bring(current.goal + '\n' + current.next_step)}
                >
                  <MessageCircle />
                  {t('带到对话')}
                </button>
                <button
                  disabled={busy || (!current.standalone && !data?.enabled)}
                  onClick={() =>
                    change(current.status === 'paused' ? 'resume' : 'pause')
                  }
                >
                  {current.status === 'paused' ? <Play /> : <Pause />}
                  {current.status === 'paused' ? t('恢复跟进') : t('暂停跟进')}
                </button>
              </footer>
            </>
          )}
        </div>
      )}
    </section>
  )
  return (
    <>
      <nav className="page-actions" aria-label={t('页面导航')}>
        <button
          type="button"
          className="page-switch"
          aria-label={backLabel}
          title={backLabel}
          onClick={back}
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        {!archived && !detail && (
          <button
            type="button"
            className="page-archive"
            aria-label={t('归档')}
            title={t('归档')}
            onClick={() => onNavigate('archive')}
          >
            <Archive size={18} aria-hidden="true" />
          </button>
        )}
      </nav>
      {content}
    </>
  )
}
