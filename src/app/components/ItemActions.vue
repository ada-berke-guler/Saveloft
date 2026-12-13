<script setup lang="ts">
import { computed } from 'vue'
import { BookmarkMinus, Download, ExternalLink, FolderMinus } from 'lucide-vue-next'
import type { Item } from '../../types'

/** folderName: the item is shown inside this folder, so offer "remove from folder" (local only). */
const props = defineProps<{ item: Item; labels?: boolean; folderName?: string }>()
const emit = defineEmits<{ unsave: []; download: []; unfolder: [] }>()
const it = computed(() => props.item)
const cls = computed(() => (props.labels ? 'btn-sm' : 'btn-sm btn-icon btn-ghost'))
</script>

<template>
  <button
    v-if="folderName"
    :class="cls"
    :title="`Remove from f/${folderName} (stays saved on Reddit)`"
    :aria-label="`Remove from folder ${folderName}`"
    @click.stop="emit('unfolder')"
  >
    <FolderMinus :size="16" aria-hidden="true" /><span v-if="labels">Remove from folder</span>
  </button>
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
