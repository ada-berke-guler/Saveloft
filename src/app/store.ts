import { defineStore } from 'pinia'
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { db } from '../db'
import { changeTag as changeTagInDb } from '../jobs/tags'
import * as folderDb from '../jobs/folders'
import type { Folder, FolderLink, Item, ItemType } from '../types'

export type SortKey = 'saved' | 'newest' | 'score' | 'subreddit'
/** Order of the subreddit dropdown. */
export type SubSort = 'az' | 'most' | 'fewest'

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem('rsm_prefs') ?? '{}')
  } catch {
    return {}
  }
}

export const useLibrary = defineStore('library', () => {
  const items = shallowRef<Item[]>([])
  const loaded = ref(false)
  const prefs = loadPrefs()

  const filters = reactive({
    search: '',
    subreddit: '',
    tag: '',
    /** Folder id: show only that folder's posts (like opening a subreddit). */
    folder: '',
    type: '' as '' | ItemType,
    nsfw: '' as '' | 'sfw' | 'nsfw',
    sort: (prefs.sort ?? 'saved') as SortKey,
    blurNsfw: prefs.blurNsfw ?? true,
    mediaOnly: !!prefs.mediaOnly, // download only the photo/video, no post.md/post.json
    postFolders: prefs.postFolders ?? true, // one folder per post inside the subreddit folder; off = flat
    comments: !!prefs.comments, // add the post's comments to post.md
    unsaveAfter: !!prefs.unsaveAfter, // unsave on Reddit once the download succeeded
    pickMedia: !!prefs.pickMedia, // posts with several photos: choose which ones to download
    subSort: (['az', 'most', 'fewest'].includes(prefs.subSort) ? prefs.subSort : 'az') as SubSort,
  })

  // View preferences (per browser, remembered).
  const view = ref<'list' | 'grid'>(prefs.view === 'grid' ? 'grid' : 'list')
  // No saved choice yet: start from the system setting.
  const systemDark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
  const theme = ref<'light' | 'dark'>(['light', 'dark'].includes(prefs.theme) ? prefs.theme : systemDark ? 'dark' : 'light')

  watch(
    () => [filters.sort, filters.blurNsfw, filters.mediaOnly, filters.postFolders, filters.comments, filters.unsaveAfter, filters.pickMedia, filters.subSort, view.value, theme.value],
    () => {
      try {
        localStorage.setItem(
          'rsm_prefs',
          JSON.stringify({ sort: filters.sort, blurNsfw: filters.blurNsfw, mediaOnly: filters.mediaOnly, postFolders: filters.postFolders, comments: filters.comments, unsaveAfter: filters.unsaveAfter, pickMedia: filters.pickMedia, subSort: filters.subSort, view: view.value, theme: theme.value }),
        )
      } catch {
        /* ignore */
      }
    },
  )

  // Opening another folder starts with its own full list, like entering a subreddit.
  watch(
    () => filters.folder,
    () => {
      filters.subreddit = ''
      filters.type = ''
    },
  )

  const page = ref(0)
  const selected = ref(new Set<string>())
  /** Item shown in the detail window, or null. */
  const detailId = ref<string | null>(null)

  async function reloadAll() {
    const [all, fs, ls] = await Promise.all([db.items.orderBy('saved_index').toArray(), db.folders.toArray(), db.folder_items.toArray()])
    items.value = all
    folders.value = sortFolders(fs)
    links.value = ls
    if (filters.folder && !fs.some((f) => f.id === filters.folder)) filters.folder = ''
    loaded.value = true
  }

  // ---------- folders (local-only "subreddits") ----------
  const folders = shallowRef<Folder[]>([])
  const links = shallowRef<FolderLink[]>([])
  const sortFolders = (fs: Folder[]) => [...fs].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  async function reloadFolders() {
    const [fs, ls] = await Promise.all([db.folders.toArray(), db.folder_items.toArray()])
    folders.value = sortFolders(fs)
    links.value = ls
  }

  const itemIds = computed(() => new Set(items.value.map((i) => i.id)))
  /** itemId → its folder links. Links to items no longer in the library are ignored. */
  const linksByItem = computed(() => {
    const m = new Map<string, FolderLink[]>()
    for (const l of links.value) {
      if (!itemIds.value.has(l.itemId)) continue
      const arr = m.get(l.itemId)
      if (arr) arr.push(l)
      else m.set(l.itemId, [l])
    }
    return m
  })
  const folderCounts = computed(() => {
    const m = new Map<string, number>()
    for (const ls of linksByItem.value.values()) for (const l of ls) m.set(l.folderId, (m.get(l.folderId) ?? 0) + 1)
    return m
  })
  const currentFolder = computed(() => folders.value.find((f) => f.id === filters.folder) ?? null)
  /** itemId → link in the open folder. */
  const currentLinks = computed(() => {
    const m = new Map<string, FolderLink>()
    if (!filters.folder) return m
    for (const l of links.value) if (l.folderId === filters.folder) m.set(l.itemId, l)
    return m
  })
  function foldersOf(itemId: string): Folder[] {
    const ls = linksByItem.value.get(itemId) ?? []
    return folders.value.filter((f) => ls.some((l) => l.folderId === f.id))
  }

  async function createFolder(name: string, description = '', color?: string) {
    const f = await folderDb.createFolder(name, description, color)
    await reloadFolders()
    return f
  }
  async function updateFolder(id: string, patch: Partial<Pick<Folder, 'name' | 'description' | 'color'>>) {
    await folderDb.updateFolder(id, patch)
    await reloadFolders()
  }
  async function deleteFolder(id: string) {
    await folderDb.deleteFolder(id)
    if (filters.folder === id) filters.folder = ''
    await reloadFolders()
  }
  async function addToFolder(folderId: string, ids: string[]) {
    const n = await folderDb.addToFolder(folderId, ids)
    await reloadFolders()
    return n
  }
  async function removeFromFolder(folderId: string, ids: string[]) {
    await folderDb.removeFromFolder(folderId, ids)
    await reloadFolders()
  }
  async function setPinned(folderId: string, ids: string[], pinned: boolean) {
    await folderDb.setPinned(folderId, ids, pinned)
    await reloadFolders()
  }
  async function setNote(folderId: string, itemId: string, note: string) {
    await folderDb.setNote(folderId, itemId, note)
    await reloadFolders()
  }

  /** Drop an item that left the library (unsaved). */
  function removeItem(id: string) {
    items.value = items.value.filter((i) => i.id !== id)
    if (links.value.some((l) => l.itemId === id)) links.value = links.value.filter((l) => l.itemId !== id)
    if (selected.value.has(id)) {
      const s = new Set(selected.value)
      s.delete(id)
      selected.value = s
    }
    if (detailId.value === id) detailId.value = null
  }

  /** Add or remove a tag on these items (DB and list). */
  async function changeTag(ids: string[], tag: string, add: boolean) {
    const res = await changeTagInDb(ids, tag, add)
    if (!res.size) return
    // New objects, so memoised rows re-render.
    items.value = items.value.map((i) => (res.has(i.id) ? { ...i, tags: res.get(i.id) } : i))
    if (!add && filters.tag && !items.value.some((i) => i.tags?.includes(filters.tag))) filters.tag = ''
  }

  /** Every tag in use, with how many items carry it. */
  const tagCounts = computed(() => {
    const m = new Map<string, number>()
    for (const i of items.value) for (const t of i.tags ?? []) m.set(t, (m.get(t) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  })

  /** Items the dropdowns count over: the open folder, or the whole library. */
  const scope = computed(() => (filters.folder ? items.value.filter((i) => currentLinks.value.has(i.id)) : items.value))

  const subredditCounts = computed(() => {
    const m = new Map<string, number>()
    for (const i of scope.value) m.set(i.subreddit, (m.get(i.subreddit) ?? 0) + 1)
    const byName = (a: [string, number], b: [string, number]) => a[0].localeCompare(b[0], undefined, { sensitivity: 'base' })
    const s = filters.subSort
    // Equal counts stay A–Z so the list doesn't shuffle.
    return [...m.entries()].sort((a, b) => (s === 'most' ? b[1] - a[1] : s === 'fewest' ? a[1] - b[1] : 0) || byName(a, b))
  })

  const filtered = computed(() => {
    const q = filters.search.trim().toLowerCase()
    const inFolder = filters.folder ? currentLinks.value : null
    let out = items.value.filter((i) => {
      if (inFolder && !inFolder.has(i.id)) return false
      if (filters.subreddit && i.subreddit !== filters.subreddit) return false
      if (filters.tag && !i.tags?.includes(filters.tag)) return false
      if (filters.type && i.type !== filters.type) return false
      if (filters.nsfw === 'sfw' && i.over_18) return false
      if (filters.nsfw === 'nsfw' && !i.over_18) return false
      if (q) {
        const hay = `${i.title}\n${i.body_md}\n${i.subreddit}\n${i.author}\n${(i.tags ?? []).join(' ')}\n${inFolder?.get(i.id)?.note ?? ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    const s = filters.sort
    if (inFolder) {
      // Inside a folder: pinned posts first, then "Recently saved" means recently added to the folder.
      const pin = (i: Item) => (inFolder.get(i.id)?.pinned ? 0 : 1)
      const added = (i: Item) => inFolder.get(i.id)?.added_at ?? 0
      return [...out].sort(
        (a, b) =>
          pin(a) - pin(b) ||
          (s === 'newest'
            ? b.created_utc - a.created_utc
            : s === 'score'
              ? b.score - a.score
              : s === 'subreddit'
                ? a.subreddit.localeCompare(b.subreddit, undefined, { sensitivity: 'base' })
                : added(b) - added(a)),
      )
    }
    if (s !== 'saved') {
      out = [...out].sort((a, b) =>
        s === 'newest'
          ? b.created_utc - a.created_utc
          : s === 'score'
            ? b.score - a.score
            : a.subreddit.localeCompare(b.subreddit, undefined, { sensitivity: 'base' }) || a.saved_index - b.saved_index,
      )
    }
    return out
  })

  watch(
    () => [filters.search, filters.subreddit, filters.tag, filters.folder, filters.type, filters.nsfw, filters.sort],
    () => (page.value = 0),
  )

  const counts = computed(() => {
    const c = { total: items.value.length, saved: 0, deleted: 0, needsDetails: 0 }
    for (const i of items.value) {
      if (i.status === 'saved') c.saved++
      else c.deleted++
      if (i.needs_details) c.needsDetails++
    }
    return c
  })

  function toggle(id: string) {
    const s = new Set(selected.value)
    if (s.has(id)) s.delete(id)
    else s.add(id)
    selected.value = s
  }
  function selectAllFiltered() {
    selected.value = new Set(filtered.value.map((i) => i.id))
  }
  function clearSelection() {
    selected.value = new Set()
  }
  const selectedItems = computed(() => items.value.filter((i) => selected.value.has(i.id)))

  /** Type counts for the type chips. */
  const typeCounts = computed(() => {
    const c: Record<string, number> = {}
    for (const i of scope.value) c[i.type] = (c[i.type] ?? 0) + 1
    return c
  })

  return {
    items,
    loaded,
    filters,
    view,
    theme,
    detailId,
    typeCounts,
    page,
    selected,
    selectedItems,
    filtered,
    subredditCounts,
    tagCounts,
    changeTag,
    folders,
    folderCounts,
    linksByItem,
    currentFolder,
    currentLinks,
    foldersOf,
    createFolder,
    updateFolder,
    deleteFolder,
    addToFolder,
    removeFromFolder,
    setPinned,
    setNote,
    counts,
    reloadAll,
    removeItem,
    toggle,
    selectAllFiltered,
    clearSelection,
  }
})
