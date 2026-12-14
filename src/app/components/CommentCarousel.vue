<script setup lang="ts">
// One top-level comment (with its replies) per slide. Swipe/scroll sideways or use the arrows;
// each slide scrolls on its own.
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, Loader2, MessageSquare, RotateCw } from 'lucide-vue-next'
import type { Item } from '../../types'
import { commentThread, queue } from '../../reddit/api'
import { CancelledError } from '../../reddit/queue'
import { countComments, type Thread } from '../../reddit/comments'
import CommentNode from './CommentNode.vue'

const props = defineProps<{ item: Item }>()

// Kept for the session so paging back and forth through items doesn't refetch.
const cache = new Map<string, Thread>()

const thread = ref<Thread | null>(null)
const loading = ref(false)
const error = ref('')
const index = ref(0)
const track = ref<HTMLElement>()
let jobId = ''
let timer: ReturnType<typeof setTimeout> | undefined

const slides = computed(() => thread.value?.comments ?? [])
const total = computed(() => countComments(slides.value))
const liveCount = computed(() => thread.value?.count ?? props.item.num_comments)

function cancelPending() {
  clearTimeout(timer)
  if (jobId) queue.cancelJob(jobId)
  jobId = ''
}

async function load() {
  cancelPending()
  const it = props.item
  error.value = ''
  index.value = 0
  thread.value = cache.get(it.id) ?? null
  nextTick(() => track.value?.scrollTo({ left: 0 }))
  // Don't trust the stored num_comments: export-imported items start at 0 and counts go stale.
  if (thread.value || !it.permalink) return
  loading.value = true
  // Short delay: flipping quickly through items shouldn't queue a request for each one.
  timer = setTimeout(async () => {
    const myJob = (jobId = `comments:${it.id}:${Date.now()}`)
    try {
      const t = await commentThread(it.permalink, myJob)
      cache.set(it.id, t)
      if (props.item.id === it.id) thread.value = t
    } catch (e) {
      if (!(e instanceof CancelledError) && props.item.id === it.id) error.value = (e as Error).message
    } finally {
      if (jobId === myJob) {
        loading.value = false
        jobId = ''
      }
    }
  }, 350)
}

watch(() => props.item.id, load, { immediate: true })
onUnmounted(cancelPending)

function go(i: number) {
  const el = track.value
  if (!el || !slides.value.length) return
  const n = Math.max(0, Math.min(slides.value.length - 1, i))
  el.scrollTo({ left: n * el.clientWidth, behavior: 'smooth' })
  index.value = n
}

function onScroll() {
  const el = track.value
  if (el?.clientWidth) index.value = Math.round(el.scrollLeft / el.clientWidth)
}

function onKey(e: KeyboardEvent) {
  // Inside the comments, arrows move between comments instead of between posts.
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.stopPropagation()
    e.preventDefault()
    go(index.value + (e.key === 'ArrowRight' ? 1 : -1))
  }
}
</script>

<template>
  <section class="comments" aria-label="Comments">
    <div class="comments-head">
      <MessageSquare :size="15" aria-hidden="true" />
      <strong>Comments</strong>
      <span v-if="slides.length" class="muted small">{{ total }} loaded<template v-if="liveCount > total"> of {{ liveCount }}</template></span>
      <span class="spacer"></span>
      <template v-if="slides.length > 1">
        <button class="btn-sm btn-icon" aria-label="Previous comment" :disabled="index === 0" @click="go(index - 1)"><ChevronLeft :size="16" /></button>
        <span class="small muted counter" aria-live="polite">{{ index + 1 }} / {{ slides.length }}</span>
        <button class="btn-sm btn-icon" aria-label="Next comment" :disabled="index >= slides.length - 1" @click="go(index + 1)"><ChevronRight :size="16" /></button>
      </template>
    </div>

    <p v-if="!item.permalink" class="small muted">No link to this post, so its comments can't be loaded.</p>
    <p v-else-if="loading" class="small muted"><Loader2 :size="14" class="spin" aria-hidden="true" /> Loading comments…</p>
    <p v-else-if="error" class="small muted">
      Couldn't load comments: {{ error }}
      <button class="btn-sm" @click="load"><RotateCw :size="13" aria-hidden="true" />Retry</button>
    </p>
    <p v-else-if="thread && !slides.length && !thread.more" class="small muted">{{ liveCount ? 'No comments left (deleted or removed).' : 'No comments.' }}</p>

    <div v-if="slides.length" ref="track" class="c-track" tabindex="0" @scroll.passive="onScroll" @keydown="onKey">
      <div v-for="(c, i) in slides" :key="c.id" class="c-slide" :aria-label="`Comment ${i + 1} of ${slides.length}`">
        <CommentNode :node="c" />
      </div>
    </div>
    <p v-if="thread?.more" class="small muted" style="margin: 6px 0 0">
      {{ thread.more }} more comment{{ thread.more === 1 ? '' : 's' }} only on
      <a :href="item.permalink" target="_blank" rel="noopener noreferrer">Reddit</a>
    </p>
  </section>
</template>
