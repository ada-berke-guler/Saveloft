<script setup lang="ts">
import { computed } from 'vue'
import { Images, Play } from 'lucide-vue-next'
import type { Item } from '../../types'
import { mediaCount, TYPE_META } from '../itemView'

const props = defineProps<{ item: Item; large?: boolean; blurNsfw: boolean }>()
defineEmits<{ open: [] }>()
const it = computed(() => props.item)
const src = computed(() => (props.large ? (it.value.thumb_lg ?? it.value.thumb) : it.value.thumb))
const blurred = computed(() => props.blurNsfw && it.value.over_18)
const count = computed(() => mediaCount(it.value))

/** Plain-text excerpt for text/comment cards in the grid (Markdown syntax stripped). */
function plain(md: string): string {
  return md
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links/images -> text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^>+\s?/gm, '')
    .replace(/^[-*+]\s+/gm, '• ')
    .replace(/[*_~`#>|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
const textPreview = computed(() => {
  if (!props.large || src.value) return ''
  if (it.value.type !== 'text' && it.value.type !== 'comment') return ''
  return plain(it.value.body_md).slice(0, 320)
})
</script>

<template>
  <button
    type="button"
    class="thumb"
    :class="{ blur: blurred, 'text-thumb': !!textPreview }"
    :aria-label="`Open ${TYPE_META[it.type].label.toLowerCase()} details`"
    @click="$emit('open')"
  >
    <img v-if="src" :src="src" loading="lazy" decoding="async" alt="" referrerpolicy="no-referrer" />
    <template v-else-if="textPreview">
      <component :is="TYPE_META[it.type].icon" :size="18" class="tt-icon" aria-hidden="true" />
      <span>{{ textPreview }}</span>
    </template>
    <component :is="TYPE_META[it.type].icon" v-else :size="large ? 32 : 20" aria-hidden="true" />
    <span v-if="it.type === 'video'" class="play" aria-hidden="true"><Play :size="13" fill="currentColor" /></span>
    <span v-if="count > 1" class="count-pill" aria-hidden="true"><Images :size="11" />{{ count }}</span>
  </button>
</template>
