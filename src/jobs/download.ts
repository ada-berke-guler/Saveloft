// 4.5 Download items in the highest quality available.
import { db, logAction } from '../db'
import { buildMarkdown } from '../download/markdown'
import { extFor, flatFileName, itemBaseName, itemFolder, safeSegment, saveBlob, saveText, subredditFolder, userFolderDir } from '../download/files'
import { muxVideoAudio } from '../download/mux'
import { resolveExternal } from '../download/external'
import { commentThread, fetchMedia } from '../reddit/api'
import { CancelledError } from '../reddit/queue'
import type { Thread } from '../reddit/comments'
import { parseMpd } from '../reddit/dash'
import type { Item, MediaOriginal } from '../types'
import { finishJob, startJob, type JobState } from './common'

interface Ctx {
  folder: string
  /** Turns a logical file name (post.md, image.jpg, 01.jpg) into the real one in `folder`. */
  name: (file: string) => string
  item: Item
  warnings: string[]
  files: string[]
}

async function record(ctx: Ctx, file: string, ok: boolean, url?: string, bytes?: number, error?: string) {
  await db.downloads.add({ itemId: ctx.item.id, file: `${ctx.folder}/${file}`, url, bytes, ok, error, at: Date.now() })
}

/** Fetch an original, falling back to its secondary URL if the original fails. */
async function fetchOriginal(o: MediaOriginal, ctx: Ctx): Promise<{ blob: Blob; url: string }> {
  try {
    const res = await fetchMedia(o.url)
    return { blob: await res.blob(), url: o.url }
  } catch (e) {
    if (!o.fallbackUrl) throw e
    ctx.warnings.push(`original ${o.url} failed (${(e as Error).message}), used fallback`)
    const res = await fetchMedia(o.fallbackUrl)
    return { blob: await res.blob(), url: o.fallbackUrl }
  }
}

/** `keep`: only these indices (picked by hand); files keep their original numbers (02.jpg, 05.jpg). */
async function saveOriginals(ctx: Ctx, originals: MediaOriginal[], namer: (i: number) => string, keep?: number[]) {
  const width = String(originals.length).length < 2 ? 2 : String(originals.length).length
  const todo = keep ? originals.map((o, i) => [o, i] as const).filter(([, i]) => keep.includes(i)) : originals.map((o, i) => [o, i] as const)
  let failed = 0
  await Promise.all(
    todo.map(async ([o, i]) => {
      try {
        const { blob, url } = await fetchOriginal(o, ctx)
        const name = ctx.name(`${namer(i).replace('{n}', String(i + 1).padStart(width, '0'))}.${extFor(blob.type, url, 'jpg')}`)
        await saveBlob(`${ctx.folder}/${name}`, blob)
        ctx.files[i] = name
        await record(ctx, name, true, url, blob.size)
      } catch (e) {
        failed++
        ctx.warnings.push(`media ${i + 1} failed: ${(e as Error).message}`)
        await record(ctx, ctx.name(namer(i).replace('{n}', String(i + 1).padStart(width, '0'))), false, o.url, undefined, (e as Error).message)
      }
    }),
  )
  ctx.files = ctx.files.filter(Boolean)
  if (failed && failed === todo.length) throw new Error(`all ${failed} media files failed`)
}

async function saveVideo(ctx: Ctx) {
  const v = ctx.item.media.video
  if (!v) throw new Error('no video info on this post')
  let videoUrl: string | undefined
  let audioUrl: string | undefined
  if (v.mpd) {
    try {
      const xml = await (await fetchMedia(v.mpd)).text()
      const pick = parseMpd(xml, v.mpd)
      videoUrl = pick.video?.url
      audioUrl = pick.audio?.url
      console.log('[download] DASH pick', ctx.item.id, pick.video, pick.audio)
    } catch (e) {
      ctx.warnings.push(`DASH manifest failed (${(e as Error).message}), used fallback_url (may lack audio)`)
    }
  }
  if (!videoUrl) {
    videoUrl = v.fallbackUrl
    if (!videoUrl) throw new Error('no video URL found')
    if (!v.mpd && !v.isPreview) ctx.warnings.push('no DASH manifest, used fallback_url (may lack audio)')
  }
  if (v.isPreview) ctx.warnings.push("saved Reddit's own copy of this external video (may be lower quality than the original)")
  const videoBuf = new Uint8Array(await (await fetchMedia(videoUrl)).arrayBuffer())

  if (!audioUrl || v.hasAudio === false) {
    await saveBlob(`${ctx.folder}/${ctx.name('video.mp4')}`, new Blob([videoBuf], { type: 'video/mp4' }))
    ctx.files.push(ctx.name('video.mp4'))
    await record(ctx, ctx.name('video.mp4'), true, videoUrl, videoBuf.byteLength)
    if (v.hasAudio !== false && !v.isGif && !audioUrl) ctx.warnings.push('no audio track found in manifest; saved video only')
    return
  }

  let audioBuf: Uint8Array<ArrayBuffer>
  try {
    audioBuf = new Uint8Array(await (await fetchMedia(audioUrl)).arrayBuffer())
  } catch (e) {
    await saveBlob(`${ctx.folder}/${ctx.name('video.mp4')}`, new Blob([videoBuf], { type: 'video/mp4' }))
    ctx.files.push(ctx.name('video.mp4'))
    ctx.warnings.push(`audio download failed (${(e as Error).message}); saved video WITHOUT audio`)
    return
  }

  try {
    const muxed = await muxVideoAudio(videoBuf, audioBuf)
    await saveBlob(`${ctx.folder}/${ctx.name('video.mp4')}`, new Blob([muxed as BlobPart], { type: 'video/mp4' }))
    ctx.files.push(ctx.name('video.mp4'))
    await record(ctx, ctx.name('video.mp4'), true, videoUrl, muxed.byteLength)
  } catch (e) {
    // Don't fail silently: keep both streams and say so.
    await saveBlob(`${ctx.folder}/${ctx.name('video_only.mp4')}`, new Blob([videoBuf], { type: 'video/mp4' }))
    await saveBlob(`${ctx.folder}/${ctx.name('audio_only.m4a')}`, new Blob([audioBuf], { type: 'audio/mp4' }))
    ctx.files.push(ctx.name('video_only.mp4'), ctx.name('audio_only.m4a'))
    ctx.warnings.push(`muxing failed (${(e as Error).message}); saved video and audio as separate files`)
  }
}

/** imgur / redgifs / streamable: the original file from the host, else Reddit's preview copy. */
async function saveExternal(ctx: Ctx) {
  const ext = ctx.item.media.external!
  try {
    const url = await resolveExternal(ext)
    const res = await fetchMedia(url)
    const blob = await res.blob()
    const name = ctx.name(`${ext.kind === 'image' ? 'image' : 'video'}.${extFor(blob.type, res.url || url, ext.kind === 'image' ? 'jpg' : 'mp4')}`)
    await saveBlob(`${ctx.folder}/${name}`, blob)
    ctx.files.push(name)
    await record(ctx, name, true, url, blob.size)
  } catch (e) {
    const why = `${ext.site}: ${(e as Error).message}`
    if (ctx.item.media.video) {
      ctx.warnings.push(`${why}; fell back to Reddit's copy`)
      await saveVideo(ctx)
    } else if (ctx.item.media.originals.length) {
      ctx.warnings.push(`${why}; saved Reddit's preview image instead`)
      await saveOriginals(ctx, ctx.item.media.originals, () => 'image')
    } else {
      throw new Error(why)
    }
  }
}

/** Does this item have a photo/video we can actually download? (Used by "Media only".) */
export function hasDownloadableMedia(item: Item): boolean {
  switch (item.type) {
    case 'image':
    case 'gallery':
    case 'video':
      return true
    case 'text':
    case 'comment':
      return item.media.originals.length > 0
    case 'link':
      return false
  }
}

export interface DownloadOptions {
  /** Save only the photo/video: no post.md, no post.json. */
  mediaOnly?: boolean
  /** Save straight into Downloads/Saveloft/{subreddit}/, no folder per post (file names get the post's name). */
  flat?: boolean
  /** Save into this folder (under Downloads/) in place of Saveloft/{subreddit}: see userFolderDir. */
  dir?: string
  /** Also fetch the post's comments (one Reddit request) and add them to post.md. */
  comments?: boolean
  /** Hand-picked media per item id (indices into media.originals). Items not listed get all their media. */
  pick?: Record<string, number[]>
  /** Queue job the comment requests belong to (so Cancel stops them). */
  jobId?: string
}

export type DownloadResult = { outcome: 'skipped' } | { outcome: 'ok'; warning?: string } | { outcome: 'failed'; error: string }

/** Posts with several photos, where "Pick media" lets you choose which ones to save. */
export function hasMultipleMedia(item: Item): boolean {
  return (item.type === 'gallery' || item.type === 'text' || item.type === 'comment') && item.media.originals.length > 1
}

/** 'skipped' when in media-only mode there is nothing to download. */
export async function downloadItem(item: Item, opts: DownloadOptions = {}): Promise<DownloadResult> {
  const mediaOnly = !!opts.mediaOnly
  if (mediaOnly && !hasDownloadableMedia(item)) return { outcome: 'skipped' }
  const keep = opts.pick?.[item.id]
  if (mediaOnly && keep && !keep.length) return { outcome: 'skipped' }
  const base = itemBaseName(item)
  const ctx: Ctx = opts.flat
    ? { folder: opts.dir ?? subredditFolder(item), name: (f) => flatFileName(base, f), item, warnings: [], files: [] }
    : { folder: opts.dir ? `${opts.dir}/${base}` : itemFolder(item), name: (f) => f, item, warnings: [], files: [] }
  try {
    if (!mediaOnly) await saveText(`${ctx.folder}/${ctx.name('post.json')}`, JSON.stringify(item.raw, null, 2), 'application/json')

    switch (item.type) {
      case 'image':
        if (item.media.external?.site === 'redgifs') await saveExternal(ctx)
        else await saveOriginals(ctx, item.media.originals, () => 'image')
        break
      case 'gallery':
        if (!keep || keep.length) await saveOriginals(ctx, item.media.originals, () => '{n}', keep)
        break
      case 'video':
        if (item.media.external) await saveExternal(ctx)
        else await saveVideo(ctx)
        break
      case 'text':
      case 'comment':
        if (item.media.originals.length && (!keep || keep.length)) {
          try {
            await saveOriginals(ctx, item.media.originals, () => 'inline_{n}', keep)
          } catch (e) {
            // With the text saved, failed inline images are only a warning; in media-only mode they are the whole download.
            if (mediaOnly) throw e
            ctx.warnings.push(`inline images: ${(e as Error).message}`)
          }
        }
        break
      case 'link':
        // Link only, recorded in post.md. Say why for recognised-but-unsupported media.
        if (item.media.external?.site === 'youtube') ctx.warnings.push('YouTube video: link saved in post.md, video not downloadable')
        else if (item.media.external?.kind === 'album') ctx.warnings.push('imgur album: link saved in post.md, albums not supported yet')
        break
    }

    let thread: Thread | undefined
    if (!mediaOnly && opts.comments && item.kind === 'post' && item.permalink) {
      try {
        thread = await commentThread(item.permalink, opts.jobId)
      } catch (e) {
        if (e instanceof CancelledError) throw e
        ctx.warnings.push(`comments not saved: ${(e as Error).message}`)
      }
    }
    if (!mediaOnly) await saveText(`${ctx.folder}/${ctx.name('post.md')}`, buildMarkdown(item, ctx.files, thread))
    const warning = ctx.warnings.length ? ctx.warnings.join('; ') : undefined
    await logAction({ action: 'download', itemId: item.id, ok: true, detail: [mediaOnly ? 'media only' : '', `Downloads/${ctx.folder}`, warning ?? ''].filter(Boolean).join('; ') })
    return { outcome: 'ok', warning }
  } catch (e) {
    await logAction({ action: 'download', itemId: item.id, ok: false, detail: String(e) })
    return { outcome: 'failed', error: (e as Error).message }
  }
}

/** Downloads/Saveloft/{folder name}, kept apart from every subreddit folder the library knows of. */
export async function folderDownloadDir(folderName: string): Promise<string> {
  const subs = (await db.items.orderBy('subreddit').uniqueKeys()) as string[]
  return userFolderDir(folderName, new Set(subs.map((s) => safeSegment(s).toLowerCase())))
}

/** `onResult` hears about every item as it finishes (used by "unsave after download"). */
export async function runDownloads(todo: Item[], opts: DownloadOptions = {}, onResult?: (it: Item, r: DownloadResult) => void): Promise<JobState> {
  const withComments = !!opts.comments && !opts.mediaOnly
  const mode = [opts.mediaOnly ? 'media only' : '', withComments ? 'with comments' : '', opts.flat ? 'no post folders' : ''].filter(Boolean).join(', ').replace(/.+/, ' ($&)')
  const job = startJob(`Download ${todo.length} item${todo.length === 1 ? '' : 's'}${mode}`, todo.length)
  let failed = 0
  let noMedia = 0
  let lastError = ''
  try {
    for (const it of todo) {
      if (job.cancelled) break
      job.progress = `Downloading ${job.done + 1} / ${todo.length}${failed ? `, ${failed} failed` : ''}: ${it.title.slice(0, 50) || it.id}`
      const r = await downloadItem(it, { ...opts, jobId: job.id })
      onResult?.(it, r)
      if (r.outcome === 'skipped') noMedia++
      else if (r.outcome === 'failed') {
        failed++
        lastError = r.error
      }
      job.done++
    }
    job.progress =
      `Downloaded ${job.done - failed - noMedia} / ${todo.length}${mode}` +
      (failed ? `, ${failed} failed` : '') +
      (noMedia ? `, ${noMedia} skipped (no photo/video)` : '') +
      (failed === 1 && todo.length === 1 ? `: ${lastError}` : '')
    finishJob(job)
  } catch (e) {
    finishJob(job, e)
  }
  return job
}
