// Shared helpers for long-running jobs (sync, bulk unsave, import, downloads).
import { reactive } from 'vue'
import { db, getSetting, setSetting } from '../db'
import type { Item } from '../types'
import { normalize, PARSER_VERSION } from '../reddit/parse'
import { queue } from '../reddit/api'

export interface JobState {
  id: string
  name: string
  progress: string
  done: number
  total?: number
  running: boolean
  cancelled: boolean
  error?: string
  finishedAt?: number
}

export const jobs = reactive<JobState[]>([])

let seq = 0
export function startJob(name: string, total?: number): JobState {
  const job = reactive<JobState>({ id: `job${++seq}_${Date.now()}`, name, progress: 'starting…', done: 0, total, running: true, cancelled: false })
  jobs.unshift(job)
  if (jobs.length > 20) jobs.splice(20)
  return job
}

export function cancelJob(job: JobState) {
  job.cancelled = true
  queue.cancelJob(job.id)
  job.progress += ' (cancelling…)'
}

export function finishJob(job: JobState, error?: unknown) {
  job.running = false
  job.finishedAt = Date.now()
  if (error && !job.cancelled) job.error = error instanceof Error ? error.message : String(error)
  if (job.cancelled) job.progress = `Cancelled after ${job.done}${job.total ? ` / ${job.total}` : ''}`
}

/** Merge a raw Reddit thing into the DB, keeping local state (source, saved_index). */
export function mergeThing(
  existing: Item | undefined,
  thing: { kind: string; data: unknown },
  defaults: Pick<Item, 'source' | 'saved_index'>,
): Item {
  const n = normalize(thing as { kind: string; data: never })
  const { deleted, savedOnReddit, ...fields } = n
  void savedOnReddit
  const item: Item = {
    ...fields,
    // keep text from an earlier fetch if Reddit now shows [deleted]/[removed]
    body_md: deleted && existing?.body_md && !/^\[(deleted|removed)\]$/.test(existing.body_md) ? existing.body_md : fields.body_md,
    title: fields.title || existing?.title || '',
    source: existing?.source ?? defaults.source,
    saved_index: existing?.saved_index ?? defaults.saved_index,
    status: deleted ? 'deleted_on_reddit' : 'saved',
    needs_details: false,
    tags: existing?.tags,
  }
  return item
}

export async function putItems(items: Item[]) {
  await db.items.bulkPut(items)
}

/** Re-classify stored posts from their raw JSON when the parser changed (e.g. new external-site support). */
export async function reparseIfNeeded(): Promise<number> {
  const v = await getSetting<number>('parser_version', 1)
  if (v >= PARSER_VERSION) return 0
  const all = await db.items.toArray()
  const updated = all
    .filter((i) => i.kind === 'post' && i.raw)
    .map((i) => {
      const n = normalize(i.raw as { kind: string; data: never })
      return { ...i, type: n.type, media: n.media, thumb: n.thumb, thumb_lg: n.thumb_lg }
    })
  await db.items.bulkPut(updated)
  await setSetting('parser_version', PARSER_VERSION)
  return updated.length
}
