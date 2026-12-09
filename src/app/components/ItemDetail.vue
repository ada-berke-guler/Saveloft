<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowBigUp, ChevronLeft, ChevronRight, EyeOff, X } from 'lucide-vue-next'
import type { Item } from '../../types'
import { renderMarkdown } from '../markdown'
import { compact, itemTitle, shortDate } from '../itemView'
import ItemActions from './ItemActions.vue'
import ItemBadges from './ItemBadges.vue'
import CommentCarousel from './CommentCarousel.vue'

const props = defineProps<{ item: Item; hasPrev: boolean; hasNext: boolean; blurNsfw: boolean }>()
const emit = defineEmits<{ close: []; prev: []; next: []; unsave: []; download: []; tag: [tag: string, add: boolean] }>()

const newTag = ref('')
function addTag() {
  if (newTag.value.trim()) emit('tag', newTag.value, true)
  newTag.value = ''
}

const it = computed(() => props.item)
const idx = ref(0) // gallery position
const revealed = ref(false)
const dialog = ref<HTMLElement>()
let returnFocus: Element | null = null

watch(
  () => props.item.id,
  () => {
    idx.value = 0
    revealed.value = false
    nextTick(() => dialog.value?.scrollTo({ top: 0 }))
  },
)

const blurred = computed(() => props.blurNsfw && it.value.over_18 && !revealed.value)
const originals = computed(() => it.value.media.originals)
const current = computed(() => originals.value[idx.value])
const html = computed(() => (it.value.body_md ? renderMarkdown(it.value.body_md) : ''))
const videoSrc = computed(() => it.value.media.video?.fallbackUrl)
// Text-only posts (no photo/video) show their comments.
const showComments = computed(() => it.value.kind === 'post' && it.value.type === 'text' && !originals.value.length)

function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return
  if (e.key === 'Escape') emit('close')
  else if (e.key === 'ArrowLeft' && props.hasPrev) emit('prev')
  else if (e.key === 'ArrowRight' && props.hasNext) emit('next')
}

onMounted(() => {
  returnFocus = document.activeElement
  document.addEventListener('keydown', onKey)
  document.body.style.overflow = 'hidden'
  nextTick(() => dialog.value?.focus())
})
onUnmounted(() => {
  document.removeEventListener('keydown', onKey)
  document.body.style.overflow = ''
  ;(returnFocus as HTMLElement | null)?.focus?.()
})
</script>

<template>
  <div class="overlay" @click.self="emit('close')">
    <button v-if="hasPrev" class="nav-arrow prev" aria-label="Previous item" @click="emit('prev')"><ChevronLeft :size="22" /></button>
    <button v-if="hasNext" class="nav-arrow next" aria-label="Next item" @click="emit('next')"><ChevronRight :size="22" /></button>

    <div ref="dialog" class="dialog" role="dialog" aria-modal="true" :aria-label="itemTitle(it)" tabindex="-1">
      <header class="dialog-head">
        <div class="d-title">{{ itemTitle(it) }}</div>
        <ItemActions :item="it" labels @unsave="emit('unsave')" @download="emit('download')" />
        <button class="btn-sm btn-icon btn-ghost" aria-label="Close" title="Close (Esc)" @click="emit('close')"><X :size="18" /></button>
      </header>

      <div class="dialog-body">
        <div class="meta">
          <ItemBadges :item="it" />
          <span>r/{{ it.subreddit || '?' }}</span>
          <span>u/{{ it.author || '?' }}</span>
          <span>{{ shortDate(it.created_utc) }}</span>
          <span class="score"><ArrowBigUp :size="14" aria-hidden="true" />{{ compact(it.score) }}</span>
          <span v-if="it.kind === 'post'">{{ compact(it.num_comments) }} comments</span>
        </div>

        <div class="tag-editor" aria-label="Tags">
          <span v-for="t in it.tags ?? []" :key="t" class="tag-chip">
            #{{ t }}
            <button class="btn-icon btn-ghost" :aria-label="`Remove tag ${t}`" :title="`Remove #${t}`" @click="emit('tag', t, false)"><X :size="12" /></button>
          </span>
          <form @submit.prevent="addTag">
            <input v-model="newTag" list="all-tags" placeholder="Add tag…" aria-label="Add tag" @keydown.esc.stop="newTag = ''" />
          </form>
        </div>

        <template v-if="blurred && (originals.length || videoSrc)">
          <div class="media-stage" style="padding: 40px">
            <button @click="revealed = true"><EyeOff :size="16" aria-hidden="true" />Show NSFW media</button>
          </div>
        </template>
        <template v-else>
          <div v-if="(it.type === 'image' || it.type === 'gallery') && current" class="media-stage">
            <img :src="current.fallbackUrl || current.url" :alt="current.caption ?? ''" referrerpolicy="no-referrer" />
          </div>
          <div v-if="it.type === 'gallery' && originals.length > 1" class="gallery-strip" aria-label="Gallery images">
            <button
              v-for="(o, i) in originals"
              :key="o.url"
              :aria-current="i === idx"
              :aria-label="`Image ${i + 1} of ${originals.length}`"
              @click="idx = i"
            >
              <img :src="o.fallbackUrl || o.url" loading="lazy" alt="" referrerpolicy="no-referrer" />
            </button>
          </div>
          <p v-if="current?.caption" class="small muted" style="margin: 0">{{ current.caption }}</p>
          <div v-if="it.type === 'video' && videoSrc" class="media-stage">
            <video :src="videoSrc" controls preload="metadata" muted playsinline></video>
          </div>
          <p v-if="it.type === 'video' && videoSrc" class="small muted" style="margin: 0">Preview only (no sound). Download saves the best quality with audio.</p>
        </template>

        <div v-if="html" class="md" v-html="html"></div>

        <CommentCarousel v-if="showComments" :item="it" />

        <dl class="info-grid">
          <template v-if="it.kind === 'comment' && it.title"><dt>On post</dt><dd>{{ it.title }}</dd></template>
          <template v-if="it.media.externalUrl && (it.type === 'link' || it.media.external)">
            <dt>Link</dt>
            <dd><a :href="it.media.externalUrl" target="_blank" rel="noopener noreferrer">{{ it.media.externalUrl }}</a></dd>
          </template>
          <dt>ID</dt><dd>{{ it.id }} · from {{ it.source === 'listing' ? 'sync' : 'data export' }}</dd>
        </dl>
      </div>
    </div>
  </div>
</template>
