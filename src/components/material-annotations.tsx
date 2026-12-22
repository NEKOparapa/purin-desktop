import { useEffect, useRef, useState, type RefObject } from 'react'
import { MessageSquarePlus, Pencil, Trash2 } from 'lucide-react'
import type {
  AnnotationChange,
  Material,
  MaterialAnnotation,
} from '@/lib/desktop'
import { dateFormatter, t } from '@/lib/i18n'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog'
import './material-annotations.css'

const stamp = dateFormatter({
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

type Source = { item: Material; revision?: number }

export function AnnotationButton({
  item,
  revision,
  body,
  disabled,
}: Source & { body: RefObject<HTMLDivElement | null>; disabled: boolean }) {
  const [quote, setQuote] = useState('')
  function capture() {
    const selection = window.getSelection()
    setQuote(
      selection &&
        body.current?.contains(selection.anchorNode) &&
        body.current.contains(selection.focusNode)
        ? selection.toString().trim()
        : '',
    )
  }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          onPointerDown={capture}
          onClick={(event) => {
            if (event.detail === 0) capture()
          }}
        >
          <MessageSquarePlus />
          {t('批注')}
        </button>
      </DialogTrigger>
      <DialogContent className="detail-dialog material-notes">
        <DialogTitle>{t('批注')}</DialogTitle>
        <DialogDescription>{item.name}</DialogDescription>
        <Notes item={item} revision={revision} quote={quote} />
      </DialogContent>
    </Dialog>
  )
}

function Notes({ item, revision, quote }: Source & { quote: string }) {
  const [notes, setNotes] = useState<MaterialAnnotation[]>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState<MaterialAnnotation>()
  const [deleting, setDeleting] = useState<string>()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const excerpt = editing?.quote ?? quote
  const tooLong = [...excerpt].length > 8000
  useEffect(() => {
    let active = true
    window.purin
      ?.forYou({
        connectionRevision: revision,
        id: item.id,
        action: 'annotations',
      })
      .then((result) => {
        if (active) setNotes(result.annotations)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [item.id, revision, attempt])

  function edit(note?: MaterialAnnotation) {
    setEditing(note)
    setDeleting(undefined)
    setDraft(note?.text ?? '')
    setError('')
    input.current?.focus()
    input.current?.scrollIntoView({ block: 'nearest' })
  }
  async function change(update: AnnotationChange) {
    if (busy || !window.purin) return
    setBusy(true)
    setError('')
    try {
      const result = await window.purin.forYou({
        connectionRevision: revision,
        id: item.id,
        action: 'annotations',
        change: update,
      })
      setNotes(result.annotations)
      setDeleting(undefined)
      if (update.action !== 'delete') edit()
    } catch (reason) {
      setError(
        String(reason).includes('HTTP 409')
          ? t('资料或批注已更新，请重新打开查看。')
          : t('操作失败，请重试。'),
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!draft.trim() || !notes || tooLong || busy) return
          void change(
            editing
              ? {
                  action: 'edit',
                  annotation_id: editing.id,
                  version: editing.version,
                  text: draft.trim(),
                }
              : {
                  action: 'add',
                  version: item.version ?? 1,
                  quote,
                  text: draft.trim(),
                },
          )
        }}
      >
        {tooLong ? (
          <p role="alert">{t('选中的文字太长，请缩短到 8000 字以内。')}</p>
        ) : (
          excerpt && <blockquote>{excerpt}</blockquote>
        )}
        <textarea
          ref={input}
          aria-label={editing ? t('编辑批注') : t('批注')}
          placeholder={t('写下批注…')}
          disabled={busy}
          maxLength={4000}
          rows={4}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="note-actions">
          {editing && (
            <button type="button" disabled={busy} onClick={() => edit()}>
              {t('取消')}
            </button>
          )}
          <button
            type="submit"
            className="note-save"
            disabled={busy || !notes || !draft.trim() || tooLong}
          >
            {t('保存批注')}
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {failed ? (
        <div role="alert">
          {t('无法读取批注，请检查连接和服务端版本。')}
          <button
            onClick={() => {
              setFailed(false)
              setAttempt((n) => n + 1)
            }}
          >
            {t('重试')}
          </button>
        </div>
      ) : !notes ? (
        <small>{t('正在读取…')}</small>
      ) : (
        !notes.length &&
        !quote && <small>{t('选中文字后点「批注」，可以引用原文。')}</small>
      )}
      {notes?.map((note) => (
        <section key={note.id} className="material-note">
          <div className="note-actions">
            <small>
              {stamp().format(Date.parse(note.updated_at))}
              {note.quote &&
                note.material_version !== (item.version ?? 1) &&
                ' · ' + t('旧版摘录')}
            </small>
            <button
              aria-label={t('编辑批注')}
              title={t('编辑批注')}
              disabled={busy || !!editing || !!draft.trim()}
              onClick={() => edit(note)}
            >
              <Pencil size={15} />
            </button>
            <button
              aria-label={t('删除批注')}
              title={t('删除批注')}
              disabled={busy || !!editing}
              onClick={() => setDeleting(note.id)}
            >
              <Trash2 size={15} />
            </button>
          </div>
          {note.quote && <blockquote>{note.quote}</blockquote>}
          <p>{note.text}</p>
          {deleting === note.id && (
            <div className="note-actions">
              <small>{t('确定删除这条批注吗？')}</small>
              <button disabled={busy} onClick={() => setDeleting(undefined)}>
                {t('取消')}
              </button>
              <button
                className="note-delete"
                disabled={busy}
                onClick={() =>
                  change({
                    action: 'delete',
                    annotation_id: note.id,
                    version: note.version,
                  })
                }
              >
                {t('删除')}
              </button>
            </div>
          )}
        </section>
      ))}
    </>
  )
}
