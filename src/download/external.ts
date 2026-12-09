// Resolve external media (imgur / redgifs / streamable) to a direct file URL.
// Lookups are spaced out per site and use each site's public, no-account endpoints only.
import type { ExternalRef } from '../types'

export class UnsupportedExternal extends Error {}

const EXTERNAL_API_GAP_MS = 1500
const lastCall = new Map<string, number>()

async function spaced(site: string) {
  const wait = (lastCall.get(site) ?? 0) + EXTERNAL_API_GAP_MS - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  lastCall.set(site, Date.now())
}

async function getJson(site: string, url: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  await spaced(site)
  const res = await fetch(url, { credentials: 'omit', ...init })
  let body: any = null
  try {
    body = await res.json()
  } catch {
    /* not JSON */
  }
  return { status: res.status, body }
}

// --- redgifs: guest token from the same public endpoint redgifs.com uses for logged-out visitors ---
let redgifsToken: { token: string; at: number } | null = null

async function redgifsAuth(force = false): Promise<string> {
  if (!force && redgifsToken && Date.now() - redgifsToken.at < 12 * 3600_000) return redgifsToken.token
  const { status, body } = await getJson('redgifs', 'https://api.redgifs.com/v2/auth/temporary')
  if (status !== 200 || !body?.token) throw new Error(`redgifs: could not get a guest token (HTTP ${status})`)
  redgifsToken = { token: body.token, at: Date.now() }
  return body.token
}

async function resolveRedgifs(id: string): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await redgifsAuth(attempt > 0)
    const { status, body } = await getJson('redgifs', `https://api.redgifs.com/v2/gifs/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (status === 401 && attempt === 0) continue // token expired: get a new one once
    if (status === 404 || status === 410) throw new Error('redgifs: this video was deleted')
    if (status === 429) throw new Error('redgifs: rate limited (HTTP 429), try again later')
    if (status !== 200) throw new Error(`redgifs: HTTP ${status}`)
    const urls = body?.gif?.urls
    const best = urls?.hd ?? urls?.sd
    if (!best) throw new Error('redgifs: no video URL in the reply')
    return best
  }
  throw new Error('redgifs: authorization failed')
}

async function resolveStreamable(code: string): Promise<string> {
  const { status, body } = await getJson('streamable', `https://api.streamable.com/videos/${encodeURIComponent(code)}`)
  if (status === 404) throw new Error('streamable: this video was deleted')
  if (status !== 200) throw new Error(`streamable: HTTP ${status}`)
  const f = body?.files?.original ?? body?.files?.mp4 ?? body?.files?.['mp4-mobile']
  const url: string | undefined = f?.url
  if (!url) throw new Error(body?.status === 1 ? 'streamable: still processing' : 'streamable: no video file in the reply')
  // Streamable has been seen returning both "//cdn..." and "https:https://cdn...".
  const fixed = url.replace(/^(https?:)+(?=\/\/)/, '')
  return fixed.startsWith('//') ? `https:${fixed}` : fixed
}

/** Direct, original-quality file URL for an external reference. */
export async function resolveExternal(ref: ExternalRef): Promise<string> {
  switch (ref.site) {
    case 'imgur':
      if (ref.kind === 'album') throw new UnsupportedExternal('imgur albums are not supported yet')
      if (!ref.directUrl) throw new Error('imgur: no file id')
      return ref.directUrl
    case 'redgifs':
      return resolveRedgifs(ref.id)
    case 'streamable':
      return resolveStreamable(ref.id)
    case 'youtube':
      throw new UnsupportedExternal('YouTube videos cannot be downloaded by the extension (link kept in post.md)')
  }
}
