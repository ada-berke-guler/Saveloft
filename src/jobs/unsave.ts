// 4.4 Unsave / re-save, one request at a time through the shared queue (writes: 1 per 3–5 s).
import { db, logAction } from '../db'
import { setSaved } from '../reddit/api'
import { CancelledError } from '../reddit/queue'
import { finishJob, startJob, type JobState } from './common'
import { dropFolderLinks } from './folders'

export async function runSetSaved(ids: string[], save: boolean, onItemDone?: (id: string) => void): Promise<JobState> {
  const verb = save ? 'Re-save' : 'Unsave'
  const job = startJob(`${verb} ${ids.length} item${ids.length === 1 ? '' : 's'}`, ids.length)
  let failed = 0
  try {
    for (const id of ids) {
      if (job.cancelled) break
      job.progress = `${verb} ${job.done + 1} / ${ids.length}${failed ? `, ${failed} failed` : ''}`
      try {
        await setSaved(id, save, job.id)
        // The library holds saved items only: an unsaved item leaves it. A re-saved one
        // is back at the top of Reddit's saved list, so the next Sync brings it in again.
        if (!save) {
          await db.items.delete(id)
          await dropFolderLinks([id])
        }
        await logAction({ action: save ? 'save' : 'unsave', itemId: id, ok: true })
        onItemDone?.(id)
      } catch (e) {
        if (e instanceof CancelledError) break
        failed++
        await logAction({ action: save ? 'save' : 'unsave', itemId: id, ok: false, detail: String(e) })
        // A refusal from Reddit is unexpected: stop the whole job rather than hammering on.
        throw e
      }
      job.done++
    }
    job.progress = `${verb}: ${job.done} / ${ids.length} done`
    finishJob(job)
  } catch (e) {
    finishJob(job, e)
  }
  return job
}
