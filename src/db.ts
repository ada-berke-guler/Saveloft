// IndexedDB via Dexie. Tables: items, downloads, actions_log, settings (PRD section 7).
import Dexie, { type Table } from 'dexie'
import type { ActionLog, DownloadRecord, Folder, FolderLink, Item, SettingRow } from './types'

class SavedDB extends Dexie {
  items!: Table<Item, string>
  downloads!: Table<DownloadRecord, number>
  actions_log!: Table<ActionLog, number>
  settings!: Table<SettingRow, string>
  folders!: Table<Folder, string>
  folder_items!: Table<FolderLink, [string, string]>

  constructor() {
    // Kept from the old project name so existing libraries are not lost.
    super('reddit-saved-manager')
    this.version(1).stores({
      items: 'id, status, subreddit, type, saved_index, source',
      downloads: '++id, itemId, at',
      actions_log: '++id, at, action, itemId',
      settings: 'key',
    })
    // v2: the library only holds saved items and no longer tracks download state.
    this.version(2)
      .stores({})
      .upgrade(async (tx) => {
        await tx.table('items').where('status').equals('unsaved').delete()
        await tx.table('items').toCollection().modify((it: Record<string, unknown>) => {
          delete it.download
          delete it.unsaved_at
          delete it.unsaved_note
        })
      })
    // v3: tags (multi-entry index).
    this.version(3).stores({ items: 'id, status, subreddit, type, saved_index, source, *tags' })
    // v4: folders (local "subreddits") and which items they hold.
    this.version(4).stores({ folders: 'id, name', folder_items: '[folderId+itemId], folderId, itemId' })
  }
}

export const db = new SavedDB()

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key)
  return row ? (row.value as T) : fallback
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value })
}

export async function logAction(entry: Omit<ActionLog, 'at'>): Promise<void> {
  await db.actions_log.add({ at: Date.now(), ...entry })
}
