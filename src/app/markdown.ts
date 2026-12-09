// Reddit content is untrusted: always sanitize rendered Markdown.
import DOMPurify from 'dompurify'
import { marked } from 'marked'

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  }
})

export function renderMarkdown(md: string): string {
  // Reddit spoilers >!text!< -> visible marker
  const pre = md.replace(/>!([\s\S]+?)!</g, '[spoiler: $1]')
  const html = marked.parse(pre, { async: false, gfm: true, breaks: false }) as string
  return DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'iframe', 'form', 'input'], FORBID_ATTR: ['style'] })
}
