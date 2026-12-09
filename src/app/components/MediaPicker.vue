<script setup lang="ts">
// "Pick media": every photo of a multi-media post in a grid; only the ones you tick get downloaded.
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { Check, Download, EyeOff, SkipForward, X, ZoomIn } from 'lucide-vue-next'
import type { Item, MediaOriginal } from '../../types'
import { itemTitle } from '../itemView'

const props = defineProps<{ item: Item; position: number; total: number; blurNsfw: boolean }>()
/** done: indices to download. skip: leave this post out. cancel: stop the whole download. */
const emit = defineEmits<{ done: [keep: number[]]; skip: []; cancel: [] }>()

const picked = ref(new Set<number>())
const zoom = ref<number | null>(null)
const revealed = ref(false)
const dialog = ref<HTMLElement>()
let returnFocus: Element | null = null

const originals = computed(() => props.item.media.originals)
const blurred = computed(() => props.blurNsfw && props.item.over_18 && !revealed.value)

watch(
  () => props.item.id,
  () => {
    picked.value = new Set()
    zoom.value = null
    revealed.value = false
    nextTick(() => dialog.value?.focus())
  },
)

/** Animated gallery items have an mp4 as fallback, which <img> can't show: use the GIF then. */
function src(o: MediaOriginal): string {
  if (o.fallbackUrl && !/\.mp4(\?|$)/i.test(o.fallbackUrl)) return o.fallbackUrl
  return o.url
}

function toggle(i: number) {
  const s = new Set(picked.value)
  if (s.has(i)) s.delete(i)
  else s.add(i)
  picked.value = s
}
const allPicked = computed(() => picked.value.size === originals.value.length)
function toggleAll() {
  picked.value = allPicked.value ? new Set() : new Set(originals.value.map((_, i) => i))
}
function confirm() {
  if (picked.value.size) emit('done', [...picked.value].sort((a, b) => a - b))
}

function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return
  // Capture phase + stop: keys meant for the picker must not reach the detail window behind it.
  if (e.key === 'Escape') {
    e.stopImmediatePropagation()
    if (zoom.value !== null) zoom.value = null
    else emit('cancel')
  } else if (e.key === 'Enter' && (t === dialog.value || zoom.value !== null)) {
    e.stopImmediatePropagation()
    e.preventDefault()
    confirm()
  } else if (zoom.value !== null && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.stopImmediatePropagation()
    const n = originals.value.length
    zoom.value = (zoom.value + (e.key === 'ArrowRight' ? 1 : n - 1)) % n
  } else if (zoom.value !== null && e.key === ' ') {
    e.stopImmediatePropagation()
    e.preventDefault()
    toggle(zoom.value)
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.stopImmediatePropagation() // don't page the detail window
  }
}

onMounted(() => {
  returnFocus = document.activeElement
  document.addEventListener('keydown', onKey, true)
  document.body.style.overflow = 'hidden'
  nextTick(() => dialog.value?.focus())
})
onUnmounted(() => {
  document.removeEventListener('keydown', onKey, true)
  // The detail window may still be open behind us; only free the scroll if nothing else holds it.
  if (!document.querySelector('.overlay:not(.picker-overlay)')) document.body.style.overflow = ''
  ;(returnFocus as HTMLElement | null)?.focus?.()
})
</script>

<template>
  <div class="overlay picker-overlay" @click.self="emit('cancel')">
    <div ref="dialog" class="dialog picker" role="dialog" aria-modal="true" :aria-label="`Pick media: ${itemTitle(item)}`" tabindex="-1">
      <header class="dialog-head">
        <div class="d-title">
          <span v-if="total > 1" class="picker-pos">{{ position }} / {{ total }}</span>
          {{ itemTitle(item) }}
        </div>
        <button class="btn-sm btn-icon btn-ghost" aria-label="Cancel download" title="Cancel download (Esc)" @click="emit('cancel')"><X :size="18" /></button>
      </header>

      <div class="dialog-body">
        <div class="picker-bar">
          <span class="muted">r/{{ item.subreddit }} · {{ originals.length }} files · <b>{{ picked.size }}</b> picked</span>
          <span class="spacer"></span>
          <button v-if="blurred" class="btn-sm" @click="revealed = true"><EyeOff :size="15" aria-hidden="true" />Show NSFW</button>
          <button class="btn-sm" @click="toggleAll">{{ allPicked ? 'Select none' : 'Select all' }}</button>
        </div>

        <div v-if="zoom !== null" class="picker-zoom">
          <img :src="src(originals[zoom])" :alt="originals[zoom].caption ?? ''" referrerpolicy="no-referrer" :class="{ blur: blurred }" @click="toggle(zoom)" />
          <div class="picker-zoom-bar">
            <button class="btn-sm" @click="zoom = null">Back to grid</button>
            <span class="muted">{{ zoom + 1 }} / {{ originals.length }} · ← → to browse, Space to pick</span>
            <span class="spacer"></span>
            <button class="btn-sm" :aria-pressed="picked.has(zoom)" @click="toggle(zoom)">
              <Check :size="15" aria-hidden="true" />{{ picked.has(zoom) ? 'Picked' : 'Pick' }}
            </button>
          </div>
        </div>

        <div v-else class="picker-grid" role="group" aria-label="Media">
          <div v-for="(o, i) in originals" :key="o.url" class="picker-tile" :class="{ on: picked.has(i) }">
            <button
              class="picker-hit"
              role="checkbox"
              :aria-checked="picked.has(i)"
              :aria-label="`File ${i + 1} of ${originals.length}${o.caption ? ': ' + o.caption : ''}`"
              @click="toggle(i)"
            >
              <img :src="src(o)" loading="lazy" alt="" referrerpolicy="no-referrer" :class="{ blur: blurred }" />
              <span class="picker-check" aria-hidden="true"><Check :size="16" /></span>
              <span class="picker-num" aria-hidden="true">{{ i + 1 }}</span>
            </button>
            <button class="picker-zoom-btn btn-icon" :aria-label="`Enlarge file ${i + 1}`" title="Enlarge" @click="zoom = i"><ZoomIn :size="16" /></button>
          </div>
        </div>
      </div>

      <footer class="picker-foot">
        <button class="btn-ghost" @click="emit('cancel')">Cancel download</button>
        <span class="spacer"></span>
        <button v-if="total > 1" @click="emit('skip')"><SkipForward :size="16" aria-hidden="true" />Skip this post</button>
        <button class="btn-primary" :disabled="!picked.size" @click="confirm">
          <Download :size="16" aria-hidden="true" />Download {{ picked.size || '' }} {{ picked.size === 1 ? 'file' : 'files' }}
        </button>
      </footer>
    </div>
  </div>
</template>
