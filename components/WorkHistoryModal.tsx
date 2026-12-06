'use client'

import { useEffect, useState } from 'react'
import { History, X } from 'lucide-react'
import { format } from 'date-fns'
import { supabase } from '@/lib/supabase'
import { Task, WorkSession } from '@/types'
import { endOfDayMs, formatTimeRange, minutesToDisplay, slotOnDate } from '@/lib/utils'
import { MIN_SESSION_SECONDS } from '@/lib/workSessions'

interface Props {
  task: Task
  isSleeping: boolean
  onClose: () => void
}

interface Row {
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

const durationLabel = (seconds: number) => minutesToDisplay(Math.max(1, Math.round(seconds / 60)))

// Shows each timed session for one task: a timeline zoomed to the worked hours plus a list.
// Read-only; sessions are recorded by logWorkSession whenever a timer stops.
export default function WorkHistoryModal({ task, isSleeping, onClose }: Props) {
  const [sessions, setSessions] = useState<WorkSession[] | null>(null)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    supabase.from('work_sessions').select('*').eq('task_id', task.id).order('started_at', { ascending: true })
      .then(({ data }) => setSessions((data as WorkSession[] | null) ?? []))
  }, [task.id])

  useEffect(() => {
    if (!task.timer_started_at) return
    const t = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(t)
  }, [task.timer_started_at])

  const rows: Row[] = (sessions ?? []).map(s => ({
    start: new Date(s.started_at).getTime(),
    end: new Date(s.ended_at).getTime(),
    seconds: s.seconds,
    running: false,
    markedDone: s.kind === 'marked_done',
  }))
  if (task.timer_started_at) {
    const start = new Date(task.timer_started_at).getTime()
    const seconds = Math.floor((now - start) / 1000)
    if (seconds >= MIN_SESSION_SECONDS) rows.push({ start, end: now, seconds, running: true, markedDone: false })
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
                  {rows.map((r, i) => (
                    <span
                      key={i}
                      title={`${format(r.start, 'h:mm a')} – ${r.running ? 'now' : format(r.end, 'h:mm a')}`}
                      className={`absolute inset-y-0 rounded-sm ${blockColor} ${r.running ? 'animate-pulse' : ''} ${r.markedDone ? 'opacity-45' : ''}`}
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
                {rows.map((r, i) => (
                  <li key={i} className="flex items-center justify-between py-2 text-sm">
                    <span className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${blockColor} ${r.markedDone ? 'opacity-45' : ''}`} />
                      {format(r.start, 'h:mm a')} – {r.running ? 'now' : format(r.end, 'h:mm a')}
                    </span>
                    <span className={`tabular-nums ${muted}`}>
                      {durationLabel(r.seconds)}{r.running ? ' · running' : r.markedDone ? ' · marked done' : ''}
                    </span>
                  </li>
                ))}
              </ul>
              <p className={`text-xs ${faint}`}>
                Timer runs under a minute aren&apos;t counted.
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
