// Builds post.md for an item.
import type { Item } from '../types'
import { countComments, type CommentNode, type Thread } from '../reddit/comments'

function commentLines(c: CommentNode, depth: number, out: string[]) {
  const q = '> '.repeat(depth)
  const date = new Date(c.created_utc * 1000).toISOString().slice(0, 10)
  out.push(`${q}**u/${c.author}**${c.isOp ? ' (OP)' : ''} · ${c.score} points · ${date}`, q.trimEnd())
  for (const line of (c.body_md || '').split('\n')) out.push(`${q}${line}`.trimEnd())
  out.push(q.trimEnd())
  for (const r of c.replies) commentLines(r, depth + 1, out)
  if (c.more) out.push(`${'> '.repeat(depth + 1)}_${c.more} more replies not loaded_`, q.trimEnd())
}

/** Comment section for post.md: top-level comments with their replies quoted underneath. */
export function commentsMarkdown(thread: Thread): string {
  const out: string[] = [`## Comments (${countComments(thread.comments)})`, '']
  for (const c of thread.comments) {
    commentLines(c, 0, out)
    out.push('---', '')
  }
  if (thread.more) out.push(`_${thread.more} more comments not loaded_`, '')
  return out.join('\n')
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function buildMarkdown(item: Item, mediaFiles: string[] = [], thread?: Thread): string {
  const d: any = (item.raw as any)?.data ?? {}
  const date = new Date(item.created_utc * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
  const lines: string[] = []

  if (item.kind === 'comment') {
    const postLink = d.link_permalink ?? item.url
    lines.push(`# Comment by u/${item.author}`, '')
    lines.push(`On post: [${item.title || d.link_id || 'parent post'}](${postLink})`, '')
  } else {
    lines.push(`# ${item.title}`, '')
  }

  lines.push(`- Subreddit: r/${item.subreddit}`)
  lines.push(`- Author: u/${item.author}`)
  lines.push(`- Posted: ${date}`)
  lines.push(`- Score: ${item.score}${item.kind === 'post' ? `, comments: ${item.num_comments}` : ''}`)
  lines.push(`- Type: ${item.type}${item.over_18 ? ' (NSFW)' : ''}${item.status === 'deleted_on_reddit' ? ' (deleted/removed on Reddit)' : ''}`)
  lines.push(`- Permalink: ${item.permalink}`)
  if (d.crosspost_parent_list?.[0]) {
    const p = d.crosspost_parent_list[0]
    lines.push(`- Crosspost of: https://www.reddit.com${p.permalink} (r/${p.subreddit}, u/${p.author})`)
  }
  if (item.media.externalUrl && (item.type === 'link' || item.media.external)) {
    const site = item.media.external ? ` (${item.media.external.site})` : ''
    lines.push(`- External link${site}: ${item.media.externalUrl}`)
  }
  if (mediaFiles.length) lines.push(`- Media files: ${mediaFiles.join(', ')}`)
  lines.push('', '---', '')

  const body = item.body_md || (d.crosspost_parent_list?.[0]?.selftext ?? '')
  if (body) lines.push(body, '')

  const captions = item.media.originals.map((o, i) => (o.caption ? `${mediaFiles[i] ?? i + 1}: ${o.caption}` : '')).filter(Boolean)
  if (captions.length) lines.push('## Captions', '', ...captions.map((c) => `- ${c}`), '')
  if (thread) lines.push(commentsMarkdown(thread))

  return lines.join('\n')
}
