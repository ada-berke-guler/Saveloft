// downloadItem with a fake chrome.downloads: which files get written in normal vs. media-only mode.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../src/db'
import { downloadItem, hasDownloadableMedia, hasMultipleMedia, runDownloads } from '../src/jobs/download'
import type { Item } from '../src/types'
import { buildMarkdown } from '../src/download/markdown'
import { parseThread } from '../src/reddit/comments'

let saved: string[] = []

beforeEach(async () => {
  saved = []
  await db.items.clear()
  let nextId = 1
  const listeners: ((d: unknown) => void)[] = []
  vi.stubGlobal('chrome', {
    runtime: { lastError: undefined },
    downloads: {
      download: async ({ filename }: { filename: string }) => {
        saved.push(filename)
        const id = nextId++
        setTimeout(() => listeners.forEach((l) => l({ id, state: { current: 'complete' } })), 0)
        return id
      },
      onChanged: { addListener: (l: (d: unknown) => void) => listeners.push(l), removeListener: () => {} },
    },
  })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } })))
})

function item(over: Partial<Item>): Item {
  return {
    id: 't3_abc',
    kind: 'post',
    type: 'image',
    subreddit: 'pics',
    author: 'a',
    title: 'Nice',
    body_md: '',
    permalink: 'https://www.reddit.com/r/pics/comments/abc/nice/',
    url: '',
    created_utc: 1700000000,
    score: 1,
    num_comments: 0,
    over_18: false,
    media: { originals: [{ url: 'https://i.redd.it/abc.jpg' }] },
    raw: { kind: 't3', data: {} },
    source: 'listing',
    saved_index: 0,
    status: 'saved',
    ...over,
  }
}

const folder = 'Saveloft/pics/2023-11-14_abc_nice'

describe('download modes', () => {
  it('normal mode saves post.json, the media and post.md', async () => {
    const it = item({})
    await db.items.put(it)
    expect(await downloadItem(it)).toEqual({ outcome: 'ok', warning: undefined })
    expect(saved.sort()).toEqual([`${folder}/image.jpg`, `${folder}/post.json`, `${folder}/post.md`])
  })

  it('media-only mode saves just the media', async () => {
    const it = item({})
    await db.items.put(it)
    expect((await downloadItem(it, { mediaOnly: true })).outcome).toBe('ok')
    expect(saved).toEqual([`${folder}/image.jpg`])
  })

  it('media-only mode: gallery saves every image and nothing else', async () => {
    const it = item({ type: 'gallery', media: { originals: [{ url: 'https://i.redd.it/a.jpg' }, { url: 'https://i.redd.it/b.jpg' }] } })
    await db.items.put(it)
    await downloadItem(it, { mediaOnly: true })
    expect(saved.sort()).toEqual([`${folder}/01.jpg`, `${folder}/02.jpg`])
  })

  it('media-only mode skips posts without a photo/video', async () => {
    const text = item({ id: 't3_txt', type: 'text', media: { originals: [] } })
    const link = item({ id: 't3_lnk', type: 'link', media: { originals: [], externalUrl: 'https://youtu.be/x' } })
    const img = item({})
    await db.items.bulkPut([text, link, img])
    expect(hasDownloadableMedia(text)).toBe(false)
    const job = await runDownloads([text, link, img], { mediaOnly: true })
    expect(job.progress).toMatch(/Downloaded 1 \/ 3 \(media only\), 2 skipped \(no photo\/video\)/)
    expect(saved).toEqual([`${folder}/image.jpg`])
  })

  it('media-only mode still downloads inline images of a text post', async () => {
    const it = item({ type: 'text', body_md: 'see', media: { originals: [{ url: 'https://i.redd.it/in.jpg' }] } })
    await db.items.put(it)
    await downloadItem(it, { mediaOnly: true })
    expect(saved).toEqual([`${folder}/inline_01.jpg`])
  })

  it('flat mode saves into the subreddit folder with the post name on every file', async () => {
    const it = item({})
    await db.items.put(it)
    await downloadItem(it, { flat: true })
    const sub = 'Saveloft/pics'
    const base = '2023-11-14_abc_nice'
    expect(saved.sort()).toEqual([`${sub}/${base}.jpg`, `${sub}/${base}.json`, `${sub}/${base}.md`])
  })

  it('downloading the same item twice saves it again (no "already downloaded" state)', async () => {
    const it = item({})
    await db.items.put(it)
    await runDownloads([it], { mediaOnly: true })
    await runDownloads([it], { mediaOnly: true })
    expect(saved).toEqual([`${folder}/image.jpg`, `${folder}/image.jpg`])
  })

  it('flat + media-only: gallery images are numbered after the post name', async () => {
    const it = item({ type: 'gallery', media: { originals: [{ url: 'https://i.redd.it/a.jpg' }, { url: 'https://i.redd.it/b.jpg' }] } })
    await db.items.put(it)
    await downloadItem(it, { flat: true, mediaOnly: true })
    expect(saved.sort()).toEqual(['Saveloft/pics/2023-11-14_abc_nice_01.jpg', 'Saveloft/pics/2023-11-14_abc_nice_02.jpg'])
  })
})

describe('pick media', () => {
  const three = { originals: [{ url: 'https://i.redd.it/a.jpg' }, { url: 'https://i.redd.it/b.jpg' }, { url: 'https://i.redd.it/c.jpg' }] }

  it('only multi-media galleries / text posts qualify', () => {
    expect(hasMultipleMedia(item({ type: 'gallery', media: three }))).toBe(true)
    expect(hasMultipleMedia(item({ type: 'text', media: three }))).toBe(true)
    expect(hasMultipleMedia(item({}))).toBe(false)
    expect(hasMultipleMedia(item({ type: 'gallery', media: { originals: [{ url: 'https://i.redd.it/a.jpg' }] } }))).toBe(false)
  })

  it('gallery: saves only the picked files, keeping their numbers', async () => {
    const it = item({ type: 'gallery', media: three })
    await db.items.put(it)
    await downloadItem(it, { mediaOnly: true, pick: { t3_abc: [0, 2] } })
    expect(saved.sort()).toEqual([`${folder}/01.jpg`, `${folder}/03.jpg`])
  })

  it('text post: picked inline images plus post files', async () => {
    const it = item({ type: 'text', body_md: 'x', media: three })
    await db.items.put(it)
    await downloadItem(it, { pick: { t3_abc: [1] } })
    expect(saved.sort()).toEqual([`${folder}/inline_02.jpg`, `${folder}/post.json`, `${folder}/post.md`])
  })

  it('items without a pick entry get everything', async () => {
    const it = item({ type: 'gallery', media: three })
    await db.items.put(it)
    await downloadItem(it, { mediaOnly: true, pick: { t3_other: [0] } })
    expect(saved).toHaveLength(3)
  })

  it('media-only with nothing picked is skipped', async () => {
    const it = item({ type: 'gallery', media: three })
    await db.items.put(it)
    expect((await downloadItem(it, { mediaOnly: true, pick: { t3_abc: [] } })).outcome).toBe('skipped')
    expect(saved).toEqual([])
  })
})

describe('download results and comments', () => {
  it('reports each item to onResult (used by unsave-after-download)', async () => {
    const img = item({})
    const text = item({ id: 't3_txt', type: 'text', media: { originals: [] } })
    await db.items.bulkPut([img, text])
    const seen: [string, string][] = []
    await runDownloads([img, text], { mediaOnly: true }, (it, r) => seen.push([it.id, r.outcome]))
    expect(seen).toEqual([
      ['t3_abc', 'ok'],
      ['t3_txt', 'skipped'],
    ])
  })

  it('writes the comment tree into post.md', () => {
    const c = (id: string, body: string, replies: unknown[] = []) => ({
      kind: 't1',
      data: { id, author: `u${id}`, score: 3, created_utc: 1700000000, body, is_submitter: id === '2', replies: replies.length ? { data: { children: replies } } : '' },
    })
    const thread = parseThread([{}, { data: { children: [c('1', 'top\nline two', [c('2', 'reply')]), { kind: 'more', data: { count: 5 } }] } }])
    const md = buildMarkdown(item({}), [], thread)
    expect(md).toContain('## Comments (2)')
    expect(md).toContain('**u/u1** · 3 points · 2023-11-14\n\ntop\nline two')
    expect(md).toContain('> **u/u2** (OP) · 3 points')
    expect(md).toContain('> reply')
    expect(md).toContain('_5 more comments not loaded_')
  })
})
