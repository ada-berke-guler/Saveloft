// The only Reddit endpoints this extension uses (keep in sync with ENDPOINTS.md).
// Everything goes through the shared queue. Requests use my normal browser cookies;
// no custom user agent, no fake headers.
import { CONFIG } from '../config'
import { getSetting, setSetting } from '../db'
import { RequestQueue, Semaphore } from './queue'
import { parseThread, type Thread } from './comments'

export const queue = new RequestQueue({
  loadHistory: () => getSetting<number[]>('request_history', []),
  saveHistory: (ts) => void setSetting('request_history', ts),
})

export const mediaLimiter = new Semaphore(CONFIG.mediaConcurrency)

export class RedditError extends Error {}

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Listing = { kind: 'Listing'; data: { after: string | null; children: { kind: string; data: any }[] } }

async function getJson<T>(url: string, label: string, jobId?: string): Promise<T> {
  const res = await queue.enqueue('read', label, () => fetch(url, { credentials: 'include' }), jobId)
  if (res.status === 404) throw new RedditError(`404 for ${label}`)
  return (await res.json()) as T
}

export interface Me {
  name: string
  modhash: string | null
}

let cachedMe: Me | null = null

export async function getMe(force = false, jobId?: string): Promise<Me> {
  if (cachedMe && !force) return cachedMe
  const j = await getJson<any>(`${CONFIG.readBase}/api/me.json?raw_json=1`, 'who am I (api/me.json)', jobId)
  const name = j?.data?.name
  if (!name) throw new RedditError('Not logged in: api/me.json returned no username. Log in to reddit.com and retry.')
  cachedMe = { name, modhash: j.data.modhash ?? null }
  return cachedMe
}

export function savedListingUrl(username: string, after: string | null): string {
  const p = new URLSearchParams({ limit: String(CONFIG.pageSize), raw_json: '1' })
  if (after) p.set('after', after)
  return `${CONFIG.readBase}/user/${encodeURIComponent(username)}/saved.json?${p}`
}

export function savedPage(username: string, after: string | null, label: string, jobId?: string): Promise<Listing> {
  return getJson<Listing>(savedListingUrl(username, after), label, jobId)
}

export function infoByIds(fullnames: string[], label: string, jobId?: string): Promise<Listing> {
  if (fullnames.length > 100) throw new Error('api/info takes at most 100 ids')
  return getJson<Listing>(`${CONFIG.readBase}/api/info.json?id=${fullnames.join(',')}&raw_json=1`, label, jobId)
}

/** GET {permalink}.json: the post's comment tree (best sort, as on the site). */
export async function commentThread(permalink: string, jobId?: string): Promise<Thread> {
  const path = new URL(permalink, CONFIG.readBase).pathname.replace(/\/+$/, '')
  const p = new URLSearchParams({ raw_json: '1', limit: '200' })
  const json = await getJson<any>(`${CONFIG.readBase}${path}.json?${p}`, `comments ${path}`, jobId)
  return parseThread(json)
}

/** POST api/save or api/unsave for one fullname. */
export async function setSaved(fullname: string, save: boolean, jobId?: string): Promise<void> {
  const me = await getMe(false, jobId)
  const body = new URLSearchParams({ id: fullname })
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
  if (me.modhash) {
    body.set('uh', me.modhash)
    headers['X-Modhash'] = me.modhash
  }
  const url = `${CONFIG.writeBase}/api/${save ? 'save' : 'unsave'}`
  const res = await queue.enqueue(
    'write',
    `${save ? 'save' : 'unsave'} ${fullname}`,
    () => fetch(url, { method: 'POST', credentials: 'include', headers, body }),
    jobId,
  )
  const text = await res.text()
  let j: any = {}
  try {
    j = text ? JSON.parse(text) : {}
  } catch {
    throw new RedditError(`Unexpected non-JSON reply from ${url}: ${text.slice(0, 120)}`)
  }
  const errors = j?.json?.errors
  if (res.status === 404 || (Array.isArray(errors) && errors.length) || j?.error) {
    cachedMe = null // modhash may be stale; next call refetches it
    throw new RedditError(`Reddit refused ${save ? 'save' : 'unsave'} of ${fullname}: ${text.slice(0, 200)}`)
  }
}

/** CDN fetch (i.redd.it, v.redd.it, preview.redd.it) — limited to N in parallel, not part of the API queue. */
export function fetchMedia(url: string): Promise<Response> {
  return mediaLimiter.run(async () => {
    const res = await fetch(url, { credentials: 'omit' })
    if (!res.ok) throw new RedditError(`HTTP ${res.status} for ${url}`)
    // Hosts answer missing files with a web page (imgur redirects to its homepage) or a placeholder image.
    if ((res.headers.get('content-type') ?? '').startsWith('text/html')) throw new RedditError(`got a web page instead of a file (deleted?): ${url}`)
    if (res.redirected && /\/removed\.(png|jpe?g)$/i.test(new URL(res.url).pathname)) throw new RedditError(`file was removed by the host: ${url}`)
    return res
  })
}
