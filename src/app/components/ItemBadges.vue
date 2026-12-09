<script setup lang="ts">
import { computed } from 'vue'
import type { Item } from '../../types'
import { TYPE_META } from '../itemView'

const props = defineProps<{ item: Item; compact?: boolean }>()
const it = computed(() => props.item)
</script>

<template>
  <span class="badges">
    <span v-if="!compact" class="badge">
      <component :is="TYPE_META[it.type].icon" :size="12" aria-hidden="true" />{{ TYPE_META[it.type].label }}
    </span>
    <span v-if="it.media.external" class="badge site" :title="it.media.external.url">{{ it.media.external.site }}</span>
    <span v-if="it.over_18" class="badge nsfw">nsfw</span>
    <span v-if="it.status === 'deleted_on_reddit'" class="badge deleted">deleted</span>
    <span v-if="it.needs_details" class="badge">needs details</span>
    <span v-for="t in it.tags ?? []" :key="t" class="badge tag">#{{ t }}</span>
  </span>
</template>
