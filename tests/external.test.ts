import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectExternal } from '../src/reddit/external'
import { classifyPost } from '../src/reddit/parse'
import { resolveExternal, UnsupportedExternal } from '../src/download/external'

describe('detectExternal', () => {
  it.each([
    ['https://i.imgur.com/AbC123x.gifv', { site: 'imgur', kind: 'video', directUrl: 'https://i.imgur.com/AbC123x.mp4' }],
    ['https://i.imgur.com/AbC123x.mp4', { site: 'imgur', kind: 'video', directUrl: 'https://i.imgur.com/AbC123x.mp4' }],
    ['https://i.imgur.com/AbC123x.PNG', { site: 'imgur', kind: 'image', directUrl: 'https://i.imgur.com/AbC123x.png' }],
    ['https://imgur.com/AbC123x', { site: 'imgur', kind: 'image', directUrl: 'https://i.imgur.com/AbC123x.jpg' }],
    ['https://imgur.com/a/Xy12z', { site: 'imgur', kind: 'album', id: 'Xy12z' }],
    ['https://imgur.com/gallery/funny-title-Xy12z', { site: 'imgur', kind: 'album', id: 'Xy12z' }],
    ['https://www.redgifs.com/watch/happyquickfox', { site: 'redgifs', kind: 'video', id: 'happyquickfox' }],
    ['https://v3.redgifs.com/watch/HappyQuickFox#rel=x', { site: 'redgifs', kind: 'video', id: 'happyquickfox' }],
    ['https://redgifs.com/ifr/happyquickfox', { site: 'redgifs', kind: 'video', id: 'happyquickfox' }],
    ['https://i.redgifs.com/i/happyquickfox.jpg', { site: 'redgifs', kind: 'image', id: 'happyquickfox' }],
    ['https://streamable.com/abc12', { site: 'streamable', kind: 'video', id: 'abc12' }],
    ['https://streamable.com/e/abc12', { site: 'streamable', kind: 'video', id: 'abc12' }],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', { site: 'youtube', id: 'dQw4w9WgXcQ' }],
    ['https://youtu.be/dQw4w9WgXcQ', { site: 'youtube', id: 'dQw4w9WgXcQ' }],
    ['https://www.youtube.com/shorts/abcDEF', { site: 'youtube', id: 'abcDEF' }],
  ])('%s', (url, want) => {
    expect(detectExternal(url)).toMatchObject(want)
  })

  it('imgur page link counts as video when Reddit has a video preview', () => {
    expect(detectExternal('https://imgur.com/AbC123x', { preview: { reddit_video_preview: { fallback_url: 'x' } } })).toMatchObject({ kind: 'video' })
  })

  it('ignores unknown sites', () => {
    expect(detectExternal('https://example.com/video.mp4')).toBeUndefined()
  })
})

describe('classifyPost with external media', () => {
  const rvp = { preview: { reddit_video_preview: { fallback_url: 'https://v.redd.it/p/DASH_480.mp4', dash_url: 'https://v.redd.it/p/DASHPlaylist.mpd', is_gif: true, height: 480 } } }
  it('redgifs -> video with Reddit preview as fallback', () => {
    const { type, media } = classifyPost({ url: 'https://redgifs.com/watch/happyquickfox', ...rvp })
    expect(type).toBe('video')
    expect(media.external?.site).toBe('redgifs')
    expect(media.video?.isPreview).toBe(true)
  })
  it('imgur image -> image with direct original', () => {
    const { type, media } = classifyPost({ url: 'https://i.imgur.com/AbC123x.jpg', post_hint: 'image' })
    expect(type).toBe('image')
    expect(media.originals[0].url).toBe('https://i.imgur.com/AbC123x.jpg')
  })
  it('youtube stays a link', () => {
    const { type, media } = classifyPost({ url: 'https://youtu.be/dQw4w9WgXcQ', post_hint: 'rich:video' })
    expect(type).toBe('link')
    expect(media.external?.site).toBe('youtube')
  })
  it('unknown site with a Reddit video copy -> video (preview)', () => {
    const { type, media } = classifyPost({ url: 'https://twitter.com/x/status/1', ...rvp })
    expect(type).toBe('video')
    expect(media.external).toBeUndefined()
    expect(media.video?.fallbackUrl).toContain('v.redd.it')
  })
})

describe('resolveExternal', () => {
  afterEach(() => vi.unstubAllGlobals())
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })

  it('redgifs: guest token then HD url', async () => {
    const calls: { url: string; auth?: string }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (u: string, init?: RequestInit) => {
        calls.push({ url: u, auth: (init?.headers as Record<string, string> | undefined)?.Authorization })
        if (u.endsWith('/auth/temporary')) return json({ token: 'tok' })
        return json({ gif: { urls: { sd: 'https://media.redgifs.com/Fox-mobile.mp4', hd: 'https://media.redgifs.com/Fox.mp4' } } })
      }),
    )
    expect(await resolveExternal({ site: 'redgifs', id: 'fox', url: '', kind: 'video' })).toBe('https://media.redgifs.com/Fox.mp4')
    expect(calls[1].auth).toBe('Bearer tok')
  }, 10_000)

  it('streamable: original file, protocol-relative fixed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ status: 2, files: { mp4: { url: '//cdn-cf-east.streamable.com/video/mp4/abc12.mp4?token=x' } } })))
    expect(await resolveExternal({ site: 'streamable', id: 'abc12', url: '', kind: 'video' })).toBe('https://cdn-cf-east.streamable.com/video/mp4/abc12.mp4?token=x')
  })

  it('streamable: fixes the doubled scheme seen in real replies', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ status: 2, files: { mp4: { url: 'https:https://cdn-cf-west.streamable.com/video/x.mp4?Expires=1' } } })))
    expect(await resolveExternal({ site: 'streamable', id: 'abc', url: '', kind: 'video' })).toBe('https://cdn-cf-west.streamable.com/video/x.mp4?Expires=1')
  }, 10_000)

  it('youtube and imgur albums are explicitly unsupported', async () => {
    await expect(resolveExternal({ site: 'youtube', id: 'x', url: '', kind: 'video' })).rejects.toBeInstanceOf(UnsupportedExternal)
    await expect(resolveExternal({ site: 'imgur', id: 'x', url: '', kind: 'album' })).rejects.toBeInstanceOf(UnsupportedExternal)
  })
})
