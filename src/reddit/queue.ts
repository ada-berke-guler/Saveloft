// The ONE shared request queue for all Reddit API calls (PRD section 6).
// Every read and write goes through here, one at a time, spaced out.
// When anything looks wrong, the queue PAUSES with the failed request still at the head,
// so pressing Resume retries exactly where it stopped. It never retries in a tight loop.

import { CONFIG, randBetween } from '../config'

export type Lane = 'read' | 'write'

export class CancelledError extends Error {
  constructor() {
    super('Cancelled')
    this.name = 'CancelledError'
  }
}

export type PauseKind = 'session' | 'network' | 'server' | 'ratelimit' | 'manual' | 'unexpected'

export interface QueueStatus {
  state: 'idle' | 'running' | 'waiting' | 'paused'
  pauseKind?: PauseKind
  message?: string
  resumeAt?: number // epoch ms when an automatic wait ends
  pending: number
  current?: string
  requestsLastHour: number
  totalRequests: number
}

interface Task {
  lane: Lane
  label: string
  jobId?: string
  run: () => Promise<Response>
  resolve: (r: Response) => void
  reject: (e: unknown) => void
}

export interface QueueDeps {
  now: () => number
  sleep: (ms: number, signal: { wake: () => void } & { onWake?: () => void }) => Promise<void>
  loadHistory: () => Promise<number[]>
  saveHistory: (ts: number[]) => void
  log: (msg: string, data?: unknown) => void
}

const HOUR = 3600_000

function defaultSleep(ms: number, signal: { onWake?: () => void }): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, Math.max(0, ms))
    signal.onWake = () => {
      clearTimeout(t)
      resolve()
    }
  })
}

export class RequestQueue {
  private tasks: Task[] = []
  private lastRequestAt = 0
  private history: number[] = [] // timestamps of requests in the last hour
  private totalRequests = 0
  private consecutive429 = 0
  private loopRunning = false
  private paused: { kind: PauseKind; message: string } | null = null
  private waitingUntil: { at: number; message: string } | null = null
  private current: string | undefined
  private wakeSignal: { wake: () => void; onWake?: () => void } = { wake: () => this.wakeSignal.onWake?.() }
  private listeners = new Set<(s: QueueStatus) => void>()
  private deps: QueueDeps
  private ready: Promise<void>

  constructor(deps: Partial<QueueDeps> = {}) {
    this.deps = {
      now: () => Date.now(),
      sleep: defaultSleep,
      loadHistory: async () => [],
      saveHistory: () => {},
      log: (m, d) => console.log('[queue]', m, d ?? ''),
      ...deps,
    }
    this.ready = this.deps.loadHistory().then((h) => {
      this.history = h.filter((t) => t > this.deps.now() - HOUR)
    })
  }

  onChange(fn: (s: QueueStatus) => void): () => void {
    this.listeners.add(fn)
    fn(this.status())
    return () => this.listeners.delete(fn)
  }

  status(): QueueStatus {
    const now = this.deps.now()
    const state: QueueStatus['state'] = this.paused
      ? 'paused'
      : this.waitingUntil
        ? 'waiting'
        : this.tasks.length || this.current
          ? 'running'
          : 'idle'
    return {
      state,
      pauseKind: this.paused?.kind,
      message: this.paused?.message ?? this.waitingUntil?.message,
      resumeAt: this.waitingUntil?.at,
      pending: this.tasks.length,
      current: this.current,
      requestsLastHour: this.history.filter((t) => t > now - HOUR).length,
      totalRequests: this.totalRequests,
    }
  }

  private emit() {
    const s = this.status()
    this.listeners.forEach((fn) => fn(s))
  }

  /** Queue one Reddit API request. Resolves with the Response once it has been sent successfully. */
  enqueue(lane: Lane, label: string, run: () => Promise<Response>, jobId?: string): Promise<Response> {
    return new Promise<Response>((resolve, reject) => {
      this.tasks.push({ lane, label, run, resolve, reject, jobId })
      this.emit()
      void this.loop()
    })
  }

  /** Drop all not-yet-sent requests for a job (the in-flight one, if any, finishes). */
  cancelJob(jobId: string) {
    const keep: Task[] = []
    for (const t of this.tasks) {
      if (t.jobId === jobId) t.reject(new CancelledError())
      else keep.push(t)
    }
    this.tasks = keep
    if (!this.tasks.length && this.paused) this.paused = null
    this.emit()
  }

  cancelAll() {
    for (const t of this.tasks) t.reject(new CancelledError())
    this.tasks = []
    this.paused = null
    this.emit()
  }

  pause(message = 'Paused by you') {
    this.paused = { kind: 'manual', message }
    this.emit()
  }

  resume() {
    this.paused = null
    this.consecutive429 = Math.min(this.consecutive429, CONFIG.max429InARow - 1)
    this.waitingUntil = null
    this.wakeSignal.wake()
    this.emit()
    void this.loop()
  }

  private stop(kind: PauseKind, message: string) {
    this.deps.log(`PAUSED (${kind}): ${message}`)
    this.paused = { kind, message }
    this.emit()
  }

  private async waitUntil(at: number, message: string) {
    this.waitingUntil = { at, message }
    this.emit()
    while (!this.paused && this.waitingUntil && this.deps.now() < at) {
      await this.deps.sleep(at - this.deps.now(), this.wakeSignal)
    }
    this.waitingUntil = null
    this.emit()
  }

  private async loop() {
    if (this.loopRunning) return
    this.loopRunning = true
    try {
      await this.ready
      while (this.tasks.length && !this.paused) {
        const task = this.tasks[0]

        // 1. Hourly session cap.
        const now = this.deps.now()
        this.history = this.history.filter((t) => t > now - HOUR)
        if (this.history.length >= CONFIG.hourlyRequestCap) {
          const at = this.history[0] + HOUR + 1000
          await this.waitUntil(
            at,
            `Hourly cap of ${CONFIG.hourlyRequestCap} requests reached. Continuing automatically at ${new Date(at).toLocaleTimeString()}.`,
          )
          continue
        }

        // 2. Spacing between requests (shared by reads and writes).
        const gap =
          task.lane === 'write'
            ? randBetween(CONFIG.writeIntervalMinMs, CONFIG.writeIntervalMaxMs)
            : CONFIG.readIntervalMs + randBetween(CONFIG.readJitterMinMs, CONFIG.readJitterMaxMs)
        const earliest = this.lastRequestAt + gap
        if (this.deps.now() < earliest) {
          this.current = `waiting to send: ${task.label}`
          this.emit()
          await this.deps.sleep(earliest - this.deps.now(), this.wakeSignal)
          if (this.paused) break
          if (this.tasks[0] !== task) continue // it was cancelled while we waited
        }

        // 3. Send.
        this.current = task.label
        this.emit()
        this.lastRequestAt = this.deps.now()
        this.history.push(this.lastRequestAt)
        this.totalRequests++
        this.deps.saveHistory(this.history)

        let res: Response
        try {
          res = await task.run()
        } catch (e) {
          this.current = undefined
          this.stop('network', `Network error on "${task.label}": ${(e as Error).message}. Check your connection, then press Resume.`)
          break
        }
        this.current = undefined

        const verdict = classify(res)
        if (verdict.kind === 'ok') {
          this.consecutive429 = 0
          this.tasks.shift()
          task.resolve(res)
          // Respect Reddit's own rate-limit headers if present.
          const rl = readRateLimit(res)
          if (rl && rl.remaining < CONFIG.rateLimitRemainingFloor) {
            await this.waitUntil(
              this.deps.now() + rl.resetSec * 1000 + 1000,
              `Reddit says only ${rl.remaining} requests left; waiting ${rl.resetSec}s for its reset.`,
            )
          }
        } else if (verdict.kind === '429') {
          this.consecutive429++
          if (this.consecutive429 >= CONFIG.max429InARow) {
            this.stop('ratelimit', `Got HTTP 429 ${this.consecutive429} times in a row. Stopped. Wait a while, then press Resume.`)
            break
          }
          const backoff = CONFIG.backoffInitialMs * 2 ** (this.consecutive429 - 1)
          const reset = (readRateLimit(res)?.resetSec ?? 0) * 1000
          const waitMs = Math.max(backoff, reset)
          this.deps.log(`429 received, waiting ${waitMs} ms`)
          await this.waitUntil(this.deps.now() + waitMs, `Reddit rate limit (429). Waiting ${Math.round(waitMs / 1000)}s before retrying once.`)
        } else {
          this.stop(verdict.kind, verdict.message)
          break
        }
        this.emit()
      }
    } finally {
      this.loopRunning = false
      this.current = undefined
      this.emit()
    }
  }
}

type Verdict = { kind: 'ok' } | { kind: '429' } | { kind: PauseKind; message: string }

export function classify(res: Response): Verdict {
  if (res.status === 429) return { kind: '429' }
  if (res.status === 401 || res.status === 403) {
    return { kind: 'session', message: `Session problem (HTTP ${res.status}). Log in to reddit.com in this browser, then press Resume.` }
  }
  if (res.redirected && /\/login|\/register|account\/login/.test(res.url)) {
    return { kind: 'session', message: 'Session problem (redirected to login). Log in to reddit.com, then press Resume.' }
  }
  const ct = res.headers.get('content-type') ?? ''
  if (res.ok && ct.includes('text/html')) {
    return { kind: 'session', message: 'Session problem (got an HTML page instead of JSON). Log in to reddit.com, then press Resume.' }
  }
  if (res.status >= 500) {
    return { kind: 'server', message: `Reddit server error (HTTP ${res.status}). Press Resume to retry when you want.` }
  }
  if (res.ok || res.status === 404) return { kind: 'ok' }
  return { kind: 'unexpected', message: `Unexpected HTTP ${res.status} from ${res.url}. Stopped to be safe.` }
}

export function readRateLimit(res: Response): { remaining: number; resetSec: number } | null {
  const rem = res.headers.get('x-ratelimit-remaining')
  const reset = res.headers.get('x-ratelimit-reset')
  if (rem == null || reset == null) return null
  const remaining = parseFloat(rem)
  const resetSec = parseFloat(reset)
  if (Number.isNaN(remaining) || Number.isNaN(resetSec)) return null
  return { remaining, resetSec }
}

/** Small semaphore for CDN media downloads (max N in parallel). */
export class Semaphore {
  private active = 0
  private waiters: (() => void)[] = []
  constructor(private max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiters.push(r))
    this.active++
    try {
      return await fn()
    } finally {
      this.active--
      this.waiters.shift()?.()
    }
  }
}
