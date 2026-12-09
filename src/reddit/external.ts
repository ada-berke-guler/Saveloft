// Recognise media hosted outside Reddit (imgur, redgifs, streamable, youtube) from a post URL.
// Pure functions, no network: the download side (src/download/external.ts) resolves the real file.
import type { ExternalRef } from '../types'

/* eslint-disable @typescript-eslint/no-explicit-any */

const IMAGE_EXT = /^(jpe?g|png|gif|webp)$/i
const VIDEO_EXT = /^(gifv|mp4|webm)$/i

export function detectExternal(url: string | undefined, d: any = {}): ExternalRef | undefined {
  if (!url) return undefined
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return undefined
  }
  const host = u.hostname.replace(/^(www|m)\./, '')
  const parts = u.pathname.split('/').filter(Boolean)
  const looksVideo = !!d.preview?.reddit_video_preview || d.post_hint === 'rich:video' || d.post_hint === 'hosted:video'

  // --- imgur ---
  if (host === 'i.imgur.com') {
    const m = /^([a-z0-9]+)(?:_d)?\.([a-z0-9]+)$/i.exec(parts[0] ?? '')
    if (!m) return undefined
    const [, id, ext] = m
    if (VIDEO_EXT.test(ext)) return { site: 'imgur', id, url, kind: 'video', directUrl: `https://i.imgur.com/${id}.mp4` }
    if (IMAGE_EXT.test(ext)) return { site: 'imgur', id, url, kind: 'image', directUrl: `https://i.imgur.com/${id}.${ext.toLowerCase()}` }
    return undefined
  }
  if (host === 'imgur.com') {
    if (parts[0] === 'a' || parts[0] === 'gallery') {
      const id = (parts[1] ?? '').split('-').pop() ?? ''
      return id ? { site: 'imgur', id, url, kind: 'album' } : undefined
    }
    const m = /^([a-z0-9]{5,8})(?:\.([a-z0-9]+))?$/i.exec(parts[0] ?? '')
    if (!m) return undefined
    const [, id, ext] = m
    const video = (ext && VIDEO_EXT.test(ext)) || (!ext && looksVideo)
    return video
      ? { site: 'imgur', id, url, kind: 'video', directUrl: `https://i.imgur.com/${id}.mp4` }
      : { site: 'imgur', id, url, kind: 'image', directUrl: `https://i.imgur.com/${id}.${ext && IMAGE_EXT.test(ext) ? ext.toLowerCase() : 'jpg'}` }
  }

  // --- redgifs ---
  if (host.endsWith('redgifs.com')) {
    // redgifs.com/watch/<id>, /ifr/<id>, v3.redgifs.com/watch/<id>, i.redgifs.com/i/<id>.jpg
    let id: string | undefined
    let kind: ExternalRef['kind'] = 'video'
    if ((parts[0] === 'watch' || parts[0] === 'ifr') && parts[1]) id = parts[1]
    else if (parts[0] === 'i' && parts[1]) {
      id = parts[1].split('.')[0]
      kind = 'image'
    }
    id = id?.split(/[?#-]/)[0].toLowerCase()
    return id && /^[a-z]+$/.test(id) ? { site: 'redgifs', id, url, kind } : undefined
  }

  // --- streamable ---
  if (host === 'streamable.com') {
    const code = parts[0] === 'e' || parts[0] === 'o' || parts[0] === 's' ? parts[1] : parts[0]
    return code && /^[a-z0-9]+$/i.test(code) ? { site: 'streamable', id: code, url, kind: 'video' } : undefined
  }

  // --- youtube (recognised so the UI can say why it isn't downloaded) ---
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'music.youtube.com') {
    const id = host === 'youtu.be' ? parts[0] : parts[0] === 'shorts' || parts[0] === 'live' ? parts[1] : u.searchParams.get('v')
    return id ? { site: 'youtube', id, url, kind: 'video' } : undefined
  }

  return undefined
}

/** Reddit's own transcoded copy of an external video/gif (hosted on v.redd.it). Lower quality, often silent. */
export function redditPreviewVideo(d: any) {
  const p = d.preview?.reddit_video_preview ?? d.secure_media?.reddit_video_preview
  if (!p?.fallback_url && !p?.dash_url) return undefined
  return {
    mpd: p.dash_url as string | undefined,
    fallbackUrl: p.fallback_url as string | undefined,
    hasAudio: p.is_gif ? false : p.has_audio !== false,
    isGif: !!p.is_gif,
    height: p.height as number | undefined,
    isPreview: true,
  }
}
