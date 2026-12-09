// Turn raw Reddit "things" into our Item model and work out the best-quality media URLs.
// Rule: always the original upload, never a resized preview (PRD 4.5).
import type { Item, ItemMedia, ItemType, MediaOriginal } from '../types'
import { detectExternal, redditPreviewVideo } from './external'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Thing = { kind: string; data: any }

const MIME_EXT: Record<string, string> = {
  'image/jpg': 'jpg',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
}

export function extFromMime(m?: string): string | undefined {
  return m ? MIME_EXT[m.toLowerCase()] : undefined
}

export function extFromUrl(url: string): string | undefined {
  const m = /\.([a-z0-9]{2,5})(?:$|[?#])/i.exec(new URL(url, 'https://x').pathname)
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : undefined
}

/** preview.redd.it/<name>.<ext>?width=..  ->  i.redd.it/<id>.<ext> (the original upload). */
export function previewToOriginal(url: string): string | undefined {
  try {
    const u = new URL(url)
    if (u.hostname !== 'preview.redd.it') return undefined
    let name = u.pathname.slice(1) // e.g. "abc123.jpg" or "some-title-v0-abc123.png"
    const v0 = name.lastIndexOf('-v0-')
    if (v0 >= 0) name = name.slice(v0 + 4)
    if (!/^[a-z0-9]+\.[a-z0-9]+$/i.test(name)) return undefined
    return `https://i.redd.it/${name}`
  } catch {
    return undefined
  }
}

function host(url?: string): string {
  try {
    return url ? new URL(url).hostname : ''
  } catch {
    return ''
  }
}

export function isDeleted(t: Thing): boolean {
  const d = t.data
  if (t.kind === 't1') return d.body === '[deleted]' || d.body === '[removed]'
  return (
    (d.author === '[deleted]' && (d.selftext === '[deleted]' || d.selftext === '[removed]')) ||
    d.removed_by_category === 'deleted' ||
    d.removed_by_category === 'moderator' ||
    d.removed_by_category === 'reddit' ||
    d.removed_by_category === 'author'
  )
}

/** Items in a gallery or inline in a text post, in display order. */
function mediaMetadataOriginals(d: any, order: { media_id: string; caption?: string }[]): MediaOriginal[] {
  const out: MediaOriginal[] = []
  for (const { media_id, caption } of order) {
    const meta = d.media_metadata?.[media_id]
    if (!meta || meta.status !== 'valid' || !meta.s) continue
    const s = meta.s
    if (meta.e === 'AnimatedImage') {
      // Original animated upload is the GIF on i.redd.it; s.mp4/s.gif are the fallbacks.
      out.push({
        url: `https://i.redd.it/${media_id}.gif`,
        fallbackUrl: s.mp4 ?? s.gif,
        mime: 'image/gif',
        w: s.x,
        h: s.y,
        caption,
      })
    } else if (meta.e === 'Image') {
      const ext = extFromMime(meta.m) ?? (s.u ? extFromUrl(s.u) : undefined) ?? 'jpg'
      out.push({
        url: `https://i.redd.it/${media_id}.${ext}`,
        fallbackUrl: s.u,
        mime: meta.m === 'image/jpg' ? 'image/jpeg' : meta.m,
        w: s.x,
        h: s.y,
        caption,
      })
    }
    // other kinds (e.g. 'RedditVideo' inline) are skipped in v1
  }
  return out
}

/** Inline i.redd.it / preview.redd.it links inside Markdown text. */
export function inlineImageLinks(md: string): MediaOriginal[] {
  const out: MediaOriginal[] = []
  const seen = new Set<string>()
  const re = /https?:\/\/(?:i|preview)\.redd\.it\/[^\s)\]"'<>]+/gi
  for (const m of md.matchAll(re)) {
    const raw = m[0]
    const original = previewToOriginal(raw) ?? raw.split('?')[0]
    if (seen.has(original)) continue
    seen.add(original)
    out.push({ url: original, fallbackUrl: original === raw ? undefined : raw })
  }
  return out
}

function pickThumb(d: any, minWidth = 216): string | undefined {
  const res: any[] | undefined = d.preview?.images?.[0]?.resolutions
  if (res?.length) return (res.find((r) => r.width >= minWidth) ?? res[res.length - 1]).url
  if (d.media_metadata && d.gallery_data?.items?.length) {
    const first = d.media_metadata[d.gallery_data.items[0].media_id]
    const p = first?.p?.find((r: any) => r.x >= minWidth) ?? first?.p?.[first.p.length - 1]
    if (p?.u) return p.u
  }
  if (typeof d.thumbnail === 'string' && d.thumbnail.startsWith('http')) return d.thumbnail
  return undefined
}

export function classifyPost(d: any): { type: ItemType; media: ItemMedia; resolved: any } {
  // Crossposts: media lives on the original post.
  const src = d.crosspost_parent_list?.[0] ?? d
  const media: ItemMedia = { originals: [] }

  if (src.is_gallery && src.gallery_data?.items) {
    media.originals = mediaMetadataOriginals(src, src.gallery_data.items)
    return { type: 'gallery', media, resolved: src }
  }

  const rv = src.secure_media?.reddit_video ?? src.media?.reddit_video
  if (src.is_video || rv) {
    const id = /v\.redd\.it\/([a-z0-9]+)/i.exec(src.url ?? '')?.[1]
    media.video = {
      mpd: rv?.dash_url ?? (id ? `https://v.redd.it/${id}/DASHPlaylist.mpd` : undefined),
      fallbackUrl: rv?.fallback_url,
      hasAudio: rv ? !rv.is_gif && rv.has_audio !== false : undefined,
      isGif: !!rv?.is_gif,
      height: rv?.height,
    }
    return { type: 'video', media, resolved: src }
  }

  const url: string | undefined = src.url_overridden_by_dest ?? src.url
  const h = host(url)
  const previewSrc: string | undefined = src.preview?.images?.[0]?.source?.url
  if (h === 'i.redd.it' || h === 'preview.redd.it' || (src.post_hint === 'image' && h.endsWith('redd.it'))) {
    const original = h === 'preview.redd.it' ? (previewToOriginal(url!) ?? url!) : url!
    media.originals = [
      {
        url: original,
        fallbackUrl: previewSrc,
        w: src.preview?.images?.[0]?.source?.width,
        h: src.preview?.images?.[0]?.source?.height,
      },
    ]
    return { type: 'image', media, resolved: src }
  }
  if (!url && previewSrc) {
    media.originals = [{ url: previewToOriginal(previewSrc) ?? previewSrc, fallbackUrl: previewSrc }]
    return { type: 'image', media, resolved: src }
  }

  if (src.is_self) {
    const body: string = src.selftext ?? ''
    const inline = src.media_metadata ? Object.keys(src.media_metadata).map((media_id) => ({ media_id })) : []
    const fromMeta = mediaMetadataOriginals(src, inline)
    const known = new Set(fromMeta.map((o) => o.url))
    media.originals = [...fromMeta, ...inlineImageLinks(body).filter((o) => !known.has(o.url))]
    return { type: 'text', media, resolved: src }
  }

  // External hosts. Reddit's own preview transcode (if any) is kept as the fallback.
  media.externalUrl = url
  const ext = detectExternal(url, src)
  const preview = redditPreviewVideo(src)
  if (ext) media.external = ext
  if (ext?.site === 'imgur' && ext.kind === 'image' && ext.directUrl) {
    media.originals = [{ url: ext.directUrl, fallbackUrl: previewSrc, w: src.preview?.images?.[0]?.source?.width, h: src.preview?.images?.[0]?.source?.height }]
    return { type: 'image', media, resolved: src }
  }
  if (ext?.site === 'redgifs' && ext.kind === 'image') {
    if (previewSrc) media.originals = [{ url: previewSrc }]
    return { type: 'image', media, resolved: src }
  }
  if (ext && ext.kind === 'video' && ext.site !== 'youtube') {
    if (preview) media.video = preview
    return { type: 'video', media, resolved: src }
  }
  // Any other site where Reddit kept a video copy (twitter gifs, old gfycat, ...).
  if (!ext && preview) {
    media.video = preview
    return { type: 'video', media, resolved: src }
  }
  return { type: 'link', media, resolved: src }
}

/** Bump when classification changes; stored items are re-classified from their raw JSON on startup. */
export const PARSER_VERSION = 3

/** Normalize a t3 (post) or t1 (comment) thing. Caller fills in source/saved_index/status. */
export function normalize(
  t: Thing,
): Omit<Item, 'source' | 'saved_index' | 'status' | 'download'> & { deleted: boolean; savedOnReddit?: boolean } {
  const d = t.data
  const permalink = d.permalink ? `https://www.reddit.com${d.permalink}` : ''
  const base = {
    id: d.name ?? `${t.kind}_${d.id}`,
    subreddit: d.subreddit ?? '',
    author: d.author ?? '',
    permalink,
    created_utc: d.created_utc ?? 0,
    score: d.score ?? 0,
    over_18: !!d.over_18,
    raw: t,
    last_synced_at: Date.now(),
    deleted: isDeleted(t),
    savedOnReddit: typeof d.saved === 'boolean' ? d.saved : undefined,
  }
  if (t.kind === 't1') {
    return {
      ...base,
      kind: 'comment',
      type: 'comment',
      title: d.link_title ?? '',
      body_md: d.body ?? '',
      url: d.link_permalink ?? d.link_url ?? permalink,
      num_comments: 0,
      over_18: !!(d.over_18 ?? d.link_over_18),
      media: { originals: inlineImageLinks(d.body ?? '') },
    }
  }
  const { type, media } = classifyPost(d)
  return {
    ...base,
    kind: 'post',
    type,
    title: d.title ?? '',
    body_md: d.selftext ?? '',
    url: d.url ?? permalink,
    num_comments: d.num_comments ?? 0,
    thumb: pickThumb(d.crosspost_parent_list?.[0] ?? d) ?? pickThumb(d),
    thumb_lg: pickThumb(d.crosspost_parent_list?.[0] ?? d, 480) ?? pickThumb(d, 480),
    media,
  }
}
