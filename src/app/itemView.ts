// Display helpers shared by the list row, grid card and detail window.
import { FileText, Image, Images, Link2, MessageSquare, Video } from 'lucide-vue-next'
import type { Component } from 'vue'
import type { Item, ItemType } from '../types'

export const TYPE_META: Record<ItemType, { label: string; icon: Component }> = {
  image: { label: 'Image', icon: Image },
  gallery: { label: 'Gallery', icon: Images },
  video: { label: 'Video', icon: Video },
  text: { label: 'Text', icon: FileText },
  link: { label: 'Link', icon: Link2 },
  comment: { label: 'Comment', icon: MessageSquare },
}

export function itemTitle(it: Item): string {
  if (it.kind === 'comment') return it.body_md.replace(/\s+/g, ' ').slice(0, 200) || '(empty comment)'
  return it.title || it.body_md.slice(0, 200) || (it.needs_details ? 'Details not fetched yet' : '(no title)')
}

export function shortDate(utc: number): string {
  return utc ? new Date(utc * 1000).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—'
}

export function compact(n: number): string {
  return Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n)
}

/** Number of media files (for the gallery count pill). */
export function mediaCount(it: Item): number {
  return it.type === 'gallery' ? it.media.originals.length : 0
}
