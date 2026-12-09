// Tags (collections): your own labels on items, stored lower-case and without duplicates.
import { db } from '../db'

export function normalizeTag(raw: string): string {
  return raw.trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, '-').slice(0, 40)
}

/** Add or remove one tag on many items. Returns the updated items' new tag lists by id. */
export async function changeTag(ids: string[], rawTag: string, add: boolean): Promise<Map<string, string[] | undefined>> {
  const tag = normalizeTag(rawTag)
  const out = new Map<string, string[] | undefined>()
  if (!tag || !ids.length) return out
  await db.items
    .where('id')
    .anyOf(ids)
    .modify((it) => {
      const cur = it.tags ?? []
      const next = add ? (cur.includes(tag) ? cur : [...cur, tag].sort()) : cur.filter((t) => t !== tag)
      it.tags = next.length ? next : undefined
      out.set(it.id, it.tags)
    })
  return out
}
