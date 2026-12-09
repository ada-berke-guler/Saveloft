// 4.6 Export / import the local library (so a reinstall loses nothing).
import { CONFIG } from '../config'
import { db, logAction } from '../db'
import { saveText } from '../download/files'
import type { Item } from '../types'

function csvCell(v: unknown): string {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function itemsToCsv(items: Item[]): string {
  const head = ['id', 'title', 'subreddit', 'author', 'permalink', 'type', 'status', 'created_utc', 'tags']
  const rows = items.map((it) =>
    [it.id, it.title, it.subreddit, it.author, it.permalink, it.type, it.status, it.created_utc, (it.tags ?? []).join('; ')].map(csvCell).join(','),
  )
  return [head.join(','), ...rows].join('\r\n')
}

export async function exportLibrary(): Promise<string> {
  const items = await db.items.orderBy('saved_index').toArray()
  const [actions_log, downloads] = await Promise.all([db.actions_log.toArray(), db.downloads.toArray()])
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  const base = `${CONFIG.downloadRoot}/_library/library-${stamp}`
  await saveText(`${base}.json`, JSON.stringify({ format: 'saveloft', version: 1, exportedAt: Date.now(), items, actions_log, downloads }), 'application/json')
  await saveText(`${base}.csv`, '﻿' + itemsToCsv(items), 'text/csv')
  return `Exported ${items.length} items to Downloads/${base}.json and .csv`
}

/** Restore from an export file. Items already in the library are kept as they are; missing ones are added. */
export async function importLibrary(file: File): Promise<string> {
  const data = JSON.parse(await file.text())
  if (!['saveloft', 'reddit-saved-manager'].includes(data?.format) || !Array.isArray(data.items)) throw new Error('Not a library export file from this extension')
  // Older exports may hold unsaved items and download state: neither is kept any more.
  const items: Item[] = data.items
    .filter((it: { status?: string }) => it.status !== 'unsaved')
    .map(({ download: _d, unsaved_at: _a, unsaved_note: _n, ...it }: Item & Record<string, unknown>) => it)
  const existing = await db.items.bulkGet(items.map((i) => i.id))
  const fresh = items.filter((_, i) => !existing[i])
  await db.items.bulkPut(fresh)
  if (Array.isArray(data.actions_log) && !(await db.actions_log.count())) {
    await db.actions_log.bulkAdd(data.actions_log.map(({ id: _id, ...rest }: { id?: number }) => rest))
  }
  if (Array.isArray(data.downloads) && !(await db.downloads.count())) {
    await db.downloads.bulkAdd(data.downloads.map(({ id: _id, ...rest }: { id?: number }) => rest))
  }
  const msg = `Imported ${fresh.length} items (${items.length - fresh.length} already present, kept)`
  await logAction({ action: 'import_library', ok: true, detail: msg })
  return msg
}
