import { formatDistanceToNow, format } from 'date-fns'
import { Task } from '@/types'

export const GOAL_MINUTES = 420 // 7 hours

// Progress credit for a completed task: the time actually tracked, or the
// estimate if nothing was tracked at all (e.g. the timer was never started).
export function completedCreditSeconds(t: Pick<Task, 'actual_seconds' | 'estimated_minutes'>): number {
  return t.actual_seconds > 0 ? t.actual_seconds : t.estimated_minutes * 60
}

// A tab is relevant for a given date if that date falls within its lifespan —
// from creation through its end date (inclusive), or indefinitely if never ended.
// A task with a due date persists across every day from its creation through
// that due date (inclusive) — the same row, same tracked progress. A task
// without a due date only appears on the single day it was created for.
export function isTaskVisibleOnDate(task: Pick<Task, 'date' | 'due_date'>, dateStr: string): boolean {
  if (task.due_date) return task.date <= dateStr && dateStr <= task.due_date
  return task.date === dateStr
}

export function minutesToDisplay(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = Math.floor(minutes % 60)
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h ${m}m`
}

export function secondsToDisplay(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = Math.floor(seconds % 60)
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

export function getElapsedSeconds(timerStartedAt: string | null): number {
  if (!timerStartedAt) return 0
  return Math.floor((Date.now() - new Date(timerStartedAt).getTime()) / 1000)
}

export function endOfDayMs(dateStr: string): number {
  const d = new Date(dateStr + 'T00:00:00')
  d.setDate(d.getDate() + 1)
  d.setHours(6, 0, 0, 0)
  return d.getTime()
}


export function formatSleepTimestamp(timestamp: string): string {
  return formatDistanceToNow(new Date(timestamp), { addSuffix: true })
}

export function todayString(): string {
  const now = new Date()
  if (now.getHours() < 6) now.setDate(now.getDate() - 1)
  return format(now, 'yyyy-MM-dd')
}

export function getMondayOfWeek(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00')
  const day = d.getDay()
  const diff = day === 0 ? -6 : 1 - day
  d.setDate(d.getDate() + diff)
  return d.toISOString().slice(0, 10)
}

export function getWeekDays(mondayStr: string): string[] {
  const days: string[] = []
  const d = new Date(mondayStr + 'T00:00:00')
  for (let i = 0; i < 7; i++) {
    days.push(d.toISOString().slice(0, 10))
    d.setDate(d.getDate() + 1)
  }
  return days
}

export function formatDateLabel(dateStr: string): string {
  const today = todayString()
  const d = new Date(today + 'T00:00:00')
  d.setDate(d.getDate() - 1)
  const yesterday = format(d, 'yyyy-MM-dd')
  const t = new Date(today + 'T00:00:00')
  t.setDate(t.getDate() + 1)
  const tomorrow = format(t, 'yyyy-MM-dd')
  // Always the full weekday + date ("Sunday, Nov 29, 2026"), with a Today/Yesterday/Tomorrow prefix
  const full = format(new Date(dateStr + 'T00:00:00'), 'EEEE, MMM d, yyyy')
  if (dateStr === today) return `Today · ${full}`
  if (dateStr === yesterday) return `Yesterday · ${full}`
  if (dateStr === tomorrow) return `Tomorrow · ${full}`
  return full
}

// ── Scheduled time range (tasks.start_time / end_time, "HH:MM" or "HH:MM:SS") ──

function toMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}

// Minutes from start to end; an end earlier than the start means the range runs past midnight.
export function rangeMinutes(start: string, end: string): number {
  const diff = toMinutes(end) - toMinutes(start)
  return diff >= 0 ? diff : diff + 24 * 60
}

// Round up to the duration picker's 15-minute steps (max 7h 45m).
export function roundUpToQuarter(minutes: number): number {
  return Math.min(Math.ceil(minutes / 15) * 15, 7 * 60 + 45)
}

// "3:30–4:50 PM", or "11:30 AM–1:00 PM" when AM/PM differs.
export function formatTimeRange(start: string, end: string): string {
  const fmt = (t: string) => {
    const mins = toMinutes(t)
    const h24 = Math.floor(mins / 60)
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12
    return { text: `${h12}:${String(mins % 60).padStart(2, '0')}`, ampm: h24 < 12 ? 'AM' : 'PM' }
  }
  const a = fmt(start), b = fmt(end)
  return a.ampm === b.ampm ? `${a.text}–${b.text} ${b.ampm}` : `${a.text} ${a.ampm}–${b.text} ${b.ampm}`
}

// The scheduled slot as local timestamps on the task's day (end rolls into the next day if needed).
export function slotOnDate(dateStr: string, start: string, end: string): { startMs: number; endMs: number } {
  const startMs = new Date(`${dateStr}T00:00:00`).getTime() + toMinutes(start) * 60_000
  return { startMs, endMs: startMs + rangeMinutes(start, end) * 60_000 }
}
