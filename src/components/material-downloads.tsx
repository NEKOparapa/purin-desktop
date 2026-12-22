import { useEffect, useState } from 'react'
import { Download, File, FileArchive, FileVideo, Pause, Play } from 'lucide-react'
import type { DownloadProgress, MaterialFile } from '@/lib/desktop'
import { t } from '@/lib/i18n'

type Source = {id: string; revision?: number}

function fileSize(bytes: number) {
  const unit = Math.min(4, Math.floor(Math.log2(Math.max(1, bytes)) / 10))
  return Number((bytes / 1024 ** unit).toFixed(1)) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][unit]
}

function FileRow({id, revision, file}: Source & {file: MaterialFile}) {
  const [progress, setProgress] = useState<DownloadProgress>({state: 'idle', received: 0})
  const [generation, refresh] = useState(0)
  const running = progress.state === 'running'
  const paused = progress.state === 'paused'
  const failed = progress.state === 'failed'
  const saved = progress.state === 'saved'
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const p = await window.purin!.materialDownload({id, revision, file, action:'status'})
        if (!active) return
        setProgress(p)
        if (p.state === 'running') timer = setTimeout(poll, 350)
      } catch {
        if (active) setProgress({state:'failed',received:0})
      }
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [id, revision, file, generation])
  function toggle() {
    if (!window.purin) return
    void window.purin.materialDownload({id, revision, file, action:running ? 'pause' : 'start'})
      .then(setProgress, () => setProgress({state:'failed',received:0}))
    refresh(n => n + 1)
  }
  const percent = Math.floor(100 * progress.received / Math.max(1,file.size))
  const state = saved ? t('已保存') : failed ? t('下载失败，请重试') : paused ? t('已暂停') :
    running ? percent === 100 ? t('正在校验…') : percent + '%' : ''
  const FileIcon = /\.(mp4|mov|webm|mkv|avi)$/i.test(file.name) ? FileVideo :
    /\.(zip|7z|tar|gz|rar)$/i.test(file.name) ? FileArchive : File
  const Action = running ? Pause : paused ? Play : Download
  return (
    <div className="material-file">
      <FileIcon aria-hidden="true" />
      <div>
        <strong>{file.name}</strong>
        <small data-error={failed}>{[fileSize(file.size),state].filter(Boolean).join(' · ')}</small>
        {(running || paused) && <progress aria-label={file.name} value={percent} max={100} />}
      </div>
      <button type="button" onClick={toggle}>
        <Action aria-hidden="true" />
        {running ? t('暂停') : paused ? t('继续下载') : failed ? t('重试') : saved ? t('再次下载') : t('下载')}
      </button>
    </div>
  )
}

export function MaterialDownloads({files, ...source}: Source & {files: MaterialFile[]}) {
  if (!files.length) return null
  return (
    <section className="material-downloads" aria-label={t('附件')}>
      <h3>{t('附件')} · {files.length}</h3>
      {files.map(file => <FileRow key={file.id} file={file} {...source} />)}
    </section>
  )
}
