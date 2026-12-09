<script setup lang="ts">
import { computed } from 'vue'
import { ArrowBigUp } from 'lucide-vue-next'
import type { Item } from '../../types'
import { compact, itemTitle, shortDate } from '../itemView'
import ItemActions from './ItemActions.vue'
import ItemBadges from './ItemBadges.vue'
import ItemThumb from './ItemThumb.vue'

const props = defineProps<{ item: Item; selected: boolean; blurNsfw: boolean }>()
const emit = defineEmits<{ toggle: []; open: []; unsave: []; download: [] }>()
const it = computed(() => props.item)
</script>

<template>
  <article class="row" :class="{ selected }">
    <input type="checkbox" :checked="selected" :aria-label="`Select ${itemTitle(it)}`" @change="emit('toggle')" />
    <ItemThumb :item="it" :blur-nsfw="blurNsfw" @open="emit('open')" />
    <div class="body" @click="emit('open')">
      <div class="title">{{ itemTitle(it) }}</div>
      <div class="meta">
        <ItemBadges :item="it" />
        <span>r/{{ it.subreddit || '?' }}</span>
        <span>u/{{ it.author || '?' }}</span>
        <span>{{ shortDate(it.created_utc) }}</span>
        <span class="score"><ArrowBigUp :size="14" aria-hidden="true" />{{ compact(it.score) }}</span>
        <span v-if="it.kind === 'comment' && it.title" class="muted">on “{{ it.title.slice(0, 70) }}”</span>
      </div>
    </div>
    <div class="actions">
      <ItemActions :item="it" @unsave="emit('unsave')" @download="emit('download')" />
    </div>
  </article>
</template>
