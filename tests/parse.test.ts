import { describe, expect, it } from 'vitest'
import { classifyPost, inlineImageLinks, normalize, previewToOriginal } from '../src/reddit/parse'
import { parseMpd } from '../src/reddit/dash'

const gallery = {
  name: 't3_gal1',
  title: 'My gallery',
  subreddit: 'pics',
  author: 'someone',
  is_gallery: true,
  url: 'https://www.reddit.com/gallery/gal1',
  gallery_data: { items: [{ media_id: 'bbb', caption: 'second-uploaded but first shown' }, { media_id: 'aaa' }, { media_id: 'ccc' }] },
  media_metadata: {
    aaa: { status: 'valid', e: 'Image', m: 'image/png', s: { u: 'https://preview.redd.it/aaa.png?width=3000&format=png&auto=webp&s=x', x: 3000, y: 2000 } },
    bbb: { status: 'valid', e: 'Image', m: 'image/jpg', s: { u: 'https://preview.redd.it/bbb.jpg?width=4032&s=y', x: 4032, y: 3024 } },
    ccc: { status: 'valid', e: 'AnimatedImage', m: 'image/gif', s: { gif: 'https://i.redd.it/ccc.gif', mp4: 'https://preview.redd.it/ccc.gif?format=mp4&s=z', x: 500, y: 400 } },
  },
}

describe('classifyPost', () => {
  it('gallery: keeps gallery order, original i.redd.it URLs, correct extensions', () => {
    const { type, media } = classifyPost(gallery)
    expect(type).toBe('gallery')
    expect(media.originals.map((o) => o.url)).toEqual(['https://i.redd.it/bbb.jpg', 'https://i.redd.it/aaa.png', 'https://i.redd.it/ccc.gif'])
    expect(media.originals[0].fallbackUrl).toContain('preview.redd.it/bbb.jpg')
    expect(media.originals[0].caption).toBe('second-uploaded but first shown')
    expect(media.originals[1].w).toBe(3000)
  })

  it('single image uses url, never preview resolutions', () => {
    const { type, media } = classifyPost({
      url: 'https://i.redd.it/xyz.jpeg',
      post_hint: 'image',
      preview: { images: [{ source: { url: 'https://preview.redd.it/xyz.jpeg?auto=webp&s=1', width: 4000, height: 3000 }, resolutions: [{ url: 'small', width: 108 }] }] },
    })
    expect(type).toBe('image')
    expect(media.originals[0].url).toBe('https://i.redd.it/xyz.jpeg')
    expect(media.originals[0].fallbackUrl).toContain('preview.redd.it')
  })

  it('video: DASH manifest and fallback', () => {
    const { type, media } = classifyPost({
      is_video: true,
      url: 'https://v.redd.it/vid123',
      secure_media: { reddit_video: { dash_url: 'https://v.redd.it/vid123/DASHPlaylist.mpd?a=1', fallback_url: 'https://v.redd.it/vid123/DASH_720.mp4', height: 1080, is_gif: false, has_audio: true } },
    })
    expect(type).toBe('video')
    expect(media.video?.mpd).toContain('DASHPlaylist.mpd')
    expect(media.video?.hasAudio).toBe(true)
  })

  it('crosspost resolves to the parent', () => {
    const { type, media } = classifyPost({ url: '/r/x/comments/abc', crosspost_parent_list: [gallery] })
    expect(type).toBe('gallery')
    expect(media.originals).toHaveLength(3)
  })

  it('text post with inline images', () => {
    const { type, media } = classifyPost({
      is_self: true,
      selftext: 'look https://preview.redd.it/inl1.png?width=640&s=q and ![img](inl2)',
      media_metadata: { inl2: { status: 'valid', e: 'Image', m: 'image/jpg', s: { u: 'https://preview.redd.it/inl2.jpg?s=1', x: 1, y: 1 } } },
    })
    expect(type).toBe('text')
    expect(media.originals.map((o) => o.url)).toEqual(['https://i.redd.it/inl2.jpg', 'https://i.redd.it/inl1.png'])
  })

  it('external link', () => {
    const { type, media } = classifyPost({ url: 'https://imgur.com/a/abc', is_self: false })
    expect(type).toBe('link')
    expect(media.externalUrl).toBe('https://imgur.com/a/abc')
  })
})

describe('helpers', () => {
  it('previewToOriginal handles new-style names', () => {
    expect(previewToOriginal('https://preview.redd.it/my-cool-title-v0-abc123def.png?width=1080&s=x')).toBe('https://i.redd.it/abc123def.png')
    expect(previewToOriginal('https://external-preview.redd.it/x.jpg')).toBeUndefined()
  })
  it('inlineImageLinks dedupes', () => {
    expect(inlineImageLinks('https://i.redd.it/a.jpg https://i.redd.it/a.jpg')).toHaveLength(1)
  })
})

describe('normalize', () => {
  it('comment', () => {
    const it = normalize({
      kind: 't1',
      data: { name: 't1_c1', body: 'hi', author: 'me', subreddit: 'x', link_title: 'Parent', link_permalink: 'https://www.reddit.com/r/x/comments/p/t/', permalink: '/r/x/comments/p/t/c1/', saved: true },
    })
    expect(it.type).toBe('comment')
    expect(it.title).toBe('Parent')
    expect(it.permalink).toBe('https://www.reddit.com/r/x/comments/p/t/c1/')
    expect(it.savedOnReddit).toBe(true)
  })
  it('detects deleted', () => {
    expect(normalize({ kind: 't3', data: { name: 't3_d', author: '[deleted]', selftext: '[removed]', is_self: true } }).deleted).toBe(true)
  })
})

describe('parseMpd', () => {
  const mpd = `<?xml version="1.0"?><MPD><Period>
  <AdaptationSet contentType="video" mimeType="video/mp4">
    <Representation bandwidth="1200000" height="480" width="854" id="1"><BaseURL>DASH_480.mp4</BaseURL></Representation>
    <Representation bandwidth="4800000" height="1080" width="1920" id="3"><BaseURL>DASH_1080.mp4</BaseURL></Representation>
    <Representation bandwidth="2400000" height="720" width="1280" id="2"><BaseURL>DASH_720.mp4</BaseURL></Representation>
  </AdaptationSet>
  <AdaptationSet contentType="audio" mimeType="audio/mp4">
    <Representation bandwidth="64000" id="4"><BaseURL>DASH_AUDIO_64.mp4</BaseURL></Representation>
    <Representation bandwidth="128000" id="5"><BaseURL>DASH_AUDIO_128.mp4</BaseURL></Representation>
  </AdaptationSet></Period></MPD>`
  it('picks highest video and best audio, resolving relative URLs', () => {
    const p = parseMpd(mpd, 'https://v.redd.it/vid123/DASHPlaylist.mpd?a=1')
    expect(p.video?.url).toBe('https://v.redd.it/vid123/DASH_1080.mp4')
    expect(p.audio?.url).toBe('https://v.redd.it/vid123/DASH_AUDIO_128.mp4')
  })
  it('handles older manifests with mimeType only, and no audio', () => {
    const p = parseMpd(
      `<MPD><Period><AdaptationSet mimeType="video/mp4"><Representation bandwidth="1" height="360"><BaseURL>DASH_360</BaseURL></Representation></AdaptationSet></Period></MPD>`,
      'https://v.redd.it/old/DASHPlaylist.mpd',
    )
    expect(p.video?.url).toBe('https://v.redd.it/old/DASH_360')
    expect(p.audio).toBeUndefined()
  })
})
