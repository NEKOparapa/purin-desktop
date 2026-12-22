import { t } from '@/lib/i18n'
import { type ReactNode } from 'react'
import { Heart, Settings2 } from 'lucide-react'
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
  const label = unread ? t('打开为你，有未读资料') : t('打开为你')
  return (
    <div className="app-shell" data-page={page}>
      <header className="window-titlebar" aria-label={t('窗口标题栏')} />
      {page === 'chat' && (
        <nav className="page-actions" aria-label={t('页面导航')}>
          <button
            type="button"
            className="page-switch"
            aria-label={label}
            title={label}
            onClick={() => onNavigate('for-you')}
          >
            <Heart size={20} aria-hidden="true" />
            {t('为你')}
            {unread && <span className="support-unread" aria-hidden="true" />}
          </button>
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
        </nav>
      )}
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
