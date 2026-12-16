import type { FolderLink, Item } from '../types'

export const SORT_KEYS = ['saved', 'newest', 'score', 'comments', 'subreddit'] as const
export type SortKey = (typeof SORT_KEYS)[number]

/** Whether the item has a real value for this sort key (CSV placeholders hold zeros; saved comments have no comment count). */
function hasValue(i: Item, key: SortKey): boolean {
  if (key === 'saved' || key === 'subreddit') return true
  if (!i.created_utc) return false
  return key !== 'comments' || i.kind === 'post'
}

/**
 * Sorted copy of the list. Default direction: most recent / highest / A–Z first; `reverse` flips it.
 * Items without a value stay last in both directions, and ties keep the saved order.
 * With `links` (inside a folder) pinned posts stay on top and 'saved' means "added to the folder".
 */
export function sortItems(items: Item[], key: SortKey, reverse: boolean, links?: Map<string, FolderLink> | null): Item[] {
  const dir = reverse ? -1 : 1
  const unpinned = (i: Item) => (links?.get(i.id)?.pinned ? 0 : 1)
  const missing = (i: Item) => (hasValue(i, key) ? 0 : 1)
  const added = (i: Item) => links?.get(i.id)?.added_at ?? 0
  const compare = (a: Item, b: Item): number => {
    switch (key) {
      case 'newest':
        return b.created_utc - a.created_utc
      case 'score':
        return b.score - a.score
      case 'comments':
        return b.num_comments - a.num_comments
      case 'subreddit':
        return a.subreddit.localeCompare(b.subreddit, undefined, { sensitivity: 'base' })
      default:
        return links ? added(b) - added(a) : a.saved_index - b.saved_index
    }
  }
  return [...items].sort(
    (a, b) =>
      unpinned(a) - unpinned(b) ||
      missing(a) - missing(b) ||
      (missing(a) ? 0 : dir * compare(a, b)) ||
      a.saved_index - b.saved_index,
  )
}
