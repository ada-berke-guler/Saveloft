import { describe, expect, it } from 'vitest'
import { countComments, parseThread } from '../src/reddit/comments'

const t1 = (id: string, body: string, replies: unknown = '', extra: Record<string, unknown> = {}) => ({
  kind: 't1',
  data: { id, author: 'u_' + id, score: 3, created_utc: 1700000000, body, replies, ...extra },
})
const listing = (...children: unknown[]) => ({ kind: 'Listing', data: { children } })

describe('parseThread', () => {
  it('gives one entry per top-level comment with nested replies and more-counts', () => {
    const json = [
      listing({ kind: 't3', data: {} }),
      listing(
        t1('a', 'top A', listing(t1('a1', 'reply', listing(t1('a1x', 'deep'))), { kind: 'more', data: { count: 4, children: ['x'] } }), { is_submitter: true }),
        t1('b', 'top B'),
        { kind: 'more', data: { count: 12, children: ['p', 'q'] } },
      ),
    ]
    const t = parseThread(json)
    expect(t.comments.map((c) => c.id)).toEqual(['a', 'b'])
    expect(t.more).toBe(12)
    expect(t.comments[0]).toMatchObject({ isOp: true, more: 4, body_md: 'top A' })
    expect(t.comments[0].replies[0].replies[0].body_md).toBe('deep')
    expect(countComments(t.comments)).toBe(4)
  })

  it('survives odd replies', () => {
    expect(parseThread(null)).toEqual({ comments: [], more: 0 })
    expect(parseThread([listing(), listing()])).toEqual({ comments: [], more: 0 })
  })
})
