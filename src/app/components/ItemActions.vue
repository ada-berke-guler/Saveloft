<script setup lang="ts">
import { computed } from 'vue'
import { BookmarkMinus, Download, ExternalLink } from 'lucide-vue-next'
import type { Item } from '../../types'

const props = defineProps<{ item: Item; labels?: boolean }>()
const emit = defineEmits<{ unsave: []; download: [] }>()
const it = computed(() => props.item)
const cls = computed(() => (props.labels ? 'btn-sm' : 'btn-sm btn-icon btn-ghost'))
</script>

<template>
  <button :class="cls" title="Unsave on Reddit" aria-label="Unsave" @click.stop="emit('unsave')">
    <BookmarkMinus :size="16" aria-hidden="true" /><span v-if="labels">Unsave</span>
  </button>
  <button :class="cls" title="Download" aria-label="Download" :disabled="!!it.needs_details" @click.stop="emit('download')">
    <Download :size="16" aria-hidden="true" /><span v-if="labels">Download</span>
  </button>
  <a v-if="it.permalink" :href="it.permalink" target="_blank" rel="noopener noreferrer" :class="['btn', cls]" title="Open on Reddit" aria-label="Open on Reddit" @click.stop>
    <ExternalLink :size="16" aria-hidden="true" /><span v-if="labels">Open</span>
  </a>
</template>
