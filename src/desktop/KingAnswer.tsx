import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { keepUrl, linkTarget } from '../components/messageLinks'
import { api, reportError } from './client'

function AnswerLink({ href, children }: { href?: string; children?: React.ReactNode }) {
  const target = linkTarget(href)
  if (target.kind === 'web') return <a href={href} target="_blank" rel="noreferrer">{children}</a>
  if (target.kind === 'text') return <span>{children}</span>
  return <a href={href} title={`Open ${target.path}`} onClick={event => { event.preventDefault(); api('/preview/show', { path: target.path }).catch(reportError) }}>{children}</a>
}

/** King's answer with its lists, code and links. Loaded with the first answer; until then the plain text shows. */
export default memo(function KingAnswer({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={keepUrl} components={{ img: () => null, a: ({ href, children }) => <AnswerLink href={href}>{children}</AnswerLink> }}>{text}</ReactMarkdown>
})
