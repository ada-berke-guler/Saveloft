// Folders: private, app-only "subreddits" built from saved posts of any subreddit.
// Everything here is local (IndexedDB). Nothing is sent to Reddit; the posts stay where they are.
// Actions that do touch Reddit (unsave, download + unsave) go through the usual jobs.
import { db, logAction } from '../db'
import type { Folder, FolderLink } from '../types'

export const FOLDER_COLORS = ['#c2410c', '#2563eb', '#16a34a', '#9333ea', '#db2777', '#0891b2', '#ca8a04', '#64748b']

export function normalizeFolderName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, 60)
}

function newId(): string {
  return `f_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

export async function createFolder(name: string, description = '', color?: string): Promise<Folder> {
  const n = normalizeFolderName(name)
  if (!n) throw new Error('Folder name is empty')
  const all = await db.folders.toArray()
  if (all.some((f) => f.name.toLowerCase() === n.toLowerCase())) throw new Error(`A folder named "${n}" already exists`)
  const folder: Folder = {
    id: newId(),
    name: n,
    description: description.trim() || undefined,
    color: color ?? FOLDER_COLORS[all.length % FOLDER_COLORS.length],
    created_at: Date.now(),
  }
  await db.folders.add(folder)
  await logAction({ action: 'folder', ok: true, detail: `Created folder "${n}"` })
  return folder
}

export async function updateFolder(id: string, patch: Partial<Pick<Folder, 'name' | 'description' | 'color'>>): Promise<Folder> {
  const cur = await db.folders.get(id)
  if (!cur) throw new Error('Folder not found')
  const next: Folder = { ...cur }
  if (patch.name !== undefined) {
    const n = normalizeFolderName(patch.name)
    if (!n) throw new Error('Folder name is empty')
    const clash = await db.folders.filter((f) => f.id !== id && f.name.toLowerCase() === n.toLowerCase()).count()
    if (clash) throw new Error(`A folder named "${n}" already exists`)
    next.name = n
  }
  if (patch.description !== undefined) next.description = patch.description.trim() || undefined
  if (patch.color !== undefined) next.color = patch.color
  await db.folders.put(next)
  return next
}

/** Deletes the folder only. Its posts stay saved on Reddit and in the library. */
export async function deleteFolder(id: string): Promise<void> {
  const f = await db.folders.get(id)
  await db.transaction('rw', db.folders, db.folder_items, async () => {
    await db.folder_items.where('folderId').equals(id).delete()
    await db.folders.delete(id)
  })
  await logAction({ action: 'folder', ok: true, detail: `Deleted folder "${f?.name ?? id}" (posts kept)` })
}

/** Adds items to a folder. Items already in it keep their date, pin and note. Returns how many were new. */
export async function addToFolder(folderId: string, itemIds: string[]): Promise<number> {
  if (!itemIds.length) return 0
  const keys = itemIds.map((itemId) => [folderId, itemId] as [string, string])
  const existing = await db.folder_items.bulkGet(keys)
  const now = Date.now()
  // Keep the given order: the first one counts as the most recently added.
  const fresh: FolderLink[] = itemIds
    .filter((_, i) => !existing[i])
    .map((itemId, i) => ({ folderId, itemId, added_at: now - i }))
  await db.folder_items.bulkPut(fresh)
  return fresh.length
}

/** Takes items out of a folder (local only: they stay saved on Reddit). */
export async function removeFromFolder(folderId: string, itemIds: string[]): Promise<void> {
  await db.folder_items.bulkDelete(itemIds.map((itemId) => [folderId, itemId] as [string, string]))
}

export async function setPinned(folderId: string, itemIds: string[], pinned: boolean): Promise<void> {
  await db.folder_items
    .where('[folderId+itemId]')
    .anyOf(itemIds.map((i) => [folderId, i]))
    .modify((l) => {
      if (pinned) l.pinned = true
      else delete l.pinned
    })
}

export async function setNote(folderId: string, itemId: string, note: string): Promise<void> {
  const t = note.trim()
  await db.folder_items.where('[folderId+itemId]').equals([folderId, itemId]).modify((l) => {
    if (t) l.note = t.slice(0, 5000)
    else delete l.note
  })
}

/** An item left the library (unsaved): drop it from every folder. */
export async function dropFolderLinks(itemIds: string[]): Promise<void> {
  if (itemIds.length) await db.folder_items.where('itemId').anyOf(itemIds).delete()
}

/** Remove links to items that are no longer in the library (e.g. unsaved outside the app, found by Sync). */
export async function pruneFolderLinks(): Promise<number> {
  const links = await db.folder_items.toArray()
  if (!links.length) return 0
  const ids = [...new Set(links.map((l) => l.itemId))]
  const found = await db.items.bulkGet(ids)
  const gone = ids.filter((_, i) => !found[i])
  await dropFolderLinks(gone)
  return gone.length
}
