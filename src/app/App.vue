<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  AlertOctagon,
  ArrowDown,
  ArrowDownAZ,
  ArrowDownWideNarrow,
  ArrowUp,
  ArrowUpNarrowWide,
  Bookmark,
  BookmarkMinus,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  Download,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Pencil,
  Pin,
  PinOff,
  Images,
  FileDown,
  FileUp,
  History,
  LayoutGrid,
  List,
  Loader2,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  Tag,
  Upload,
  X,
} from 'lucide-vue-next'
import { CONFIG } from '../config'
import { getMe, queue } from '../reddit/api'
import type { QueueStatus } from '../reddit/queue'
import { cancelJob, jobs, reparseIfNeeded } from '../jobs/common'
import { runSync } from '../jobs/sync'
import { runSetSaved } from '../jobs/unsave'
import { folderDownloadDir, hasMultipleMedia, runDownloads } from '../jobs/download'
import { addCsvEntries, entriesFromCsv, pendingDetailsCount, runFillDetails } from '../jobs/csvImport'
import { exportLibrary, importLibrary } from '../jobs/library'
import type { Folder, Item, ItemType } from '../types'
import { useLibrary } from './store'
import { dismiss, toast, toasts } from './toast'
import { TYPE_META } from './itemView'
import ItemRow from './components/ItemRow.vue'
import ItemCard from './components/ItemCard.vue'
import ItemDetail from './components/ItemDetail.vue'
import HistoryPanel from './components/HistoryPanel.vue'
import MediaPicker from './components/MediaPicker.vue'
import FolderDialog from './components/FolderDialog.vue'

const lib = useLibrary()
const qs = ref<QueueStatus>(queue.status())
const username = ref<string>('')
const showHistory = ref(false)
const menuOpen = ref(false)
const otherTabOpen = ref(false)
const now = ref(Date.now())
const csvInput = ref<HTMLInputElement>()
const libInput = ref<HTMLInputElement>()
const history = ref<InstanceType<typeof HistoryPanel>>()
const menuWrap = ref<HTMLElement>()

// ---------- theme ----------
function applyTheme() {
  document.documentElement.dataset.theme = lib.theme
}
watch(() => lib.theme, applyTheme, { immediate: true })
// The icon shows the current theme; clicking switches to the other one.
const THEMES = { light: { icon: Sun, next: 'dark' }, dark: { icon: Moon, next: 'light' } } as const
function cycleTheme() {
  lib.theme = THEMES[lib.theme].next
}

// ---------- lifecycle ----------
let unsub = () => {}
let tick: ReturnType<typeof setInterval>
function onDocClick(e: MouseEvent) {
  if (menuOpen.value && menuWrap.value && !menuWrap.value.contains(e.target as Node)) menuOpen.value = false
}
function onDocKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && menuOpen.value) menuOpen.value = false
}
onMounted(async () => {
  unsub = queue.onChange((s) => (qs.value = s))
  tick = setInterval(() => (now.value = Date.now()), 1000)
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onDocKey)
  // Only one app tab should drive the queue.
  if ('locks' in navigator) {
    navigator.locks.request('saveloft-app-tab', { ifAvailable: true }, (lock) => {
      if (!lock) {
        otherTabOpen.value = true
        return
      }
      return new Promise(() => {}) // hold the lock while this tab lives
    })
  }
  await reparseIfNeeded()
  await lib.reloadAll()
})
onUnmounted(() => {
  unsub()
  clearInterval(tick)
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onDocKey)
})

const say = (text: string, kind: 'info' | 'error' = 'info') => toast(text, kind)

const busy = computed(() => jobs.some((j) => j.running))
watch(busy, async (b, was) => {
  if (was && !b) {
    await lib.reloadAll()
      history.value?.load()
  }
})

// ---------- actions ----------
function menu(fn: () => unknown) {
  menuOpen.value = false
  void fn()
}

async function whoAmI() {
  try {
    username.value = (await getMe(true)).name
  } catch (e) {
    say(String((e as Error).message), 'error')
  }
}

async function sync() {
  const job = await runSync()
  if (job.error) say(job.error, 'error')
  else say(job.progress)
  if (!username.value) getMe().then((m) => (username.value = m.name)).catch(() => {})
}

function confirmBulk(n: number, what: string): boolean {
  if (n <= CONFIG.confirmBulkOver) return true
  return confirm(`${what} ${n} items? This runs slowly on purpose (about ${Math.max(1, Math.round((n * 4) / 60))} min for writes).`)
}

async function setSaved(items: Item[], save: boolean) {
  const ids = items.map((i) => i.id)
  if (!ids.length) return
  if (ids.length > 1 && !confirmBulk(ids.length, save ? 'Re-save' : 'Unsave')) return
  const job = await runSetSaved(ids, save, (id) => lib.removeItem(id))
  if (job.error) say(job.error, 'error')
  else if (ids.length > 1) say(job.progress)
  lib.clearSelection()
}

async function resaveById(id: string) {
  const job = await runSetSaved([id], true)
  if (job.error) say(job.error, 'error')
  else say(`Re-saved ${id}. Sync to bring it back into the library.`)
}

// ---------- "Pick media": choose which photos of a multi-media post get downloaded ----------
type PickAnswer = { keep: number[] } | 'skip' | 'cancel'
const picking = ref<{ item: Item; position: number; total: number; answer: (a: PickAnswer) => void } | null>(null)
function askPick(item: Item, position: number, total: number): Promise<PickAnswer> {
  return new Promise((answer) => (picking.value = { item, position, total, answer }))
}
function answerPick(a: PickAnswer) {
  const p = picking.value
  picking.value = null
  p?.answer(a)
}

async function download(items: Item[]) {
  let usable = items.filter((i) => !i.needs_details)
  if (!usable.length) return
  const unsaveAfter = lib.filters.unsaveAfter
  if (usable.length > 1 && !confirmBulk(usable.length, unsaveAfter ? 'Download and unsave' : 'Download')) return
  let pick: Record<string, number[]> | undefined
  if (lib.filters.pickMedia) {
    const multi = usable.filter(hasMultipleMedia)
    pick = {}
    const skipped = new Set<string>()
    for (const [n, it] of multi.entries()) {
      const a = await askPick(it, n + 1, multi.length)
      if (a === 'cancel') return say('Download cancelled.')
      if (a === 'skip') skipped.add(it.id)
      else pick[it.id] = a.keep
    }
    usable = usable.filter((i) => !skipped.has(i.id))
    if (!usable.length) return say('Nothing left to download.')
  }
  // A bulk download from inside a folder goes to Saveloft/{folder name}/, with no subreddit level.
  const folder = lib.currentFolder
  const dir = folder && usable.length > 1 ? await folderDownloadDir(folder.name) : undefined
  const done: string[] = []
  const job = await runDownloads(
    usable,
    { mediaOnly: lib.filters.mediaOnly, flat: !lib.filters.postFolders, comments: lib.filters.comments, pick, dir },
    (it, r) => r.outcome === 'ok' && done.push(it.id),
  )
  if (job.error) say(job.error, 'error')
  else say(job.progress, /failed/.test(job.progress) ? 'error' : 'info')
  // Only items that really downloaded get unsaved; failed and skipped ones stay saved.
  if (unsaveAfter && done.length) {
    const u = await runSetSaved(done, false, (id) => lib.removeItem(id))
    if (u.error) say(u.error, 'error')
    else say(u.progress)
  }
}

// ---------- tags ----------
async function tagItems(items: Item[], tag: string, add: boolean) {
  if (!tag.trim() || !items.length) return
  await lib.changeTag(
    items.map((i) => i.id),
    tag,
    add,
  )
}
const bulkTag = ref<string | null>(null) // null: tag input hidden
async function applyBulkTag() {
  const t = bulkTag.value ?? ''
  if (!t.trim()) return
  const n = lib.selectedItems.length
  await tagItems(lib.selectedItems, t, true)
  say(`Tagged ${n} item${n === 1 ? '' : 's'} #${t.trim().toLowerCase().replace(/^#+/, '')}`)
  bulkTag.value = null
}
watch(() => lib.selected.size, (n) => !n && (bulkTag.value = null))

// ---------- folders (private, app-only "subreddits") ----------
/** Open dialog: folder = edit it, null = create one; addIds = put these items in the new folder. */
const folderDlg = ref<{ folder: Folder | null; addIds?: string[] } | null>(null)
function newFolder(addIds?: string[]) {
  folderDlg.value = { folder: null, addIds }
}
async function saveFolder(data: { name: string; description: string; color: string }) {
  const d = folderDlg.value
  if (!d) return
  try {
    if (d.folder) {
      await lib.updateFolder(d.folder.id, data)
      say(`Saved f/${data.name.trim()}`)
    } else {
      const f = await lib.createFolder(data.name, data.description, data.color)
      if (d.addIds?.length) {
        await lib.addToFolder(f.id, d.addIds)
        say(`Created f/${f.name} with ${d.addIds.length} post${d.addIds.length === 1 ? '' : 's'}`)
        lib.clearSelection()
      } else {
        say(`Created f/${f.name}. Select posts and use "Add to folder".`)
      }
    }
    folderDlg.value = null
  } catch (e) {
    say(String((e as Error).message), 'error')
  }
}
async function removeFolder() {
  const f = folderDlg.value?.folder
  if (!f) return
  await lib.deleteFolder(f.id)
  folderDlg.value = null
  say(`Deleted f/${f.name}. Its posts are still saved.`)
}
function openFolder(id: string) {
  lib.filters.folder = lib.filters.folder === id ? '' : id
  lib.clearSelection()
}
async function addItemsToFolder(folderId: string, items: Item[]) {
  if (!items.length) return
  const f = lib.folders.find((x) => x.id === folderId)
  const n = await lib.addToFolder(folderId, items.map((i) => i.id))
  say(n ? `Added ${n} post${n === 1 ? '' : 's'} to f/${f?.name}${n < items.length ? ` (${items.length - n} already there)` : ''}` : `Already in f/${f?.name}`)
}
async function onBulkFolder(e: Event) {
  const sel = e.target as HTMLSelectElement
  const v = sel.value
  sel.value = ''
  if (v === '__new') newFolder(lib.selectedItems.map((i) => i.id))
  else if (v) {
    await addItemsToFolder(v, lib.selectedItems)
    lib.clearSelection()
  }
}
/** Local only: the posts stay saved on Reddit and in the library. */
async function unfolder(items: Item[]) {
  const f = lib.currentFolder
  if (!f || !items.length) return
  await lib.removeFromFolder(f.id, items.map((i) => i.id))
  for (const i of items) if (lib.selected.has(i.id)) lib.toggle(i.id)
  say(`Removed ${items.length} post${items.length === 1 ? '' : 's'} from f/${f.name} (still saved on Reddit)`)
}
async function pinItems(items: Item[], pinned: boolean) {
  const f = lib.currentFolder
  if (f && items.length) await lib.setPinned(f.id, items.map((i) => i.id), pinned)
}
async function detailFolder(item: Item, folderId: string, add: boolean) {
  if (add) await addItemsToFolder(folderId, [item])
  else {
    await lib.removeFromFolder(folderId, [item.id])
    // Removed from the folder being browsed: it leaves this list, so move on.
    if (folderId === lib.filters.folder) lib.detailId = null
  }
}

async function onCsvFiles(e: Event) {
  const files = [...((e.target as HTMLInputElement).files ?? [])]
  ;(e.target as HTMLInputElement).value = ''
  if (!files.length) return
  try {
    let added = 0
    let skipped = 0
    for (const f of files) {
      const r = await addCsvEntries(entriesFromCsv(f.name, await f.text()))
      added += r.added
      skipped += r.skipped
    }
    await lib.reloadAll()
    const pending = await pendingDetailsCount()
    say(`CSV: ${added} new, ${skipped} already known. Fetching details for ${pending} items (${Math.ceil(pending / 100)} requests).`)
    if (pending) await fillDetails()
  } catch (err) {
    say(String((err as Error).message), 'error')
  }
}

async function fillDetails() {
  const job = await runFillDetails()
  if (job.error) say(job.error, 'error')
  else say(job.progress)
}

async function doExport() {
  try {
    say(await exportLibrary())
  } catch (e) {
    say(String((e as Error).message), 'error')
  }
}

async function onLibFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!f) return
  try {
    say(await importLibrary(f))
    await lib.reloadAll()
  } catch (err) {
    say(String((err as Error).message), 'error')
  }
}

// ---------- status bar ----------
const activeJob = computed(() => jobs.find((j) => j.running))
const otherRunning = computed(() => jobs.filter((j) => j.running).length - 1)
const syncing = computed(() => jobs.some((j) => j.running && /sync/i.test(j.name)))
const showStatus = computed(() => !!activeJob.value || qs.value.state === 'paused' || qs.value.state === 'waiting')
const waitLeft = computed(() => (qs.value.resumeAt ? Math.max(0, Math.round((qs.value.resumeAt - now.value) / 1000)) : 0))
const pct = computed(() => {
  const j = activeJob.value
  return j?.total ? Math.min(100, Math.round((j.done / j.total) * 100)) : null
})

// ---------- list ----------
const TYPES: ItemType[] = ['image', 'gallery', 'video', 'text', 'link', 'comment']
const visibleTypes = computed(() => TYPES.filter((t) => lib.typeCounts[t]))
// Subreddit dropdown order: A–Z → most saved → fewest saved → A–Z.
const SUB_SORTS = {
  az: { icon: ArrowDownAZ, label: 'A–Z', next: 'most' },
  most: { icon: ArrowDownWideNarrow, label: 'most saved first', next: 'fewest' },
  fewest: { icon: ArrowUpNarrowWide, label: 'fewest saved first', next: 'az' },
} as const
function cycleSubSort() {
  lib.filters.subSort = SUB_SORTS[lib.filters.subSort].next
}

// Post list order: the menu picks what to sort by, the arrow button flips the direction.
const SORT_DIRS = {
  saved: ['most recent first', 'oldest first'],
  newest: ['newest first', 'oldest first'],
  score: ['highest first', 'lowest first'],
  comments: ['most first', 'fewest first'],
  subreddit: ['A–Z', 'Z–A'],
} as const
const sortDir = computed(() => SORT_DIRS[lib.filters.sort][lib.filters.sortReverse ? 1 : 0])

function setType(t: '' | ItemType) {
  lib.filters.type = lib.filters.type === t ? '' : t
}

const pageSize = CONFIG.listPageSize
const pageItems = computed(() => lib.filtered.slice(lib.page * pageSize, (lib.page + 1) * pageSize))
const pageCount = computed(() => Math.max(1, Math.ceil(lib.filtered.length / pageSize)))
const allFilteredSelected = computed(() => lib.filtered.length > 0 && lib.filtered.every((i) => lib.selected.has(i.id)))
function toggleAll() {
  if (allFilteredSelected.value) lib.clearSelection()
  else lib.selectAllFiltered()
}
watch(() => lib.page, () => window.scrollTo({ top: 0 }))

// ---------- detail window ----------
const detailIndex = computed(() => (lib.detailId ? lib.filtered.findIndex((i) => i.id === lib.detailId) : -1))
const detailItem = computed(() => (lib.detailId ? (lib.items.find((i) => i.id === lib.detailId) ?? null) : null))
function openDetail(it: Item) {
  lib.detailId = it.id
}
function step(d: 1 | -1) {
  const next = lib.filtered[detailIndex.value + d]
  if (!next) return
  lib.detailId = next.id
  // keep the list page in sync with the item being viewed
  const p = Math.floor((detailIndex.value + d) / pageSize)
  if (p !== lib.page) lib.page = p
}
</script>

<template>
  <!-- ===== Top bar ===== -->
  <header class="topbar">
    <div class="brand">
      <div class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 256 256" width="18" height="18"><path fill="currentColor" fill-rule="evenodd" d="M128 14 L206 92 L206 240 L128 195 L50 240 L50 92 Z M128 70 A30 30 0 1 0 128.01 70 Z" /></svg>
      </div>
      <div>
        <h1>Saveloft</h1>
        <div class="user">
          <template v-if="username">u/{{ username }}</template>
          <button v-else class="link-btn" @click="whoAmI">Check login</button>
        </div>
      </div>
    </div>
    <div class="stats" aria-label="Library summary">
      <span class="stat"><b>{{ lib.counts.saved }}</b> saved</span>
      <span v-if="lib.counts.deleted" class="stat"><b>{{ lib.counts.deleted }}</b> deleted</span>
    </div>
    <span class="spacer"></span>

    <button class="btn-primary" :disabled="syncing" @click="sync()">
      <RefreshCw :size="16" :class="{ spin: syncing }" aria-hidden="true" />{{ syncing ? 'Syncing…' : 'Sync' }}
    </button>
    <button class="btn-icon" :aria-pressed="showHistory" title="History" aria-label="History" @click="showHistory = !showHistory">
      <History :size="18" />
    </button>
    <button class="btn-icon" :title="`Theme: ${lib.theme}`" :aria-label="`Theme: ${lib.theme}. Click to change.`" @click="cycleTheme">
      <component :is="THEMES[lib.theme].icon" :size="18" />
    </button>
    <div ref="menuWrap" class="menu-wrap">
      <button class="btn-icon" aria-label="More actions" :aria-expanded="menuOpen" aria-haspopup="menu" @click="menuOpen = !menuOpen">
        <MoreHorizontal :size="18" />
      </button>
      <div v-if="menuOpen" class="menu" role="menu">
        <div class="menu-label">Reddit data export</div>
        <button role="menuitem" @click="menu(() => csvInput?.click())"><Upload :size="16" aria-hidden="true" />Import CSV files…</button>
        <button v-if="lib.counts.needsDetails" role="menuitem" @click="menu(fillDetails)">
          <Database :size="16" aria-hidden="true" />Fetch details ({{ lib.counts.needsDetails }})
        </button>
        <hr />
        <div class="menu-label">Library backup</div>
        <button role="menuitem" @click="menu(doExport)"><FileDown :size="16" aria-hidden="true" />Export library</button>
        <button role="menuitem" @click="menu(() => libInput?.click())"><FileUp :size="16" aria-hidden="true" />Import library…</button>
        <hr />
        <a role="menuitem" href="spike.html" target="_blank" @click="menuOpen = false"><ShieldCheck :size="16" aria-hidden="true" />Endpoint check</a>
      </div>
    </div>
    <input ref="csvInput" type="file" accept=".csv,text/csv" multiple hidden @change="onCsvFiles" />
    <input ref="libInput" type="file" accept=".json,application/json" hidden @change="onLibFile" />
  </header>

  <div v-if="otherTabOpen" class="banner" role="alert">
    Another Saveloft tab is already open. Use only one tab so requests never double up.
  </div>

  <!-- ===== Status (only while something runs, waits or is stopped) ===== -->
  <section v-if="showStatus" class="status" :class="qs.state" role="status" aria-live="polite">
    <AlertOctagon v-if="qs.state === 'paused'" :size="20" class="bad" aria-hidden="true" />
    <Clock v-else-if="qs.state === 'waiting'" :size="20" class="warn" aria-hidden="true" />
    <Loader2 v-else :size="20" class="spin muted" aria-hidden="true" />
    <div class="s-text">
      <template v-if="qs.state === 'paused' || qs.state === 'waiting'">
        <strong>{{ qs.message }}</strong><template v-if="waitLeft"> ({{ waitLeft }}s)</template>
      </template>
      <template v-else-if="activeJob">
        <strong>{{ activeJob.name }}</strong> — {{ activeJob.progress }}
      </template>
      <div class="s-sub">
        <template v-if="activeJob && qs.state !== 'running'">{{ activeJob.name }} — {{ activeJob.progress }} · </template>
        <template v-if="otherRunning > 0">+{{ otherRunning }} more job{{ otherRunning > 1 ? 's' : '' }} · </template>
        {{ qs.requestsLastHour }} / {{ CONFIG.hourlyRequestCap }} Reddit requests this hour
      </div>
      <div v-if="activeJob" class="progress" :class="{ indeterminate: pct === null }"><span :style="{ width: (pct ?? 0) + '%' }"></span></div>
    </div>
    <button v-if="qs.state === 'paused' || qs.state === 'waiting'" class="btn-primary" @click="queue.resume()">
      <Play :size="16" aria-hidden="true" />Resume
    </button>
    <button v-else-if="qs.state === 'running'" @click="queue.pause()"><Pause :size="16" aria-hidden="true" />Pause</button>
    <button v-if="activeJob && !activeJob.cancelled" class="btn-ghost" @click="cancelJob(activeJob)">Cancel</button>
  </section>

  <HistoryPanel v-if="showHistory" ref="history" @close="showHistory = false" @resave="resaveById" />

  <!-- ===== Filters ===== -->
  <section v-if="lib.items.length" class="filters" aria-label="Filters">
    <div class="filter-row folder-strip" role="group" aria-label="Folders">
      <button class="chip" :aria-pressed="!lib.filters.folder" @click="lib.filters.folder = ''"><Bookmark :size="14" aria-hidden="true" />All saved<span class="count">{{ lib.items.length }}</span></button>
      <button
        v-for="f in lib.folders"
        :key="f.id"
        class="chip folder-chip-btn"
        :style="{ '--fc': f.color }"
        :aria-pressed="lib.filters.folder === f.id"
        :title="f.description || `f/${f.name}`"
        @click="openFolder(f.id)"
      >
        <span class="f-dot" aria-hidden="true"></span>f/{{ f.name }}<span class="count">{{ lib.folderCounts.get(f.id) ?? 0 }}</span>
      </button>
      <button class="chip chip-dashed" @click="newFolder()"><FolderPlus :size="14" aria-hidden="true" />New folder</button>
    </div>
    <div class="filter-row">
      <div class="search-wrap">
        <Search :size="16" aria-hidden="true" />
        <input v-model="lib.filters.search" type="search" placeholder="Search titles, text, subreddits, authors" aria-label="Search" />
      </div>
      <select v-model="lib.filters.subreddit" aria-label="Subreddit">
        <option value="">All subreddits</option>
        <option v-for="[s, n] in lib.subredditCounts" :key="s" :value="s">r/{{ s }} ({{ n }})</option>
      </select>
      <button
        class="btn-icon"
        :title="`Subreddit list: ${SUB_SORTS[lib.filters.subSort].label}. Click to change.`"
        :aria-label="`Subreddit list order: ${SUB_SORTS[lib.filters.subSort].label}. Click to change.`"
        @click="cycleSubSort"
      >
        <component :is="SUB_SORTS[lib.filters.subSort].icon" :size="18" />
      </button>
      <select v-if="lib.tagCounts.length" v-model="lib.filters.tag" aria-label="Tag">
        <option value="">All tags</option>
        <option v-for="[t, n] in lib.tagCounts" :key="t" :value="t">#{{ t }} ({{ n }})</option>
      </select>
      <select v-model="lib.filters.sort" aria-label="Sort by" @change="lib.filters.sortReverse = false">
        <option value="saved">{{ lib.currentFolder ? 'Date added' : 'Date saved' }}</option>
        <option value="newest">Post date</option>
        <option value="score">Score</option>
        <option value="comments">Comments</option>
        <option value="subreddit">Subreddit</option>
      </select>
      <button
        class="btn-icon"
        :title="`Order: ${sortDir}. Click to reverse.`"
        :aria-label="`Order: ${sortDir}. Click to reverse.`"
        @click="lib.filters.sortReverse = !lib.filters.sortReverse"
      >
        <component :is="lib.filters.sortReverse ? ArrowUp : ArrowDown" :size="18" />
      </button>
      <div class="seg" role="group" aria-label="View">
        <button class="btn-icon" :aria-pressed="lib.view === 'list'" title="List view" aria-label="List view" @click="lib.view = 'list'"><List :size="18" /></button>
        <button class="btn-icon" :aria-pressed="lib.view === 'grid'" title="Grid view" aria-label="Grid view" @click="lib.view = 'grid'"><LayoutGrid :size="18" /></button>
      </div>
    </div>
    <div class="filter-row">
      <div class="chips" role="group" aria-label="Type">
        <button class="chip" :aria-pressed="lib.filters.type === ''" @click="setType('')">All</button>
        <button v-for="t in visibleTypes" :key="t" class="chip" :aria-pressed="lib.filters.type === t" @click="setType(t)">
          <component :is="TYPE_META[t].icon" :size="14" aria-hidden="true" />{{ TYPE_META[t].label }}
          <span class="count">{{ lib.typeCounts[t] }}</span>
        </button>
      </div>
      <span class="spacer"></span>
      <select v-model="lib.filters.nsfw" aria-label="NSFW filter">
        <option value="">NSFW: show</option>
        <option value="sfw">NSFW: hide</option>
        <option value="nsfw">NSFW only</option>
      </select>
      <label class="check"><input v-model="lib.filters.blurNsfw" type="checkbox" />Blur NSFW</label>
    </div>
  </section>

  <!-- ===== List header ===== -->
  <div v-if="lib.items.length" class="list-head">
    <label class="check">
      <input type="checkbox" :checked="allFilteredSelected" :indeterminate="lib.selected.size > 0 && !allFilteredSelected" @change="toggleAll" />
      {{ lib.filtered.length }} item{{ lib.filtered.length === 1 ? '' : 's' }}
    </label>
    <span class="spacer"></span>
    <button
      class="btn-sm btn-toggle"
      :aria-pressed="lib.filters.mediaOnly"
      title="When on, downloads save only the photo/video (no post.md / post.json). Posts without media are skipped."
      @click="lib.filters.mediaOnly = !lib.filters.mediaOnly"
    >
      <Download :size="14" aria-hidden="true" />Media only: {{ lib.filters.mediaOnly ? 'on' : 'off' }}
    </button>
    <button
      class="btn-sm btn-toggle"
      :aria-pressed="lib.filters.postFolders"
      title="On: each post gets its own folder (Saveloft/subreddit/post/). Off: files go straight into Saveloft/subreddit/, named after the post."
      @click="lib.filters.postFolders = !lib.filters.postFolders"
    >
      <FolderTree :size="14" aria-hidden="true" />Post folders: {{ lib.filters.postFolders ? 'on' : 'off' }}
    </button>
    <button
      class="btn-sm btn-toggle"
      :aria-pressed="lib.filters.comments && !lib.filters.mediaOnly"
      :disabled="lib.filters.mediaOnly"
      :title="lib.filters.mediaOnly ? 'Not available with Media only (no post.md is written).' : 'When on, each post\'s comments are added to its post.md (one extra Reddit request per post).'"
      @click="lib.filters.comments = !lib.filters.comments"
    >
      <MessageSquare :size="14" aria-hidden="true" />Comments: {{ lib.filters.comments && !lib.filters.mediaOnly ? 'on' : 'off' }}
    </button>
    <button
      class="btn-sm btn-toggle"
      :aria-pressed="lib.filters.unsaveAfter"
      title="When on, every item that downloaded successfully is unsaved on Reddit and leaves the library. Failed or skipped items stay saved."
      @click="lib.filters.unsaveAfter = !lib.filters.unsaveAfter"
    >
      <BookmarkMinus :size="14" aria-hidden="true" />Unsave after download: {{ lib.filters.unsaveAfter ? 'on' : 'off' }}
    </button>
    <button
      class="btn-sm btn-toggle"
      :aria-pressed="lib.filters.pickMedia"
      title="When on, downloading a post with several photos (gallery, or text post with images) first opens a window with all of them: only the ones you pick are saved."
      @click="lib.filters.pickMedia = !lib.filters.pickMedia"
    >
      <Images :size="14" aria-hidden="true" />Pick media: {{ lib.filters.pickMedia ? 'on' : 'off' }}
    </button>
  </div>

  <!-- ===== Folder header (like a subreddit's banner) ===== -->
  <div v-if="lib.currentFolder" class="folder-banner" :style="{ '--fc': lib.currentFolder.color }">
    <div class="fb-icon" aria-hidden="true"><FolderOpen :size="22" /></div>
    <div class="fb-text">
      <h2>f/{{ lib.currentFolder.name }}</h2>
      <p v-if="lib.currentFolder.description" class="fb-desc">{{ lib.currentFolder.description }}</p>
      <p class="small muted">
        {{ lib.folderCounts.get(lib.currentFolder.id) ?? 0 }} posts from {{ lib.subredditCounts.length }} subreddit{{ lib.subredditCounts.length === 1 ? '' : 's' }}
        · private, only in this app
      </p>
    </div>
    <div class="fb-actions">
      <button class="btn-sm" @click="folderDlg = { folder: lib.currentFolder }"><Pencil :size="15" aria-hidden="true" />Edit</button>
      <template v-if="lib.filtered.length">
        <button class="btn-sm btn-primary" @click="download(lib.filtered)">
          <Download :size="15" aria-hidden="true" />Download all{{ lib.filters.unsaveAfter ? ' + unsave' : '' }}
        </button>
        <button class="btn-sm" title="Unsave every post shown here on Reddit. They leave the library and this folder." @click="setSaved(lib.filtered, false)">
          <BookmarkMinus :size="15" aria-hidden="true" />Unsave all on Reddit
        </button>
      </template>
    </div>
  </div>

  <!-- ===== Whole-subreddit actions (when one subreddit is picked) ===== -->
  <div v-if="lib.filters.subreddit && lib.filtered.length" class="sub-bar" role="toolbar" :aria-label="`Actions for r/${lib.filters.subreddit}`">
    <span><strong>r/{{ lib.filters.subreddit }}</strong> · {{ lib.filtered.length }} item{{ lib.filtered.length === 1 ? '' : 's' }}</span>
    <span class="spacer"></span>
    <button class="btn-sm btn-primary" @click="download(lib.filtered)">
      <Download :size="15" aria-hidden="true" />Download all{{ lib.filters.unsaveAfter ? ' + unsave' : '' }}
    </button>
    <button class="btn-sm" @click="setSaved(lib.filtered, false)"><BookmarkMinus :size="15" aria-hidden="true" />Unsave all</button>
    <button class="btn-sm" @click="lib.selectAllFiltered(); bulkTag = ''"><Tag :size="15" aria-hidden="true" />Tag all</button>
  </div>

  <!-- ===== Items ===== -->
  <main>
    <div v-if="!lib.loaded" class="empty muted"><Loader2 :size="24" class="spin" aria-hidden="true" /></div>
    <div v-else-if="!lib.items.length" class="empty">
      <div class="e-icon" aria-hidden="true"><Bookmark :size="26" /></div>
      <h2>Your saved posts will show up here</h2>
      <p class="muted" style="margin: 0">Stay logged in to reddit.com in this browser, then press Sync.</p>
      <p><button class="btn-primary" @click="sync()"><RefreshCw :size="16" aria-hidden="true" />Sync now</button></p>
      <ol>
        <li>Sync fetches your newest ~1000 saved items (Reddit's limit).</li>
        <li>For older ones, request your data at
          <a href="https://www.reddit.com/settings/data-request" target="_blank" rel="noopener">reddit.com/settings/data-request</a>,
          then use <strong>⋯ → Import CSV files</strong>.</li>
      </ol>
    </div>
    <div v-else-if="lib.currentFolder && !lib.folderCounts.get(lib.currentFolder.id)" class="empty">
      <div class="e-icon" aria-hidden="true"><FolderOpen :size="26" /></div>
      <h2>f/{{ lib.currentFolder.name }} is empty</h2>
      <p class="muted" style="margin: 0">Go to <button class="link-btn" @click="lib.filters.folder = ''">All saved</button>, select posts from any subreddit and use <strong>Add to folder</strong>.</p>
    </div>
    <div v-else-if="!lib.filtered.length" class="empty muted">Nothing matches these filters.</div>

    <div v-else-if="lib.view === 'grid'" class="grid">
      <ItemCard
        v-for="it in pageItems"
        :key="it.id"
        v-memo="[it, lib.selected.has(it.id), lib.filters.blurNsfw, lib.linksByItem.get(it.id), lib.currentLinks.get(it.id), lib.folders]"
        :item="it"
        :selected="lib.selected.has(it.id)"
        :blur-nsfw="lib.filters.blurNsfw"
        :folders="lib.currentFolder ? undefined : lib.foldersOf(it.id)"
        :folder-name="lib.currentFolder?.name"
        :pinned="!!lib.currentLinks.get(it.id)?.pinned"
        :note="lib.currentLinks.get(it.id)?.note"
        @toggle="lib.toggle(it.id)"
        @open="openDetail(it)"
        @unsave="setSaved([it], false)"
        @download="download([it])"
        @unfolder="unfolder([it])"
      />
    </div>
    <div v-else class="rows">
      <ItemRow
        v-for="it in pageItems"
        :key="it.id"
        v-memo="[it, lib.selected.has(it.id), lib.filters.blurNsfw, lib.linksByItem.get(it.id), lib.currentLinks.get(it.id), lib.folders]"
        :item="it"
        :selected="lib.selected.has(it.id)"
        :blur-nsfw="lib.filters.blurNsfw"
        :folders="lib.currentFolder ? undefined : lib.foldersOf(it.id)"
        :folder-name="lib.currentFolder?.name"
        :pinned="!!lib.currentLinks.get(it.id)?.pinned"
        :note="lib.currentLinks.get(it.id)?.note"
        @toggle="lib.toggle(it.id)"
        @open="openDetail(it)"
        @unsave="setSaved([it], false)"
        @download="download([it])"
        @unfolder="unfolder([it])"
      />
    </div>

    <nav v-if="pageCount > 1" class="pager" aria-label="Pages">
      <button class="btn-sm" :disabled="lib.page === 0" @click="lib.page--"><ChevronLeft :size="16" aria-hidden="true" />Prev</button>
      Page {{ lib.page + 1 }} of {{ pageCount }}
      <button class="btn-sm" :disabled="lib.page >= pageCount - 1" @click="lib.page++">Next<ChevronRight :size="16" aria-hidden="true" /></button>
    </nav>
  </main>

  <!-- ===== Bulk actions (only when something is selected) ===== -->
  <Transition name="bulkbar">
    <div v-if="lib.selected.size" class="bulkbar" role="toolbar" aria-label="Selected items">
      <span class="count">{{ lib.selected.size }} selected</span>
      <button class="btn-sm" @click="setSaved(lib.selectedItems, false)">
        <BookmarkMinus :size="15" aria-hidden="true" />Unsave
      </button>
      <button class="btn-sm btn-primary" @click="download(lib.selectedItems)">
        <Download :size="15" aria-hidden="true" />Download{{ lib.filters.mediaOnly ? ' media' : '' }}{{ lib.filters.unsaveAfter ? ' + unsave' : '' }}
      </button>
      <label class="bulk-folder">
        <FolderPlus :size="15" aria-hidden="true" />
        <select aria-label="Add selected to folder" @change="onBulkFolder">
          <option value="">Add to folder…</option>
          <option v-for="f in lib.folders" :key="f.id" :value="f.id">f/{{ f.name }}</option>
          <option value="__new">+ New folder…</option>
        </select>
      </label>
      <template v-if="lib.currentFolder">
        <button class="btn-sm" :title="`Remove from f/${lib.currentFolder.name}. They stay saved on Reddit.`" @click="unfolder(lib.selectedItems)">
          <FolderMinus :size="15" aria-hidden="true" />Remove from folder
        </button>
        <button class="btn-sm" title="Pin to the top of this folder" @click="pinItems(lib.selectedItems, true)"><Pin :size="15" aria-hidden="true" />Pin</button>
        <button class="btn-sm" title="Unpin" @click="pinItems(lib.selectedItems, false)"><PinOff :size="15" aria-hidden="true" />Unpin</button>
      </template>
      <form v-if="bulkTag !== null" class="bulk-tag" @submit.prevent="applyBulkTag">
        <input v-model="bulkTag" list="all-tags" placeholder="tag name" aria-label="Tag to add" autofocus @keydown.esc="bulkTag = null" />
        <button class="btn-sm" type="submit" :disabled="!bulkTag.trim()">Add</button>
      </form>
      <button v-else class="btn-sm" @click="bulkTag = ''"><Tag :size="15" aria-hidden="true" />Tag</button>
      <button v-if="lib.filters.tag" class="btn-sm" @click="tagItems(lib.selectedItems, lib.filters.tag, false)">
        <X :size="15" aria-hidden="true" />Remove #{{ lib.filters.tag }}
      </button>
      <button class="btn-sm btn-icon" aria-label="Clear selection" title="Clear selection" @click="lib.clearSelection()"><X :size="16" /></button>
    </div>
  </Transition>

  <!-- ===== Detail window ===== -->
  <ItemDetail
    v-if="detailItem"
    :item="detailItem"
    :has-prev="detailIndex > 0"
    :has-next="detailIndex >= 0 && detailIndex < lib.filtered.length - 1"
    :blur-nsfw="lib.filters.blurNsfw"
    :all-folders="lib.folders"
    :member-of="lib.foldersOf(detailItem.id)"
    :folder="lib.currentFolder"
    :link="lib.currentLinks.get(detailItem.id)"
    @folder="(fid, add) => detailFolder(detailItem!, fid, add)"
    @new-folder="newFolder([detailItem!.id])"
    @pin="(p) => pinItems([detailItem!], p)"
    @note="(t) => lib.currentFolder && lib.setNote(lib.currentFolder.id, detailItem!.id, t)"
    @tag="(t, add) => tagItems([detailItem!], t, add)"
    @close="lib.detailId = null"
    @prev="step(-1)"
    @next="step(1)"
    @unsave="setSaved([detailItem], false)"
    @download="download([detailItem!])"
  />

  <!-- ===== Media picker (Pick media) ===== -->
  <MediaPicker
    v-if="picking"
    :item="picking.item"
    :position="picking.position"
    :total="picking.total"
    :blur-nsfw="lib.filters.blurNsfw"
    @done="(keep) => answerPick({ keep })"
    @skip="answerPick('skip')"
    @cancel="answerPick('cancel')"
  />

  <!-- ===== Folder create / edit ===== -->
  <FolderDialog
    v-if="folderDlg"
    :folder="folderDlg.folder"
    :item-count="folderDlg.folder ? (lib.folderCounts.get(folderDlg.folder.id) ?? 0) : 0"
    @save="saveFolder"
    @delete="removeFolder"
    @close="folderDlg = null"
  />

  <datalist id="all-tags"><option v-for="[t] in lib.tagCounts" :key="t" :value="t" /></datalist>

  <!-- ===== Toasts ===== -->
  <div class="toasts" aria-live="polite">
    <TransitionGroup name="toast">
      <div v-for="t in toasts" :key="t.id" class="toast" :class="t.kind" :role="t.kind === 'error' ? 'alert' : 'status'">
        <span class="t-text">{{ t.text }}</span>
        <button class="btn-sm btn-icon btn-ghost" aria-label="Dismiss" @click="dismiss(t.id)"><X :size="15" /></button>
      </div>
    </TransitionGroup>
  </div>
</template>
