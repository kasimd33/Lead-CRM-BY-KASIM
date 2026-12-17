'use client'

import { useEffect, useState } from 'react'
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react'
import { subscribeToasts, type Toast } from '@/lib/toast'
import { cx, initials } from '@/lib/utils'

/* ---------- Toasts: small, top-right, auto-dismiss ---------- */
export function Toaster() {
  const [items, setItems] = useState<Toast[]>([])
  useEffect(() => subscribeToasts(setItems), [])

  return (
    <div className="pointer-events-none fixed right-4 top-3 z-[80] flex w-80 flex-col gap-2" role="status" aria-live="polite">
      {items.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto flex items-start gap-2 rounded-lg border border-hairline bg-surface px-3 py-2.5 shadow-pop animate-fade-up"
        >
          {t.kind === 'success' ? (
            <CheckCircle2 size={15} strokeWidth={1.5} className="mt-0.5 shrink-0 text-success" />
          ) : t.kind === 'error' ? (
            <AlertTriangle size={15} strokeWidth={1.5} className="mt-0.5 shrink-0 text-error" />
          ) : (
            <Info size={15} strokeWidth={1.5} className="mt-0.5 shrink-0 text-info" />
          )}
          <p className="flex-1 text-[13px] leading-snug text-ink">{t.message}</p>
          <button
            aria-label="Dismiss notification"
            className="text-ink-faint transition-colors hover:text-ink"
            onClick={() => setItems((arr) => arr.filter((x) => x.id !== t.id))}
          >
            <X size={13} strokeWidth={1.5} />
          </button>
        </div>
      ))}
    </div>
  )
}

/* ---------- Owner avatar: initials, muted ---------- */
export function Avatar({ name, className }: { name: string | null | undefined; className?: string }) {
  return (
    <span
      title={name ?? undefined}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-gray-200 text-[9px] font-semibold tracking-wide text-ink-soft',
        className
      )}
      style={{ height: 22, width: 22 }}
    >
      {initials(name)}
    </span>
  )
}

/* ---------- Destructive confirm modal that names the record ---------- */
export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  onConfirm: () => void
  onCancel: () => void
}) {
  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onCancel])

  if (!open) return null
  return (
    <div className="fixed inset-0 z-[70]">
      <div className="backdrop-enter absolute inset-0 bg-gray-900/25" onClick={onCancel} />
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="absolute left-1/2 top-1/2 w-[380px] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-hairline bg-surface p-5 shadow-modal animate-fade-up"
      >
        <h3 className="text-[14px] font-semibold text-ink">{title}</h3>
        <p className="mt-1.5 text-[13px] leading-relaxed text-ink-soft">{message}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="inline-flex h-8 items-center justify-center rounded-lg bg-error px-3 text-[13px] font-medium text-white transition-colors hover:brightness-95"
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
