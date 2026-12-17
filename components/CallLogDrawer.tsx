'use client'

/* Slide-over drawer for logging (and editing) a call, with the built-in
 * stopwatch. Timer state lives in localStorage via useCallTimer, so the
 * drawer only reads/writes it — a refresh mid-call keeps the clock running.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { X, Play, Square, AlarmClock, Pencil } from 'lucide-react'
import { useStore } from '@/lib/store'
import { CALL_OUTCOMES, CALL_TIMER_WARN_SEC, OUTCOME_LABEL } from '@/lib/constants'
import type { CallDirection, CallLog, CallOutcome, LeadRow } from '@/lib/types'
import {
  cx,
  formatClock,
  formatTalkTime,
  istToday,
  parseClock,
  rpcErrorMessage,
} from '@/lib/utils'
import { toast } from '@/lib/toast'
import { useCallTimerCtx } from '@/lib/callTimer'

/** seconds → value for <input type="datetime-local"> in the local zone */
function toLocalInput(epochMs: number): string {
  const d = new Date(epochMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Minimal lead info the drawer needs — a LeadRow projected, or a follow-up row. */
export type CallLeadRef = {
  id: number
  lead_code: string
  name: string
  course: string
  phone: string
}

export interface CallDrawerTarget {
  lead: CallLeadRef | null // null when resuming an active timer after refresh
  editLog?: CallLog | null
}

export default function CallLogDrawer({
  target,
  onClose,
}: {
  target: CallDrawerTarget
  onClose: () => void
}) {
  const { logCall, editCallLog, me } = useStore()
  const timer = useCallTimerCtx()
  const isAdmin = me?.profile.role === 'admin'
  const editing = target.editLog ?? null

  const activeForLead = !!(!editing && timer.call && (target.lead ? timer.call.leadId === target.lead.id : true))
  const lead: CallLeadRef | null =
    target.lead ??
    (timer.call
      ? {
          id: timer.call.leadId,
          lead_code: timer.call.leadCode,
          name: timer.call.leadName,
          course: timer.call.course,
          phone: timer.call.phone,
        }
      : null)

  const [direction, setDirection] = useState<CallDirection>(editing?.direction ?? 'OUTGOING')
  const [outcome, setOutcome] = useState<CallOutcome>(editing?.outcome ?? 'ANSWERED')
  const [notes, setNotes] = useState(editing?.notes ?? '')
  const [manualMode, setManualMode] = useState(!!editing)
  const [manualDuration, setManualDuration] = useState(
    editing ? formatClock(editing.duration_sec) : 'mm:ss'
  )
  const [manualStart, setManualStart] = useState(
    editing ? toLocalInput(new Date(editing.started_at).getTime()) : toLocalInput(Date.now())
  )
  const [nextFollowUp, setNextFollowUp] = useState(
    editing?.next_follow_up ? toLocalInput(new Date(editing.next_follow_up).getTime()) : ''
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [longCallConfirm, setLongCallConfirm] = useState(false)
  const [duplicate, setDuplicate] = useState<{
    outcome: CallOutcome
    duration_sec: number
    started_at?: string
  } | null>(null)
  const [force, setForce] = useState(false)
  const firstFieldRef = useRef<HTMLButtonElement>(null)

  const elapsed = activeForLead && !editing ? timer.elapsed : 0
  const timerDuration = activeForLead ? elapsed : 0

  useEffect(() => {
    firstFieldRef.current?.focus()
  }, [])
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const durationSec = useMemo(() => {
    if (manualMode) return parseClock(manualDuration)
    return timerDuration
  }, [manualMode, manualDuration, timerDuration])

  // no-connect outcomes never carry talk time — auto-zero instead of erroring
  const zeroOutcome = ['NO_ANSWER', 'BUSY', 'SWITCHED_OFF'].includes(outcome)
  const effectiveDuration = zeroOutcome ? 0 : durationSec

  const nowLocal = toLocalInput(Date.now())
  const durationOk =
    Number.isFinite(effectiveDuration) && effectiveDuration >= 0 && effectiveDuration <= 4 * 3600
  const notesOk = outcome !== 'ANSWERED' || notes.trim().length > 0
  const startOk = !manualMode || (manualStart !== '' && manualStart <= nowLocal)
  const followUpOk = !nextFollowUp || new Date(nextFollowUp).getTime() > Date.now()
  const canSave = durationOk && notesOk && startOk && followUpOk && !busy

  function requestClose() {
    if (notes.trim().length > 0 || (manualMode && manualDuration !== 'mm:ss')) {
      if (!window.confirm('Discard this call log?')) return
    }
    onClose()
  }

  function startTimer() {
    if (!lead) return
    timer.start({
      leadId: lead.id,
      leadCode: lead.lead_code,
      leadName: lead.name,
      course: lead.course,
      phone: lead.phone,
    })
    setManualMode(false)
  }

  function switchToManual() {
    if (timer.call && activeForLead) {
      setManualDuration(formatClock(timer.elapsed))
      setManualStart(toLocalInput(timer.call.startedAt))
    } else if (manualDuration === 'mm:ss') {
      setManualDuration('00:00')
    }
    setManualMode(true)
  }

  async function save() {
    if (!lead) return
    // forgot to press End? warn past 60 minutes and make them confirm
    if (!manualMode && timerDuration > CALL_TIMER_WARN_SEC && !longCallConfirm) {
      setLongCallConfirm(true)
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (editing) {
        await editCallLog(editing.id, {
          direction,
          outcome,
          startedAt: new Date(manualStart).toISOString(),
          durationSec: effectiveDuration,
          notes: notes.trim(),
          nextFollowUp: nextFollowUp ? new Date(nextFollowUp).toISOString() : null,
        })
        toast.success(`Call log updated`)
        window.dispatchEvent(new Event('calls-changed'))
        onClose()
        return
      }

      const startedAt = manualMode
        ? new Date(manualStart).toISOString()
        : new Date(timer.call?.startedAt ?? Date.now() - timerDuration * 1000).toISOString()

      const result = await logCall({
        leadId: lead.id,
        direction,
        outcome,
        startedAt,
        durationSec: effectiveDuration,
        notes: notes.trim(),
        nextFollowUp: nextFollowUp ? new Date(nextFollowUp).toISOString() : null,
        force,
      })
      if (result?.confirm === 'DUPLICATE') {
        setDuplicate({
          outcome: (result.existing?.outcome ?? 'ANSWERED') as CallOutcome,
          duration_sec: result.existing?.duration_sec ?? 0,
        })
        setForce(true)
        setBusy(false)
        return
      }
      if (result?.ok) {
        if (!manualMode) timer.stop()
        toast.success(
          `${lead.lead_code} — call logged (${OUTCOME_LABEL[outcome]}, ${formatTalkTime(effectiveDuration)})`
        )
        window.dispatchEvent(new Event('calls-changed'))
        onClose()
        return
      }
      setError('Could not save the call. Please retry.')
    } catch (err) {
      setError(rpcErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  if (!lead) return null
  const timerRunning = !!activeForLead && !manualMode

  return (
    <div className="fixed inset-0 z-50">
      <div className="backdrop-enter absolute inset-0 bg-gray-900/25" onClick={requestClose} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={editing ? 'Edit call log' : 'Log call'}
        className="drawer-enter thin-scroll absolute right-0 top-0 flex h-full w-[440px] max-w-full flex-col overflow-y-auto border-l border-hairline bg-surface shadow-drawer"
      >
        {/* header */}
        <div className="sticky top-0 z-10 border-b border-hairline bg-surface px-5 pb-3 pt-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="num text-[11px] font-medium uppercase tracking-wide text-ink-faint">
                {editing ? 'Edit call log' : 'Log call'} · {lead.lead_code} · {lead.course}
              </p>
              <h2 className="mt-0.5 truncate text-[16px] font-semibold leading-tight tracking-tight text-ink">
                {lead.name}
              </h2>
              <p className="num mt-0.5 text-[12px] text-ink-soft">
                +91 {lead.phone.replace(/(\d{5})(\d{5})/, '$1 $2')}
              </p>
            </div>
            <button
              onClick={requestClose}
              className="rounded-md p-1 text-ink-faint transition-colors hover:bg-gray-100 hover:text-ink"
              aria-label="Close (Esc)"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          </div>
        </div>

        <div className="space-y-5 px-5 py-4">
          {error && (
            <div className="rounded-md bg-errorBg px-3 py-2 text-[12px] font-medium text-error">
              {error}
            </div>
          )}

          {/* duplicate confirm — server flagged a call on this lead ±60s */}
          {duplicate && (
            <div className="rounded-md bg-warningBg px-3 py-2.5 text-[12px] text-warning">
              <p className="font-semibold">Possible duplicate call</p>
              <p className="mt-0.5">
                A {OUTCOME_LABEL[duplicate.outcome].toLowerCase()} call (
                {formatTalkTime(duplicate.duration_sec)}) was already logged on this lead around the
                same time.
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => void save()}
                  className="rounded-md bg-warning px-2 py-0.5 text-[11px] font-medium text-white hover:brightness-95"
                >
                  Save anyway
                </button>
                <button
                  onClick={() => {
                    setDuplicate(null)
                    setForce(false)
                  }}
                  className="text-[11px] font-medium underline"
                >
                  Go back
                </button>
              </div>
            </div>
          )}

          {/* timer panel */}
          {!editing && (
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-[12px] font-semibold text-ink">Call timer</h3>
                <div className="flex items-center gap-1 text-[11px]">
                  <button
                    onClick={() => !timerRunning && switchToManual()}
                    disabled={timerRunning}
                    className={cx(
                      'rounded-md px-2 py-0.5 font-medium transition-colors',
                      manualMode ? 'bg-primary-soft text-primary' : 'text-ink-faint hover:text-ink'
                    )}
                  >
                    <Pencil size={11} strokeWidth={1.5} className="mr-1 inline" />
                    Manual entry
                  </button>
                </div>
              </div>

              {manualMode ? (
                <div className="rounded-lg border border-hairline bg-gray-100/60 p-3">
                  <p className="mb-2 text-[11px] text-ink-soft">
                    Forgot to time it? Enter duration and start time by hand.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="label">Duration (mm:ss)</span>
                      <input
                        value={manualDuration}
                        onChange={(e) => setManualDuration(e.target.value)}
                        placeholder="mm:ss"
                        className={cx('input num', !durationOk && 'input-error')}
                      />
                    </label>
                    <label className="block">
                      <span className="label">Started at</span>
                      <input
                        type="datetime-local"
                        value={manualStart}
                        max={nowLocal}
                        onChange={(e) => setManualStart(e.target.value)}
                        className={cx('input num', !startOk && 'input-error')}
                      />
                    </label>
                  </div>
                  {!durationOk && (
                    <p className="mt-1 text-[11px] font-medium text-warning">
                      Duration must be mm:ss, up to 4h (14400s).
                    </p>
                  )}
                  <button
                    onClick={() => {
                      setManualMode(false)
                      startTimer()
                    }}
                    className="btn-secondary mt-2.5 w-full !text-[12px]"
                  >
                    <Play size={13} strokeWidth={1.5} />
                    Time it live instead
                  </button>
                </div>
              ) : (
                <div
                  className={cx(
                    'rounded-lg border p-3 text-center',
                    timerRunning
                      ? 'border-primary bg-primary-soft/40'
                      : 'border-hairline bg-gray-100/60'
                  )}
                >
                  <div className="flex items-center justify-center gap-1.5 text-[11px] font-medium text-ink-soft">
                    <AlarmClock size={12} strokeWidth={1.5} />
                    {timerRunning ? 'Recording talk time' : 'Timer ready'}
                  </div>
                  <p
                    className={cx(
                      'num mt-1 text-[28px] font-semibold leading-none tracking-tight',
                      timerRunning ? 'text-primary' : 'text-ink-faint'
                    )}
                  >
                    {formatClock(timerRunning ? elapsed : 0)}
                  </p>
                  {timerRunning ? (
                    <div className="mt-2.5 flex justify-center gap-2">
                      <button onClick={onClose} className="btn-secondary !text-[12px]">
                        Hide (keeps running)
                      </button>
                      <button
                        onClick={() => {
                          setManualMode(false)
                          void save()
                        }}
                        disabled={!canSave}
                        title={
                          zeroOutcome && timerDuration > 0
                            ? `${OUTCOME_LABEL[outcome]} — talk time will be saved as 0`
                            : undefined
                        }
                        className="btn-primary !text-[12px]"
                      >
                        <Square size={12} strokeWidth={1.5} />
                        End &amp; log
                      </button>
                    </div>
                  ) : (
                    <button
                      ref={firstFieldRef}
                      onClick={startTimer}
                      className="btn-primary mt-2.5 !text-[12px]"
                    >
                      <Play size={12} strokeWidth={1.5} />
                      Start call
                    </button>
                  )}
                </div>
              )}

              {/* long-call guard: never silently log a 2h "talk" */}
              {longCallConfirm && timerDuration > CALL_TIMER_WARN_SEC && (
                <div className="mt-2 rounded-md bg-warningBg px-3 py-2.5 text-[12px] text-warning">
                  <p className="font-semibold">
                    This timer has run {formatTalkTime(timerDuration)}. Forgot to press End?
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <label className="flex items-center gap-1.5">
                      <span className="text-[11px]">Confirm duration</span>
                      <input
                        value={manualDuration === 'mm:ss' ? formatClock(timerDuration) : manualDuration}
                        onChange={(e) => {
                          setManualMode(true)
                          setManualDuration(e.target.value)
                        }}
                        className="input num h-7 w-20"
                      />
                    </label>
                    <button
                      onClick={() => {
                        setLongCallConfirm(false)
                        void save()
                      }}
                      className="rounded-md bg-warning px-2 py-0.5 text-[11px] font-medium text-white hover:brightness-95"
                    >
                      Save with this duration
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* fields */}
          <section className="grid grid-cols-2 gap-x-3 gap-y-2.5">
            <div>
              <span className="label">Direction</span>
              <div className="flex gap-1">
                {(['OUTGOING', 'INCOMING'] as CallDirection[]).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDirection(d)}
                    className={cx(
                      'flex-1 rounded-md px-2 py-1.5 text-[12px] font-medium transition-colors',
                      direction === d
                        ? 'bg-primary text-white'
                        : 'bg-gray-100 text-ink-soft hover:bg-gray-200'
                    )}
                  >
                    {d === 'OUTGOING' ? 'Outgoing' : 'Incoming'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="label">
                Duration {!manualMode && <span className="text-ink-faint">(from timer)</span>}
              </span>
              <input
                value={manualMode ? manualDuration : formatClock(zeroOutcome ? 0 : timerDuration)}
                onChange={(e) => {
                  setManualMode(true)
                  setManualDuration(e.target.value)
                }}
                readOnly={!manualMode}
                className={cx('input num', !durationOk && 'input-error')}
                aria-label="Duration"
              />
            </div>
            <div className="col-span-2">
              <span className="label">Outcome *</span>
              <div className="flex flex-wrap gap-1">
                {CALL_OUTCOMES.map((o) => (
                  <button
                    key={o}
                    type="button"
                    onClick={() => setOutcome(o)}
                    className={cx(
                      'rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors',
                      outcome === o
                        ? 'bg-primary text-white'
                        : 'bg-gray-100 text-ink-soft hover:bg-gray-200'
                    )}
                  >
                    {OUTCOME_LABEL[o]}
                  </button>
                ))}
              </div>
            </div>
            <div className="col-span-2">
              <span className="label">
                Notes {outcome === 'ANSWERED' && <span className="text-error">*</span>}
              </span>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                placeholder={
                  outcome === 'ANSWERED'
                    ? 'What was discussed? (required for answered calls)'
                    : 'Optional…'
                }
                className="input resize-none"
              />
              {!notesOk && (
                <p className="mt-1 text-[11px] font-medium text-warning">
                  Notes are required when the call was answered.
                </p>
              )}
            </div>
            <div className="col-span-2">
              <span className="label">Next follow-up (optional)</span>
              <input
                type="datetime-local"
                value={nextFollowUp}
                min={istToday() + 'T00:00'}
                onChange={(e) => setNextFollowUp(e.target.value)}
                className={cx('input num', !followUpOk && 'input-error')}
              />
              {!followUpOk && (
                <p className="mt-1 text-[11px] font-medium text-warning">
                  Follow-up must be in the future.
                </p>
              )}
            </div>
          </section>
        </div>

        {/* footer */}
        <div className="sticky bottom-0 mt-auto border-t border-hairline bg-surface px-5 py-3">
          <div className="flex items-center gap-2">
            {zeroOutcome && timerDuration > 0 && !manualMode && (
              <span className="text-[11px] font-medium text-warning">
                {OUTCOME_LABEL[outcome]} — talk time will be saved as 0.
              </span>
            )}
            <span className="ml-auto text-[11px] text-ink-faint">
              {editing
                ? 'Edits are audited'
                : isAdmin
                  ? 'Saving as admin on this lead'
                  : 'Saved to your activity'}
            </span>
            <button onClick={requestClose} className="btn-secondary">
              Cancel
            </button>
            <button
              onClick={() => {
                setLongCallConfirm(false)
                void save()
              }}
              disabled={!canSave}
              className="btn-primary"
            >
              {busy ? 'Saving…' : editing ? 'Save changes' : 'Save call'}
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}
