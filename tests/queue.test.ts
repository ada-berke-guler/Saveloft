import { describe, expect, it } from 'vitest'
import { CONFIG } from '../src/config'
import { CancelledError, RequestQueue } from '../src/reddit/queue'

function fakeClock() {
  let t = 1_000_000
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += Math.max(0, ms)
    },
    advance: (ms: number) => (t += ms),
  }
}

const json = (status = 200, headers: Record<string, string> = {}) =>
  new Response('{}', { status, headers: { 'content-type': 'application/json', ...headers } })

function makeQueue() {
  const clock = fakeClock()
  const q = new RequestQueue({ now: clock.now, sleep: clock.sleep, log: () => {} })
  return { q, clock }
}

describe('RequestQueue', () => {
  it('spaces reads by 2.5–3.5 s and writes by 3–5 s', async () => {
    const { q, clock } = makeQueue()
    const sentAt: number[] = []
    const run = async () => {
      sentAt.push(clock.now())
      return json()
    }
    await Promise.all([q.enqueue('read', 'a', run), q.enqueue('read', 'b', run), q.enqueue('write', 'c', run), q.enqueue('read', 'd', run)])
    const gaps = sentAt.slice(1).map((t, i) => t - sentAt[i])
    expect(gaps[0]).toBeGreaterThanOrEqual(2500)
    expect(gaps[0]).toBeLessThanOrEqual(3500)
    expect(gaps[1]).toBeGreaterThanOrEqual(3000)
    expect(gaps[1]).toBeLessThanOrEqual(5000)
    expect(gaps[2]).toBeGreaterThanOrEqual(2500)
  })

  it('on 429 waits at least 60 s then retries once, and doubles on repeat', async () => {
    const { q, clock } = makeQueue()
    const sentAt: number[] = []
    let calls = 0
    const res = await q.enqueue('read', 'x', async () => {
      sentAt.push(clock.now())
      calls++
      return calls <= 2 ? json(429) : json()
    })
    expect(res.status).toBe(200)
    expect(calls).toBe(3)
    expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(60_000)
    expect(sentAt[2] - sentAt[1]).toBeGreaterThanOrEqual(120_000)
  })

  it('uses x-ratelimit-reset when it is longer than the backoff', async () => {
    const { q, clock } = makeQueue()
    const sentAt: number[] = []
    let calls = 0
    await q.enqueue('read', 'x', async () => {
      sentAt.push(clock.now())
      return ++calls === 1 ? json(429, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '300' }) : json()
    })
    expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(300_000)
  })

  it('stops completely after repeated 429s', async () => {
    const { q } = makeQueue()
    const p = q.enqueue('read', 'x', async () => json(429))
    await new Promise((r) => setTimeout(r, 10))
    expect(q.status().state).toBe('paused')
    expect(q.status().pauseKind).toBe('ratelimit')
    q.cancelAll()
    await expect(p).rejects.toBeInstanceOf(CancelledError)
  })

  it('pauses on 403 with a session message, and Resume retries the same request', async () => {
    const { q } = makeQueue()
    let calls = 0
    const p = q.enqueue('read', 'x', async () => (++calls === 1 ? json(403) : json()))
    await new Promise((r) => setTimeout(r, 10))
    expect(q.status().state).toBe('paused')
    expect(q.status().pauseKind).toBe('session')
    expect(q.status().message).toMatch(/log in/i)
    q.resume()
    expect((await p).status).toBe(200)
    expect(calls).toBe(2)
  })

  it('treats an HTML login page as a session problem', async () => {
    const { q } = makeQueue()
    void q.enqueue('read', 'x', async () => new Response('<html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } }))
    await new Promise((r) => setTimeout(r, 10))
    expect(q.status().pauseKind).toBe('session')
  })

  it('pauses on network error (cable pulled) and resumes where it stopped', async () => {
    const { q } = makeQueue()
    const order: string[] = []
    let offline = true
    const mk = (name: string) => async () => {
      if (offline && name === 'b') throw new TypeError('Failed to fetch')
      order.push(name)
      return json()
    }
    const all = Promise.all([q.enqueue('read', 'a', mk('a')), q.enqueue('read', 'b', mk('b')), q.enqueue('read', 'c', mk('c'))])
    await new Promise((r) => setTimeout(r, 10))
    expect(q.status().pauseKind).toBe('network')
    expect(order).toEqual(['a'])
    offline = false
    q.resume()
    await all
    expect(order).toEqual(['a', 'b', 'c'])
  })

  it('cancelJob drops only that job', async () => {
    const { q } = makeQueue()
    q.pause()
    const a = q.enqueue('read', 'a', async () => json(), 'job1')
    const b = q.enqueue('read', 'b', async () => json(), 'job2')
    q.cancelJob('job1')
    q.resume()
    await expect(a).rejects.toBeInstanceOf(CancelledError)
    expect((await b).status).toBe(200)
  })

  it('waits for the hourly cap and then continues', async () => {
    const clock = fakeClock()
    const start = clock.now()
    const history = Array.from({ length: CONFIG.hourlyRequestCap }, (_, i) => start - 3_000_000 + i)
    const q = new RequestQueue({ now: clock.now, sleep: clock.sleep, loadHistory: async () => history, log: () => {} })
    let sentAt = 0
    await q.enqueue('read', 'x', async () => {
      sentAt = clock.now()
      return json()
    })
    expect(sentAt).toBeGreaterThanOrEqual(history[0] + 3_600_000)
  })
})
