import { memo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import './markdown-body.css'

const plugins = [remarkGfm]

function webUrl(value: string) {
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return ''
  const url = new URL(value)
  return url.username || url.password ? '' : url.href
}

const components: Components = {
  a: ({ href, children }) =>
    href ? (
      <a href={href} title={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <>{children}</>
    ),
  // Untrusted Markdown must not initiate image requests. Chat attachments
  // are handled separately by the existing media viewer.
  img: ({ alt, src }) =>
    src ? (
      <a href={src} title={src} target="_blank" rel="noopener noreferrer">
        {alt || src}
      </a>
    ) : (
      <>{alt}</>
    ),
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
}

export const MarkdownBody = memo(function MarkdownBody({
  text,
}: {
  text: string
}) {
  return (
    <div className="md-body">
      <Markdown
        components={components}
        remarkPlugins={plugins}
        urlTransform={webUrl}
      >
        {text}
      </Markdown>
    </div>
  )
})
