<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { db } from '../../db'
import type { ActionLog } from '../../types'

const emit = defineEmits<{ resave: [id: string]; close: [] }>()
const rows = ref<ActionLog[]>([])

async function load() {
  rows.value = await db.actions_log.orderBy('at').reverse().limit(300).toArray()
}
onMounted(load)
defineExpose({ load })
</script>

<template>
  <div class="panel">
    <div class="panel-head">
      <strong>History (last 300 actions)</strong>
      <span>
        <button class="btn-sm" @click="load">Refresh</button>
        <button class="btn-sm" @click="emit('close')">Close</button>
      </span>
    </div>
    <table class="history">
      <thead>
        <tr><th>When</th><th>Action</th><th>Item</th><th>OK</th><th>Detail</th><th></th></tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.id">
          <td>{{ new Date(r.at).toLocaleString() }}</td>
          <td>{{ r.action }}</td>
          <td>{{ r.itemId ?? '' }}</td>
          <td>{{ r.ok ? '✓' : '✗' }}</td>
          <td class="detail-cell">{{ r.detail ?? '' }}</td>
          <td><button class="btn-sm" v-if="r.action === 'unsave' && r.ok && r.itemId" @click="emit('resave', r.itemId!)">Undo (re-save)</button></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
