import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { CodingConnectorState } from '@/lib/desktop'
import { t, translateKnown } from '@/lib/i18n'

const signIn = {
  coding_claude: '在终端运行 claude auth login 完成登录。',
  coding_codex: '在终端运行 codex login 并使用 ChatGPT 账号登录。',
  coding_antigravity: '在终端运行 agy 完成首次设置和登录。',
} as const

interface CodingConnectorSettingsProps {
  providers: CodingConnectorState[]
  configured: boolean
  busy: boolean
  refreshing: boolean
  onRefresh: () => void
  onInstall: (id: CodingConnectorState['id']) => Promise<void>
  onToggle: (provider: CodingConnectorState) => void
}

function installErrorMessage(message: string | undefined) {
  if (!message) return t('安装或更新助手失败，请重试。')
  const http = /^下载安装程序失败（HTTP (\d{3})）$/.exec(message)
  if (http) return t('下载安装程序失败（HTTP {0}）', http[1])
  const command = /^安装命令失败（(-?\d+|中断)）(.*)$/.exec(message)
  if (command) return t('安装命令失败（{0}）', translateKnown(command[1])) + command[2]
  return translateKnown(message)
}

function CodingConnectorCard({
  provider,
  configured,
  busy,
  onInstall,
  onToggle,
}: Pick<CodingConnectorSettingsProps, 'configured' | 'busy' | 'onInstall' | 'onToggle'> & {
  provider: CodingConnectorState
}) {
  const [requested, setRequested] = useState<'installing' | 'updating' | null>(null)
  const [requestFailed, setRequestFailed] = useState(false)
  const { id, name, available, enabled, installStatus, installError } = provider
  const working = installStatus === 'installing' || installStatus === 'updating' ? installStatus : requested
  const error = installStatus === 'error' || (!installStatus && requestFailed)

  async function install() {
    if (working) return
    setRequested(available ? 'updating' : 'installing')
    setRequestFailed(false)
    try {
      await onInstall(id)
    } catch {
      setRequestFailed(true)
    } finally {
      setRequested(null)
    }
  }

  return (
    <article className="connector-card" aria-labelledby={id}>
      <div className="connector-card-head">
        <div>
          <div className="connector-card-title">
            <h5 id={id}>{name}</h5>
            <Badge variant={available && enabled ? 'default' : 'secondary'}>
              {available ? (enabled ? t('已启用') : t('已检测到 CLI')) : t('未检测到 CLI')}
            </Badge>
          </div>
          <p className="connector-card-meta">
            {available ? t(signIn[id]) : t('将从官方来源下载并安装命令行工具。')}
          </p>
        </div>
        <div className="connector-card-actions">
          <Button
            type="button"
            variant={available ? 'ghost' : 'outline'}
            size="sm"
            aria-label={working ? undefined : t(available ? '更新 {0}' : '安装 {0}', name)}
            disabled={Boolean(working)}
            onClick={() => void install()}
          >
            {working
              ? t(working === 'updating' ? '正在更新…' : '正在安装…')
              : t(available ? '更新' : '安装')}
          </Button>
          {(available || enabled) && (
            <Button
              type="button"
              variant={enabled ? 'ghost' : 'outline'}
              size="sm"
              aria-label={t(enabled ? '关闭 {0}' : '启用 {0}', name)}
              disabled={busy || !configured || Boolean(working)}
              onClick={() => onToggle(provider)}
            >
              {enabled ? t('停用') : t('启用')}
            </Button>
          )}
        </div>
      </div>
      {!working && error && (
        <p className="issue wrap-anywhere" role="alert">
          {installErrorMessage(installError)}
        </p>
      )}
      {!working && !error && (installStatus === 'installed' || installStatus === 'updated') && (
        <p className="source-feedback" role="status">
          {t(installStatus === 'updated' ? '更新完成。' : '安装完成。')}
        </p>
      )}
    </article>
  )
}

export function CodingConnectorSettings({
  providers,
  configured,
  busy,
  refreshing,
  onRefresh,
  onInstall,
  onToggle,
}: CodingConnectorSettingsProps) {
  return (
    <section
      className="connector-group"
      aria-labelledby="coding-connectors-title"
    >
      <div className="connector-group-header">
        <h4 id="coding-connectors-title">{t('AI助手')}</h4>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t('重新检测')}
          title={t('重新检测')}
          disabled={refreshing || busy}
          onClick={onRefresh}
        >
          <RefreshCw
            aria-hidden="true"
            className={refreshing ? 'motion-safe:animate-spin' : undefined}
          />
        </Button>
      </div>
      {providers.map((provider) => (
        <CodingConnectorCard
          key={provider.id}
          provider={provider}
          configured={configured}
          busy={busy}
          onInstall={onInstall}
          onToggle={onToggle}
        />
      ))}
      <p className="settings-note">
        {configured
          ? t(
              '在对话中告诉 Purin 要使用哪个助手。需要处理本机项目时，在消息里附上项目路径。',
            )
          : t('请先在「设备配对」中连接后端服务，再启用助手。')}
      </p>
    </section>
  )
}
