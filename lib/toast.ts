'use client'

/* Minimal toast emitter — UI-only; renders in <Toaster /> (top-right, auto-dismiss). */

export interface Toast {
  id: number
  kind: 'success' | 'error' | 'info'
  message: string
}

type Listener = (toasts: Toast[]) => void

let toasts: Toast[] = []
let nextId = 1
const listeners = new Set<Listener>()

function emit() {
  for (const l of listeners) l([...toasts])
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener)
  listener([...toasts])
  return () => listeners.delete(listener)
}

export function toast(kind: Toast['kind'], message: string, ttl = 3200) {
  const t: Toast = { id: nextId++, kind, message }
  toasts = [...toasts, t]
  emit()
  setTimeout(() => {
    toasts = toasts.filter((x) => x.id !== t.id)
    emit()
  }, ttl)
}

toast.success = (message: string) => toast('success', message)
toast.error = (message: string) => toast('error', message, 5000)
toast.info = (message: string) => toast('info', message)
