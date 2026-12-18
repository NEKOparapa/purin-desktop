import { t } from '@/lib/i18n'
import { type ReactNode } from 'react'
import { Archive, ArrowLeft, ChevronLeft, Heart, Settings2 } from 'lucide-react'
import { DialogContent, DialogTrigger } from './ui/dialog'

export type Page = 'chat' | 'for-you' | 'archive'

export function DesktopLayout({
  children,
  page,
  unread,
  onNavigate,
  settings,
}: {
  children: ReactNode
  page: Page
  unread: boolean
  onNavigate: (page: Page) => void
  settings: ReactNode
}) {
  const chat = page === 'chat'
  const archived = page === 'archive'
  const label = chat
    ? unread
      ? t('打开为你，有未读资料')
      : t('打开为你')
    : t('返回对话')
  return (
    <div className="app-shell" data-page={page}>
      <header className="window-titlebar" aria-label={t('窗口标题栏')} />
      <nav className="page-actions" aria-label={t('页面导航')}>
        <button
          type="button"
          className="page-switch"
          aria-label={label}
          title={label}
          onClick={() => onNavigate(chat ? 'for-you' : 'chat')}
        >
          {chat ? (
            <Heart size={20} aria-hidden="true" />
          ) : (
            <ChevronLeft size={20} aria-hidden="true" />
          )}
          {chat ? t('为你') : t('对话')}
          {chat && unread && (
            <span className="support-unread" aria-hidden="true" />
          )}
        </button>
        {chat ? (
          <DialogTrigger asChild>
            <button
              type="button"
              className="page-settings"
              aria-label={t('设置')}
              title={t('设置')}
            >
              <Settings2 size={18} aria-hidden="true" />
            </button>
          </DialogTrigger>
        ) : (
          <button
            type="button"
            className="page-archive"
            aria-label={archived ? t('返回') : t('归档')}
            title={archived ? undefined : t('归档')}
            onClick={() => onNavigate(archived ? 'for-you' : 'archive')}
          >
            {archived ? (
              <>
                <ArrowLeft size={18} aria-hidden="true" />
                {t('返回')}
              </>
            ) : (
              <Archive size={18} aria-hidden="true" />
            )}
          </button>
        )}
      </nav>
      {children}
      <DialogContent
        className="detail-dialog settings-dialog"
        aria-describedby={undefined}
      >
        {settings}
      </DialogContent>
    </div>
  )
}
