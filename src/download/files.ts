// Paths and chrome.downloads helpers.
import { CONFIG } from '../config'
import type { Item } from '../types'

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/** Make a string safe as one Windows/macOS/Linux path segment. */
export function safeSegment(s: string, max = 60): string {
  let out = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/[. ]+$/, '')
  if (!out || RESERVED.test(out)) out = `_${out}`
  return out
}

export function slugify(s: string, max = 40): string {
  const slug = s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '')
  return slug || 'untitled'
}

export function isoDate(utcSeconds: number): string {
  return new Date(utcSeconds * 1000).toISOString().slice(0, 10)
}

/** {YYYY-MM-DD}_{id}_{short-title-slug}: the per-post folder name, or the file prefix in flat mode. */
export function itemBaseName(item: Item): string {
  const shortId = item.id.replace(/^t\d_/, '')
  const title = item.title || item.body_md.slice(0, 60)
  return `${isoDate(item.created_utc)}_${shortId}_${slugify(title)}`
}

/** Downloads/Saveloft/{subreddit} */
export function subredditFolder(item: Item): string {
  return `${CONFIG.downloadRoot}/${safeSegment(item.subreddit || 'unknown')}`
}

/** Downloads/Saveloft/{subreddit}/{YYYY-MM-DD}_{id}_{short-title-slug}/ */
export function itemFolder(item: Item): string {
  return `${subredditFolder(item)}/${itemBaseName(item)}`
}

/**
 * Downloads/Saveloft/{folder name}: where a bulk download from one of the user's folders goes.
 * The name shares Saveloft/ with subreddit folders and the app's own `_library`, `_spike` folders, so:
 * - names starting with `_` (the app's own), Windows device names (con, nul, ...) and names of
 *   subreddits in `subreddits` (lowercase; Windows paths ignore case) get " (folder)" appended;
 * - a name with nothing left after removing characters Windows forbids becomes "folder".
 */
export function userFolderDir(name: string, subreddits: Set<string>): string {
  const cleaned = safeSegment(name)
  const stripped = cleaned.replace(/^_+/, '').trim()
  const own = name.trim().startsWith('_')
  let out = stripped || 'folder'
  if (own || RESERVED.test(out) || subreddits.has(out.toLowerCase()) || out.toLowerCase() === 'unknown') out = `${out} (folder)`
  return `${CONFIG.downloadRoot}/${out}`
}

/**
 * Flat mode: every post shares the subreddit folder, so each file name carries the post's base name.
 * post.md -> {base}.md, image.jpg / video.mp4 -> {base}.jpg / {base}.mp4, 01.jpg -> {base}_01.jpg.
 */
export function flatFileName(base: string, name: string): string {
  const m = /^(post|image|video)(\.[a-z0-9]+)$/i.exec(name)
  return m ? `${base}${m[2]}` : `${base}_${name}`
}

export function extFor(contentType: string | null, url: string, fallback = 'bin'): string {
  const ct = (contentType ?? '').split(';')[0].trim().toLowerCase()
  const byCt: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'audio/mp4': 'm4a',
  }
  if (byCt[ct]) return byCt[ct]
  const m = /\.([a-z0-9]{2,5})$/i.exec(new URL(url).pathname)
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : fallback
}

function waitForDownload(id: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const listener = (d: chrome.downloads.DownloadDelta) => {
      if (d.id !== id || !d.state) return
      if (d.state.current === 'complete') {
        chrome.downloads.onChanged.removeListener(listener)
        resolve()
      } else if (d.state.current === 'interrupted') {
        chrome.downloads.onChanged.removeListener(listener)
        reject(new Error(`Download interrupted: ${d.error?.current ?? 'unknown reason'}`))
      }
    }
    chrome.downloads.onChanged.addListener(listener)
  })
}

/** Save a Blob to Downloads/<path>. Resolves when Chrome has finished writing the file. */
export async function saveBlob(path: string, blob: Blob): Promise<void> {
  // Chrome renames files whose blob has no type (e.g. .md -> .txt); octet-stream keeps our name.
  const url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: 'application/octet-stream' }))
  try {
    const id = await chrome.downloads.download({ url, filename: path, conflictAction: 'overwrite', saveAs: false })
    if (id === undefined) throw new Error(chrome.runtime.lastError?.message ?? 'chrome.downloads refused the file')
    await waitForDownload(id)
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
}

export function saveText(path: string, text: string, mime = 'text/markdown'): Promise<void> {
  return saveBlob(path, new Blob([text], { type: `${mime};charset=utf-8` }))
}
