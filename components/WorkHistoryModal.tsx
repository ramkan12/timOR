'use client'

import { useEffect, useState } from 'react'
import { History, Pencil, X } from 'lucide-react'
import { format } from 'date-fns'
import { supabase } from '@/lib/supabase'
import { Task, WorkSession } from '@/types'
import { endOfDayMs, formatTimeRange, minutesToDisplay, slotOnDate } from '@/lib/utils'
import { MIN_SESSION_SECONDS, deleteWorkSession, stopTimerAt, updateWorkSession } from '@/lib/workSessions'

interface Props {
  task: Task
  isSleeping: boolean
  canEdit?: boolean      // owner only: chunks can be adjusted or deleted
  onChanged?: () => void // tracked time changed; parent refetches
  onClose: () => void
}

interface Row {
  key: string
  session: WorkSession | null // null = the live running chunk
  start: number
  end: number
  seconds: number
  running: boolean
  markedDone: boolean
}

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
// Rounds down to the top of the local hour (DST-safe)
const floorHour = (ms: number) => { const d = new Date(ms); d.setMinutes(0, 0, 0); return d.getTime() }
// "12pm", "9am"
const hourLabel = (ms: number) => format(ms, 'h') + (format(ms, 'a') === 'AM' ? 'am' : 'pm')

// A clock time ("HH:mm") on the 6 AM → 6 AM work day containing anchorMs (before 6 AM = next morning)
function timeOnWorkDay(anchorMs: number, hhmm: string): number {
  const day = new Date(anchorMs)
  if (day.getHours() < 6) day.setDate(day.getDate() - 1)
  const [h, m] = hhmm.split(':').map(Number)
  const d = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0)
  if (h < 6) d.setDate(d.getDate() + 1)
  return d.getTime()
}

const durationLabel = (seconds: number) => minutesToDisplay(Math.max(1, Math.round(seconds / 60)))

// Shows each timed session for one task: a timeline zoomed to the worked hours plus a list.
// Sessions are recorded by logWorkSession whenever a timer stops. The owner can click a chunk
// to adjust its times, delete it, or stop a running timer at an earlier time.
export default function WorkHistoryModal({ task, isSleeping, canEdit = false, onChanged, onClose }: Props) {
  const [sessions, setSessions] = useState<WorkSession[] | null>(null)
  const [now, setNow] = useState(Date.now())
  const [reloadKey, setReloadKey] = useState(0)
  // Inline editor state
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [startStr, setStartStr] = useState('')
  const [endStr, setEndStr] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  useEffect(() => {
    supabase.from('work_sessions').select('*').eq('task_id', task.id).order('started_at', { ascending: true })
      .then(({ data }) => setSessions((data as WorkSession[] | null) ?? []))
  }, [task.id, reloadKey])

  useEffect(() => {
    if (!task.timer_started_at) return
    const t = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(t)
  }, [task.timer_started_at])

  // Older duplicate logs of the same run (same kind + start) are shown once
  const seen = new Set<string>()
  const uniqueSessions = (sessions ?? []).filter(s => {
    const k = `${s.kind}|${new Date(s.started_at).getTime()}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const rows: Row[] = uniqueSessions.map(s => ({
    key: s.id,
    session: s,
    start: new Date(s.started_at).getTime(),
    end: new Date(s.ended_at).getTime(),
    seconds: s.seconds,
    running: false,
    markedDone: s.kind === 'marked_done',
  }))
  if (task.timer_started_at) {
    const start = new Date(task.timer_started_at).getTime()
    const seconds = Math.floor((now - start) / 1000)
    if (seconds >= MIN_SESSION_SECONDS) rows.push({ key: 'running', session: null, start, end: now, seconds, running: true, markedDone: false })
  }
  const totalSeconds = rows.reduce((sum, r) => sum + r.seconds, 0)

  const dayEnd = endOfDayMs(task.date)
  const dayStart = dayEnd - DAY_MS
  // Scheduled slot, drawn as a dashed outline behind the actual sessions
  const plan = task.start_time && task.end_time ? slotOnDate(task.date, task.start_time, task.end_time) : null

  // Timeline zooms to the worked hours: first start's hour → the hour after the last end
  // (9:59 PM → 10p, exactly 10:00 PM → 11p), kept inside the 6 AM → 6 AM day.
  const starts = rows.map(r => r.start).concat(plan ? [plan.startMs] : [])
  const ends = rows.map(r => r.end).concat(plan ? [plan.endMs] : [])
  let rangeStart = starts.length ? Math.max(dayStart, floorHour(Math.min(...starts))) : dayStart
  let rangeEnd = ends.length ? Math.min(dayEnd, floorHour(Math.max(...ends)) + HOUR_MS) : dayEnd
  if (rangeEnd <= rangeStart) { rangeStart = Math.min(rangeStart, dayEnd - HOUR_MS); rangeEnd = rangeStart + HOUR_MS }
  const rangeMs = rangeEnd - rangeStart
  const pct = (ms: number) => Math.min(100, Math.max(0, ((ms - rangeStart) / rangeMs) * 100))
  const spanHours = Math.round(rangeMs / HOUR_MS)
  // A gridline every hour. Labels: every hour for 6h or less; otherwise both ends plus the
  // clock hours divisible by 3 (12p, 3p, 6p, 9p, 12a…) that are at least 2h from either end.
  const hours = Array.from({ length: spanHours + 1 }, (_, h) => rangeStart + h * HOUR_MS)
  const isLabeled = (i: number) =>
    spanHours <= 6 || i === 0 || i === spanHours ||
    (new Date(hours[i]).getHours() % 3 === 0 && i >= 2 && spanHours - i >= 2)

  const editingRow = rows.find(r => r.key === editingKey) ?? null

  function openEditor(r: Row) {
    if (!canEdit) return
    if (editingKey === r.key) { closeEditor(); return }
    setEditingKey(r.key)
    setStartStr(format(r.start, 'HH:mm'))
    setEndStr(format(r.running ? Date.now() : r.end, 'HH:mm'))
    setConfirmDelete(false)
    setEditError(null)
  }
  function closeEditor() {
    setEditingKey(null)
    setConfirmDelete(false)
    setEditError(null)
  }

  // Unchanged fields keep their exact (to-the-second) time
  function editedRange(r: Row) {
    const startMs = startStr === format(r.start, 'HH:mm') ? r.start : timeOnWorkDay(r.start, startStr)
    const endMs = !r.running && endStr === format(r.end, 'HH:mm') ? r.end : timeOnWorkDay(r.start, endStr)
    return { startMs, endMs }
  }

  function validate(r: Row, startMs: number, endMs: number): string | null {
    if (!startStr || !endStr) return 'Pick both times.'
    if (endMs <= startMs) return r.running ? 'Stop time must be after it started.' : 'End must be after start.'
    if (!r.running && endMs - startMs < MIN_SESSION_SECONDS * 1000) return 'A chunk must be at least 1 minute.'
    if (endMs > Date.now() + 60_000) return 'That time hasn\'t happened yet.'
    const clash = rows.find(o => o.key !== r.key && startMs < o.end && endMs > o.start)
    if (clash) return `Overlaps ${format(clash.start, 'h:mm a')} – ${clash.running ? 'now' : format(clash.end, 'h:mm a')}.`
    return null
  }

  async function runEdit(action: () => Promise<void>) {
    setSaving(true)
    setEditError(null)
    try {
      await action()
      closeEditor()
      setReloadKey(k => k + 1)
      onChanged?.()
    } catch {
      setEditError('Couldn\'t save. Try again.')
    } finally {
      setSaving(false)
    }
  }

  function handleSave(r: Row) {
    const { startMs, endMs } = editedRange(r)
    const err = validate(r, startMs, endMs)
    if (err) { setEditError(err); return }
    if (r.running) return runEdit(() => stopTimerAt(task, Math.min(endMs, Date.now())))
    if (r.session) return runEdit(() => updateWorkSession(r.session!, startMs, endMs))
  }

  const isRiham = task.user_id === 'riham'
  const blockColor = isRiham ? 'bg-rose-400' : 'bg-sky-500'
  const panel = isSleeping ? 'bg-slate-900 text-slate-100' : 'bg-white text-stone-800'
  const muted = isSleeping ? 'text-slate-400' : 'text-stone-500'
  const faint = isSleeping ? 'text-slate-500' : 'text-stone-400'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        className={`w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl shadow-2xl ${panel}`}
        onClick={e => e.stopPropagation()}
      >
        <div className={`flex items-start justify-between gap-3 px-5 py-4 border-b ${isSleeping ? 'border-slate-700' : 'border-stone-100'}`}>
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-semibold">
              <History size={16} className={faint} />
              Work History
            </h2>
            <p className={`mt-0.5 truncate text-sm ${muted}`}>{task.title}</p>
          </div>
          <button onClick={onClose} className={`${faint} hover:opacity-70 transition-opacity`}>
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {sessions === null ? (
            <p className={`text-sm ${muted}`}>Loading…</p>
          ) : rows.length === 0 && !plan ? (
            <div className="py-4 text-center">
              <p className={`text-sm ${muted}`}>No work sessions yet.</p>
              <p className={`mt-1 text-xs ${faint}`}>Timer runs under a minute aren&apos;t counted. History starts from when this feature was added.</p>
            </div>
          ) : (
            <>
              <p className="text-sm">
                <span className="font-semibold">Total: {rows.length ? durationLabel(totalSeconds) : '0m'}</span>
                <span className={muted}> across {rows.length} session{rows.length === 1 ? '' : 's'}</span>
              </p>

              {plan && (
                <p className={`-mt-2 text-xs ${muted}`}>Planned: {formatTimeRange(task.start_time!, task.end_time!)}</p>
              )}

              {/* Timeline, zoomed to the worked hours. px-3 leaves room to center the edge labels. */}
              <div className="px-3">
                <div className={`relative h-5 rounded-md overflow-hidden ${isSleeping ? 'bg-slate-700' : 'bg-stone-100'}`}>
                  {hours.slice(1, -1).map(t => (
                    <span key={t} className={`absolute inset-y-0 w-px ${isSleeping ? 'bg-slate-600' : 'bg-stone-300'}`} style={{ left: `${pct(t)}%` }} />
                  ))}
                  {plan && (
                    <span
                      title={`Planned ${formatTimeRange(task.start_time!, task.end_time!)}`}
                      className={`absolute inset-y-0 rounded-sm border-2 border-dashed ${isSleeping ? 'border-slate-300/70' : 'border-stone-500/60'}`}
                      style={{ left: `${pct(plan.startMs)}%`, width: `max(4px, ${pct(plan.endMs) - pct(plan.startMs)}%)` }}
                    />
                  )}
                  {rows.map(r => (
                    <span
                      key={r.key}
                      title={`${format(r.start, 'h:mm a')} – ${r.running ? 'now' : format(r.end, 'h:mm a')}${canEdit ? ' · click to edit' : ''}`}
                      onClick={() => openEditor(r)}
                      className={`absolute inset-y-0 rounded-sm ${blockColor} ${r.running ? 'animate-pulse' : ''} ${r.markedDone ? 'opacity-45' : ''} ${canEdit ? 'cursor-pointer hover:brightness-110' : ''} ${editingKey === r.key ? `ring-2 ring-inset ${isSleeping ? 'ring-white/80' : 'ring-stone-800/60'}` : ''}`}
                      style={{
                        left: `${pct(r.start)}%`,
                        width: `max(3px, ${pct(r.end) - pct(r.start)}%)`,
                        // Untimed (marked done) entries are striped so they read as an estimate
                        ...(r.markedDone ? { backgroundImage: 'repeating-linear-gradient(135deg, rgb(255 255 255 / 0.6) 0 3px, transparent 3px 6px)' } : {}),
                      }}
                    />
                  ))}
                  {/* Hour lines drawn over the blocks too, so the hours stay readable inside a session */}
                  {hours.slice(1, -1).map(t => (
                    <span key={`over-${t}`} className="pointer-events-none absolute inset-y-0 w-px bg-white/35" style={{ left: `${pct(t)}%` }} />
                  ))}
                </div>
                {/* Tick marks under the bar, one per hour */}
                <div className="relative h-1.5">
                  {hours.map((t, i) => (
                    <span
                      key={t}
                      className={`absolute top-0 w-px -translate-x-1/2 ${isLabeled(i) ? `h-1.5 ${isSleeping ? 'bg-slate-400' : 'bg-stone-400'}` : `h-1 ${isSleeping ? 'bg-slate-600' : 'bg-stone-300'}`}`}
                      style={{ left: `${pct(t)}%` }}
                    />
                  ))}
                </div>
                <div className={`relative h-4 text-[11px] font-medium tabular-nums ${muted}`}>
                  {hours.map((t, i) => isLabeled(i) && (
                    <span key={t} className="absolute top-0 -translate-x-1/2 whitespace-nowrap" style={{ left: `${pct(t)}%` }}>{hourLabel(t)}</span>
                  ))}
                </div>
              </div>

              {/* Session list */}
              <ul className={`divide-y ${isSleeping ? 'divide-slate-700' : 'divide-stone-100'}`}>
                {rows.map(r => (
                  <li key={r.key} className="py-2 text-sm">
                    <div
                      onClick={() => openEditor(r)}
                      className={`group flex items-center justify-between gap-2 ${canEdit ? `cursor-pointer -mx-2 px-2 py-0.5 rounded-lg ${isSleeping ? 'hover:bg-slate-800' : 'hover:bg-stone-50'}` : ''}`}
                    >
                      <span className="flex items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${blockColor} ${r.markedDone ? 'opacity-45' : ''}`} />
                        {format(r.start, 'h:mm a')} – {r.running ? 'now' : format(r.end, 'h:mm a')}
                      </span>
                      <span className={`flex items-center gap-2 tabular-nums ${muted}`}>
                        {durationLabel(r.seconds)}{r.running ? ' · running' : r.markedDone ? ' · marked done' : ''}
                        {canEdit && <Pencil size={12} className={`${editingKey === r.key ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'} transition-opacity`} />}
                      </span>
                    </div>

                    {editingRow && editingKey === r.key && (() => {
                      const { startMs, endMs } = editedRange(r)
                      const previewSecs = Math.round((endMs - startMs) / 1000)
                      const field = `rounded-lg border px-2 py-1 text-sm tabular-nums ${isSleeping ? 'bg-slate-800 border-slate-600 text-slate-100 [color-scheme:dark]' : 'bg-white border-stone-200 text-stone-800'}`
                      const btn = 'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50'
                      const primary = isRiham ? 'bg-rose-400 hover:bg-rose-500 text-white' : 'bg-sky-500 hover:bg-sky-600 text-white'
                      const ghost = isSleeping ? 'text-slate-300 hover:bg-slate-700' : 'text-stone-600 hover:bg-stone-100'
                      return (
                        <div className={`mt-2 rounded-xl border p-3 space-y-3 ${isSleeping ? 'border-slate-700 bg-slate-800/60' : 'border-stone-200 bg-stone-50'}`} onClick={e => e.stopPropagation()}>
                          {r.running ? (
                            <p className={`text-xs ${muted}`}>Left it running? Pick when you actually stopped and the timer stops there.</p>
                          ) : r.markedDone ? (
                            <p className={`text-xs ${muted}`}>Set the real times and this becomes tracked time instead of the estimate.</p>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-3">
                            {r.running ? (
                              <span className={`text-sm ${muted}`}>Started {format(r.start, 'h:mm a')}</span>
                            ) : (
                              <label className={`flex items-center gap-1.5 text-xs ${muted}`}>
                                Start
                                <input type="time" value={startStr} onChange={e => { setStartStr(e.target.value); setEditError(null) }} className={field} />
                              </label>
                            )}
                            <label className={`flex items-center gap-1.5 text-xs ${muted}`}>
                              {r.running ? 'Stop at' : 'End'}
                              <input type="time" value={endStr} onChange={e => { setEndStr(e.target.value); setEditError(null) }} className={field} />
                            </label>
                            {startStr && endStr && previewSecs > 0 && (
                              <span className={`text-xs tabular-nums ${muted}`}>= {durationLabel(previewSecs)}</span>
                            )}
                          </div>
                          {editError && <p className="text-xs text-red-500">{editError}</p>}
                          {confirmDelete ? (
                            <div className="flex items-center gap-2">
                              <span className="text-xs">Delete this chunk? Its {durationLabel(r.seconds)} comes off the task.</span>
                              <button disabled={saving} onClick={() => runEdit(() => deleteWorkSession(r.session!))} className={`${btn} bg-red-500 hover:bg-red-600 text-white`}>Yes</button>
                              <button disabled={saving} onClick={() => setConfirmDelete(false)} className={`${btn} ${ghost}`}>No</button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <button disabled={saving} onClick={() => handleSave(r)} className={`${btn} ${primary}`}>
                                {saving ? 'Saving…' : r.running ? 'Stop timer here' : 'Save'}
                              </button>
                              <button disabled={saving} onClick={closeEditor} className={`${btn} ${ghost}`}>Cancel</button>
                              {!r.running && !r.markedDone && (
                                <button disabled={saving} onClick={() => setConfirmDelete(true)} className={`${btn} ml-auto text-red-500 ${isSleeping ? 'hover:bg-slate-700' : 'hover:bg-red-50'}`}>Delete</button>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })()}
                  </li>
                ))}
              </ul>
              <p className={`text-xs ${faint}`}>
                Timer runs under a minute aren&apos;t counted.
                {canEdit && ' Click a chunk to adjust or delete it.'}
                {plan && ' Dashed outline = planned time.'}
                {rows.some(r => r.markedDone) && (plan
                  ? ' Striped = marked done without a timer (placed in its planned time).'
                  : ' Striped = marked done without a timer (its estimate, ending when it was marked done).')}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
