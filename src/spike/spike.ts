// Phase 0 verification spike. Plain TS, no framework. Results go to the console and a table,
// and can be copied as Markdown for ENDPOINTS.md.
import '../app/style.css'
import { parseMpd } from '../reddit/dash'
import { classifyPost } from '../reddit/parse'

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Result {
  check: string
  method: string
  url: string
  status: number | string
  ok: boolean
  notes: string
  headers: Record<string, string>
  sample: string
}

const results: Result[] = []
let username = ''
let modhash = ''
const sampleItems: { name: string; label: string }[] = []
let workingBase = ''

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let lastAt = 0
async function spaced() {
  const wait = lastAt + 2500 + Math.random() * 1000 - Date.now()
  if (wait > 0) await sleep(wait)
  lastAt = Date.now()
}

function redact(s: string): string {
  let out = s
  if (username) out = out.split(username).join('{username}')
  if (modhash) out = out.split(modhash).join('<modhash>')
  return out
}

function pickHeaders(res: Response): Record<string, string> {
  const out: Record<string, string> = {}
  for (const h of ['content-type', 'x-ratelimit-remaining', 'x-ratelimit-used', 'x-ratelimit-reset', 'cache-control']) {
    const v = res.headers.get(h)
    if (v) out[h] = v
  }
  if (res.redirected) out['redirected-to'] = res.url
  return out
}

function render() {
  const tb = $('results')
  tb.innerHTML = ''
  for (const r of results) {
    const tr = document.createElement('tr')
    const cells = [r.check, `${r.method} ${redact(r.url)}`, String(r.status), r.ok ? '✅ works' : '❌ fails', redact(r.notes)]
    for (const c of cells) {
      const td = document.createElement('td')
      td.textContent = c
      tr.appendChild(td)
    }
    tb.appendChild(tr)
  }
}

function add(r: Result) {
  results.push(r)
  console.log(`[spike] ${r.ok ? 'OK ' : 'FAIL'} ${r.check}`, r)
  render()
}

function status(t: string) {
  $('status').textContent = t
}

async function tryFetch(
  check: string,
  url: string,
  init: RequestInit = {},
  judge: (res: Response, body: any, text: string) => { ok: boolean; notes: string },
): Promise<{ ok: boolean; body: any }> {
  await spaced()
  status(`Running: ${check}…`)
  const method = init.method ?? 'GET'
  try {
    const res = await fetch(url, { credentials: 'include', ...init })
    const text = await res.text()
    let body: any = null
    try {
      body = JSON.parse(text)
    } catch {
      /* not JSON */
    }
    const v = res.status === 429 ? { ok: false, notes: 'HTTP 429 rate limited — stop and wait before retrying' } : judge(res, body, text)
    add({ check, method, url, status: res.status, ok: v.ok, notes: v.notes, headers: pickHeaders(res), sample: text.slice(0, 1500) })
    return { ok: v.ok, body }
  } catch (e) {
    add({ check, method, url, status: 'network error', ok: false, notes: String(e), headers: {}, sample: '' })
    return { ok: false, body: null }
  }
}

async function readChecks() {
  $<HTMLButtonElement>('run-read').disabled = true
  results.length = 0
  sampleItems.length = 0
  render()

  // 1. Who am I — www first, then old.
  for (const base of ['https://www.reddit.com', 'https://old.reddit.com']) {
    const r = await tryFetch(`Who am I (${new URL(base).host})`, `${base}/api/me.json?raw_json=1`, {}, (res, b) => {
      const name = b?.data?.name
      if (!name) return { ok: false, notes: res.ok ? 'JSON had no username: cookies not sent or not logged in' : 'not JSON / refused' }
      username = name
      modhash = b.data.modhash ?? ''
      return { ok: true, notes: `logged in; modhash ${b.data.modhash ? 'present' : 'MISSING (writes may need another way)'}` }
    })
    if (r.ok) {
      workingBase = base
      break
    }
  }
  if (!workingBase) {
    status('Not logged in (or cookies not sent). Log in to reddit.com in this browser and run again.')
    $<HTMLButtonElement>('run-read').disabled = false
    return
  }

  // 2. Saved listing.
  let children: any[] = []
  let after: string | null = null
  for (const base of [workingBase, workingBase.includes('www') ? 'https://old.reddit.com' : 'https://www.reddit.com']) {
    const r = await tryFetch(
      `Saved listing (${new URL(base).host})`,
      `${base}/user/${encodeURIComponent(username)}/saved.json?limit=25&raw_json=1`,
      {},
      (_res, b) => {
        if (b?.kind !== 'Listing') return { ok: false, notes: 'not a Listing' }
        children = b.data.children
        after = b.data.after
        const kinds = children.reduce((m: Record<string, number>, c: any) => ((m[c.kind] = (m[c.kind] ?? 0) + 1), m), {})
        return { ok: true, notes: `${children.length} items (${JSON.stringify(kinds)}), after cursor: ${after ? 'yes' : 'none'}` }
      },
    )
    if (r.ok) {
      workingBase = base
      break
    }
  }

  // 3. Pagination with `after`.
  if (after) {
    await tryFetch(
      'Saved listing page 2 (after cursor)',
      `${workingBase}/user/${encodeURIComponent(username)}/saved.json?limit=5&after=${after}&raw_json=1`,
      {},
      (_res, b) => ({ ok: b?.kind === 'Listing', notes: b?.kind === 'Listing' ? `${b.data.children.length} items, next cursor ${b.data.after ? 'yes' : 'none'}` : 'not a Listing' }),
    )
  }

  // 4. api/info lookup (used by CSV import).
  const ids = children.slice(0, 3).map((c) => c.data.name)
  const commentId = children.find((c) => c.kind === 't1')?.data.name
  if (commentId && !ids.includes(commentId)) ids.push(commentId)
  if (ids.length) {
    await tryFetch('Lookup by ID (api/info.json)', `${workingBase}/api/info.json?id=${ids.join(',')}&raw_json=1`, {}, (_res, b) => {
      const got = b?.data?.children?.map((c: any) => c.data.name) ?? []
      const missing = ids.filter((i) => !got.includes(i))
      const savedFlag = b?.data?.children?.[0]?.data?.saved
      return {
        ok: got.length > 0,
        notes: `asked ${ids.length}, got ${got.length}${missing.length ? `, missing ${missing.join(',')}` : ''}; "saved" field: ${savedFlag}`,
      }
    })
  }

  // 5. Media checks on whatever types are in the sample.
  const posts = children.filter((c) => c.kind === 't3').map((c) => ({ d: c.data, ...classifyPost(c.data) }))
  const video = posts.find((p) => p.type === 'video' && p.media.video?.mpd)
  if (video) {
    const mpd = video.media.video!.mpd!
    await tryFetch('Video manifest (DASHPlaylist.mpd)', mpd, { credentials: 'omit' }, (res, _b, text) => {
      if (!res.ok) return { ok: false, notes: 'manifest not reachable' }
      const pick = parseMpd(text, mpd)
      return {
        ok: !!pick.video,
        notes: `${pick.all.length} streams; best video ${pick.video?.height ?? '?'}p (${pick.video?.url.split('/').pop()}), audio ${pick.audio ? pick.audio.url.split('/').pop() : 'NONE'}; reddit says height ${video.media.video?.height}`,
      }
    })
  } else add({ check: 'Video manifest', method: '-', url: '-', status: '-', ok: false, notes: 'skipped: no v.redd.it video in your first 25 saved items', headers: {}, sample: '' })

  const gallery = posts.find((p) => p.type === 'gallery' && p.media.originals.length)
  const image = posts.find((p) => p.type === 'image')
  for (const [label, p] of [['Gallery original (i.redd.it)', gallery], ['Image original', image]] as const) {
    if (!p) {
      add({ check: label, method: '-', url: '-', status: '-', ok: false, notes: 'skipped: none in your first 25 saved items', headers: {}, sample: '' })
      continue
    }
    const o = p.media.originals[0]
    await tryFetch(label, o.url, { credentials: 'omit' }, (res) => ({
      ok: res.ok && (res.headers.get('content-type') ?? '').startsWith('image'),
      notes: `${res.headers.get('content-type')} ${res.headers.get('content-length') ?? '?'} bytes; expected ${o.w ?? '?'}×${o.h ?? '?'}${o.fallbackUrl ? '; has fallback' : ''}`,
    }))
  }

  for (const c of children.slice(0, 25)) {
    const d = c.data
    sampleItems.push({ name: d.name, label: `${d.name} · r/${d.subreddit} · ${(d.title ?? d.body ?? '').slice(0, 60)}` })
  }
  const sel = $<HTMLSelectElement>('write-item')
  sel.innerHTML = ''
  for (const s of sampleItems) {
    const o = document.createElement('option')
    o.value = s.name
    o.textContent = s.label
    sel.appendChild(o)
  }
  sel.disabled = !sampleItems.length
  $<HTMLButtonElement>('run-write').disabled = !sampleItems.length
  $<HTMLButtonElement>('run-read').disabled = false
  status(`Read checks done. Working base: ${workingBase}. Optionally run the write test, then copy the report.`)
}

async function isSaved(id: string): Promise<boolean | undefined> {
  const r = await tryFetch(`Verify saved flag of ${id}`, `${workingBase}/api/info.json?id=${id}&raw_json=1`, {}, (_res, b) => {
    const s = b?.data?.children?.[0]?.data?.saved
    return { ok: typeof s === 'boolean', notes: `saved = ${s}` }
  })
  return r.body?.data?.children?.[0]?.data?.saved
}

async function writeCheck() {
  const id = $<HTMLSelectElement>('write-item').value
  if (!id || !confirm(`This will UNSAVE ${id} and then immediately SAVE it again (it will move to the top of your saved list). Continue?`)) return
  $<HTMLButtonElement>('run-write').disabled = true

  for (const [verb, wantSaved] of [['unsave', false], ['save', true]] as const) {
    let done = false
    for (const base of ['https://www.reddit.com', 'https://old.reddit.com']) {
      const body = new URLSearchParams({ id })
      const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' }
      if (modhash) {
        body.set('uh', modhash)
        headers['X-Modhash'] = modhash
      }
      const r = await tryFetch(`${verb} (${new URL(base).host})`, `${base}/api/${verb}`, { method: 'POST', headers, body }, (res, b, text) => {
        const errs = b?.json?.errors
        const ok = res.ok && b !== null && !(Array.isArray(errs) && errs.length) && !b?.error
        return { ok, notes: `reply: ${text.slice(0, 120) || '(empty)'}` }
      })
      if (r.ok) {
        const s = await isSaved(id)
        if (s === wantSaved) {
          add({ check: `${verb} confirmed via api/info`, method: '-', url: base, status: '-', ok: true, notes: `use writeBase = ${base}`, headers: {}, sample: '' })
          done = true
          break
        }
        add({ check: `${verb} NOT reflected`, method: '-', url: base, status: '-', ok: false, notes: `request looked OK but saved = ${s}`, headers: {}, sample: '' })
      }
    }
    if (!done) {
      status(`${verb} failed on both hosts. ${verb === 'save' ? `IMPORTANT: ${id} may now be unsaved — re-save it on reddit.com.` : ''}`)
      $<HTMLButtonElement>('run-write').disabled = false
      return
    }
  }
  status('Write test done: unsave and re-save both work.')
  $<HTMLButtonElement>('run-write').disabled = false
}

function report(): string {
  const lines = [
    `# Endpoint check results`,
    ``,
    `Run: ${new Date().toISOString()} · Chrome ${/Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? '?'} · working read base: ${workingBase || 'none'}`,
    ``,
    `| Check | Request | HTTP | Result | Notes |`,
    `|---|---|---|---|---|`,
    ...results.map((r) => `| ${r.check} | \`${r.method} ${redact(r.url)}\` | ${r.status} | ${r.ok ? 'works' : 'FAILS'} | ${redact(r.notes).replace(/\|/g, '\\|')} |`),
    ``,
    `## Response details`,
    ``,
  ]
  for (const r of results) {
    if (r.method === '-') continue
    lines.push(`### ${r.check}`, ``, `Headers: \`${redact(JSON.stringify(r.headers))}\``, ``)
    if (r.sample) lines.push('```', redact(r.sample.slice(0, 600)), '```', '')
  }
  return lines.join('\n')
}

$('run-read').addEventListener('click', () => void readChecks())
$('run-write').addEventListener('click', () => void writeCheck())
$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText(report())
  status('Report copied to clipboard.')
})
$('save').addEventListener('click', async () => {
  const url = URL.createObjectURL(new Blob([report()], { type: 'text/markdown' }))
  await chrome.downloads.download({ url, filename: 'Saveloft/_spike/endpoint-check.md', conflictAction: 'overwrite', saveAs: false })
  status('Saved to Downloads/Saveloft/_spike/endpoint-check.md')
})
