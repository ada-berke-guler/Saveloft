// 4.1 Sync saved items from the listing (most recent ~1000 only — Reddit's limit).
import { db, getSetting, logAction, setSetting } from '../db'
import { getMe, savedPage } from '../reddit/api'
import { CancelledError } from '../reddit/queue'
import { finishJob, mergeThing, putItems, startJob, type JobState } from './common'
import { pruneFolderLinks } from './folders'

const LISTING_CAP = 1000

interface FullSyncState {
  after: string | null
  page: number
  count: number
  startedAt: number
  username: string
}

async function estimatePages(): Promise<number> {
  const n = await db.items.where('source').equals('listing').count()
  return Math.min(10, Math.max(1, Math.ceil(n / 100)))
}

/**
 * Walk the whole saved listing: adds new items, refreshes known ones, fixes the order and drops
 * items that are no longer saved. Persists its cursor after every page, so an interrupted run resumes.
 */
export async function runSync(): Promise<JobState> {
  const job = startJob('Sync')
  try {
    const me = await getMe(true, job.id)
    await fullSync(job, me.name)
    await logAction({ action: 'sync', ok: true, detail: `${job.name}: ${job.progress}` })
    finishJob(job)
  } catch (e) {
    if (!(e instanceof CancelledError)) await logAction({ action: 'sync', ok: false, detail: String(e) })
    finishJob(job, e)
  }
  return job
}

async function fullSync(job: JobState, username: string) {
  let state = await getSetting<FullSyncState | null>('full_sync_state', null)
  if (!state || state.username !== username) {
    state = { after: null, page: 0, count: 0, startedAt: Date.now(), username }
  }
  await setSetting('full_sync_state', state)
  const est = Math.max(await estimatePages(), state.page + 1)

  while (!job.cancelled) {
    job.progress = `Page ${state.page + 1} / ~${est}, ${state.count} items`
    const listing = await savedPage(username, state.after, `saved listing page ${state.page + 1}`, job.id)
    const children = listing.data.children
    const existing = await db.items.bulkGet(children.map((c) => c.data.name as string))
    const items = children.map((c, i) => {
      const it = mergeThing(existing[i], c, { source: 'listing', saved_index: 0 })
      it.saved_index = state!.count + i // listing order is authoritative
      it.last_seen_listing = state!.startedAt
      return it
    })
    await putItems(items)
    state.count += items.length
    state.page++
    state.after = listing.data.after
    job.done = state.count
    await setSetting('full_sync_state', state) // checkpoint after every page
    if (!state.after) break
  }
  if (job.cancelled) {
    job.progress = `Paused at page ${state.page}, ${state.count} items. Press Sync to continue.`
    return
  }
  await setSetting('full_sync_state', null)

  // Items the listing no longer shows. Only conclusive if the listing was complete (< 1000 cap).
  // Those were unsaved outside this app, so they leave the library.
  let removed = 0
  if (state.count < LISTING_CAP - 10) {
    const stale = await db.items
      .where('status')
      .equals('saved')
      .filter((it) => it.source === 'listing' && it.last_seen_listing !== state!.startedAt)
      .primaryKeys()
    await db.items.bulkDelete(stale)
    await pruneFolderLinks()
    removed = stale.length
  }
  // CSV-only items keep their place after the listing ones.
  job.progress = `Done: ${state.count} items in listing${state.count >= LISTING_CAP - 10 ? ' (Reddit only lists ~1000; use CSV import for the rest)' : ''}${removed ? `, ${removed} no longer saved, removed` : ''}`
}
