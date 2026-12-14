// Comment thread of one post: GET {permalink}.json -> [postListing, commentListing].
/* eslint-disable @typescript-eslint/no-explicit-any */

export interface CommentNode {
  id: string
  author: string
  score: number
  created_utc: number
  body_md: string
  isOp: boolean
  stickied: boolean
  replies: CommentNode[]
  /** Replies Reddit didn't send ("load more" on the site). */
  more: number
}

export interface Thread {
  comments: CommentNode[]
  /** Top-level comments Reddit didn't send. */
  more: number
  /** The post's live comment count, from the same response (the stored one can be stale or 0). */
  count?: number
}

function parseChildren(listing: any): { nodes: CommentNode[]; more: number } {
  const nodes: CommentNode[] = []
  let more = 0
  for (const c of listing?.data?.children ?? []) {
    if (c.kind === 'more') {
      more += Number(c.data?.count) || c.data?.children?.length || 0
    } else if (c.kind === 't1') {
      const d = c.data ?? {}
      const sub = d.replies ? parseChildren(d.replies) : { nodes: [], more: 0 }
      nodes.push({
        id: String(d.id ?? ''),
        author: d.author ?? '[deleted]',
        score: Number(d.score) || 0,
        created_utc: Number(d.created_utc) || 0,
        body_md: d.body ?? '',
        isOp: !!d.is_submitter,
        stickied: !!d.stickied,
        replies: sub.nodes,
        more: sub.more,
      })
    }
  }
  return { nodes, more }
}

export function parseThread(json: any): Thread {
  const listing = Array.isArray(json) ? json[1] : null
  const { nodes, more } = parseChildren(listing)
  const live = Array.isArray(json) ? json[0]?.data?.children?.[0]?.data?.num_comments : undefined
  return { comments: nodes, more, count: typeof live === 'number' ? live : undefined }
}

/** Every comment in a thread, replies included. */
export function countComments(nodes: CommentNode[]): number {
  return nodes.reduce((n, c) => n + 1 + countComments(c.replies), 0)
}
