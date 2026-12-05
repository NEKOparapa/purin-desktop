import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { AppUpdateState } from '@/lib/desktop'
import { t, translateKnown } from '@/lib/i18n'

export function AppUpdateSettings({ manual }: { manual: boolean }) {
  const api = window.purin
  const [update, setUpdate] = useState<AppUpdateState | null>(null)
  const [readFailed, setReadFailed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const revision = useRef(0)

  useEffect(() => {
    if (!api?.getUpdateState) return
    let active = true
    const before = revision.current
    const unsubscribe = api.onUpdateState((next) => {
      revision.current++
      setReadFailed(false)
      setUpdate(next)
    })
    // An update may already have advanced while the initial snapshot was in flight.
    api.getUpdateState().then(
      (next) => {
        if (active && before === revision.current) setUpdate(next)
      },
      () => {
        if (active && before === revision.current) setReadFailed(true)
      },
    )
    return () => {
      active = false
      unsubscribe()
    }
  }, [api])

  const status = update?.status
  const disabled = !api?.getUpdateState || status === 'disabled'
  const canInstall = Boolean(
    update?.latestVersion && (status === 'available' || status === 'error'),
  )
  const inProgress =
    status === 'checking' || status === 'downloading' || status === 'downloaded'
  const failed = readFailed || status === 'error'
  const installLabel = manual ? t('下载安装包') : t(failed ? '重试下载并重启' : '下载并重启')
  const progress =
    update?.progress == null ? undefined : Math.round(update.progress)

  async function act() {
    if (!api || submitting) return
    const before = revision.current
    setSubmitting(true)
    setReadFailed(false)
    try {
      let next: AppUpdateState
      if (!update || readFailed) next = await api.getUpdateState()
      else if (canInstall) next = await api.downloadAndInstallUpdate()
      else next = await api.checkForUpdate()
      if (before === revision.current) setUpdate(next)
    } catch {
      setReadFailed(true)
    } finally {
      setSubmitting(false)
    }
  }

  let message = ''
  if (disabled) message = t('请在已安装的 Purin 桌面应用中检查更新。')
  else if (readFailed) message = t('无法读取更新状态，请重试。')
  else if (!status) message = t('正在读取版本信息…')
  else if (status === 'error')
    message = update.error && update.error !== '更新失败'
      ? t('更新失败。{0}', translateKnown(update.error))
      : t('更新失败，请重试。')
  else if (status === 'checking') message = t('正在检查更新…')
  else if (status === 'current') message = t('已是最新版本。')
  else if (status === 'available' && manual)
    message = t('下载后退出 Purin，打开 DMG，将新版 Purin 拖入“应用程序”完成更新。')
  else if (status === 'downloading')
    message =
      progress == null
        ? t('正在下载更新…')
        : t('正在下载更新，已完成 {0}%', progress)
  else if (status === 'downloaded') message = t('下载完成，正在重启并安装更新…')

  return (
    <section className="connection-card" aria-labelledby="update-title">
      <header className="connection-card-header">
        <div className="connection-card-heading">
          <h4 id="update-title">{t('版本更新')}</h4>
          {update && (
            <span className="connection-platform-tag">
              {t('当前版本 {0}', update.currentVersion)}
            </span>
          )}
        </div>
        {!disabled && (!inProgress || readFailed) && (update || readFailed) && (
          <Button
            type="button"
            size="sm"
            variant={canInstall ? 'default' : 'outline'}
            disabled={submitting}
            onClick={() => void act()}
          >
            {canInstall && !readFailed
              ? installLabel
              : t(failed ? '重试' : '检查更新')}
          </Button>
        )}
      </header>
      {canInstall && update?.latestVersion && (
        <p className="settings-note" role="status">
          {t('可用版本 {0}', update.latestVersion)}
        </p>
      )}
      {message && (
        <p
          className={failed ? 'issue wrap-anywhere' : 'settings-note'}
          role={failed ? 'alert' : 'status'}
        >
          {message}
        </p>
      )}
      {status === 'downloading' && (
        <progress
          aria-label={t('更新下载进度')}
          className="w-full accent-primary"
          max={100}
          value={progress}
        />
      )}
    </section>
  )
}
