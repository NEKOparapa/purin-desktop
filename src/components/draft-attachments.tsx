import { t } from '@/lib/i18n'
import { FileText, X } from 'lucide-react'
import type { DraftAttachment } from '@/lib/chat-media'

export function DraftAttachments({ items, sending, remove }: {
  items: DraftAttachment[]
  sending: boolean
  remove: (id: string) => void
}) {
  if (!items.length) return null
  return (
    <div className="draft-images" role="group" aria-label={t('待发送附件')}>
      {items.map(item => (
        <div key={item.id} className={'draft-attachment' + (item.kind === 'image' ? ' with-thumbnail' : '')}>
          {item.kind === 'file' && item.material ? (
            <div className="draft-material" title={item.name}>
              <div className="draft-cover"><FileText size={17} aria-hidden="true" /></div>
              <div>
                <strong>{item.material.title}</strong>
                <small>{item.material.source ? t('{0} 个附件', item.material.source.count) + ' · ' : ''}{item.material.summary || item.name}</small>
              </div>
            </div>
          ) : (
            <>
              {item.kind === 'image'
                ? <img src={item.url} alt={item.name} />
                : <FileText size={21} aria-hidden="true" />}
              <span title={item.name}>{item.name}</span>
            </>
          )}
          <button type="button" disabled={sending} aria-label={t('移除 ') + item.name} onClick={() => remove(item.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
