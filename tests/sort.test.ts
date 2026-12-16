import { describe, expect, it } from 'vitest'
import { sortItems } from '../src/app/sort'
import type { FolderLink, Item } from '../src/types'

const item = (id: string, saved_index: number, extra: Partial<Item> = {}) =>
  ({ id, kind: 'post', subreddit: 's', created_utc: 100, score: 0, num_comments: 0, saved_index, ...extra }) as Item
const ids = (items: Item[]) => items.map((i) => i.id).join('')

const items = [
  item('a', 0, { score: 5, num_comments: 9 }),
  item('b', 1, { score: 8, num_comments: 0 }),
  item('c', 2, { score: 1, num_comments: 4 }),
  item('d', 3, { created_utc: 0, needs_details: true }),
  item('e', 4, { kind: 'comment', score: 3 }),
]

describe('sortItems', () => {
  it('sorts by comments both ways, with unknown counts always last', () => {
    expect(ids(sortItems(items, 'comments', false))).toBe('acbde')
    expect(ids(sortItems(items, 'comments', true))).toBe('bcade')
  })

  it('sorts by score both ways, with placeholders last', () => {
    expect(ids(sortItems(items, 'score', false))).toBe('baecd')
    expect(ids(sortItems(items, 'score', true))).toBe('ceabd')
  })

  it('reverses the saved order', () => {
    expect(ids(sortItems(items, 'saved', true))).toBe('edcba')
  })

  it('keeps pinned posts on top of a folder in both directions', () => {
    const links = new Map(items.map((i, n) => [i.id, { folderId: 'f', itemId: i.id, added_at: n, pinned: i.id === 'c' } as FolderLink]))
    expect(ids(sortItems(items, 'saved', false, links))).toBe('cedba')
    expect(ids(sortItems(items, 'saved', true, links))).toBe('cabde')
    expect(ids(sortItems(items, 'score', true, links))).toBe('ceabd')
  })
})
