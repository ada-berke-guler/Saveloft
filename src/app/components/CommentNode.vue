<script setup lang="ts">
import { computed } from 'vue'
import { ArrowBigUp, Pin } from 'lucide-vue-next'
import type { CommentNode } from '../../reddit/comments'
import { renderMarkdown } from '../markdown'
import { compact, shortDate } from '../itemView'

const props = defineProps<{ node: CommentNode; depth?: number }>()
const depth = computed(() => props.depth ?? 0)
const html = computed(() => renderMarkdown(props.node.body_md))
</script>

<template>
  <article class="cmt" :class="{ nested: depth > 0 }">
    <header class="cmt-head">
      <span class="cmt-author" :class="{ op: node.isOp }">u/{{ node.author }}</span>
      <span v-if="node.isOp" class="cmt-tag">OP</span>
      <span v-if="node.stickied" class="cmt-tag"><Pin :size="11" aria-hidden="true" />pinned</span>
      <span class="score"><ArrowBigUp :size="13" aria-hidden="true" />{{ compact(node.score) }}</span>
      <span v-if="node.created_utc">{{ shortDate(node.created_utc) }}</span>
    </header>
    <div class="md cmt-body" v-html="html"></div>
    <CommentNode v-for="r in node.replies" :key="r.id" :node="r" :depth="depth + 1" />
    <p v-if="node.more" class="small muted cmt-more">{{ node.more }} more repl{{ node.more === 1 ? 'y' : 'ies' }} on Reddit</p>
  </article>
</template>
