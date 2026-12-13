// Data model (PRD section 7).

export type ItemKind = 'post' | 'comment'
export type ItemType = 'text' | 'image' | 'gallery' | 'video' | 'link' | 'comment'
export type ItemStatus = 'saved' | 'deleted_on_reddit'

export interface MediaOriginal {
  url: string
  fallbackUrl?: string // used if the original URL fails
  mime?: string
  w?: number
  h?: number
  caption?: string
}

export interface ExternalRef {
  site: 'imgur' | 'redgifs' | 'streamable' | 'youtube'
  id: string
  url: string // the link as posted
  kind: 'video' | 'image' | 'album'
  directUrl?: string // known file URL without any lookup (imgur)
}

export interface ItemMedia {
  originals: MediaOriginal[]
  // isPreview: this is Reddit's own transcode of an external video (lower quality, used as fallback)
  video?: { mpd?: string; fallbackUrl?: string; hasAudio?: boolean; isGif?: boolean; height?: number; isPreview?: boolean }
  external?: ExternalRef
  externalUrl?: string
}

export interface Item {
  id: string // fullname, e.g. t3_abc123
  kind: ItemKind
  type: ItemType
  subreddit: string
  author: string
  title: string // post title, or parent post title for comments
  body_md: string
  permalink: string
  url: string
  created_utc: number
  score: number
  num_comments: number
  over_18: boolean
  thumb?: string // small preview for the list view only
  thumb_lg?: string // ~480px preview for the grid view
  media: ItemMedia
  raw: unknown // full Reddit JSON, untouched
  source: 'listing' | 'export_csv'
  saved_index: number // ascending = more recently saved first
  status: ItemStatus
  needs_details?: boolean // CSV-imported, details not fetched yet
  last_synced_at?: number
  /** Your own labels (collections), lower-case. */
  tags?: string[]
  last_seen_listing?: number // timestamp of the sync that last saw this item
}

/** A private, app-only "subreddit": a hand-picked set of saved posts from any subreddits. Never sent to Reddit. */
export interface Folder {
  id: string
  name: string
  description?: string
  color?: string // accent for the folder's icon and banner
  created_at: number
}

/** One post in one folder. The post stays in its own subreddit; this is only a local reference. */
export interface FolderLink {
  folderId: string
  itemId: string
  added_at: number
  pinned?: boolean // shown on top of the folder, like a sticky post
  note?: string // private note, visible only in this app
}

export interface DownloadRecord {
  id?: number
  itemId: string
  file: string // path relative to Downloads/
  url?: string
  bytes?: number
  at: number
  ok: boolean
  error?: string
}

export interface ActionLog {
  id?: number
  at: number
  action: 'unsave' | 'save' | 'sync' | 'import_csv' | 'import_library' | 'download' | 'note' | 'folder'
  itemId?: string
  ok: boolean
  detail?: string
}

export interface SettingRow {
  key: string
  value: unknown
}
