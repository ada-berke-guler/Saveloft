<script setup lang="ts">
// Create or edit a folder (a private, app-only "subreddit").
import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import { Check, Trash2, X } from 'lucide-vue-next'
import { FOLDER_COLORS } from '../../jobs/folders'
import type { Folder } from '../../types'

const props = defineProps<{ folder?: Folder | null; itemCount?: number }>()
const emit = defineEmits<{ save: [data: { name: string; description: string; color: string }]; delete: []; close: [] }>()

const name = ref(props.folder?.name ?? '')
const description = ref(props.folder?.description ?? '')
const color = ref(props.folder?.color ?? FOLDER_COLORS[0])
const nameInput = ref<HTMLInputElement>()
let returnFocus: Element | null = null

function submit() {
  if (!name.value.trim()) return
  emit('save', { name: name.value, description: description.value, color: color.value })
}
function remove() {
  const n = props.itemCount ?? 0
  if (confirm(`Delete folder "${props.folder?.name}"? Its ${n} post${n === 1 ? '' : 's'} stay saved on Reddit and in your library.`)) emit('delete')
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.stopImmediatePropagation()
    emit('close')
  }
}
onMounted(() => {
  returnFocus = document.activeElement
  document.addEventListener('keydown', onKey, true)
  nextTick(() => nameInput.value?.focus())
})
onUnmounted(() => {
  document.removeEventListener('keydown', onKey, true)
  ;(returnFocus as HTMLElement | null)?.focus?.()
})
</script>

<template>
  <div class="overlay picker-overlay" @click.self="emit('close')">
    <form class="dialog folder-dialog" role="dialog" aria-modal="true" :aria-label="folder ? 'Edit folder' : 'New folder'" @submit.prevent="submit">
      <header class="dialog-head">
        <div class="d-title">{{ folder ? 'Edit folder' : 'New folder' }}</div>
        <button type="button" class="btn-sm btn-icon btn-ghost" aria-label="Close" @click="emit('close')"><X :size="18" /></button>
      </header>
      <div class="dialog-body">
        <p class="small muted" style="margin: 0">
          A folder works like your own private subreddit: put saved posts from any subreddit in it. It lives only in this app;
          your Reddit account doesn't see it, and the posts stay in their own subreddits.
        </p>
        <label class="field">
          <span>Name</span>
          <div class="folder-name-wrap"><span class="muted">f/</span><input ref="nameInput" v-model="name" maxlength="60" required placeholder="e.g. Recipes" /></div>
        </label>
        <label class="field">
          <span>Description <span class="muted">(optional)</span></span>
          <textarea v-model="description" rows="3" maxlength="500" placeholder="What goes in this folder?"></textarea>
        </label>
        <div class="field">
          <span>Color</span>
          <div class="swatches" role="radiogroup" aria-label="Folder color">
            <button
              v-for="c in FOLDER_COLORS"
              :key="c"
              type="button"
              class="swatch"
              role="radio"
              :aria-checked="color === c"
              :aria-label="c"
              :style="{ background: c }"
              @click="color = c"
            >
              <Check v-if="color === c" :size="14" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
      <footer class="picker-foot">
        <button v-if="folder" type="button" class="btn-sm btn-ghost danger" @click="remove"><Trash2 :size="15" aria-hidden="true" />Delete folder</button>
        <span class="spacer"></span>
        <button type="button" class="btn-sm" @click="emit('close')">Cancel</button>
        <button type="submit" class="btn-sm btn-primary" :disabled="!name.trim()">{{ folder ? 'Save' : 'Create' }}</button>
      </footer>
    </form>
  </div>
</template>
