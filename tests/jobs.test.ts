// Job-level tests against a fake Reddit (mocked fetch) and fake IndexedDB.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CONFIG } from '../src/config'
import { db } from '../src/db'
import { queue } from '../src/reddit/api'
import { runSync } from '../src/jobs/sync'
import { addCsvEntries, entriesFromCsv, runFillDetails } from '../src/jobs/csvImport'
import { runSetSaved } from '../src/jobs/unsave'
import { changeTag } from '../src/jobs/tags'

// No waiting in tests.
Object.assign(CONFIG, { readIntervalMs: 0, readJitterMinMs: 0, readJitterMaxMs: 0, writeIntervalMinMs: 0, writeIntervalMaxMs: 0 })

const post = (id: string, extra: object = {}) => ({ kind: 't3', data: { name: `t3_${id}`, id, title: `Post ${id}`, subreddit: 'test', author: 'a', is_self: true, selftext: 'body', permalink: `/r/test/comments/${id}/x/`, created_utc: 1700000000, saved: true, ...extra } })
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })

let saved: ReturnType<typeof post>[] = []
let offlineOnAfter: string | null = null
const posts: { url: string; body: string }[] = []
const infoDb: Record<string, ReturnType<typeof post>> = {}

function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input))
  if (init?.method === 'POST') {
    posts.push({ url: url.pathname, body: String(init.body) })
    return Promise.resolve(json({}))
  }
  if (url.pathname === '/api/me.json') return Promise.resolve(json({ kind: 't2', data: { name: 'tester', modhash: 'mh123' } }))
  if (url.pathname === '/user/tester/saved.json') {
    const after = url.searchParams.get('after')
    if (after && after === offlineOnAfter) return Promise.reject(new TypeError('Failed to fetch'))
    const limit = Number(url.searchParams.get('limit'))
    const start = after ? saved.findIndex((p) => p.data.name === after) + 1 : 0
    const page = saved.slice(start, start + limit)
    const next = start + limit < saved.length ? page[page.length - 1].data.name : null
    return Promise.resolve(json({ kind: 'Listing', data: { after: next, children: page } }))
  }
  if (url.pathname === '/api/info.json') {
    const ids = url.searchParams.get('id')!.split(',')
    return Promise.resolve(json({ kind: 'Listing', data: { after: null, children: ids.map((i) => infoDb[i]).filter(Boolean) } }))
  }
  return Promise.resolve(new Response('nope', { status: 500 }))
}

beforeEach(async () => {
  await db.items.clear()
  await db.settings.clear()
  await db.actions_log.clear()
  saved = []
  posts.length = 0
  offlineOnAfter = null
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
})

const tick = () => new Promise((r) => setTimeout(r, 20))

describe('sync', () => {
  it('syncs all pages, then a new item lands on top', async () => {
    Object.assign(CONFIG, { pageSize: 2 })
    saved = [post('a'), post('b'), post('c')]
    const j1 = await runSync()
    expect(j1.error).toBeUndefined()
    let items = await db.items.orderBy('saved_index').toArray()
    expect(items.map((i) => i.id)).toEqual(['t3_a', 't3_b', 't3_c'])

    saved = [post('new'), ...saved]
    const j2 = await runSync()
    expect(j2.progress).toMatch(/4 items in listing/)
    items = await db.items.orderBy('saved_index').toArray()
    expect(items.map((i) => i.id)).toEqual(['t3_new', 't3_a', 't3_b', 't3_c'])
  })

  it('sync removes items that left the saved list', async () => {
    Object.assign(CONFIG, { pageSize: 100 })
    saved = [post('a'), post('b')]
    await runSync()
    saved = [post('a')]
    const j = await runSync()
    expect(j.progress).toMatch(/1 no longer saved, removed/)
    expect(await db.items.get('t3_b')).toBeUndefined()
    expect(await db.items.get('t3_a')).toBeDefined()
  })

  it('pulling the network mid full-sync pauses, and Resume continues from the same page', async () => {
    Object.assign(CONFIG, { pageSize: 1 })
    saved = [post('a'), post('b'), post('c')]
    offlineOnAfter = 't3_a'
    const p = runSync()
    await tick()
    expect(queue.status().pauseKind).toBe('network')
    expect(await db.items.count()).toBe(1) // page 1 checkpointed
    offlineOnAfter = null
    queue.resume()
    const j = await p
    expect(j.error).toBeUndefined()
    expect((await db.items.orderBy('saved_index').toArray()).map((i) => i.id)).toEqual(['t3_a', 't3_b', 't3_c'])
  })
})

describe('CSV import', () => {
  it('adds placeholders, fills details, marks deleted, drops no-longer-saved', async () => {
    infoDb.t3_p1 = post('p1')
    infoDb.t3_p2 = post('p2', { saved: false })
    infoDb.t1_c1 = { kind: 't1', data: { name: 't1_c1', id: 'c1', body: 'a comment', subreddit: 'test', author: 'b', permalink: '/r/test/comments/p1/x/c1/', link_title: 'Post p1', saved: true } } as never
    const postsCsv = entriesFromCsv('saved_posts.csv', 'id,permalink\np1,/r/test/comments/p1/x/\np2,/r/test/comments/p2/x/\ngone,/r/test/comments/gone/x/\n')
    const commentsCsv = entriesFromCsv('saved_comments.csv', 'id,permalink\nc1,/r/test/comments/p1/x/c1/\n')
    const r = await addCsvEntries([...postsCsv, ...commentsCsv])
    expect(r.added).toBe(4)
    expect((await addCsvEntries(postsCsv)).added).toBe(0) // re-import skips known ones

    const job = await runFillDetails()
    expect(job.error).toBeUndefined()
    expect((await db.items.get('t3_p1'))!.status).toBe('saved')
    expect((await db.items.get('t3_p1'))!.title).toBe('Post p1')
    expect(await db.items.get('t3_p2')).toBeUndefined()
    expect((await db.items.get('t3_gone'))!.status).toBe('deleted_on_reddit')
    expect((await db.items.get('t1_c1'))!.type).toBe('comment')
    expect(await db.items.filter((i) => !!i.needs_details).count()).toBe(0)
  })
})

describe('unsave / re-save', () => {
  it('posts unsave with modhash and drops the item; re-save + Sync brings it back on top', async () => {
    Object.assign(CONFIG, { pageSize: 100 })
    saved = [post('a'), post('b')]
    await runSync()
    const j = await runSetSaved(['t3_b'], false)
    expect(j.error).toBeUndefined()
    expect(posts[0].url).toBe('/api/unsave')
    expect(posts[0].body).toContain('id=t3_b')
    expect(posts[0].body).toContain('uh=mh123')
    expect(await db.items.get('t3_b')).toBeUndefined()

    await runSetSaved(['t3_b'], true)
    expect(posts[1].url).toBe('/api/save')
    saved = [post('b'), post('a')] // Reddit puts a re-saved item first
    await runSync()
    const items = await db.items.orderBy('saved_index').toArray()
    expect(items[0].id).toBe('t3_b')
    expect(items[0].status).toBe('saved')
  })
})

describe('tags', () => {
  it('adds normalised tags, removes them, and keeps them through a sync', async () => {
    Object.assign(CONFIG, { pageSize: 100 })
    saved = [post('a'), post('b')]
    await runSync()
    await changeTag(['t3_a', 't3_b'], '  #Sonra Oku ', true)
    await changeTag(['t3_a'], 'sonra-oku', true) // no duplicate
    expect((await db.items.get('t3_a'))!.tags).toEqual(['sonra-oku'])
    expect(await db.items.where('tags').equals('sonra-oku').count()).toBe(2)

    await runSync()
    expect((await db.items.get('t3_b'))!.tags).toEqual(['sonra-oku'])

    await changeTag(['t3_b'], 'sonra-oku', false)
    expect((await db.items.get('t3_b'))!.tags).toBeUndefined()
  })
})
