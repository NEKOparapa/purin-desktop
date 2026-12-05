import { RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { CodingConnectorState } from '@/lib/desktop'
import { t } from '@/lib/i18n'

const setup = {
  coding_claude: '安装 Claude Code，在终端运行 claude auth login 完成登录。',
  coding_codex: '安装 Codex CLI，运行 codex login 并使用 ChatGPT 账号登录。',
  coding_antigravity:
    '安装 Antigravity CLI，在终端运行 agy 完成首次设置和登录。',
} as const

interface CodingConnectorSettingsProps {
  providers: CodingConnectorState[]
  configured: boolean
  busy: boolean
  refreshing: boolean
  onRefresh: () => void
  onToggle: (provider: CodingConnectorState) => void
}

export function CodingConnectorSettings({
  providers,
  configured,
  busy,
  refreshing,
  onRefresh,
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
        <article className="connector-card" key={provider.id}>
          <div className="connector-card-head">
            <div>
              <div className="connector-card-title">
                <h5>{provider.name}</h5>
                <Badge
                  variant={
                    provider.available && provider.enabled
                      ? 'default'
                      : 'secondary'
                  }
                >
                  {provider.available
                    ? provider.enabled
                      ? t('已启用')
                      : t('已检测到 CLI')
                    : t('未检测到 CLI')}
                </Badge>
              </div>
              <p className="connector-card-meta">{t(setup[provider.id])}</p>
            </div>
            <Button
              type="button"
              variant={provider.enabled ? 'ghost' : 'outline'}
              size="sm"
              aria-label={t(
                provider.enabled ? '关闭 {0}' : '启用 {0}',
                provider.name,
              )}
              disabled={
                busy ||
                !configured ||
                (!provider.enabled && !provider.available)
              }
              onClick={() => onToggle(provider)}
            >
              {provider.enabled ? t('停用') : t('启用')}
            </Button>
          </div>
        </article>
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
