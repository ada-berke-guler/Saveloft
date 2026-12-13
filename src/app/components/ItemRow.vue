<script setup lang="ts">
import { computed } from 'vue'
import { ArrowBigUp, Pin, StickyNote } from 'lucide-vue-next'
import type { Folder, Item } from '../../types'
import { compact, itemTitle, shortDate } from '../itemView'
import ItemActions from './ItemActions.vue'
import ItemBadges from './ItemBadges.vue'
import ItemThumb from './ItemThumb.vue'

const props = defineProps<{
  item: Item
  selected: boolean
  blurNsfw: boolean
  /** Folders holding this item (shown as f/ badges outside a folder view). */
  folders?: Folder[]
  /** Set when shown inside a folder. */
  folderName?: string
  pinned?: boolean
  note?: string
}>()
const emit = defineEmits<{ toggle: []; open: []; unsave: []; download: []; unfolder: [] }>()
const it = computed(() => props.item)
</script>

<template>
  <article class="row" :class="{ selected, pinned }">
    <input type="checkbox" :checked="selected" :aria-label="`Select ${itemTitle(it)}`" @change="emit('toggle')" />
    <ItemThumb :item="it" :blur-nsfw="blurNsfw" @open="emit('open')" />
    <div class="body" @click="emit('open')">
      <div class="title"><Pin v-if="pinned" :size="14" class="pin-icon" aria-label="Pinned" />{{ itemTitle(it) }}</div>
      <div class="meta">
        <ItemBadges :item="it" />
        <span>r/{{ it.subreddit || '?' }}</span>
        <span>u/{{ it.author || '?' }}</span>
        <span>{{ shortDate(it.created_utc) }}</span>
        <span class="score"><ArrowBigUp :size="14" aria-hidden="true" />{{ compact(it.score) }}</span>
        <span v-if="it.kind === 'comment' && it.title" class="muted">on “{{ it.title.slice(0, 70) }}”</span>
        <span v-for="f in folders ?? []" :key="f.id" class="badge folder" :style="{ '--fc': f.color }">f/{{ f.name }}</span>
      </div>
      <div v-if="note" class="item-note"><StickyNote :size="13" aria-hidden="true" />{{ note }}</div>
    </div>
    <div class="actions">
      <ItemActions :item="it" :folder-name="folderName" @unsave="emit('unsave')" @download="emit('download')" @unfolder="emit('unfolder')" />
    </div>
  </article>
</template>
