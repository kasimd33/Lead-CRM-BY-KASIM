'use client'

/* Fixed banner shown whenever a call timer is running — even after a page
 * refresh, and in every open tab (localStorage + storage events). Resuming
 * opens the call drawer, where "End & log" completes the entry.
 */

import { PhoneCall, X } from 'lucide-react'
import { useCallTimerCtx } from '@/lib/callTimer'
import { formatClock } from '@/lib/utils'
import { toast } from '@/lib/toast'

export default function CallInProgressBanner({ onResume }: { onResume: () => void }) {
  const timer = useCallTimerCtx()
  if (!timer.call) return null

  const call = timer.call

  function discard() {
    if (!window.confirm(`Discard the running timer for ${call.leadName}? No call log will be saved.`)) return
    timer.cancel()
    toast.info('Timer discarded — no call logged.')
  }

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-lg border border-primary/30 bg-surface px-4 py-2 shadow-modal animate-fade-up"
    >
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
      </span>
      <span className="text-[12.5px] text-ink">
        <span className="font-semibold">Call in progress</span>
        <span className="text-ink-soft"> · {call.leadName}</span>
        <span className="text-ink-faint"> ({call.leadCode})</span>
      </span>
      <span className="num text-[14px] font-semibold tabular-nums text-primary">{formatClock(timer.elapsed)}</span>
      {timer.elapsed > 3600 && <span className="badge bg-warningBg text-warning">over 1h</span>}
      <button onClick={onResume} className="btn-secondary !px-2 !py-1 !text-[12px]">
        <PhoneCall size={12} strokeWidth={1.5} />
        Resume
      </button>
      <button
        onClick={discard}
        className="rounded-md p-1 text-ink-faint transition-colors hover:bg-gray-100 hover:text-error"
        aria-label="Discard timer"
        title="Discard timer"
      >
        <X size={14} strokeWidth={1.5} />
      </button>
    </div>
  )
}
