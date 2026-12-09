// Small toast notifications (replace the old banner). Errors stay until dismissed.
import { reactive } from 'vue'

export interface Toast {
  id: number
  text: string
  kind: 'info' | 'error'
}

export const toasts = reactive<Toast[]>([])
let seq = 0

export function toast(text: string, kind: Toast['kind'] = 'info') {
  const t = { id: ++seq, text, kind }
  toasts.push(t)
  if (toasts.length > 4) toasts.shift()
  if (kind === 'info') setTimeout(() => dismiss(t.id), 6000)
}

export function dismiss(id: number) {
  const i = toasts.findIndex((t) => t.id === id)
  if (i >= 0) toasts.splice(i, 1)
}
