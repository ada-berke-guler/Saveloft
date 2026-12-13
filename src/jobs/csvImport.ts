// 4.2 Import saved_posts.csv / saved_comments.csv from Reddit's data export (source of truth for "all").
import { CONFIG } from '../config'
import { db, logAction } from '../db'
import { infoByIds } from '../reddit/api'
import { CancelledError } from '../reddit/queue'
import type { Item } from '../types'
import { finishJob, mergeThing, putItems, startJob, type JobState } from './common'
import { dropFolderLinks } from './folders'

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') q = false
      else field += c
    } else if (c === '"') q = true
    else if (c === ',') {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += c
  }
  if (field || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((f) => f.trim()))
}

export interface CsvEntry {
  fullname: string
  permalink: string
}

const COMMENT_PERMALINK = /\/comments\/[a-z0-9]+\/[^/]*\/([a-z0-9]+)\/?(?:[?#].*)?$/i

/** Turn one export CSV into fullnames. Kind comes from the file name, else from the permalink shape. */
export function entriesFromCsv(fileName: string, text: string): CsvEntry[] {
  const rows = parseCsv(text)
  if (!rows.length) return []
  const header = rows[0].map((h) => h.trim().toLowerCase())
  const idCol = header.indexOf('id')
  const linkCol = header.indexOf('permalink')
  if (idCol < 0) throw new Error(`${fileName}: no "id" column (found: ${header.join(', ')})`)
  const fileSaysComments = /comment/i.test(fileName)
  const fileSaysPosts = /post/i.test(fileName)
  const out: CsvEntry[] = []
  for (const r of rows.slice(1)) {
    let id = (r[idCol] ?? '').trim()
    if (!id) continue
    const permalink = linkCol >= 0 ? (r[linkCol] ?? '').trim() : ''
    if (/^t[13]_/.test(id)) {
      out.push({ fullname: id, permalink })
      continue
    }
    id = id.toLowerCase()
    const isComment = fileSaysComments || (!fileSaysPosts && COMMENT_PERMALINK.test(permalink))
    out.push({ fullname: `${isComment ? 't1' : 't3'}_${id}`, permalink })
  }
  return out
}

const CSV_INDEX_BASE = 1_000_000 // CSV-only items sort after the listing ones

function placeholder(e: CsvEntry, index: number): Item {
  const sub = /\/r\/([^/]+)/.exec(e.permalink)?.[1] ?? ''
  const isComment = e.fullname.startsWith('t1_')
  return {
    id: e.fullname,
    kind: isComment ? 'comment' : 'post',
    type: isComment ? 'comment' : 'link',
    subreddit: sub,
    author: '',
    title: '',
    body_md: '',
    permalink: e.permalink.startsWith('http') ? e.permalink : e.permalink ? `https://www.reddit.com${e.permalink}` : '',
    url: '',
    created_utc: 0,
    score: 0,
    num_comments: 0,
    over_18: false,
    media: { originals: [] },
    raw: null,
    source: 'export_csv',
    saved_index: CSV_INDEX_BASE + index,
    status: 'saved',
    needs_details: true,
  }
}

/** Step 1: add placeholders for IDs we don't have yet. Returns how many were new. */
export async function addCsvEntries(entries: CsvEntry[]): Promise<{ added: number; skipped: number }> {
  const existing = await db.items.bulkGet(entries.map((e) => e.fullname))
  const maxCsv = (await db.items.where('source').equals('export_csv').toArray()).reduce((m, it) => Math.max(m, it.saved_index), CSV_INDEX_BASE)
  const seen = new Set<string>()
  const fresh: Item[] = []
  entries.forEach((e, i) => {
    if (existing[i] || seen.has(e.fullname)) return
    seen.add(e.fullname)
    fresh.push(placeholder(e, maxCsv - CSV_INDEX_BASE + 1 + fresh.length))
  })
  await putItems(fresh)
  return { added: fresh.length, skipped: entries.length - fresh.length }
}

export async function pendingDetailsCount(): Promise<number> {
  return db.items.filter((it) => !!it.needs_details).count()
}

/** Step 2: fill in details for every placeholder via api/info.json, 100 per request. Resumable. */
export async function runFillDetails(): Promise<JobState> {
  const pending = await db.items.filter((it) => !!it.needs_details).toArray()
  pending.sort((a, b) => a.saved_index - b.saved_index)
  const job = startJob(`Fetch details for ${pending.length} imported items`, pending.length)
  let deleted = 0
  let unsavedSince = 0
  try {
    for (let i = 0; i < pending.length && !job.cancelled; i += CONFIG.infoBatchSize) {
      const batch = pending.slice(i, i + CONFIG.infoBatchSize)
      const nBatches = Math.ceil(pending.length / CONFIG.infoBatchSize)
      job.progress = `Batch ${i / CONFIG.infoBatchSize + 1} / ${nBatches}, ${job.done} items done`
      const listing = await infoByIds(
        batch.map((b) => b.id),
        `api/info batch ${i / CONFIG.infoBatchSize + 1}/${nBatches}`,
        job.id,
      )
      const byName = new Map(listing.data.children.map((c) => [c.data.name as string, c]))
      const gone: string[] = []
      const out: Item[] = []
      batch.forEach((ph) => {
        const thing = byName.get(ph.id)
        if (!thing) {
          // Reddit returned nothing: deleted, or in a banned/private subreddit. Keep it so I know it existed.
          deleted++
          out.push({ ...ph, status: 'deleted_on_reddit', needs_details: false, last_synced_at: Date.now() })
          return
        }
        const it = mergeThing(ph, thing, { source: 'export_csv', saved_index: ph.saved_index })
        if (it.status === 'deleted_on_reddit') deleted++
        // Unsaved on Reddit since the export: drop it from the library.
        if ((thing.data as { saved?: boolean }).saved === false && it.status !== 'deleted_on_reddit') {
          gone.push(it.id)
          unsavedSince++
          return
        }
        out.push(it)
      })
      await putItems(out)
      if (gone.length) {
        await db.items.bulkDelete(gone)
        await dropFolderLinks(gone)
      }
      job.done += batch.length
    }
    job.progress = `Details fetched for ${job.done} / ${pending.length}${deleted ? `, ${deleted} deleted/removed on Reddit` : ''}${unsavedSince ? `, ${unsavedSince} no longer saved, removed` : ''}`
    await logAction({ action: 'import_csv', ok: true, detail: job.progress })
    finishJob(job)
  } catch (e) {
    if (!(e instanceof CancelledError)) await logAction({ action: 'import_csv', ok: false, detail: String(e) })
    finishJob(job, e)
  }
  return job
}
