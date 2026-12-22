import { translateKnown, dateFormatter, t, useLanguage } from '@/lib/i18n'
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  CookingPot,
  FileText,
  Paperclip,
  Mic,
  Sun,
} from 'lucide-react'
import { Dialog } from '@/components/ui/dialog'
import { DesktopLayout, type Page } from '@/components/desktop-layout'
import { Mascot } from '@/components/mascot'
import { useTypingActivity } from '@/lib/use-typing-activity'
import { AgentSettings } from '@/components/agent-settings'
import { ForYou } from '@/components/for-you'
import { MarkdownBody } from '@/components/markdown-body'
import { NoticeCard } from '@/components/notice-card'
import { conversationRows, useNoticeFeed } from '@/lib/use-notice-feed'
import type { NoticeAlert } from '@/lib/desktop'
import { QuestionCards } from '@/components/question-cards'
import { VoiceInput } from '@/components/voice-input'
import { Files } from '@/components/history-files'
import { HistoryConnection } from '@/components/history-viewport'
import { DraftAttachments } from '@/components/draft-attachments'
import { maxAttachments, type MaterialDraft } from '@/lib/chat-media'
import { useChatAttachments } from '@/lib/use-chat-attachments'
import { useAgent, type AgentState, type ChatMessage } from '@/lib/desktop'
import './App.css'

const assistantName = 'Purin'
const prompts = [
  { label: '聊聊今天', text: '我想跟你聊聊今天发生的事。', icon: Sun },
  { label: '想想晚饭', text: '今晚吃点什么好呢？', icon: CookingPot },
] as const
const timestamp = dateFormatter({
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const messageErrors: Partial<Record<NonNullable<ChatMessage['status']>, string>> = {
  failed: '处理失败',
  interrupted: '处理已中断',
  missing: '原任务已失效',
  unsent: '发送未确认',
}

function Message({
  message,
  at,
  retry,
}: {
  message: ChatMessage
  at: number
  retry: (id: string) => void
}) {
  const user = message.role === 'user'
  const errorLabel = message.status && messageErrors[message.status]
  return (
    <article
      className={'message ' + message.role}
      aria-label={user ? t('你') : assistantName}
    >
      <div
        className="message-bubble"
        title={Number.isFinite(at) ? timestamp().format(at) : undefined}
      >
        {message.files && <Files files={message.files} />}
        {!message.files &&
          message.documents?.map((doc, i) => (
            <span className="queued-file" key={i}>
              <FileText size={15} />
              {doc.name}
            </span>
          ))}
        {message.images?.map((url, index) => (
          <img
            className="sent-image"
            key={index}
            src={url}
            alt={t('聊天图片 {0}', index + 1)}
          />
        ))}
        {message.text && <MarkdownBody text={message.text} />}
      </div>
      {errorLabel && (
        <footer>
          {translateKnown(errorLabel)} {message.error && translateKnown(message.error)}
          {!message.answerTo && (
            <button onClick={() => retry(message.id)}>
              {message.status === 'unsent' ? t('重试发送') : t('重新提问')}
            </button>
          )}
        </footer>
      )}
    </article>
  )
}

function Chat({
  agent,
  settings,
  visible,
  alert,
  ref,
}: {
  alert: NoticeAlert | null
  ref: React.Ref<(entry: string | MaterialDraft) => void>
  agent: AgentState
  settings: () => void
  visible: boolean
}) {
  const [draft, setDraft] = useState('')
  const activity = useTypingActivity()
  const { attachments, readingFiles, uploading, addFiles, addMaterial, prepareMessage, removeAttachment, clearAttachments } = useChatAttachments()
  const [voiceBusy, setVoiceBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const [sending, setSending] = useState(false)
  const [issue, setIssue] = useState('')
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [atBottom, setAtBottom] = useState(true)
  const follow = useRef(true)
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const compactLine = useRef<HTMLSpanElement>(null)
  const [wraps, setWraps] = useState(false)
  const hasLineBreak = draft.includes('\n')
  const expanded = hasLineBreak || wraps
  const feed = useNoticeFeed(agent.configured, alert)
  const rows = conversationRows(agent.messages, feed.items)
  const hasMessages = rows.length > 0 || agent.hasEarlier
  const lastMessageId = agent.messages.at(-1)?.id
  useImperativeHandle(ref, () => (entry: string | MaterialDraft) => {
    if (typeof entry === 'string') {
      setDraft(old => old ? old + '\n\n' + entry : entry)
    } else {
      if (sending || readingFiles) return setIssue(t('请等待附件处理完成后再试。'))
      try {
        addMaterial(entry)
        setIssue('')
      } catch (error) {
        setIssue(error instanceof Error ? error.message : t('操作失败，请重试。'))
      }
    }
    requestAnimationFrame(() => input.current?.focus())
  }, [sending, readingFiles, addMaterial])
  const olderAnchor = useRef<{ height: number; position: number } | null>(null)

  useLayoutEffect(() => {
    const line = compactLine.current!
    // The probe keeps the width between the buttons even when the editor spans the form.
    const observer = new ResizeObserver(([entry]) => {
      setWraps(
        entry.contentRect.height > parseFloat(getComputedStyle(line).lineHeight),
      )
    })
    observer.observe(line)
    return () => observer.disconnect()
  }, [])

  async function earlier() {
    if (loadingEarlier || !log.current || !window.purin) return
    olderAnchor.current = {
      height: log.current.scrollHeight,
      position: log.current.scrollTop,
    }
    follow.current = false
    setLoadingEarlier(true)
    setIssue('')
    try {
      if (agent.hasEarlier) await window.purin.loadEarlier()
      if (feed.cursor) await feed.load(feed.cursor)
    } catch {
      setIssue(t('无法读取更早消息，请重试。'))
    } finally {
      setLoadingEarlier(false)
    }
  }
  useLayoutEffect(() => {
    if (visible && !loadingEarlier && olderAnchor.current && log.current) {
      const anchor = olderAnchor.current
      log.current.scrollTop =
        anchor.position + log.current.scrollHeight - anchor.height
      olderAnchor.current = null
    } else if (visible && follow.current && log.current)
      log.current.scrollTop = log.current.scrollHeight
  }, [rows.length, lastMessageId, agent.awaitingReply, visible, loadingEarlier, draft, expanded])
  useLayoutEffect(() => {
    if (!feed.target) return
    const card = document.getElementById('card-' + feed.target.id)
    card?.scrollIntoView({ block: 'center' })
    card?.focus({ preventScroll: true })
  }, [feed.target])
  function fillPrompt(text: string) {
    setDraft(text)
    activity.noteInput()
    input.current?.focus()
  }
  async function attach(files: File[]) {
    if (!files.length || readingFiles || sending) return
    setIssue('')
    try {
      await addFiles(files)
    } catch (error) {
      setIssue(
        error instanceof Error ? translateKnown(error.message) : t('附件读取失败，请重新选择。'),
      )
    }
  }
  const canSend =
    (draft.trim() || attachments.length) &&
    !voiceBusy &&
    !readingFiles &&
    !sending
  async function send() {
    if (!canSend) return
    if (!agent.configured || !window.purin) {
      settings()
      return
    }
    setSending(true)
    activity.stop()
    setIssue('')
    follow.current = true
    const text = draft
    try {
      const { images, documents, imageNames } = await prepareMessage(window.purin.uploadChatFile, agent.connectionRevision)
      await window.purin.send(
        text,
        images,
        documents,
        imageNames,
        agent.connectionRevision,
      )
      setDraft((current) => (current === text ? '' : current))
      clearAttachments()
    } catch (error) {
      setIssue(
        error instanceof Error
          ? translateKnown(error.message.replace(/^.*?Error: /, ''))
          : t('发送失败，请重试。'),
      )
    } finally {
      setSending(false)
      input.current?.focus()
    }
  }
  function retry(id: string) {
    window.purin?.retry(id).catch(() => setIssue(t('重试失败，请检查连接。')))
  }
  const status =
    issue || (agent.issue && t('连接异常，将自动重试 · ') + translateKnown(agent.issue))
  return (
    <section
      className="chat"
      data-empty={!hasMessages}
      aria-label={t('与 {0} 对话', assistantName)}
    >
      <button
        className="assistant-avatar"
        type="button"
        aria-label={t('进入桌宠模式')}
        title={window.purin ? t('收起对话，进入桌宠模式') : t('在桌面应用中使用桌宠')}
        disabled={!window.purin}
        onClick={() => {
          void window.purin?.enterPetMode().catch(() =>
            setIssue(t('桌宠暂时无法打开，请再试一次。')),
          )
        }}
      >
        <Mascot
          listening={activity.typing || voiceBusy}
          thinking={sending || agent.awaitingReply}
          replyReceivedAt={agent.replyReceivedAt}
        />
      </button>
      <span className="assistant-name">{assistantName}</span>
      {hasMessages ? (
        <div
          className="message-scroller"
          ref={log}
          role="log"
          aria-label={t('消息记录')}
          onScroll={(event) => {
            const el = event.currentTarget
            const isBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 64
            follow.current = isBottom
            setAtBottom(isBottom)
          }}
        >
          <div className="thread">
            {(agent.hasEarlier || feed.cursor) && (
              <button
                className="earlier-messages"
                disabled={loadingEarlier}
                onClick={earlier}
              >
                {loadingEarlier ? t('正在读取…') : t('加载更早消息')}
              </button>
            )}
            {rows.map((row, i) => {
              const at = Date.parse(row.at ?? '')
              const previous = Date.parse(rows[i - 1]?.at ?? '')
              const showTime =
                Number.isFinite(at) &&
                (!Number.isFinite(previous) ||
                  Math.abs(at - previous) >= 5 * 60_000 ||
                  new Date(at).toDateString() !==
                    new Date(previous).toDateString())
              return (
                <div key={'notice' in row ? 'card-'+row.notice.id : row.message.id}>
                  {showTime && (
                    <time
                      className="chat-timestamp"
                      dateTime={row.at ?? undefined}
                    >
                      {timestamp().format(at)}
                    </time>
                  )}
                  {'notice' in row ? (
                    <NoticeCard item={row.notice} revision={agent.connectionRevision} update={feed.update} />
                  ) : row.message.question ? (
                    <QuestionCards questions={[row.message.question]} />
                  ) : (
                    <HistoryConnection.Provider value={agent.connectionRevision}>
                      <Message message={row.message} at={at} retry={retry} />
                    </HistoryConnection.Provider>
                  )}
                </div>
              )
            })}
            {agent.awaitingReply && (
              <article
                className="message assistant thinking"
                role="status"
                aria-live="polite"
                aria-label={t('{0} 正在思考', assistantName)}
              >
                <div className="message-bubble thinking-bubble">
                  <span className="thinking-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                </div>
              </article>
            )}
          </div>
        </div>
      ) : (
        <h1 className="welcome">{t('今天过得怎么样？')}</h1>
      )}
      <div className="write-area">
        <QuestionCards questions={agent.questions} />
        {hasMessages && !atBottom && (
          <button
            type="button"
            className="jump-to-end"
            aria-label={t('最新消息')}
            title={t('最新消息')}
            onClick={() => {
              if (log.current) log.current.scrollTop = log.current.scrollHeight
            }}
          >
            <ArrowDown size={17} />
          </button>
        )}
        <form
          className={'composer' + (dragging ? ' dragging' : '')}
          data-expanded={expanded}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes('Files')) {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'copy'
              setDragging(true)
            }
          }}
          onDragLeave={(event) => {
            if (!(
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            ))
              setDragging(false)
          }}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            void attach(Array.from(event.dataTransfer.files))
          }}
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <DraftAttachments items={attachments} sending={sending} remove={removeAttachment} />
          <input
            hidden
            type="file"
            ref={picker}
            multiple
            onChange={(event) => {
              void attach(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          <button
            className="composer-tool"
            type="button"
            aria-label={t('添加附件')}
            title={t('添加文件或图片，也可拖入输入框')}
            disabled={
              readingFiles || sending || attachments.length >= maxAttachments
            }
            onClick={() => picker.current?.click()}
          >
            <Paperclip size={19} />
          </button>
          <span className="composer-line" ref={compactLine} aria-hidden="true">
            {hasLineBreak ? '' : draft}
          </span>
          <textarea
            aria-label={t('对话消息')}
            aria-description={t('回车换行，Ctrl + Enter 或 ⌘ + Enter 发送')}
            placeholder={dragging ? t('松开以添加附件') : t('想说点什么？')}
            rows={1}
            ref={input}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              activity.noteInput()
            }}
            onCompositionUpdate={activity.noteInput}
            onBlur={activity.stop}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                (e.ctrlKey || e.metaKey) &&
                !e.shiftKey &&
                !e.altKey &&
                !e.nativeEvent.isComposing &&
                e.nativeEvent.keyCode !== 229
              ) {
                e.preventDefault()
                void send()
              }
            }}
          />
          <div className="composer-actions">
            {visible &&
            window.purin &&
            agent.configured &&
            agent.connectionRevision !== undefined ? (
              <VoiceInput
                revision={agent.connectionRevision}
                transcribe={window.purin.transcribe}
                onBusy={setVoiceBusy}
                onError={setIssue}
                onText={(text) => {
                  setDraft(
                    (current) =>
                      current +
                      (current && !/\s$/.test(current) ? ' ' : '') +
                      text,
                  )
                  input.current?.focus()
                }}
              />
            ) : (
              <button
                type="button"
                className="composer-tool"
                title={t('连接设备后使用语音输入')}
                aria-label={t('语音输入')}
                onClick={settings}
              >
                <Mic size={19} />
              </button>
            )}
            <button
              className="send-button"
              type="submit"
              aria-label={t('发送对话消息')}
              aria-keyshortcuts="Control+Enter Meta+Enter"
              title={t('发送消息（Ctrl + Enter 或 ⌘ + Enter）')}
              disabled={!canSend}
            >
              <ArrowUp size={19} strokeWidth={2} />
            </button>
          </div>
        </form>
        {uploading && (
          <p className="upload-status" role="status">
            {t('正在上传并解析 ')}{uploading}…
          </p>
        )}
        {agent.materialIssue && (
          <p className="issue" role="status">
            {t('材料待传 · ')}{translateKnown(agent.materialIssue)}
          </p>
        )}
        {status && (
          <p className="issue" role="status">
            {status}
          </p>
        )}
      </div>
      {!hasMessages && (
        <div className="prompt-list" aria-label={t('聊天话题')} role="group">
          {prompts.map(({ label, text, icon: Icon }) => (
            <button type="button" key={label} onClick={() => fillPrompt(t(text))}>
              <Icon size={15} aria-hidden="true" />
              {t(label)}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export default function App() {
  useLanguage()
  const [page, setPage] = useState<Page>('chat')
  const [panelOpen, setPanelOpen] = useState(false)
  useEffect(() => window.purin?.onPetSettings(() => {
    setPanelOpen(true)
  }), [])
  const [connectionVersion, setConnectionVersion] = useState(0)
  const agent = useAgent()
  const profile = JSON.stringify([agent.url, agent.deviceId, agent.connectionRevision])
  const [alert, setAlert] = useState<(NoticeAlert & { profile: string }) | null>(null)
  const [unread, setUnread] = useState(false)
  const bring = useRef<(entry: string | MaterialDraft) => void>(null)
  useEffect(() => window.purin?.onNotice?.(notice => {
    if (notice.url !== agent.url || notice.deviceId !== agent.deviceId) return
    if (notice.open) {
      setPage('chat')
      setPanelOpen(false)
    }
    setAlert({ ...notice, profile })
  }), [agent.url, agent.deviceId, profile])
  const showSettings = () => setPanelOpen(true)
  return (
    <Dialog open={panelOpen} onOpenChange={setPanelOpen}>
      <DesktopLayout
        page={page}
        unread={unread}
        onNavigate={setPage}
        settings={
          <AgentSettings
            state={agent}
            onConnected={() => setConnectionVersion((version) => version + 1)}
          />
        }
      >
        <main className="workspace">
          <div className="chat-host" hidden={page !== 'chat'}>
            <Chat
              key={profile}
              ref={bring}
              alert={alert?.profile === profile ? alert : null}
              agent={agent}
              settings={showSettings}
              visible={page === 'chat'}
            />
          </div>
          <ForYou
            key={'support-' + profile + '-' + connectionVersion}
            page={page}
            onNavigate={setPage}
            revision={agent.connectionRevision}
            connected={agent.configured}
            onUnread={setUnread}
            settings={showSettings}
            bring={entry => {
              setPage('chat')
              bring.current?.(entry)
            }}
          />
        </main>
      </DesktopLayout>
    </Dialog>
  )
}
