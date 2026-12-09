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
  <article class="card" :class="{ selected }">
    <label class="select" :title="selected ? 'Deselect' : 'Select'">
      <input type="checkbox" :checked="selected" :aria-label="`Select ${itemTitle(it)}`" @change="emit('toggle')" />
    </label>
    <ItemThumb :item="it" large :blur-nsfw="blurNsfw" @open="emit('open')" />
    <div class="c-body" @click="emit('open')">
      <div class="c-title">{{ itemTitle(it) }}</div>
      <div class="meta">
        <span>r/{{ it.subreddit || '?' }}</span>
        <span>{{ shortDate(it.created_utc) }}</span>
        <span class="score"><ArrowBigUp :size="13" aria-hidden="true" />{{ compact(it.score) }}</span>
      </div>
      <div class="meta"><ItemBadges :item="it" /></div>
    </div>
    <div class="c-foot">
      <ItemActions :item="it" @unsave="emit('unsave')" @download="emit('download')" />
    </div>
  </article>
</template>
