'use client'

/* Call timer — survives page refresh and tab switches.
 *
 * The active call is persisted in localStorage with its start *timestamp*;
 * elapsed time is always computed from Date.now() - startedAt, never from
 * accumulated setInterval ticks. A `storage` listener keeps every open tab
 * in sync (start in one tab shows the "Call in progress" bar everywhere).
 */

import { createContext, useCallback, useContext, useEffect, useState } from 'react'

const KEY = 'syvaxia_active_call'

export interface ActiveCall {
  leadId: number
  leadCode: string
  leadName: string
  course: string
  phone: string
  startedAt: number // epoch ms
}

function read(): ActiveCall | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ActiveCall
    if (!parsed?.leadId || !parsed?.startedAt) return null
    return parsed
  } catch {
    return null
  }
}

function write(call: ActiveCall | null) {
  if (typeof window === 'undefined') return
  if (call) window.localStorage.setItem(KEY, JSON.stringify(call))
  else window.localStorage.removeItem(KEY)
}

/** Elapsed seconds for an active call — timestamp-driven, tick-independent. */
export function elapsedSec(call: ActiveCall | null): number {
  if (!call) return 0
  return Math.max(0, Math.floor((Date.now() - call.startedAt) / 1000))
}

export function useCallTimer() {
  const [call, setCall] = useState<ActiveCall | null>(null)
  const [elapsed, setElapsed] = useState(0)

  /* hydrate after mount (client-only), then stay in sync across tabs */
  useEffect(() => {
    setCall(read())
    function onStorage(e: StorageEvent) {
      if (e.key === KEY) setCall(read())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  /* one cheap tick per second to re-render the stopwatch */
  useEffect(() => {
    if (!call) {
      setElapsed(0)
      return
    }
    setElapsed(elapsedSec(call))
    const id = window.setInterval(() => setElapsed(elapsedSec(call)), 1000)
    return () => window.clearInterval(id)
  }, [call])

  const start = useCallback((next: Omit<ActiveCall, 'startedAt'>) => {
    const full: ActiveCall = { ...next, startedAt: Date.now() }
    write(full)
    setCall(full)
  }, [])

  /** Stop the timer; returns the seconds it ran (0 when nothing was running). */
  const stop = useCallback((): { startedAt: number; durationSec: number } => {
    const current = read()
    write(null)
    setCall(null)
    if (!current) return { startedAt: Date.now(), durationSec: 0 }
    return {
      startedAt: current.startedAt,
      durationSec: Math.max(0, Math.round((Date.now() - current.startedAt) / 1000)),
    }
  }, [])

  /** Drop a stale timer without logging (admin reset / corrupt state). */
  const cancel = useCallback(() => {
    write(null)
    setCall(null)
  }, [])

  return { call, elapsed, start, stop, cancel }
}

/* Single-instance context: Workspace mounts one provider so the drawer,
 * the persistent banner and every view share the same timer state. */
type CallTimerApi = ReturnType<typeof useCallTimer>

const CallTimerContext = createContext<CallTimerApi | null>(null)

export function CallTimerProvider({ children }: { children: React.ReactNode }) {
  const api = useCallTimer()
  return <CallTimerContext.Provider value={api}>{children}</CallTimerContext.Provider>
}

export function useCallTimerCtx(): CallTimerApi {
  const ctx = useContext(CallTimerContext)
  if (!ctx) throw new Error('useCallTimerCtx must be used within CallTimerProvider')
  return ctx
}
